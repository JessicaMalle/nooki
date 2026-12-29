use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, UNIX_EPOCH};

use base64::Engine;
use regex::Regex;

use crate::docs::{
    effective_docs_dir, effective_root_files, is_doc_path, load_manifest, resolve_safe_path,
};
use crate::fsutil::write_atomic;
use crate::models::{
    ConflictChoice, DocNookManifest, GitCommitItem, GitConflictFile, GitDocFileChange,
    GitDocStatus, GitNookConfig, RemoteStatus, SyncResult,
};

#[derive(Debug, Clone, Default)]
pub struct QuickGitSummary {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub doc_dirty_count: usize,
    pub code_dirty_count: usize,
    pub code_commits_since_doc: usize,
    pub recent_code_files: Vec<String>,
    pub ahead: usize,
    pub behind: usize,
    pub has_remote: bool,
    pub remotes: Vec<String>,
    pub last_commit_message: Option<String>,
    pub last_commit_timestamp: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct HeadHistoryKey {
    repo_root: PathBuf,
    head_oid: String,
    manifest_mtime_ns: u128,
}

#[derive(Debug, Clone)]
struct CachedHeadHistory {
    remotes_full: Vec<(String, String)>,
    code_commits_since_doc: usize,
    committed_code_files: Vec<String>,
    last_commit_message: Option<String>,
    last_commit_timestamp: Option<i64>,
}

fn head_history_cache() -> &'static Mutex<HashMap<HeadHistoryKey, CachedHeadHistory>> {
    static CACHE: OnceLock<Mutex<HashMap<HeadHistoryKey, CachedHeadHistory>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn invalidate_git_cache(repo_path: &Path) {
    if let Ok(mut guard) = head_history_cache().lock() {
        guard.retain(|k, _| k.repo_root != repo_path);
    }
}

fn manifest_mtime_ns(repo_path: &Path) -> u128 {
    fs::metadata(repo_path.join("docs").join("docnook.json"))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

pub fn enriched_path() -> String {
    let base = std::env::var("PATH").unwrap_or_default();
    let extras = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
    let mut parts: Vec<PathBuf> = std::env::split_paths(&base)
        .filter(|path| !path.as_os_str().is_empty())
        .collect();
    for extra in extras {
        let path = PathBuf::from(extra);
        if !parts.contains(&path) {
            parts.push(path);
        }
    }
    std::env::join_paths(parts)
        .map(|path| path.to_string_lossy().to_string())
        .unwrap_or(base)
}

fn git_cmd(repo_path: &Path) -> Command {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "protocol.ext.allow=never"])
        .current_dir(repo_path)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never");
    cmd
}

fn git_raw_cmd() -> Command {
    let mut cmd = Command::new("git");
    cmd.args(["-c", "protocol.ext.allow=never"])
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never");
    cmd
}

const GIT_TIMEOUT: Duration = Duration::from_secs(120);

fn output_with_timeout(
    mut command: Command,
    label: &str,
    timeout: Duration,
) -> Result<Output, String> {
    command.stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|e| format!("Impossible de lancer {label}: {e}"))?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| format!("Flux stdout indisponible pour {label}"))?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| format!("Flux stderr indisponible pour {label}"))?;
    let stdout_reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stdout.read_to_end(&mut bytes).map(|_| bytes)
    });
    let stderr_reader = thread::spawn(move || {
        let mut bytes = Vec::new();
        stderr.read_to_end(&mut bytes).map(|_| bytes)
    });

    let started = Instant::now();
    let status = loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|e| format!("Impossible d'attendre {label}: {e}"))?
        {
            break status;
        }
        if started.elapsed() >= timeout {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Délai dépassé pour {label}"));
        }
        thread::sleep(Duration::from_millis(50));
    };
    let _ = child.wait();
    let stdout = stdout_reader
        .join()
        .map_err(|_| format!("Lecture stdout interrompue pour {label}"))?
        .map_err(|e| format!("Lecture stdout impossible pour {label}: {e}"))?;
    let stderr = stderr_reader
        .join()
        .map_err(|_| format!("Lecture stderr interrompue pour {label}"))?
        .map_err(|e| format!("Lecture stderr impossible pour {label}: {e}"))?;
    Ok(Output {
        status,
        stdout,
        stderr,
    })
}

pub fn redact_secrets(input: &str) -> String {
    let authorization = Regex::new(r"(?i)(Authorization:\s*(?:Basic|Bearer)\s+)\S+").unwrap();
    let with_authorization = authorization.replace_all(input, "${1}[REDACTED]");
    let query_or_header = Regex::new(
        r"(?i)((?:[?&](?:key|api_key|api-key|access_token|token)=|(?:x-goog-api-key|api-key|api_key|token)\s*:\s*))[^\s&]+",
    )
    .unwrap();
    let with_query = query_or_header.replace_all(&with_authorization, "${1}[REDACTED]");
    let userinfo = Regex::new(r"(?i)(https?://)[^/\s@]+:[^/\s@]+@").unwrap();
    let with_userinfo = userinfo.replace_all(&with_query, "${1}[REDACTED]@");
    let token = Regex::new(r"(?i)(gnp_[A-Za-z0-9_\-]+)").unwrap();
    token.replace_all(&with_userinfo, "[REDACTED]").to_string()
}

pub fn validate_git_remote_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty()
        || trimmed.starts_with('-')
        || trimmed.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("URL Git invalide".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("ext::") || lower.starts_with("fd::") {
        return Err("Protocole Git interdit".to_string());
    }
    let is_scheme = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("ssh://");
    let is_scp = trimmed.contains('@') && trimmed.contains(':') && !trimmed.contains("://");
    let is_local = Path::new(trimmed).is_absolute() && Path::new(trimmed).is_dir();
    if !is_scheme && !is_scp && !is_local {
        return Err("URL de dépôt Git non autorisée".to_string());
    }
    Ok(())
}

fn parse_http_origin(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (scheme, rest) = if let Some(r) = lower.strip_prefix("https://") {
        ("https://", r)
    } else {
        let r = lower.strip_prefix("http://")?;
        ("http://", r)
    };
    let authority = rest.split(['/', '?', '#']).next()?.trim_end_matches('/');
    if authority.contains('@') {
        return None;
    }
    let host_port = authority;
    if host_port.is_empty() {
        return None;
    }
    Some(format!("{scheme}{host_port}"))
}

pub fn gitnook_auth_env(remote_url: &str, cfg: &GitNookConfig) -> Vec<(String, String)> {
    let tok = cfg.token.trim();
    if tok.is_empty() {
        return Vec::new();
    }
    let normalized_server_url =
        if cfg.url.trim().starts_with("http://") || cfg.url.trim().starts_with("https://") {
            cfg.url.trim().to_string()
        } else if !cfg.url.trim().is_empty() {
            format!("https://{}", cfg.url.trim())
        } else {
            return Vec::new();
        };
    let Some(server_origin) = parse_http_origin(&normalized_server_url) else {
        return Vec::new();
    };
    let Some(remote_origin) = parse_http_origin(remote_url) else {
        return Vec::new();
    };
    if !remote_origin.starts_with("https://")
        || remote_origin.contains('@')
        || remote_origin != server_origin
    {
        return Vec::new();
    }
    let user = if cfg.username.trim().is_empty() {
        "gitnook"
    } else {
        cfg.username.trim()
    };
    let cred = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{tok}"));
    vec![
        ("GIT_CONFIG_COUNT".to_string(), "2".to_string()),
        ("GIT_CONFIG_KEY_1".into(), "http.followRedirects".into()),
        ("GIT_CONFIG_VALUE_1".into(), "false".into()),
        (
            "GIT_CONFIG_KEY_0".to_string(),
            format!("http.{remote_origin}/.extraHeader"),
        ),
        (
            "GIT_CONFIG_VALUE_0".to_string(),
            format!("Authorization: Basic {cred}"),
        ),
    ]
}

fn run_git_args_with_env(
    repo_path: &Path,
    args: &[String],
    env: &[(String, String)],
) -> Result<String, String> {
    let mut command = git_cmd(repo_path);
    for (key, value) in env {
        command.env(key, value);
    }
    command.args(args);
    let output = output_with_timeout(command, "git", GIT_TIMEOUT)?;

    let stdout = String::from_utf8_lossy(&output.stdout).to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).to_string();
    if output.status.success() {
        Ok(stdout)
    } else {
        let msg = if stderr.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            stderr.trim().to_string()
        };
        Err(redact_secrets(&msg))
    }
}

fn run_git_args(repo_path: &Path, args: &[String]) -> Result<String, String> {
    run_git_args_with_env(repo_path, args, &[])
}

fn run_git(repo_path: &Path, args: &[&str]) -> Result<String, String> {
    let owned: Vec<String> = args.iter().map(|s| (*s).to_string()).collect();
    run_git_args(repo_path, &owned)
}

pub fn is_git_repo(repo_path: &Path) -> bool {
    run_git(repo_path, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s.trim() == "true")
        .unwrap_or(false)
}

fn list_remotes_with_urls(repo_path: &Path) -> Vec<(String, String)> {
    let Ok(out) = run_git(repo_path, &["remote"]) else {
        return Vec::new();
    };
    out.lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|name| {
            let url = run_git(repo_path, &["remote", "get-url", name])
                .unwrap_or_default()
                .trim()
                .to_string();
            (name.to_string(), url)
        })
        .collect()
}

fn ahead_behind_for_remote(repo_path: &Path, branch: &str, remote: &str) -> (usize, usize) {
    let remote_ref = format!("{remote}/{branch}");
    let Ok(out) = run_git(
        repo_path,
        &[
            "rev-list",
            "--left-right",
            "--count",
            &format!("HEAD...{remote_ref}"),
        ],
    ) else {
        return (0, 0);
    };
    let parts: Vec<&str> = out.split_whitespace().collect();
    if parts.len() == 2 {
        let ahead = parts[0].parse::<usize>().unwrap_or(0);
        let behind = parts[1].parse::<usize>().unwrap_or(0);
        (ahead, behind)
    } else {
        (0, 0)
    }
}

fn parse_porcelain_path(record: &str) -> Option<(String, bool, String)> {
    if record.len() < 4 {
        return None;
    }
    let x = record.chars().next()?;
    let y = record.chars().nth(1)?;
    let path = record.get(3..)?.to_string();
    if path.is_empty() {
        return None;
    }
    let status = match (x, y) {
        ('?', '?') => "untracked",
        ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D') => "conflict",
        ('D', _) | (_, 'D') => "deleted",
        ('A', _) => "added",
        ('R', _) => "renamed",
        _ => "modified",
    }
    .to_string();
    let staged = x != ' ' && x != '?';
    Some((path, staged, status))
}

#[derive(Debug, Default)]
struct ParsedStatusV2 {
    head_oid: String,
    branch: Option<String>,
    ahead_behind: Option<(usize, usize)>,
    changed_paths: Vec<String>,
}

fn parse_porcelain_v2_nul(raw: &str) -> ParsedStatusV2 {
    let mut parsed = ParsedStatusV2::default();
    let mut records = raw.split('\0').filter(|r| !r.is_empty());

    while let Some(record) = records.next() {
        if let Some(oid) = record.strip_prefix("# branch.oid ") {
            parsed.head_oid = oid.trim().to_string();
        } else if let Some(head) = record.strip_prefix("# branch.head ") {
            let trimmed = head.trim();
            if !trimmed.is_empty() {
                parsed.branch = Some(if trimmed == "(detached)" {
                    "HEAD".to_string()
                } else {
                    trimmed.to_string()
                });
            }
        } else if let Some(ab) = record.strip_prefix("# branch.ab ") {
            let mut parts = ab.split_whitespace();
            let ahead = parts
                .next()
                .and_then(|s| s.strip_prefix('+'))
                .and_then(|s| s.parse::<usize>().ok());
            let behind = parts
                .next()
                .and_then(|s| s.strip_prefix('-'))
                .and_then(|s| s.parse::<usize>().ok());
            if let (Some(a), Some(b)) = (ahead, behind) {
                parsed.ahead_behind = Some((a, b));
            }
        } else if record.starts_with("1 ") {
            if let Some(path) = record.splitn(9, ' ').nth(8) {
                if !path.is_empty() {
                    parsed.changed_paths.push(path.to_string());
                }
            }
        } else if record.starts_with("2 ") {
            if let Some(path) = record.splitn(10, ' ').nth(9) {
                if !path.is_empty() {
                    parsed.changed_paths.push(path.to_string());
                }
            }
            // Skip the paired origPath NUL record.
            let _ = records.next();
        } else if record.starts_with("u ") {
            if let Some(path) = record.splitn(11, ' ').nth(10) {
                if !path.is_empty() {
                    parsed.changed_paths.push(path.to_string());
                }
            }
        } else if let Some(path) = record.strip_prefix("? ") {
            if !path.is_empty() {
                parsed.changed_paths.push(path.to_string());
            }
        }
    }

    parsed
}

fn read_status(repo_path: &Path) -> Result<String, String> {
    run_git(
        repo_path,
        &["status", "--porcelain=v1", "-z", "-uall", "--no-renames"],
    )
}

fn has_non_doc_conflicts(repo_path: &Path) -> bool {
    let manifest = load_manifest(repo_path);
    read_status(repo_path)
        .map(|output| {
            output
                .split('\0')
                .filter_map(parse_porcelain_path)
                .any(|(path, _, status)| {
                    status == "conflict" && !is_doc_path(&path, manifest.as_ref())
                })
        })
        .unwrap_or(false)
}

fn last_doc_commit_hash(repo_path: &Path, manifest: Option<&DocNookManifest>) -> Option<String> {
    let mut pathspecs: Vec<String> = vec![effective_docs_dir(manifest)];
    for root_file in effective_root_files(manifest) {
        if !pathspecs.contains(&root_file) {
            pathspecs.push(root_file);
        }
    }

    let mut last_doc_args = vec![
        "log".to_string(),
        "-n1".to_string(),
        "--format=%H".to_string(),
        "--".to_string(),
    ];
    last_doc_args.extend(pathspecs);

    run_git_args(repo_path, &last_doc_args)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn compute_committed_code_drift(
    repo_path: &Path,
    manifest: Option<&DocNookManifest>,
) -> (usize, Vec<String>) {
    let Some(doc_hash) = last_doc_commit_hash(repo_path, manifest) else {
        return (0, Vec::new());
    };

    let range = format!("{doc_hash}..HEAD");
    let Ok(log_out) = run_git(
        repo_path,
        &["log", "-n50", "--name-only", "--format=%x1e%H", &range],
    ) else {
        return (0, Vec::new());
    };

    let mut code_commits_since_doc = 0usize;
    let mut committed_files: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for chunk in log_out.split('\u{1e}').filter(|s| !s.trim().is_empty()) {
        let mut lines = chunk.lines();
        let _hash = lines.next();
        let mut commit_touched_code = false;
        for file in lines.map(str::trim).filter(|l| !l.is_empty()) {
            if !is_doc_path(file, manifest) {
                commit_touched_code = true;
                if committed_files.len() < 12 && seen.insert(file.to_string()) {
                    committed_files.push(file.to_string());
                }
            }
        }
        if commit_touched_code {
            code_commits_since_doc += 1;
        }
    }

    (code_commits_since_doc, committed_files)
}

pub fn current_head_short_hash(repo_path: &Path) -> Option<String> {
    if !is_git_repo(repo_path) {
        return None;
    }
    run_git(repo_path, &["rev-parse", "--short", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

/// Lists non-doc files modified in commits after `since_commit` (plus uncommitted dirty files)
/// along with the number of commits touching those files.
pub fn changed_files_since_commit(repo_path: &Path, since_commit: &str) -> (usize, Vec<String>) {
    if !is_git_repo(repo_path) {
        return (0, Vec::new());
    }
    let commit = since_commit.trim();
    let mut files = Vec::new();
    let mut seen = HashSet::new();
    let mut commits = 0usize;

    if !commit.is_empty() && commit.chars().all(|c| c.is_ascii_hexdigit()) {
        let range = format!("{commit}..HEAD");
        if let Ok(log_out) = run_git(
            repo_path,
            &["log", "-n80", "--name-only", "--format=%x1e%H", &range],
        ) {
            for chunk in log_out.split('\u{1e}').filter(|s| !s.trim().is_empty()) {
                let mut lines = chunk.lines();
                let _hash = lines.next();
                let mut touched = false;
                for file in lines.map(str::trim).filter(|l| !l.is_empty()) {
                    touched = true;
                    if seen.insert(file.to_string()) {
                        files.push(file.to_string());
                    }
                }
                if touched {
                    commits += 1;
                }
            }
        }
    }

    if let Ok(status_v2) = run_git(
        repo_path,
        &["status", "--porcelain=v2", "-z", "-uall", "--no-renames"],
    ) {
        let parsed = parse_porcelain_v2_nul(&status_v2);
        for p in parsed.changed_paths {
            if seen.insert(p.clone()) {
                files.push(p);
            }
        }
    }

    (commits, files)
}

/// Collects a targeted unified diff strictly for the given list of source file paths
/// since `since_commit` (or last doc commit if `None`), plus working tree edits.
pub fn collect_diff_for_paths(
    repo_path: &Path,
    since_commit: Option<&str>,
    paths: &[String],
    max_bytes: usize,
) -> Option<String> {
    if !is_git_repo(repo_path) || paths.is_empty() {
        return None;
    }
    let mut sections = Vec::new();
    let manifest = load_manifest(repo_path);
    let base = since_commit
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_hexdigit()))
        .map(String::from)
        .or_else(|| last_doc_commit_hash(repo_path, manifest.as_ref()));

    if let Some(base_hash) = base {
        let range = format!("{base_hash}..HEAD");
        let mut args = vec![
            "diff".to_string(),
            "--unified=2".to_string(),
            range.clone(),
            "--".to_string(),
        ];
        args.extend(paths.iter().cloned());
        if let Ok(diff) = run_git_args(repo_path, &args) {
            let trimmed = diff.trim();
            if !trimmed.is_empty() {
                sections.push(format!("TARGETED COMMIT DIFF ({range}):\n{trimmed}"));
            }
        }
    }

    let mut wt_args = vec![
        "diff".to_string(),
        "--unified=2".to_string(),
        "HEAD".to_string(),
        "--".to_string(),
    ];
    wt_args.extend(paths.iter().cloned());
    if let Ok(wt) = run_git_args(repo_path, &wt_args) {
        let trimmed = wt.trim();
        if !trimmed.is_empty() {
            sections.push(format!("TARGETED WORKING TREE DIFF:\n{trimmed}"));
        }
    }

    if sections.is_empty() {
        return None;
    }
    let mut joined = sections.join("\n\n");
    if joined.len() > max_bytes {
        let mut end = max_bytes;
        while !joined.is_char_boundary(end) && end > 0 {
            end -= 1;
        }
        joined.truncate(end);
        joined.push_str("\n... [diff truncated]");
    }
    Some(joined)
}

/// Collects a compact summary + unified diff of recent non-doc code changes (since the last doc
/// commit plus current working-tree changes) so AI prompts can stay grounded in real code changes.
pub fn collect_recent_code_diff(
    repo_path: &Path,
    manifest: Option<&DocNookManifest>,
    max_bytes: usize,
) -> Option<String> {
    if !is_git_repo(repo_path) {
        return None;
    }

    let mut sections = Vec::new();

    if let Some(doc_hash) = last_doc_commit_hash(repo_path, manifest) {
        let range = format!("{doc_hash}..HEAD");
        if let Ok(stat) = run_git(repo_path, &["diff", "--stat", &range]) {
            let trimmed = stat.trim();
            if !trimmed.is_empty() {
                sections.push(format!(
                    "COMMITTED CHANGES SINCE LAST DOC UPDATE ({range}):\n{trimmed}"
                ));
            }
        }
        if let Ok(diff) = run_git(repo_path, &["diff", "--unified=2", &range]) {
            let trimmed = diff.trim();
            if !trimmed.is_empty() {
                sections.push(format!("COMMITTED DIFF EXCERPT:\n{trimmed}"));
            }
        }
    }

    if let Ok(wt_stat) = run_git(repo_path, &["diff", "--stat", "HEAD"]) {
        let trimmed = wt_stat.trim();
        if !trimmed.is_empty() {
            sections.push(format!("UNCOMMITTED WORKING TREE CHANGES:\n{trimmed}"));
        }
    }
    if let Ok(wt_diff) = run_git(repo_path, &["diff", "--unified=2", "HEAD"]) {
        let trimmed = wt_diff.trim();
        if !trimmed.is_empty() {
            sections.push(format!("WORKING TREE DIFF EXCERPT:\n{trimmed}"));
        }
    }

    if sections.is_empty() {
        return None;
    }

    let mut joined = sections.join("\n\n");
    if joined.len() > max_bytes {
        let mut end = max_bytes;
        while !joined.is_char_boundary(end) && end > 0 {
            end -= 1;
        }
        joined.truncate(end);
        joined.push_str("\n... [diff truncated]");
    }
    Some(joined)
}

fn load_or_compute_head_history(
    repo_path: &Path,
    head_oid: &str,
    manifest: Option<&DocNookManifest>,
) -> CachedHeadHistory {
    let key = HeadHistoryKey {
        repo_root: repo_path.to_path_buf(),
        head_oid: head_oid.to_string(),
        manifest_mtime_ns: manifest_mtime_ns(repo_path),
    };

    if !head_oid.is_empty() && head_oid != "(initial)" {
        if let Ok(guard) = head_history_cache().lock() {
            if let Some(hit) = guard.get(&key) {
                return hit.clone();
            }
        }
    }

    let remotes_full = list_remotes_with_urls(repo_path);
    let (code_commits_since_doc, committed_code_files) =
        compute_committed_code_drift(repo_path, manifest);
    let last_commit = run_git(repo_path, &["log", "-1", "--format=%s%x1f%ct"]).ok();
    let (last_commit_message, last_commit_timestamp) = match last_commit {
        Some(line) => {
            let mut parts = line.trim().split('\u{1f}');
            let msg = parts.next().map(String::from).filter(|s| !s.is_empty());
            let ts = parts.next().and_then(|s| s.parse::<i64>().ok());
            (msg, ts)
        }
        None => (None, None),
    };

    let computed = CachedHeadHistory {
        remotes_full,
        code_commits_since_doc,
        committed_code_files,
        last_commit_message,
        last_commit_timestamp,
    };

    if !head_oid.is_empty() && head_oid != "(initial)" {
        if let Ok(mut guard) = head_history_cache().lock() {
            // Keep cache bounded per repo_root so old HEAD entries don't accumulate.
            guard.retain(|existing, _| existing.repo_root != repo_path);
            guard.insert(key, computed.clone());
        }
    }

    computed
}

pub fn quick_git_summary(repo_path: &Path) -> QuickGitSummary {
    let Ok(status_v2) = run_git(
        repo_path,
        &[
            "status",
            "--branch",
            "--porcelain=v2",
            "-z",
            "-uall",
            "--no-renames",
        ],
    ) else {
        return QuickGitSummary::default();
    };

    let manifest = load_manifest(repo_path);
    let parsed = parse_porcelain_v2_nul(&status_v2);
    let history = load_or_compute_head_history(repo_path, &parsed.head_oid, manifest.as_ref());

    let remotes: Vec<String> = history
        .remotes_full
        .iter()
        .map(|(n, _)| n.clone())
        .collect();
    let has_remote = !remotes.is_empty();

    let (ahead, behind) = match parsed.ahead_behind {
        Some(ab) => ab,
        None => {
            if let (Some(br), Some((first_remote, _))) =
                (parsed.branch.as_deref(), history.remotes_full.first())
            {
                ahead_behind_for_remote(repo_path, br, first_remote)
            } else {
                (0, 0)
            }
        }
    };

    let mut doc_dirty_count = 0usize;
    let mut code_dirty_count = 0usize;
    let mut recent_code_files: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    for path in parsed.changed_paths {
        if is_doc_path(&path, manifest.as_ref()) {
            doc_dirty_count += 1;
        } else {
            code_dirty_count += 1;
            if recent_code_files.len() < 12 && seen.insert(path.clone()) {
                recent_code_files.push(path);
            }
        }
    }

    for path in history.committed_code_files {
        if recent_code_files.len() >= 12 {
            break;
        }
        if seen.insert(path.clone()) {
            recent_code_files.push(path);
        }
    }

    QuickGitSummary {
        is_git_repo: true,
        branch: parsed.branch,
        doc_dirty_count,
        code_dirty_count,
        code_commits_since_doc: history.code_commits_since_doc,
        recent_code_files,
        ahead,
        behind,
        has_remote,
        remotes,
        last_commit_message: history.last_commit_message,
        last_commit_timestamp: history.last_commit_timestamp,
    }
}

pub fn get_doc_git_status(repo_path: &Path) -> Result<GitDocStatus, String> {
    if !is_git_repo(repo_path) {
        return Ok(GitDocStatus {
            is_git_repo: false,
            branch: None,
            remotes: Vec::new(),
            doc_changes: Vec::new(),
            code_dirty_count: 0,
            conflicts: Vec::new(),
        });
    }

    let manifest = load_manifest(repo_path);
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let remotes_raw = list_remotes_with_urls(repo_path);
    let remotes = remotes_raw
        .into_iter()
        .map(|(name, url)| {
            let (ahead, behind) = match branch.as_deref() {
                Some(br) => ahead_behind_for_remote(repo_path, br, &name),
                None => (0, 0),
            };
            RemoteStatus {
                name,
                url,
                ahead,
                behind,
            }
        })
        .collect();

    let mut doc_changes = Vec::new();
    let mut code_dirty_count = 0usize;
    let mut conflicts = Vec::new();

    let out = read_status(repo_path)?;
    for record in out.split('\0').filter(|record| !record.is_empty()) {
        if let Some((path, staged, status)) = parse_porcelain_path(record) {
            if is_doc_path(&path, manifest.as_ref()) {
                if status == "conflict" {
                    conflicts.push(parse_conflict_file(repo_path, &path)?);
                }
                doc_changes.push(GitDocFileChange {
                    path,
                    status,
                    staged,
                });
            } else {
                code_dirty_count += 1;
            }
        }
    }

    Ok(GitDocStatus {
        is_git_repo: true,
        branch,
        remotes,
        doc_changes,
        code_dirty_count,
        conflicts,
    })
}

/// Strictly commits ONLY the chosen documentation files without touching any staged/unstaged source code.
pub fn commit_doc_changes(
    repo_path: &Path,
    files: &[String],
    message: &str,
) -> Result<String, String> {
    if !is_git_repo(repo_path) {
        return Err("Ce dossier n'est pas un dépôt Git".to_string());
    }
    let msg = message.trim();
    if msg.is_empty() {
        return Err("Le message de commit ne peut pas être vide".to_string());
    }
    if files.is_empty() {
        return Err("Aucun fichier de documentation sélectionné".to_string());
    }

    let manifest = load_manifest(repo_path);
    for f in files {
        if !is_doc_path(f, manifest.as_ref()) {
            return Err(format!(
                "Sécurité DocNook: '{f}' est hors documentation et ne peut pas être committé ici"
            ));
        }
        resolve_safe_path(repo_path, f)?;
    }

    // Track untracked doc files via intent-to-add (-N) so `git commit --only` can include them
    // without disturbing any staged source-code changes in the Git index.
    let status_out = read_status(repo_path)?;
    let mut untracked_selected: Vec<String> = Vec::new();
    for record in status_out.split('\0').filter(|record| !record.is_empty()) {
        if let Some((p, _, st)) = parse_porcelain_path(record) {
            if st == "untracked" && files.iter().any(|f| f == &p) {
                untracked_selected.push(p);
            }
        }
    }

    if !untracked_selected.is_empty() {
        let mut add_args = vec!["add".to_string(), "-N".to_string(), "--".to_string()];
        add_args.extend(untracked_selected);
        run_git_args(repo_path, &add_args)?;
    }

    let mut commit_args = vec![
        "commit".to_string(),
        "--only".to_string(),
        "-m".to_string(),
        msg.to_string(),
        "--".to_string(),
    ];
    commit_args.extend(files.iter().cloned());

    let out = run_git_args(repo_path, &commit_args)?;
    invalidate_git_cache(repo_path);
    Ok(out)
}

pub fn pull_repo(
    repo_path: &Path,
    remote: Option<&str>,
    gitnook: &GitNookConfig,
) -> Result<SyncResult, String> {
    if !is_git_repo(repo_path) {
        return Err("Ce dossier n'est pas un dépôt Git".to_string());
    }
    let remotes = list_remotes_with_urls(repo_path);
    let target_remote = remote
        .map(String::from)
        .or_else(|| remotes.first().map(|(n, _)| n.clone()))
        .ok_or_else(|| "Aucun remote Git configuré".to_string())?;
    if !remotes.iter().any(|(name, _)| name == &target_remote) {
        return Err("Remote introuvable".to_string());
    }
    let remote_url = remotes
        .iter()
        .find(|(n, _)| n == &target_remote)
        .map(|(_, u)| u.clone())
        .unwrap_or_default();
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();

    let auth_env = gitnook_auth_env(&remote_url, gitnook);
    let args = vec![
        "pull".to_string(),
        "--rebase".to_string(),
        "--autostash".to_string(),
        target_remote,
        branch,
    ];

    let res = match run_git_args_with_env(repo_path, &args, &auth_env) {
        Ok(out) => Ok(SyncResult {
            success: true,
            message: if out.trim().is_empty() {
                "À jour".to_string()
            } else {
                out.trim().to_string()
            },
            conflicts: Vec::new(),
        }),
        Err(err) => {
            let status = get_doc_git_status(repo_path)?;
            let non_doc_conflicts = has_non_doc_conflicts(repo_path);
            if !status.conflicts.is_empty() || non_doc_conflicts {
                Ok(SyncResult {
                    success: false,
                    message: if non_doc_conflicts {
                        "Conflits Git détectés, dont hors documentation. Résolvez-les avec Git ou annulez l'opération.".to_string()
                    } else {
                        "Conflits détectés dans la documentation".to_string()
                    },
                    conflicts: status.conflicts,
                })
            } else {
                Err(err)
            }
        }
    };
    invalidate_git_cache(repo_path);
    res
}

pub fn push_repo(
    repo_path: &Path,
    remote: Option<&str>,
    gitnook: &GitNookConfig,
) -> Result<SyncResult, String> {
    if !is_git_repo(repo_path) {
        return Err("Ce dossier n'est pas un dépôt Git".to_string());
    }
    let remotes = list_remotes_with_urls(repo_path);
    if remotes.is_empty() {
        return Err("Aucun remote Git configuré".to_string());
    }
    let branch = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])?
        .trim()
        .to_string();

    let targets: Vec<(String, String)> = match remote {
        Some(r) if !r.is_empty() && r != "__all__" => {
            remotes.into_iter().filter(|(name, _)| name == r).collect()
        }
        _ => remotes,
    };

    if targets.is_empty() {
        return Err("Remote introuvable".to_string());
    }

    let mut pushed = Vec::new();
    let mut failures = Vec::new();
    for (name, url) in targets {
        let auth_env = gitnook_auth_env(&url, gitnook);
        let args = vec![
            "push".to_string(),
            "-u".to_string(),
            name.clone(),
            branch.clone(),
        ];
        match run_git_args_with_env(repo_path, &args, &auth_env) {
            Ok(_) => pushed.push(name),
            Err(err) => failures.push(format!("{name}: {err}")),
        }
    }

    invalidate_git_cache(repo_path);

    if !failures.is_empty() {
        let kind = if pushed.is_empty() {
            "Push échoué"
        } else {
            "Push partiel"
        };
        return Ok(SyncResult {
            success: false,
            message: format!("{kind} : {}", failures.join(" | ")),
            conflicts: Vec::new(),
        });
    }

    Ok(SyncResult {
        success: true,
        message: format!("Push réussi vers {}", pushed.join(", ")),
        conflicts: Vec::new(),
    })
}

fn cleanup_failed_clone(dest: &Path) -> Result<(), String> {
    if !dest.exists() {
        return Ok(());
    }
    fs::remove_dir_all(dest).map_err(|e| format!("Nettoyage du clonage impossible: {e}"))
}

pub fn clone_repo(
    url: &str,
    target_parent_dir: &Path,
    gitnook: &GitNookConfig,
) -> Result<PathBuf, String> {
    validate_git_remote_url(url)?;
    if !target_parent_dir.is_dir() {
        fs::create_dir_all(target_parent_dir)
            .map_err(|e| format!("Impossible de créer le dossier cible: {e}"))?;
    }

    let repo_name = url
        .trim()
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or("repo")
        .trim_end_matches(".git");
    let clean_name = if repo_name.is_empty() {
        "repo"
    } else {
        repo_name
    };
    let dest = target_parent_dir.join(clean_name);
    if dest.exists() {
        return Err(format!("Le dossier {} existe déjà", dest.display()));
    }

    let auth_env = gitnook_auth_env(url, gitnook);
    let args = vec![
        "clone".to_string(),
        url.trim().to_string(),
        dest.to_string_lossy().to_string(),
    ];

    let mut command = git_raw_cmd();
    for (key, value) in auth_env {
        command.env(key, value);
    }
    command.args(&args);
    let output = match output_with_timeout(command, "git clone", GIT_TIMEOUT) {
        Ok(output) => output,
        Err(error) => {
            if let Err(cleanup_error) = cleanup_failed_clone(&dest) {
                return Err(format!("{error}; {cleanup_error}"));
            }
            return Err(error);
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let error = redact_secrets(stderr.trim());
        if let Err(cleanup_error) = cleanup_failed_clone(&dest) {
            return Err(format!("{error}; {cleanup_error}"));
        }
        return Err(error);
    }

    Ok(dest)
}

fn validate_doc_file(repo_path: &Path, rel_path: &str) -> Result<(), String> {
    let manifest = load_manifest(repo_path);
    if !is_doc_path(rel_path, manifest.as_ref()) {
        return Err("Opération autorisée uniquement sur les fichiers de documentation".to_string());
    }
    resolve_safe_path(repo_path, rel_path).map(|_| ())
}

pub fn get_file_history(
    repo_path: &Path,
    rel_path: &str,
    limit: usize,
) -> Result<Vec<GitCommitItem>, String> {
    if !is_git_repo(repo_path) {
        return Ok(Vec::new());
    }
    validate_doc_file(repo_path, rel_path)?;
    let out = run_git(
        repo_path,
        &[
            "log",
            &format!("-n{limit}"),
            "--format=%H%x1f%h%x1f%s%x1f%an%x1f%ct",
            "--",
            rel_path,
        ],
    )?;

    let items = out
        .lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('\u{1f}').collect();
            if parts.len() < 5 {
                return None;
            }
            Some(GitCommitItem {
                hash: parts[0].to_string(),
                short_hash: parts[1].to_string(),
                message: parts[2].to_string(),
                author: parts[3].to_string(),
                timestamp: parts[4].parse::<i64>().unwrap_or(0),
            })
        })
        .collect();

    Ok(items)
}

pub fn get_file_at_commit(
    repo_path: &Path,
    commit_hash: &str,
    rel_path: &str,
) -> Result<String, String> {
    if !commit_hash.chars().all(|c| c.is_ascii_hexdigit()) || commit_hash.len() < 6 {
        return Err("Hash de commit invalide".to_string());
    }
    validate_doc_file(repo_path, rel_path)?;
    run_git(repo_path, &["show", &format!("{commit_hash}:{rel_path}")])
}

pub fn restore_file_version(
    repo_path: &Path,
    commit_hash: &str,
    rel_path: &str,
) -> Result<(), String> {
    let content = get_file_at_commit(repo_path, commit_hash, rel_path)?;
    let full = resolve_safe_path(repo_path, rel_path)?;
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Création dossier impossible: {e}"))?;
    }
    write_atomic(&full, content.as_bytes(), None)
        .map_err(|e| format!("Restauration impossible: {e}"))?;
    Ok(())
}

pub fn parse_conflict_file(repo_path: &Path, rel_path: &str) -> Result<GitConflictFile, String> {
    validate_doc_file(repo_path, rel_path)?;
    let full = resolve_safe_path(repo_path, rel_path)?;
    let raw = fs::read_to_string(&full).map_err(|e| format!("Lecture conflit impossible: {e}"))?;
    let (ours, theirs) = split_conflict_markers(&raw);
    Ok(GitConflictFile {
        path: rel_path.to_string(),
        ours,
        theirs,
        raw,
    })
}

fn split_conflict_markers(raw: &str) -> (String, String) {
    let mut ours = Vec::new();
    let mut theirs = Vec::new();
    let mut mode = 0u8;

    for line in raw.lines() {
        if line.starts_with("<<<<<<<") {
            mode = 1;
            continue;
        }
        if line.starts_with("|||||||") && mode == 1 {
            mode = 3;
            continue;
        }
        if line.starts_with("=======") && (mode == 1 || mode == 3) {
            mode = 2;
            continue;
        }
        if line.starts_with(">>>>>>>") && mode == 2 {
            mode = 0;
            continue;
        }
        match mode {
            0 => {
                ours.push(line);
                theirs.push(line);
            }
            1 => ours.push(line),
            2 => theirs.push(line),
            _ => {}
        }
    }

    (ours.join("\n"), theirs.join("\n"))
}

fn merge_conflict_versions(raw: &str) -> String {
    let mut merged = Vec::new();
    let mut mode = 0u8;
    for line in raw.lines() {
        if line.starts_with("<<<<<<<") {
            mode = 1;
            continue;
        }
        if line.starts_with("|||||||") && mode == 1 {
            mode = 3;
            continue;
        }
        if line.starts_with("=======") && (mode == 1 || mode == 3) {
            mode = 2;
            continue;
        }
        if line.starts_with(">>>>>>>") && mode == 2 {
            mode = 0;
            continue;
        }
        if (0..=2).contains(&mode) {
            merged.push(line);
        }
    }
    merged.join("\n")
}

pub fn resolve_doc_conflict(
    repo_path: &Path,
    rel_path: &str,
    choice: ConflictChoice,
    custom_content: Option<&str>,
) -> Result<(), String> {
    let manifest = load_manifest(repo_path);
    if !is_doc_path(rel_path, manifest.as_ref()) {
        return Err(
            "Résolution autorisée uniquement sur les fichiers de documentation".to_string(),
        );
    }
    let conflict = parse_conflict_file(repo_path, rel_path)?;
    let resolved = match choice {
        ConflictChoice::Ours => conflict.ours,
        ConflictChoice::Theirs => conflict.theirs,
        ConflictChoice::Both => merge_conflict_versions(&conflict.raw),
        ConflictChoice::Custom => custom_content
            .map(str::to_string)
            .ok_or_else(|| "Contenu personnalisé requis".to_string())?,
    };

    let full = resolve_safe_path(repo_path, rel_path)?;
    write_atomic(&full, format!("{}\n", resolved.trim_end()).as_bytes(), None)
        .map_err(|e| format!("Impossible d'écrire la résolution: {e}"))?;
    run_git(repo_path, &["add", "--", rel_path])?;
    invalidate_git_cache(repo_path);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn porcelain_nul_records_preserve_special_paths() {
        let (path, staged, status) = parse_porcelain_path(" M docs/café.md").unwrap();
        assert_eq!(path, "docs/café.md");
        assert!(!staged);
        assert_eq!(status, "modified");

        let (path, _, _) = parse_porcelain_path("?? docs/a -> b.md").unwrap();
        assert_eq!(path, "docs/a -> b.md");
        let (path, _, _) = parse_porcelain_path("?? docs/a b.md").unwrap();
        assert_eq!(path, "docs/a b.md");
    }

    #[test]
    fn porcelain_v2_parses_branch_ab_and_special_paths() {
        let raw = "# branch.oid abcdef123456\x00# branch.head main\x00# branch.ab +3 -1\x001 .M N... 100644 100644 100644 111111 222222 docs/a -> b.md\x00? src/hello world.rs\x00";
        let parsed = parse_porcelain_v2_nul(raw);
        assert_eq!(parsed.head_oid, "abcdef123456");
        assert_eq!(parsed.branch.as_deref(), Some("main"));
        assert_eq!(parsed.ahead_behind, Some((3, 1)));
        assert_eq!(
            parsed.changed_paths,
            vec![
                "docs/a -> b.md".to_string(),
                "src/hello world.rs".to_string()
            ]
        );
    }

    #[test]
    fn conflict_both_keeps_common_context_once() {
        let raw = "common\n<<<<<<< HEAD\nours\n||||||| base\nbase\n=======\ntheirs\n>>>>>>> branch\ncommon2\n";
        let (ours, theirs) = split_conflict_markers(raw);
        assert_eq!(ours, "common\nours\ncommon2");
        assert_eq!(theirs, "common\ntheirs\ncommon2");
        assert_eq!(
            merge_conflict_versions(raw),
            "common\nours\ntheirs\ncommon2"
        );
    }

    #[test]
    fn status_nul_preserves_unicode_and_arrow_paths() {
        let dir = tempdir().unwrap();
        run_git(dir.path(), &["init"]).unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::write(dir.path().join("docs/café.md"), "# Café\n").unwrap();
        fs::write(dir.path().join("docs/a -> b.md"), "# Arrow\n").unwrap();

        let output = read_status(dir.path()).unwrap();
        assert!(output.contains("docs/café.md"));
        assert!(output.contains("docs/a -> b.md"));
        assert!(!output.contains("\\303"));
    }

    #[test]
    fn commit_doc_changes_never_commits_staged_source_code() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        run_git(root, &["init"]).unwrap();
        run_git(root, &["config", "user.email", "test@docnook.dev"]).unwrap();
        run_git(root, &["config", "user.name", "DocNook Test"]).unwrap();

        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("README.md"), "# Initial\n").unwrap();
        fs::write(root.join("src/main.ts"), "console.log('v1');\n").unwrap();
        run_git(root, &["add", "."]).unwrap();
        run_git(root, &["commit", "-m", "initial"]).unwrap();

        fs::write(root.join("src/main.ts"), "console.log('wip broken');\n").unwrap();
        run_git(root, &["add", "src/main.ts"]).unwrap();

        fs::write(root.join("README.md"), "# Updated\n").unwrap();
        fs::write(root.join("docs/guide.md"), "# Guide\n").unwrap();

        commit_doc_changes(
            root,
            &["README.md".to_string(), "docs/guide.md".to_string()],
            "docs: update readme and add guide",
        )
        .unwrap();

        let committed_files = run_git(
            root,
            &["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"],
        )
        .unwrap();
        assert!(committed_files.contains("README.md"));
        assert!(committed_files.contains("docs/guide.md"));
        assert!(!committed_files.contains("src/main.ts"));

        let status = run_git(root, &["status", "--porcelain=v1"]).unwrap();
        assert!(status.contains("M  src/main.ts"));
    }

    #[test]
    fn commit_doc_changes_rejects_code_paths() {
        let dir = tempdir().unwrap();
        run_git(dir.path(), &["init"]).unwrap();
        let res = commit_doc_changes(dir.path(), &["src/app.ts".to_string()], "docs: nope");
        assert!(res.is_err());
        let res = commit_doc_changes(
            dir.path(),
            &["docs/../src/app.ts".to_string()],
            "docs: nope",
        );
        assert!(res.is_err());
    }

    #[test]
    fn secrets_are_redacted_from_urls_headers_and_tokens() {
        let redacted = redact_secrets(
            "https://user:secret@example.com/?key=another-secret Authorization: Bearer token gnp_secret",
        );
        assert!(!redacted.contains("secret"));
        assert!(!redacted.contains("another-secret"));
        assert!(!redacted.contains("token"));
        assert!(redacted.contains("example.com"));
    }

    #[cfg(unix)]
    #[test]
    fn command_output_captures_stdout_and_stderr() {
        let mut command = Command::new("sh");
        command.args(["-c", "printf out; printf err >&2"]);
        let output = output_with_timeout(command, "test", Duration::from_secs(2)).unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, b"out");
        assert_eq!(output.stderr, b"err");
    }

    #[cfg(unix)]
    #[test]
    fn command_output_enforces_timeout() {
        let mut command = Command::new("sh");
        command.args(["-c", "sleep 5"]);
        let started = std::time::Instant::now();
        let result = output_with_timeout(command, "test", Duration::from_millis(50));
        assert!(result.is_err());
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[test]
    fn quick_git_summary_detects_code_drift_after_last_doc_commit() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        run_git(root, &["init"]).unwrap();
        run_git(root, &["config", "user.email", "test@docnook.dev"]).unwrap();
        run_git(root, &["config", "user.name", "DocNook Test"]).unwrap();

        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("docs")).unwrap();
        fs::write(root.join("docs/index.md"), "# Doc\n").unwrap();
        fs::write(root.join("src/app.ts"), "export const v = 1;\n").unwrap();
        run_git(root, &["add", "."]).unwrap();
        run_git(root, &["commit", "-m", "initial"]).unwrap();

        let summary = quick_git_summary(root);
        assert_eq!(summary.code_commits_since_doc, 0);
        assert_eq!(summary.code_dirty_count, 0);
        assert!(summary.recent_code_files.is_empty());

        fs::write(root.join("src/app.ts"), "export const v = 2;\n").unwrap();
        run_git(root, &["add", "src/app.ts"]).unwrap();
        run_git(root, &["commit", "-m", "feat: update app"]).unwrap();

        fs::write(root.join("src/router.ts"), "export const r = true;\n").unwrap();
        run_git(root, &["add", "src/router.ts"]).unwrap();
        run_git(root, &["commit", "-m", "feat: add router"]).unwrap();

        fs::write(root.join("src/wip.ts"), "export const wip = true;\n").unwrap();

        let drifted = quick_git_summary(root);
        assert_eq!(drifted.code_commits_since_doc, 2);
        assert_eq!(drifted.code_dirty_count, 1);
        assert!(drifted
            .recent_code_files
            .contains(&"src/wip.ts".to_string()));
        assert!(drifted
            .recent_code_files
            .contains(&"src/router.ts".to_string()));
        assert!(drifted
            .recent_code_files
            .contains(&"src/app.ts".to_string()));

        let diff = collect_recent_code_diff(root, None, 4096).unwrap();
        assert!(diff.contains("src/app.ts"));
        assert!(diff.contains("src/router.ts"));

        fs::write(root.join("docs/index.md"), "# Doc v2\n").unwrap();
        run_git(root, &["add", "docs/index.md"]).unwrap();
        run_git(root, &["commit", "-m", "docs: sync"]).unwrap();

        let synced = quick_git_summary(root);
        assert_eq!(synced.code_commits_since_doc, 0);
        assert_eq!(synced.code_dirty_count, 1);
    }
}
