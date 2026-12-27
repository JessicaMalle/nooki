use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use chrono::Local;
use nooki_core::fsutil::resolve_safe_path;
use nooki_core::models::{GitHubConfig, GitNookConfig};
use serde::{Deserialize, Serialize};

use crate::auth::{enriched_path, git_auth_args_for_remote, redact_secrets, validate_remote_url};
use crate::ops::{parse_remotes_output, run_git, run_git_owned_combined};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultGitStatusFile {
    pub path: String,
    pub status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultGitStatusInfo {
    pub branch: String,
    pub has_remote: bool,
    pub remote_url: Option<String>,
    pub ahead: usize,
    pub behind: usize,
    pub files: Vec<VaultGitStatusFile>,
    pub suggested_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultConflictFile {
    pub path: String,
    pub local_content: String,
    pub remote_content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VaultConflictChoice {
    KeepLocal,
    KeepRemote,
    KeepBoth,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultConflictResolution {
    pub path: String,
    pub choice: VaultConflictChoice,
    pub local_content: String,
    pub remote_content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultSyncResult {
    pub status: String,
    pub committed: bool,
    pub pushed: bool,
    pub conflicts: Vec<VaultConflictFile>,
    pub message: String,
}

#[derive(Debug, Clone, Default)]
pub struct VaultRepoSummary {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub last_commit_message: Option<String>,
    pub last_commit_timestamp: Option<i64>,
    pub dirty_count: usize,
    pub ahead: usize,
    pub behind: usize,
    pub has_remote: bool,
    pub remote_url: Option<String>,
}

pub fn parse_remote_slug(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches('/').trim_end_matches(".git");
    if trimmed.is_empty() {
        return None;
    }
    let path_part = if let Some((_, rest)) = trimmed.split_once("://") {
        rest.split_once('/').map(|(_, p)| p).unwrap_or(rest)
    } else if let Some((_, rest)) = trimmed.split_once(':') {
        rest
    } else {
        trimmed
    };
    let clean = path_part.trim_start_matches('/').to_string();
    if clean.is_empty() {
        None
    } else {
        Some(clean)
    }
}

fn ensure_git_identity(repo_path: &Path) {
    let rp = repo_path.to_string_lossy();
    let has_name = run_git(&rp, &["config", "user.name"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    let has_email = run_git(&rp, &["config", "user.email"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !has_name {
        let _ = run_git(&rp, &["config", "user.name", "Nooki"]);
    }
    if !has_email {
        let _ = run_git(&rp, &["config", "user.email", "nooki@local"]);
    }
}

pub fn init_vault_repo(repo_path: &Path, remote_url: Option<&str>) -> Result<(), String> {
    fs::create_dir_all(repo_path)
        .map_err(|e| format!("Impossible de créer le dossier du grimoire : {e}"))?;
    let rp = repo_path.to_string_lossy().to_string();
    if !repo_path.join(".git").exists() && run_git(&rp, &["init", "-b", "main"]).is_err() {
        run_git(&rp, &["init"])?;
    }
    ensure_git_identity(repo_path);

    let gitignore = repo_path.join(".gitignore");
    if !gitignore.exists() {
        let _ = fs::write(&gitignore, ".DS_Store\n*.tmp\n");
    }

    if let Some(url) = remote_url.map(str::trim).filter(|u| !u.is_empty()) {
        validate_remote_url(url)?;
        if run_git(&rp, &["remote", "add", "--", "origin", url]).is_err() {
            run_git(&rp, &["remote", "set-url", "--", "origin", url])?;
        }
    }
    Ok(())
}

pub fn get_vault_repo_summary(repo_path: &Path) -> VaultRepoSummary {
    if !repo_path.join(".git").exists() {
        return VaultRepoSummary::default();
    }
    let rp = repo_path.to_string_lossy();
    let branch = run_git(&rp, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let (last_commit_message, last_commit_timestamp) =
        match run_git(&rp, &["log", "-1", "--format=%s%x1f%ct"]) {
            Ok(out) => {
                let mut parts = out.trim().split('\x1f');
                let msg = parts.next().map(String::from).filter(|s| !s.is_empty());
                let ts = parts.next().and_then(|t| t.parse::<i64>().ok());
                (msg, ts)
            }
            Err(_) => (None, None),
        };

    let dirty_count = run_git(&rp, &["status", "--porcelain=v1"])
        .map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);

    let remotes = run_git(&rp, &["remote", "-v"])
        .map(|s| parse_remotes_output(&s))
        .unwrap_or_default();
    let remote_url = remotes.first().map(|(_, u)| u.clone());
    let has_remote = remote_url.is_some();

    let (ahead, behind) =
        match run_git(&rp, &["rev-list", "--left-right", "--count", "@{u}...HEAD"]) {
            Ok(s) => {
                let parts: Vec<&str> = s.split_whitespace().collect();
                (
                    parts.get(1).and_then(|v| v.parse().ok()).unwrap_or(0),
                    parts.first().and_then(|v| v.parse().ok()).unwrap_or(0),
                )
            }
            Err(_) => (0, 0),
        };

    VaultRepoSummary {
        is_git_repo: true,
        branch,
        last_commit_message,
        last_commit_timestamp,
        dirty_count,
        ahead,
        behind,
        has_remote,
        remote_url,
    }
}

pub fn get_vault_git_status(repo_path: &Path) -> Result<VaultGitStatusInfo, String> {
    if !repo_path.join(".git").exists() {
        return Err("Ce grimoire n'est pas initialisé avec Git".to_string());
    }
    let rp = repo_path.to_string_lossy();
    let summary = get_vault_repo_summary(repo_path);
    let raw = run_git(&rp, &["status", "--porcelain=v1", "-uall"])?;

    let mut files = Vec::new();
    for line in raw.lines() {
        if line.len() < 4 {
            continue;
        }
        let code = line[..2].trim();
        let path = line[3..].trim().trim_matches('"').to_string();
        let status = match code {
            "??" | "A" | "AM" => "added",
            "D" => "deleted",
            "R" => "renamed",
            _ => "modified",
        };
        files.push(VaultGitStatusFile {
            path,
            status: status.to_string(),
        });
    }

    let suggested_message = if files.is_empty() {
        "notes: sync".to_string()
    } else if files.len() == 1 {
        let name = Path::new(&files[0].path)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&files[0].path);
        format!("notes: update {name}")
    } else {
        format!("notes: update {} files", files.len())
    };

    Ok(VaultGitStatusInfo {
        branch: summary.branch.unwrap_or_else(|| "main".to_string()),
        has_remote: summary.has_remote,
        remote_url: summary.remote_url,
        ahead: summary.ahead,
        behind: summary.behind,
        files,
        suggested_message,
    })
}

fn read_stage_content(repo_path: &Path, stage: u8, rel_path: &str) -> String {
    let rp = repo_path.to_string_lossy();
    run_git(&rp, &["show", &format!(":{stage}:{rel_path}")]).unwrap_or_default()
}

fn abort_rebase_safely(repo_path: &Path) {
    let rp = repo_path.to_string_lossy();
    let _ = run_git(&rp, &["rebase", "--abort"]);
}

pub fn commit_and_sync_vault(
    repo_path: &Path,
    message: Option<String>,
    push: bool,
    server: &GitNookConfig,
    github: &GitHubConfig,
) -> Result<VaultSyncResult, String> {
    if !repo_path.join(".git").exists() {
        return Err("Ce dossier n'est pas un dépôt Git".to_string());
    }
    ensure_git_identity(repo_path);
    let rp = repo_path.to_string_lossy().to_string();
    let status_info = get_vault_git_status(repo_path)?;
    let mut committed = false;

    if !status_info.files.is_empty() {
        run_git(&rp, &["add", "-A"])?;
        let commit_msg = message
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or(status_info.suggested_message);

        let diff_cached = Command::new("git")
            .arg("-C")
            .arg(&rp)
            .args(["diff", "--cached", "--quiet"])
            .env("PATH", enriched_path())
            .status()
            .map_err(|e| format!("Échec vérification index git: {e}"))?;
        if !diff_cached.success() {
            run_git(&rp, &["commit", "-m", &commit_msg])?;
            committed = true;
        }
    }

    if !push {
        return Ok(VaultSyncResult {
            status: "committed".to_string(),
            committed,
            pushed: false,
            conflicts: Vec::new(),
            message: if committed {
                "Snapshot enregistré localement".to_string()
            } else {
                "Aucune modification à enregistrer".to_string()
            },
        });
    }

    let Some(remote_url) = status_info.remote_url.clone() else {
        return Ok(VaultSyncResult {
            status: "no_remote".to_string(),
            committed,
            pushed: false,
            conflicts: Vec::new(),
            message: if committed {
                "Snapshot local enregistré (aucun dépôt distant configuré)".to_string()
            } else {
                "Aucun dépôt distant configuré".to_string()
            },
        });
    };

    let branch = status_info.branch;
    let auth_args = git_auth_args_for_remote(&remote_url, server, github);

    let mut fetch_args = auth_args.clone();
    fetch_args.extend(["fetch".to_string(), "origin".to_string()]);
    run_git_owned_combined(&rp, &fetch_args)
        .map_err(|e| format!("Impossible de joindre le dépôt distant : {e}"))?;

    let remote_ref = format!("refs/remotes/origin/{branch}");
    let remote_exists = run_git(&rp, &["show-ref", "--verify", "--quiet", &remote_ref]).is_ok();

    if !remote_exists {
        let mut push_args = auth_args;
        push_args.extend([
            "push".to_string(),
            "-u".to_string(),
            "origin".to_string(),
            "HEAD".to_string(),
        ]);
        run_git_owned_combined(&rp, &push_args)?;
        return Ok(VaultSyncResult {
            status: "synced".to_string(),
            committed,
            pushed: true,
            conflicts: Vec::new(),
            message: "Branche publiée et synchronisée".to_string(),
        });
    }

    let mut pull_args = auth_args.clone();
    pull_args.extend([
        "pull".to_string(),
        "--rebase".to_string(),
        "--autostash".to_string(),
        "origin".to_string(),
        branch.clone(),
    ]);

    if let Err(err) = run_git_owned_combined(&rp, &pull_args) {
        let unmerged =
            run_git(&rp, &["diff", "--name-only", "--diff-filter=U"]).unwrap_or_default();
        let conflicted_paths: Vec<String> = unmerged
            .lines()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();

        if !conflicted_paths.is_empty() {
            let mut conflicts = Vec::with_capacity(conflicted_paths.len());
            for rel_path in conflicted_paths {
                let remote_content = read_stage_content(repo_path, 2, &rel_path);
                let local_content = read_stage_content(repo_path, 3, &rel_path);
                conflicts.push(VaultConflictFile {
                    path: rel_path,
                    local_content,
                    remote_content,
                });
            }
            abort_rebase_safely(repo_path);
            return Ok(VaultSyncResult {
                status: "conflicts".to_string(),
                committed,
                pushed: false,
                conflicts,
                message: "Des modifications concurrentes nécessitent votre choix".to_string(),
            });
        }

        abort_rebase_safely(repo_path);
        return Err(format!(
            "Échec de synchronisation : {}",
            redact_secrets(&err)
        ));
    }

    let mut push_args = auth_args;
    push_args.extend(["push".to_string(), "origin".to_string(), "HEAD".to_string()]);
    run_git_owned_combined(&rp, &push_args)?;

    Ok(VaultSyncResult {
        status: "synced".to_string(),
        committed,
        pushed: true,
        conflicts: Vec::new(),
        message: "Synchronisé avec le dépôt distant".to_string(),
    })
}

fn uniquify_conflict_path(repo_path: &Path, rel_path: &str, date_str: &str) -> PathBuf {
    let orig = Path::new(rel_path);
    let parent = orig.parent().unwrap_or_else(|| Path::new(""));
    let stem = orig.file_stem().and_then(|s| s.to_str()).unwrap_or("note");
    let ext = orig.extension().and_then(|s| s.to_str()).unwrap_or("md");

    let candidate = repo_path
        .join(parent)
        .join(format!("{stem} (conflit {date_str}).{ext}"));
    if !candidate.exists() {
        return candidate;
    }
    for idx in 2..=99 {
        let numbered = repo_path
            .join(parent)
            .join(format!("{stem} (conflit {date_str} #{idx}).{ext}"));
        if !numbered.exists() {
            return numbered;
        }
    }
    repo_path
        .join(parent)
        .join(format!("{stem} (conflit {date_str}-copie).{ext}"))
}

pub fn resolve_vault_conflicts(
    repo_path: &Path,
    resolutions: Vec<VaultConflictResolution>,
    server: &GitNookConfig,
    github: &GitHubConfig,
) -> Result<VaultSyncResult, String> {
    ensure_git_identity(repo_path);
    let rp = repo_path.to_string_lossy().to_string();
    let status = get_vault_git_status(repo_path)?;
    let branch = status.branch;
    let remote_url = status.remote_url.unwrap_or_default();
    let auth_args = git_auth_args_for_remote(&remote_url, server, github);

    let mut fetch_args = auth_args.clone();
    fetch_args.extend(["fetch".to_string(), "origin".to_string()]);
    run_git_owned_combined(&rp, &fetch_args)?;

    run_git(&rp, &["reset", "--hard", &format!("origin/{branch}")])?;

    let date_str = Local::now().format("%Y-%m-%d").to_string();
    for res in resolutions {
        let abs = resolve_safe_path(repo_path, &res.path)?;
        if let Some(parent) = abs.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Erreur création dossier : {e}"))?;
        }
        match res.choice {
            VaultConflictChoice::KeepLocal => {
                fs::write(&abs, &res.local_content)
                    .map_err(|e| format!("Écriture version locale impossible : {e}"))?;
            }
            VaultConflictChoice::KeepRemote => {
                fs::write(&abs, &res.remote_content)
                    .map_err(|e| format!("Écriture version distante impossible : {e}"))?;
            }
            VaultConflictChoice::KeepBoth => {
                fs::write(&abs, &res.remote_content)
                    .map_err(|e| format!("Écriture version distante impossible : {e}"))?;
                let copy_path = uniquify_conflict_path(repo_path, &res.path, &date_str);
                fs::write(&copy_path, &res.local_content)
                    .map_err(|e| format!("Écriture copie conflit impossible : {e}"))?;
            }
        }
    }

    run_git(&rp, &["add", "-A"])?;
    let _ = run_git(&rp, &["commit", "-m", "notes: resolve sync conflicts"]);

    let mut push_args = auth_args;
    push_args.extend(["push".to_string(), "origin".to_string(), "HEAD".to_string()]);
    run_git_owned_combined(&rp, &push_args)?;

    Ok(VaultSyncResult {
        status: "synced".to_string(),
        committed: true,
        pushed: true,
        conflicts: Vec::new(),
        message: "Conflits résolus et synchronisés".to_string(),
    })
}
