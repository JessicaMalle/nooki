use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use base64::Engine;
use nooki_core::fsutil::resolve_safe_path;
use nooki_core::models::{GitHubConfig, GitNookConfig};
use serde::{Deserialize, Serialize};

use crate::auth::{
    enriched_path, git_auth_args_for_remote, parse_http_origin, redact_secrets,
    validate_remote_name, validate_remote_url,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CommitPolicy<'a> {
    FullProject,
    DocScopedOnly { allowed_doc_paths: &'a [String] },
    VaultSync,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChangedFile {
    pub path: String,
    pub status: String,
    pub staged: bool,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommitInfo {
    pub hash: String,
    pub short_hash: String,
    pub message: String,
    pub author: String,
    pub date_relative: String,
    pub is_pushed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteInfo {
    pub name: String,
    pub url: String,
    pub ahead: usize,
    pub behind: usize,
    pub has_tracking: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RepoOperationState {
    None,
    Rebase,
    CherryPick,
    Merge,
    Revert,
    Bisect,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitOpOutcome {
    pub status: String,
    pub message: String,
    pub conflicts: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProjectConflictFile {
    pub path: String,
    pub ours: String,
    pub theirs: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ProjectConflictChoice {
    Ours,
    Theirs,
    Both,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoStatus {
    pub repo_path: String,
    pub repo_name: String,
    pub branch: String,
    pub detached_head: bool,
    pub ahead: usize,
    pub behind: usize,
    pub has_upstream: bool,
    pub operation_state: RepoOperationState,
    pub conflicted_files: Vec<String>,
    pub stash_count: usize,
    pub files: Vec<ChangedFile>,
    pub remotes: Vec<RemoteInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlannedCommit {
    pub message: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExecutedCommit {
    pub hash: String,
    pub message: String,
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemotePushOutcome {
    pub remote: String,
    pub ok: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MultiPushResult {
    pub branch: String,
    pub results: Vec<RemotePushOutcome>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PathInspection {
    pub exists: bool,
    pub is_dir: bool,
    pub is_git_repo: bool,
    pub is_empty: bool,
}

pub fn run_git(repo_path: &str, args: &[&str]) -> Result<String, String> {
    let output = nooki_core::git_runtime::command()
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(args)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("Échec lancement git: {e}"))?;

    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).to_string())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        Err(if msg.is_empty() {
            format!("git {:?} a échoué", args)
        } else {
            redact_secrets(&msg)
        })
    }
}

fn network_args<'a>(cmd: &'a mut Command, args: &[String]) -> &'a mut Command {
    if let [flag, config, rest @ ..] = args {
        if let Some((key, value)) = config.split_once("=Authorization: Basic ") {
            if flag == "-c" && key.starts_with("http.https://") && key.ends_with("/.extraHeader") {
                return cmd
                    .env("GIT_CONFIG_COUNT", "3")
                    .env("GIT_CONFIG_KEY_2", "credential.helper")
                    .env("GIT_CONFIG_VALUE_2", "")
                    .env("GIT_CONFIG_KEY_0", key)
                    .env(
                        "GIT_CONFIG_VALUE_0",
                        format!("Authorization: Basic {value}"),
                    )
                    .env("GIT_CONFIG_KEY_1", "http.followRedirects")
                    .env("GIT_CONFIG_VALUE_1", "false")
                    .args(rest);
            }
        }
    }
    cmd.args(args)
}
#[test]
fn git_credentials_stay_out_of_argv() {
    let mut cmd = nooki_core::git_runtime::command();
    network_args(
        &mut cmd,
        &[
            "-c".into(),
            "http.https://github.com/.extraHeader=Authorization: Basic test-value".into(),
            "fetch".into(),
        ],
    );
    assert_eq!(cmd.get_args().collect::<Vec<_>>(), ["fetch"]);
    assert!(cmd.get_envs().any(|(key, _)| key == "GIT_CONFIG_VALUE_0"));
}

pub(crate) fn run_git_owned_combined(repo_path: &str, args: &[String]) -> Result<String, String> {
    let mut command = nooki_core::git_runtime::command();
    command
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path);
    let output = network_args(&mut command, args)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("Échec lancement git: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => String::new(),
    };

    if output.status.success() {
        Ok(redact_secrets(&combined))
    } else if combined.is_empty() {
        let safe_args: Vec<&str> = args
            .iter()
            .filter(|a| !a.contains("http.extraHeader") && !a.contains("Authorization:"))
            .map(String::as_str)
            .collect();
        Err(format!("git {:?} a échoué", safe_args))
    } else {
        Err(redact_secrets(&combined))
    }
}

pub fn validate_git_repo(repo_path: &str) -> Result<(), String> {
    let p = Path::new(repo_path);
    if !p.exists() || !p.is_dir() {
        return Err(format!("Dossier introuvable: {repo_path}"));
    }
    let out = run_git(repo_path, &["rev-parse", "--is-inside-work-tree"])?;
    if out.trim() != "true" {
        return Err(format!("Ce dossier n'est pas un dépôt Git: {repo_path}"));
    }
    Ok(())
}

pub fn parse_remotes_output(raw: &str) -> Vec<(String, String)> {
    let mut order = Vec::new();
    let mut urls: HashMap<String, String> = HashMap::new();
    for line in raw.lines() {
        let mut parts = line.split_whitespace();
        let (Some(name), Some(url), Some(kind)) = (parts.next(), parts.next(), parts.next()) else {
            continue;
        };
        if !urls.contains_key(name) {
            order.push(name.to_string());
        }
        if kind == "(push)" || !urls.contains_key(name) {
            urls.insert(name.to_string(), url.to_string());
        }
    }
    order
        .into_iter()
        .filter_map(|name| urls.remove(&name).map(|u| (name, u)))
        .collect()
}

pub fn list_remotes_with_status(repo_path: &str, branch: &str) -> Vec<RemoteInfo> {
    let Ok(raw) = run_git(repo_path, &["remote", "-v"]) else {
        return Vec::new();
    };
    let head_count = run_git(repo_path, &["rev-list", "--count", "HEAD"])
        .ok()
        .and_then(|s| s.trim().parse::<usize>().ok())
        .unwrap_or(0);

    parse_remotes_output(&raw)
        .into_iter()
        .map(|(name, url)| {
            let tracking_ref = format!("refs/remotes/{name}/{branch}");
            if let Ok(counts) = run_git(
                repo_path,
                &[
                    "rev-list",
                    "--left-right",
                    "--count",
                    &format!("{tracking_ref}...HEAD"),
                ],
            ) {
                let parts: Vec<&str> = counts.split_whitespace().collect();
                let behind = parts
                    .first()
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0);
                let ahead = parts
                    .get(1)
                    .and_then(|s| s.parse::<usize>().ok())
                    .unwrap_or(0);
                RemoteInfo {
                    name,
                    url,
                    ahead,
                    behind,
                    has_tracking: true,
                }
            } else {
                RemoteInfo {
                    name,
                    url,
                    ahead: head_count,
                    behind: 0,
                    has_tracking: false,
                }
            }
        })
        .collect()
}

pub fn add_remote(repo_path: &str, name: &str, url: &str) -> Result<(), String> {
    validate_git_repo(repo_path)?;
    let clean_name = validate_remote_name(name)?;
    let clean_url = validate_remote_url(url)?;
    run_git(repo_path, &["remote", "add", "--", &clean_name, &clean_url])?;
    Ok(())
}

pub fn set_remote_url(repo_path: &str, name: &str, url: &str) -> Result<(), String> {
    validate_git_repo(repo_path)?;
    let clean_name = validate_remote_name(name)?;
    let clean_url = validate_remote_url(url)?;
    run_git(
        repo_path,
        &["remote", "set-url", "--", &clean_name, &clean_url],
    )?;
    Ok(())
}

pub fn remove_remote(repo_path: &str, name: &str) -> Result<(), String> {
    validate_git_repo(repo_path)?;
    let clean_name = validate_remote_name(name)?;
    run_git(repo_path, &["remote", "remove", "--", &clean_name])?;
    Ok(())
}

fn parse_numstat(raw: &str, map: &mut HashMap<String, (usize, usize)>) {
    for line in raw.lines() {
        let mut cols = line.splitn(3, '\t');
        if let (Some(a), Some(d), Some(path)) = (cols.next(), cols.next(), cols.next()) {
            let add = a.parse::<usize>().unwrap_or(0);
            let del = d.parse::<usize>().unwrap_or(0);
            let entry = map.entry(path.to_string()).or_insert((0, 0));
            entry.0 += add;
            entry.1 += del;
        }
    }
}

pub(crate) fn git_dir_path(repo_path: &str) -> Result<PathBuf, String> {
    let raw = run_git(repo_path, &["rev-parse", "--git-dir"])?;
    let trimmed = raw.trim();
    let p = PathBuf::from(trimmed);
    if p.is_absolute() {
        Ok(p)
    } else {
        Ok(Path::new(repo_path).join(p))
    }
}

pub(crate) fn detect_operation_state(repo_path: &str) -> RepoOperationState {
    let Ok(git_dir) = git_dir_path(repo_path) else {
        return RepoOperationState::None;
    };
    if git_dir.join("BISECT_LOG").exists() || git_dir.join("BISECT_START").exists() {
        RepoOperationState::Bisect
    } else if git_dir.join("rebase-merge").exists() || git_dir.join("rebase-apply").exists() {
        RepoOperationState::Rebase
    } else if git_dir.join("CHERRY_PICK_HEAD").exists() {
        RepoOperationState::CherryPick
    } else if git_dir.join("REVERT_HEAD").exists() {
        RepoOperationState::Revert
    } else if git_dir.join("MERGE_HEAD").exists() {
        RepoOperationState::Merge
    } else {
        RepoOperationState::None
    }
}

pub(crate) fn list_conflicted_files(repo_path: &str) -> Vec<String> {
    run_git(repo_path, &["diff", "--name-only", "--diff-filter=U"])
        .map(|raw| {
            raw.lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

fn count_stashes(repo_path: &str) -> usize {
    run_git(repo_path, &["stash", "list"])
        .map(|raw| raw.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0)
}

pub(crate) fn validate_commit_hash(hash: &str) -> Result<String, String> {
    let trimmed = hash.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Hash commit invalide".to_string());
    }
    Ok(trimmed.to_string())
}

pub(crate) fn validate_git_ref(value: &str, label: &str) -> Result<String, String> {
    let trimmed = value.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.contains('\\')
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(format!("{label} invalide"));
    }
    Ok(trimmed.to_string())
}

pub fn get_repo_status(repo_path: &str) -> Result<RepoStatus, String> {
    validate_git_repo(repo_path)?;
    let repo_name = Path::new(repo_path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| repo_path.to_string());

    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .unwrap_or_else(|_| "main".to_string())
        .trim()
        .to_string();
    let detached_head = branch == "HEAD";
    let operation_state = detect_operation_state(repo_path);
    let conflicted_files = list_conflicted_files(repo_path);
    let stash_count = count_stashes(repo_path);

    let mut has_upstream = false;
    let mut ahead = 0usize;
    let mut behind = 0usize;
    if let Ok(counts) = run_git(
        repo_path,
        &["rev-list", "--left-right", "--count", "@{u}...HEAD"],
    ) {
        has_upstream = true;
        let parts: Vec<&str> = counts.split_whitespace().collect();
        if parts.len() == 2 {
            behind = parts[0].parse::<usize>().unwrap_or(0);
            ahead = parts[1].parse::<usize>().unwrap_or(0);
        }
    }

    let remotes = list_remotes_with_status(repo_path, &branch);

    let mut stats_map = HashMap::new();
    if let Ok(unstaged) = run_git(repo_path, &["diff", "--numstat"]) {
        parse_numstat(&unstaged, &mut stats_map);
    }
    if let Ok(staged) = run_git(repo_path, &["diff", "--cached", "--numstat"]) {
        parse_numstat(&staged, &mut stats_map);
    }

    let status_raw = run_git(repo_path, &["status", "--porcelain=v1", "-uall"])?;
    let mut files = Vec::new();
    for line in status_raw.lines() {
        if line.len() < 4 {
            continue;
        }
        let x = line.chars().next().unwrap_or(' ');
        let y = line.chars().nth(1).unwrap_or(' ');
        let raw_path = line[3..].trim();
        let path = if let Some((_, new_p)) = raw_path.split_once(" -> ") {
            new_p.trim_matches('"').to_string()
        } else {
            raw_path.trim_matches('"').to_string()
        };

        let status = if x == '?' && y == '?' {
            "??".to_string()
        } else if x == 'D' || y == 'D' {
            "D".to_string()
        } else if x == 'A' || y == 'A' {
            "A".to_string()
        } else if x == 'R' || y == 'R' {
            "R".to_string()
        } else {
            "M".to_string()
        };

        let staged = x != ' ' && x != '?';
        let (additions, deletions) = if status == "??" {
            let full = Path::new(repo_path).join(&path);
            let lines = match fs::metadata(&full) {
                Ok(meta) if meta.len() <= 256 * 1024 => fs::read_to_string(full)
                    .map(|s| s.lines().count())
                    .unwrap_or(0),
                _ => 0,
            };
            (lines, 0)
        } else {
            stats_map.get(&path).copied().unwrap_or((0, 0))
        };

        files.push(ChangedFile {
            path,
            status,
            staged,
            additions,
            deletions,
        });
    }

    Ok(RepoStatus {
        repo_path: repo_path.to_string(),
        repo_name,
        branch,
        detached_head,
        ahead,
        behind,
        has_upstream,
        operation_state,
        conflicted_files,
        stash_count,
        files,
        remotes,
    })
}

pub fn get_file_diff(repo_path: &str, file_path: &str, status: &str) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    if status == "??" {
        let full = Path::new(repo_path).join(file_path);
        let bytes = fs::read(&full).map_err(|e| format!("Lecture impossible: {e}"))?;
        if let Ok(text) = String::from_utf8(bytes) {
            let line_count = text.lines().count();
            let mut out = format!(
                "diff --git a/{0} b/{0}\nnew file mode 100644\n--- /dev/null\n+++ b/{0}\n@@ -0,0 +1,{1} @@\n",
                file_path,
                line_count.max(1)
            );
            for (idx, line) in text.lines().take(1500).enumerate() {
                if idx > 0 {
                    out.push('\n');
                }
                out.push('+');
                out.push_str(line);
            }
            if line_count > 1500 {
                out.push_str("\n+... (fichier tronqué au-delà de 1500 lignes)");
            }
            return Ok(out);
        }
        return Ok(format!(
            "diff --git a/{0} b/{0}\nnew file mode 100644\nBinary file {0} (aperçu non textuel)",
            file_path
        ));
    }

    let mut diff = run_git(repo_path, &["diff", "HEAD", "--", file_path]).unwrap_or_default();
    if diff.trim().is_empty() {
        let unstaged = run_git(repo_path, &["diff", "--", file_path]).unwrap_or_default();
        let staged = run_git(repo_path, &["diff", "--cached", "--", file_path]).unwrap_or_default();
        diff = format!("{staged}{unstaged}");
    }
    if diff.trim().is_empty() {
        Ok(format!("Aucun diff textuel pour {file_path}"))
    } else {
        Ok(diff)
    }
}

pub fn get_commit_history(
    repo_path: &str,
    limit: usize,
    branch: Option<&str>,
) -> Result<Vec<CommitInfo>, String> {
    validate_git_repo(repo_path)?;
    let target_ref = match branch.map(str::trim).filter(|b| !b.is_empty()) {
        Some(b) => Some(validate_git_ref(b, "Branche")?),
        None => None,
    };

    let (has_upstream, unpushed_hashes): (bool, HashSet<String>) = if let Some(ref b) = target_ref {
        let upstream_spec = format!("{b}@{{u}}");
        let has_u = run_git(repo_path, &["rev-parse", "--abbrev-ref", &upstream_spec]).is_ok();
        let set = if has_u {
            run_git(repo_path, &["rev-list", &format!("{upstream_spec}..{b}")])
                .map(|out| out.lines().map(|l| l.trim().to_string()).collect())
                .unwrap_or_default()
        } else {
            HashSet::new()
        };
        (has_u, set)
    } else {
        let has_u = run_git(repo_path, &["rev-parse", "--abbrev-ref", "@{u}"]).is_ok();
        let set = run_git(repo_path, &["rev-list", "@{u}..HEAD"])
            .map(|out| out.lines().map(|l| l.trim().to_string()).collect())
            .unwrap_or_default();
        (has_u, set)
    };

    let format_arg = "--format=%H%x1f%h%x1f%s%x1f%an%x1f%ar";
    let limit_arg = format!("-n{}", limit.clamp(1, 200));
    let out = match target_ref.as_deref() {
        Some(b) => match run_git(repo_path, &["log", &limit_arg, format_arg, b]) {
            Ok(s) => s,
            Err(_) => return Ok(Vec::new()),
        },
        None => match run_git(repo_path, &["log", &limit_arg, format_arg]) {
            Ok(s) => s,
            Err(_) => return Ok(Vec::new()),
        },
    };

    let mut commits = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 5 {
            continue;
        }
        let hash = parts[0].to_string();
        let is_pushed = if has_upstream {
            !unpushed_hashes.contains(&hash)
        } else {
            false
        };
        commits.push(CommitInfo {
            hash,
            short_hash: parts[1].to_string(),
            message: parts[2].to_string(),
            author: parts[3].to_string(),
            date_relative: parts[4].to_string(),
            is_pushed,
        });
    }
    Ok(commits)
}

pub fn get_commit_diff(repo_path: &str, hash: &str) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let trimmed = hash.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || !trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("Hash commit invalide".to_string());
    }
    run_git(repo_path, &["show", "--stat=120", "--patch", trimmed])
}

pub fn git_push(
    repo_path: &str,
    target: &str,
    force: bool,
    force_with_lease: bool,
    server: &GitNookConfig,
    github: &GitHubConfig,
) -> Result<MultiPushResult, String> {
    validate_git_repo(repo_path)?;
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();

    let remotes = list_remotes_with_status(repo_path, &branch);
    if remotes.is_empty() {
        return Err("Aucun remote configuré sur ce dépôt".to_string());
    }

    let targets: Vec<RemoteInfo> = if target.trim().is_empty() || target == "__all__" {
        remotes
    } else {
        remotes.into_iter().filter(|r| r.name == target).collect()
    };

    if targets.is_empty() {
        return Err(format!("Remote '{target}' introuvable"));
    }

    let has_upstream = run_git(repo_path, &["rev-parse", "--abbrev-ref", "@{u}"]).is_ok();
    let mut results = Vec::new();

    for (idx, rem) in targets.iter().enumerate() {
        let mut args = git_auth_args_for_remote(&rem.url, server, github);
        args.push("push".to_string());
        if force_with_lease {
            args.push("--force-with-lease".to_string());
        } else if force {
            args.push("--force".to_string());
        }
        if !rem.has_tracking && (!has_upstream || idx == 0) {
            args.push("-u".to_string());
        }
        args.push(rem.name.clone());
        args.push(branch.clone());

        match run_git_owned_combined(repo_path, &args) {
            Ok(out) => {
                let summary = if out.trim().is_empty() {
                    "À jour / poussé".to_string()
                } else {
                    out.trim().lines().last().unwrap_or("Poussé").to_string()
                };
                results.push(RemotePushOutcome {
                    remote: rem.name.clone(),
                    ok: true,
                    summary,
                });
            }
            Err(err) => {
                results.push(RemotePushOutcome {
                    remote: rem.name.clone(),
                    ok: false,
                    summary: err,
                });
            }
        }
    }

    Ok(MultiPushResult { branch, results })
}

pub fn git_fetch_all(
    repo_path: &str,
    server: &GitNookConfig,
    github: &GitHubConfig,
) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let raw = run_git(repo_path, &["remote", "-v"]).unwrap_or_default();
    let remotes = parse_remotes_output(&raw);
    if remotes.is_empty() {
        return Ok("Aucun remote".to_string());
    }
    let mut errors = Vec::new();
    for (name, url) in &remotes {
        let mut args = git_auth_args_for_remote(url, server, github);
        args.push("fetch".to_string());
        args.push("--prune".to_string());
        args.push(name.clone());
        if let Err(e) = run_git_owned_combined(repo_path, &args) {
            errors.push(format!("{name}: {e}"));
        }
    }
    if errors.is_empty() {
        Ok(format!("{} remote(s) synchronisé(s)", remotes.len()))
    } else {
        Err(errors.join(" | "))
    }
}

pub fn git_pull(
    repo_path: &str,
    remote: Option<&str>,
    server: &GitNookConfig,
    github: &GitHubConfig,
) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();
    let raw = run_git(repo_path, &["remote", "-v"]).unwrap_or_default();
    let remotes = parse_remotes_output(&raw);

    let chosen = remote
        .and_then(|r| remotes.iter().find(|(n, _)| n == r))
        .or_else(|| remotes.first());

    let mut args = if let Some((_, url)) = chosen {
        git_auth_args_for_remote(url, server, github)
    } else {
        Vec::new()
    };
    args.push("pull".to_string());
    args.push("--ff-only".to_string());
    if let Some((name, _)) = chosen {
        args.push(name.clone());
        args.push(branch);
    }

    let out = run_git_owned_combined(repo_path, &args)?;
    Ok(if out.trim().is_empty() {
        "Dépôt à jour".to_string()
    } else {
        out.trim().to_string()
    })
}

const NEED_IDENTITY: &str = "Configure ton identité Git (nom et e-mail) avant le premier commit, ou désactive le commit initial.";
fn identity_options(repo: Option<&str>) -> Result<Vec<String>, String> {
    let mut args = Vec::new();
    let mut fallback = None;
    for key in ["user.name", "user.email"] {
        let mut cmd = nooki_core::git_runtime::command();
        if let Some(path) = repo {
            cmd.args(["-C", path, "config", "--get", key]);
        } else {
            cmd.args(["config", "--global", "--get", key]);
        }
        let result = cmd
            .output()
            .map_err(|e| format!("Échec lancement git: {e}"))?;
        if result.status.success() && !String::from_utf8_lossy(&result.stdout).trim().is_empty() {
            continue;
        }
        let cfg = fallback
            .get_or_insert_with(|| nooki_core::config::load_nooki_config().unwrap_or_default());
        let value = if key == "user.name" {
            &cfg.commit_name
        } else {
            &cfg.commit_email
        };
        if value.trim().is_empty() {
            return Err(NEED_IDENTITY.into());
        }
        args.extend(["-c".into(), format!("{key}={value}")]);
    }
    Ok(args)
}

fn commit(repo: &str, args: &[&str], options: &[String]) -> Result<String, String> {
    let mut combined: Vec<_> = options.iter().map(String::as_str).collect();
    combined.extend_from_slice(args);
    run_git(repo, &combined)
}

pub fn execute_commit_plan(
    repo_path: &str,
    plan: &[PlannedCommit],
    policy: CommitPolicy<'_>,
) -> Result<Vec<ExecutedCommit>, String> {
    validate_git_repo(repo_path)?;
    if plan.is_empty() {
        return Err("Le plan de commit est vide".to_string());
    }

    if let CommitPolicy::DocScopedOnly { allowed_doc_paths } = policy {
        let allowed: HashSet<&str> = allowed_doc_paths.iter().map(String::as_str).collect();
        for item in plan {
            for f in &item.files {
                if !allowed.contains(f.as_str()) {
                    return Err(format!(
                        "Politique Doc-Scoped (ADR-001) : fichier hors documentation refusé ({f})"
                    ));
                }
            }
        }
    }

    let options = identity_options(Some(repo_path))?;
    if matches!(policy, CommitPolicy::FullProject | CommitPolicy::VaultSync)
        && run_git(repo_path, &["rev-parse", "--verify", "HEAD"]).is_ok()
    {
        let _ = run_git(repo_path, &["reset"]);
    }

    let mut executed = Vec::new();
    for item in plan {
        if item.files.is_empty() {
            continue;
        }
        let msg = item.message.trim();
        if msg.is_empty() {
            continue;
        }

        match policy {
            CommitPolicy::DocScopedOnly { .. } => {
                // ADR-001: commit strictly only the targeted doc files without ever disturbing staged code.
                for chunk in item.files.chunks(150) {
                    let mut add_args: Vec<&str> = vec!["add", "--"];
                    for f in chunk {
                        add_args.push(f.as_str());
                    }
                    run_git(repo_path, &add_args)?;
                }
                let mut commit_args: Vec<&str> = vec!["commit", "--only", "-m", msg, "--"];
                for f in &item.files {
                    commit_args.push(f.as_str());
                }
                commit(repo_path, &commit_args, &options)?;
            }
            CommitPolicy::FullProject | CommitPolicy::VaultSync => {
                for chunk in item.files.chunks(150) {
                    let mut add_args: Vec<&str> = vec!["add", "-A", "--"];
                    for f in chunk {
                        add_args.push(f.as_str());
                    }
                    run_git(repo_path, &add_args)?;
                }

                let diff_cached = nooki_core::git_runtime::command()
                    .arg("-C")
                    .arg(repo_path)
                    .args(["diff", "--cached", "--quiet"])
                    .env("PATH", enriched_path())
                    .status()
                    .map_err(|e| format!("Échec vérification index git: {e}"))?;
                if diff_cached.success() {
                    continue;
                }

                commit(repo_path, &["commit", "-m", msg], &options)?;
            }
        }

        let hash = run_git(repo_path, &["rev-parse", "--short", "HEAD"])
            .unwrap_or_else(|_| "HEAD".to_string())
            .trim()
            .to_string();

        executed.push(ExecutedCommit {
            hash,
            message: msg.to_string(),
            files: item.files.clone(),
        });
    }

    if executed.is_empty() {
        return Err("Aucun commit créé (aucun changement validé)".to_string());
    }
    Ok(executed)
}

pub fn inspect_directory(path: &str) -> PathInspection {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return PathInspection {
            exists: false,
            is_dir: false,
            is_git_repo: false,
            is_empty: true,
        };
    }
    let p = Path::new(trimmed);
    if !p.exists() {
        return PathInspection {
            exists: false,
            is_dir: false,
            is_git_repo: false,
            is_empty: true,
        };
    }
    let is_dir = p.is_dir();
    if !is_dir {
        return PathInspection {
            exists: true,
            is_dir: false,
            is_git_repo: false,
            is_empty: false,
        };
    }
    let is_git_repo = p.join(".git").exists();
    let is_empty = fs::read_dir(p)
        .map(|mut rd| rd.next().is_none())
        .unwrap_or(false);
    PathInspection {
        exists: true,
        is_dir: true,
        is_git_repo,
        is_empty,
    }
}

fn validate_single_segment_name(name: &str, label: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains('\0')
    {
        return Err(format!("{label} invalide"));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn validate_branch_name(branch: &str) -> Result<String, String> {
    let trimmed = branch.trim();
    if trimmed.is_empty() {
        return Ok("main".to_string());
    }
    if trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.contains('~')
        || trimmed.contains('^')
        || trimmed.contains(':')
        || trimmed.contains('\\')
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Nom de branche invalide".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn init_git_repo(
    parent_dir: &str,
    folder_name: Option<&str>,
    default_branch: &str,
    create_readme: bool,
    initial_commit: bool,
) -> Result<String, String> {
    let parent_trimmed = parent_dir.trim();
    if parent_trimmed.is_empty() {
        return Err("Choisis un dossier de destination".to_string());
    }
    let parent = Path::new(parent_trimmed);
    if !parent.exists() || !parent.is_dir() {
        return Err(format!("Dossier introuvable : {parent_trimmed}"));
    }

    let target_buf = if let Some(sub) = folder_name.map(str::trim).filter(|s| !s.is_empty()) {
        let safe_sub = validate_single_segment_name(sub, "Nom de sous-dossier")?;
        parent.join(safe_sub)
    } else {
        parent.to_path_buf()
    };

    if target_buf.join(".git").exists() {
        return Err("Ce dossier est déjà un dépôt Git (.git présent)".to_string());
    }

    let options = if initial_commit {
        identity_options(None)?
    } else {
        Vec::new()
    };
    if !target_buf.exists() {
        fs::create_dir_all(&target_buf)
            .map_err(|e| format!("Création du dossier impossible : {e}"))?;
    } else if !target_buf.is_dir() {
        return Err("Le chemin cible existe déjà et n'est pas un dossier".to_string());
    }

    let branch = validate_branch_name(default_branch)?;
    let target_str = target_buf.to_string_lossy().to_string();

    if run_git(&target_str, &["init", "-b", &branch]).is_err() {
        run_git(&target_str, &["init"])?;
        let _ = run_git(
            &target_str,
            &["symbolic-ref", "HEAD", &format!("refs/heads/{branch}")],
        );
    }

    if create_readme {
        let readme_path = target_buf.join("README.md");
        if !readme_path.exists() {
            let repo_title = target_buf
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "Projet".to_string());
            fs::write(&readme_path, format!("# {repo_title}\n"))
                .map_err(|e| format!("Création du README.md impossible : {e}"))?;
        }
    }

    if initial_commit {
        run_git(&target_str, &["add", "-A"])?;
        commit(
            &target_str,
            &["commit", "--allow-empty", "-m", "Initial commit"],
            &options,
        )
        .map_err(|e| format!("Dépôt créé. Ouvre le dossier pour reprendre le commit. {e}"))?;
    }

    Ok(target_str)
}

pub fn clone_repo(
    url: &str,
    parent_dir: &str,
    folder_name: &str,
    server: &GitNookConfig,
    github: &GitHubConfig,
    resolved_gh_token: Option<&str>,
) -> Result<String, String> {
    let clean_url = url.trim();
    validate_remote_url(clean_url)?;

    let parent_trimmed = parent_dir.trim();
    if parent_trimmed.is_empty() {
        return Err("Choisis un dossier de destination".to_string());
    }
    let parent = Path::new(parent_trimmed);
    if !parent.exists() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Création du dossier parent impossible : {e}"))?;
    } else if !parent.is_dir() {
        return Err("Le dossier de destination n'est pas valide".to_string());
    }

    let safe_folder = validate_single_segment_name(folder_name, "Nom du dossier cible")?;
    let target = parent.join(&safe_folder);
    let target_str = target.to_string_lossy().to_string();

    if target.exists() {
        if target.join(".git").exists() {
            return Err(format!(
                "Un dépôt Git existe déjà dans {target_str}. Tu peux l'ajouter directement."
            ));
        }
        let is_empty = fs::read_dir(&target)
            .map(|mut rd| rd.next().is_none())
            .unwrap_or(false);
        if !is_empty {
            return Err(format!(
                "Le dossier {target_str} existe déjà et n'est pas vide."
            ));
        }
    }

    let mut auth_args = git_auth_args_for_remote(clean_url, server, github);
    if auth_args.is_empty() {
        if let Some(tok) = resolved_gh_token.map(str::trim).filter(|t| !t.is_empty()) {
            if let Some(origin) = parse_http_origin(clean_url) {
                if origin == ("https".to_string(), "github.com".to_string()) {
                    let cred = base64::engine::general_purpose::STANDARD
                        .encode(format!("x-access-token:{tok}"));
                    auth_args = vec![
                        "-c".to_string(),
                        format!("http.https://github.com/.extraHeader=Authorization: Basic {cred}"),
                    ];
                }
            }
        }
    }

    // Only the account explicitly selected in Nooki may authenticate a new HTTPS clone.
    let mut args = auth_args;
    if args.is_empty() && parse_http_origin(clean_url).is_some() {
        args.extend(["-c".into(), "credential.helper=".into()]);
    }
    args.push("clone".to_string());
    args.push("--".to_string());
    args.push(clean_url.to_string());
    args.push(target_str.clone());

    let mut command = nooki_core::git_runtime::command();
    command.arg("-c").arg("protocol.ext.allow=never");
    let output = network_args(&mut command, &args)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("Échec lancement git clone: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if msg.is_empty() {
            "Échec du clonage du dépôt".to_string()
        } else {
            redact_secrets(&msg)
        });
    }

    Ok(target_str)
}

pub fn get_project_conflicts(repo_path: &str) -> Result<Vec<ProjectConflictFile>, String> {
    validate_git_repo(repo_path)?;
    let paths = list_conflicted_files(repo_path);
    let mut out = Vec::with_capacity(paths.len());
    for path in paths {
        let ours = run_git(repo_path, &["show", &format!(":2:{path}")])
            .unwrap_or_else(|_| "(Fichier absent dans notre version)".to_string());
        let theirs = run_git(repo_path, &["show", &format!(":3:{path}")])
            .unwrap_or_else(|_| "(Fichier absent dans la version entrante)".to_string());
        out.push(ProjectConflictFile { path, ours, theirs });
    }
    Ok(out)
}

pub fn resolve_project_conflict(
    repo_path: &str,
    file_path: &str,
    choice: ProjectConflictChoice,
) -> Result<(), String> {
    validate_git_repo(repo_path)?;
    let root = Path::new(repo_path);
    let abs = resolve_safe_path(root, file_path)?;

    match choice {
        ProjectConflictChoice::Ours => {
            if let Ok(content) = run_git(repo_path, &["show", &format!(":2:{file_path}")]) {
                fs::write(&abs, content)
                    .map_err(|e| format!("Écriture impossible pour {file_path}: {e}"))?;
                run_git(repo_path, &["add", "--", file_path])?;
            } else {
                let _ = run_git(repo_path, &["rm", "-f", "--", file_path]);
            }
        }
        ProjectConflictChoice::Theirs => {
            if let Ok(content) = run_git(repo_path, &["show", &format!(":3:{file_path}")]) {
                fs::write(&abs, content)
                    .map_err(|e| format!("Écriture impossible pour {file_path}: {e}"))?;
                run_git(repo_path, &["add", "--", file_path])?;
            } else {
                let _ = run_git(repo_path, &["rm", "-f", "--", file_path]);
            }
        }
        ProjectConflictChoice::Both => {
            let ours =
                run_git(repo_path, &["show", &format!(":2:{file_path}")]).unwrap_or_default();
            let theirs =
                run_git(repo_path, &["show", &format!(":3:{file_path}")]).unwrap_or_default();
            let combined = if ours.ends_with('\n') || ours.is_empty() {
                format!("{ours}{theirs}")
            } else {
                format!("{ours}\n{theirs}")
            };
            fs::write(&abs, combined)
                .map_err(|e| format!("Écriture impossible pour {file_path}: {e}"))?;
            run_git(repo_path, &["add", "--", file_path])?;
        }
    }
    Ok(())
}

pub(crate) fn cleanup_rebase_msgs(repo_path: &str) {
    if let Ok(git_dir) = git_dir_path(repo_path) {
        let _ = fs::remove_dir_all(git_dir.join("nooki-rebase-msgs"));
    }
}

pub fn continue_git_operation(repo_path: &str) -> Result<GitOpOutcome, String> {
    validate_git_repo(repo_path)?;
    let state = detect_operation_state(repo_path);
    let args: &[&str] = match state {
        RepoOperationState::Rebase => &["rebase", "--continue"],
        RepoOperationState::CherryPick => &["cherry-pick", "--continue"],
        RepoOperationState::Revert => &["revert", "--continue"],
        RepoOperationState::Merge => &["merge", "--continue"],
        RepoOperationState::Bisect => {
            return Err("Un bisect est en cours : utilise Bon, Mauvais ou Arrêter".to_string())
        }
        RepoOperationState::None => {
            return Err("Aucune opération Git en pause à continuer".to_string())
        }
    };

    let output = nooki_core::git_runtime::command()
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(args)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .output()
        .map_err(|e| format!("Échec lancement git: {e}"))?;

    if output.status.success() {
        cleanup_rebase_msgs(repo_path);
        return Ok(GitOpOutcome {
            status: "ok".to_string(),
            message: "Opération terminée avec succès".to_string(),
            conflicts: Vec::new(),
        });
    }

    let conflicts = list_conflicted_files(repo_path);
    if !conflicts.is_empty() {
        return Ok(GitOpOutcome {
            status: "conflict".to_string(),
            message: format!("{} conflit(s) restant(s) à résoudre", conflicts.len()),
            conflicts,
        });
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let msg = if !stderr.is_empty() { stderr } else { stdout };
    Err(if msg.is_empty() {
        "Impossible de continuer l'opération Git".to_string()
    } else {
        redact_secrets(&msg)
    })
}

pub fn abort_git_operation(repo_path: &str) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let state = detect_operation_state(repo_path);
    match state {
        RepoOperationState::Rebase => {
            run_git(repo_path, &["rebase", "--abort"])?;
            cleanup_rebase_msgs(repo_path);
            Ok("Réorganisation annulée".to_string())
        }
        RepoOperationState::CherryPick => {
            run_git(repo_path, &["cherry-pick", "--abort"])?;
            Ok("Cherry-pick annulé".to_string())
        }
        RepoOperationState::Revert => {
            run_git(repo_path, &["revert", "--abort"])?;
            Ok("Revert annulé".to_string())
        }
        RepoOperationState::Merge => {
            run_git(repo_path, &["merge", "--abort"])?;
            Ok("Merge annulé".to_string())
        }
        RepoOperationState::Bisect => {
            run_git(repo_path, &["bisect", "reset"])?;
            Ok("Bisect arrêté".to_string())
        }
        RepoOperationState::None => Err("Aucune opération Git en cours à annuler".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn enforces_doc_scoped_commit_policy_without_touching_staged_code() {
        let dir = tempdir().unwrap();
        let repo = dir.path().to_string_lossy().to_string();
        init_git_repo(&repo, None, "main", true, false).unwrap();
        run_git(&repo, &["config", "user.name", "Nooki Test"]).unwrap();
        run_git(&repo, &["config", "user.email", "test@nooki.local"]).unwrap();
        run_git(&repo, &["add", "-A"]).unwrap();
        run_git(&repo, &["commit", "-m", "initial"]).unwrap();

        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        fs::write(dir.path().join("docs/guide.md"), "# Guide\n").unwrap();

        // Stage code in index intentionally
        run_git(&repo, &["add", "src/main.rs"]).unwrap();

        let allowed = vec!["docs/guide.md".to_string()];

        // Trying to include src/main.rs under DocScopedOnly must fail
        let bad = execute_commit_plan(
            &repo,
            &[PlannedCommit {
                message: "docs: bad".to_string(),
                files: vec!["src/main.rs".to_string()],
            }],
            CommitPolicy::DocScopedOnly {
                allowed_doc_paths: &allowed,
            },
        );
        assert!(bad.is_err());

        // Committing docs/guide.md under DocScopedOnly must succeed and leave src/main.rs untouched!
        let ok = execute_commit_plan(
            &repo,
            &[PlannedCommit {
                message: "docs: add guide".to_string(),
                files: vec!["docs/guide.md".to_string()],
            }],
            CommitPolicy::DocScopedOnly {
                allowed_doc_paths: &allowed,
            },
        )
        .unwrap();
        assert_eq!(ok.len(), 1);

        let committed_files =
            run_git(&repo, &["show", "--name-only", "--pretty=format:", "HEAD"]).unwrap();
        assert!(committed_files.contains("docs/guide.md"));
        assert!(!committed_files.contains("src/main.rs"));
    }
}
