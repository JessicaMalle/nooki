use std::sync::Arc;

use russh::client::Handle;
use tokio::sync::Mutex as AsyncMutex;

use crate::exec::run_exec_capture;
use crate::host_config::{quote_path_arg, shell_quote, validate_remote_path};
use crate::models::{RemoteGitBranch, RemoteGitChangedFile, RemoteGitCommit, RemoteGitStatus};
use crate::session::NookiSshHandler;

/// Non-interactive, hardened environment for every remote git invocation:
/// never block on credential prompts and never spawn a pager.
const GIT_ENV: &str = "GIT_TERMINAL_PROMPT=0; GIT_ASKPASS=; SSH_ASKPASS=; GIT_PAGER=cat; export GIT_TERMINAL_PROMPT GIT_ASKPASS SSH_ASKPASS GIT_PAGER";

async fn run_git(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    script: &str,
) -> Result<(i32, String), String> {
    run_exec_capture(handle, &format!("{GIT_ENV}\n{script}")).await
}

/// Strict validation for Git branch / ref names (prevents flag injection like `--foo` or shell metachars).
pub fn validate_git_ref(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return Err("Nom de branche Git invalide.".to_string());
    }
    if trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.ends_with('/')
        || trimmed.ends_with(".lock")
        || trimmed.contains("@{")
    {
        return Err("Nom de branche Git invalide.".to_string());
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'))
    {
        return Err("Caractères interdits dans le nom de branche Git.".to_string());
    }
    Ok(trimmed.to_string())
}

fn validate_rel_git_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.contains('\0')
        || trimmed.contains('\n')
        || trimmed.contains('\r')
    {
        return Err("Chemin de fichier Git invalide.".to_string());
    }
    Ok(trimmed.to_string())
}

pub async fn discover_git_repos(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_search_root: &str,
) -> Result<Vec<String>, String> {
    let root = validate_remote_path(raw_search_root)?;
    let q_root = quote_path_arg(&root);
    let cmd = format!(
        "find {q_root} -maxdepth 4 -type d -name .git 2>/dev/null | sed 's|/\\.git$||' | sort -u | head -n 50"
    );
    let (_code, out) = run_git(handle, &cmd).await?;
    let repos = out
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
        .collect();
    Ok(repos)
}

/// Parses `git status --porcelain=v1 -b` into `(branch, upstream, ahead, behind, changes)`.
pub fn parse_git_status_porcelain(
    raw: &str,
) -> (
    Option<String>,
    Option<String>,
    u32,
    u32,
    Vec<RemoteGitChangedFile>,
) {
    let mut branch: Option<String> = None;
    let mut upstream: Option<String> = None;
    let mut ahead: u32 = 0;
    let mut behind: u32 = 0;
    let mut changes = Vec::new();

    for line in raw.lines() {
        if let Some(hdr) = line.strip_prefix("## ") {
            if let Some(rest) = hdr.strip_prefix("No commits yet on ") {
                branch = Some(rest.trim().to_string());
                continue;
            }
            if hdr.starts_with("HEAD (no branch)") {
                branch = Some("HEAD (détachée)".to_string());
                continue;
            }
            let (left, bracket) = match hdr.split_once(" [") {
                Some((l, r)) => (l, Some(r.trim_end_matches(']'))),
                None => (hdr, None),
            };
            if let Some((b, up)) = left.split_once("...") {
                branch = Some(b.trim().to_string());
                upstream = Some(up.trim().to_string());
            } else {
                branch = Some(left.trim().to_string());
            }
            if let Some(info) = bracket {
                for part in info.split(',') {
                    let p = part.trim();
                    if let Some(n) = p.strip_prefix("ahead ") {
                        ahead = n.trim().parse().unwrap_or(0);
                    } else if let Some(n) = p.strip_prefix("behind ") {
                        behind = n.trim().parse().unwrap_or(0);
                    }
                }
            }
            continue;
        }

        if line.len() < 4 {
            continue;
        }
        let bytes = line.as_bytes();
        let x = bytes[0] as char;
        let y = bytes[1] as char;
        let path_raw = line[3..].trim();
        let path = match path_raw.rsplit_once(" -> ") {
            Some((_, new_p)) => new_p.trim_matches('"').to_string(),
            None => path_raw.trim_matches('"').to_string(),
        };

        let (status, staged) = if x == '?' && y == '?' {
            ("untracked".to_string(), false)
        } else if x != ' ' && y == ' ' {
            (status_label(x), true)
        } else if x == ' ' && y != ' ' {
            (status_label(y), false)
        } else {
            // Both staged and unstaged modifications: surface clearly as staged=true with status
            (format!("{}+{}", status_label(x), status_label(y)), true)
        };

        changes.push(RemoteGitChangedFile {
            path,
            status,
            staged,
        });
    }

    (branch, upstream, ahead, behind, changes)
}

fn status_label(code: char) -> String {
    match code {
        'M' => "modified".to_string(),
        'A' => "added".to_string(),
        'D' => "deleted".to_string(),
        'R' => "renamed".to_string(),
        'C' => "copied".to_string(),
        'U' => "conflict".to_string(),
        _ => "changed".to_string(),
    }
}

pub fn parse_git_branches(raw: &str) -> Vec<RemoteGitBranch> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let (is_current, name) = if let Some(rest) = trimmed.strip_prefix('*') {
            (true, rest.trim())
        } else {
            (false, trimmed)
        };
        if name.is_empty() || name.starts_with('(') {
            continue;
        }
        out.push(RemoteGitBranch {
            name: name.to_string(),
            is_current,
        });
    }
    out
}

pub fn parse_git_log(raw: &str) -> Vec<RemoteGitCommit> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 5 {
            continue;
        }
        out.push(RemoteGitCommit {
            hash: parts[0].trim().to_string(),
            short_hash: parts[1].trim().to_string(),
            message: parts[2].trim().to_string(),
            author: parts[3].trim().to_string(),
            date_relative: parts[4].trim().to_string(),
        });
    }
    out
}

pub async fn get_remote_git_status(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_path: &str,
) -> Result<RemoteGitStatus, String> {
    let path = validate_remote_path(raw_path)?;
    let q_path = shell_quote(&path);

    let cmd = format!(
        r#"
if ! command -v git >/dev/null 2>&1; then
  echo "===NO_GIT==="
  exit 0
fi
ROOT=$(git -c core.fsmonitor=false -C {q_path} rev-parse --show-toplevel 2>/dev/null || true)
if [ -z "$ROOT" ]; then
  echo "===NOT_REPO==="
  exit 0
fi
echo "===ROOT==="
printf '%s\n' "$ROOT"
echo "===STATUS==="
git -c core.fsmonitor=false -C "$ROOT" status --porcelain=v1 -b 2>/dev/null || true
echo "===BRANCHES==="
git -c core.fsmonitor=false -C "$ROOT" branch --no-color 2>/dev/null || true
echo "===REMOTES==="
git -c core.fsmonitor=false -C "$ROOT" remote -v 2>/dev/null | awk '/\(push\)/{{print $1 "\t" $2}}' || true
echo "===STASH==="
git -c core.fsmonitor=false -C "$ROOT" stash list 2>/dev/null | wc -l | tr -d ' '
echo "===LOG==="
git -c core.fsmonitor=false -C "$ROOT" log -n 15 --pretty=format:'%H%x1f%h%x1f%s%x1f%an%x1f%ar' 2>/dev/null || true
"#
    );

    let (_code, raw) = run_git(handle, &cmd).await?;
    if raw.contains("===NO_GIT===") {
        return Err("Git n'est pas installé sur ce serveur.".to_string());
    }
    if raw.contains("===NOT_REPO===") {
        return Ok(RemoteGitStatus {
            is_git_repo: false,
            repo_root: path,
            branch: None,
            upstream: None,
            ahead: 0,
            behind: 0,
            stash_count: 0,
            changes: Vec::new(),
            branches: Vec::new(),
            remotes: Vec::new(),
            recent_commits: Vec::new(),
        });
    }

    let mut section = "";
    let mut root = path.clone();
    let mut status_buf = String::new();
    let mut branches_buf = String::new();
    let mut remotes = Vec::new();
    let mut stash_count = 0u32;
    let mut log_buf = String::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(tag) = trimmed
            .strip_prefix("===")
            .and_then(|s| s.strip_suffix("==="))
        {
            section = tag;
            continue;
        }
        match section {
            "ROOT" if !trimmed.is_empty() => root = trimmed.to_string(),
            "STATUS" => {
                status_buf.push_str(line);
                status_buf.push('\n');
            }
            "BRANCHES" => {
                branches_buf.push_str(line);
                branches_buf.push('\n');
            }
            "REMOTES" if !trimmed.is_empty() => {
                if let Some((n, u)) = trimmed.split_once('\t') {
                    remotes.push(format!("{n}: {u}"));
                }
            }
            "STASH" if !trimmed.is_empty() => {
                stash_count = trimmed.parse().unwrap_or(0);
            }
            "LOG" => {
                log_buf.push_str(line);
                log_buf.push('\n');
            }
            _ => {}
        }
    }

    let (branch, upstream, ahead, behind, changes) = parse_git_status_porcelain(&status_buf);
    let branches = parse_git_branches(&branches_buf);
    let recent_commits = parse_git_log(&log_buf);

    Ok(RemoteGitStatus {
        is_git_repo: true,
        repo_root: root,
        branch,
        upstream,
        ahead,
        behind,
        stash_count,
        changes,
        branches,
        remotes,
        recent_commits,
    })
}

pub async fn get_remote_git_diff(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
    file_path: Option<&str>,
    staged: bool,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let q_repo = shell_quote(&repo);
    let cached = if staged { "--cached" } else { "" };
    let cmd = match file_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(fp) => {
            let safe_fp = validate_rel_git_path(fp)?;
            format!(
                "git -c core.fsmonitor=false -C {q_repo} diff --no-ext-diff --no-textconv --no-color {cached} -- {} 2>&1",
                shell_quote(&safe_fp)
            )
        }
        None => format!("git -c core.fsmonitor=false -C {q_repo} diff --no-ext-diff --no-textconv --no-color {cached} 2>&1"),
    };
    let (_code, out) = run_git(handle, &cmd).await?;
    Ok(out)
}

async fn run_git_checked(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    cmd: &str,
    fallback_err: &str,
) -> Result<String, String> {
    let (code, out) = run_git(handle, cmd).await?;
    if code != 0 {
        let msg = out.trim();
        return Err(if msg.is_empty() {
            format!("{fallback_err} (code {code}).")
        } else {
            msg.to_string()
        });
    }
    Ok(out.trim().to_string())
}

pub async fn remote_git_fetch(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let cmd = format!(
        "git -c core.fsmonitor=false -C {} fetch --all --prune 2>&1",
        shell_quote(&repo)
    );
    run_git_checked(handle, &cmd, "Échec de git fetch").await
}

pub async fn remote_git_pull(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let cmd = format!(
        "git -c core.fsmonitor=false -C {} pull 2>&1",
        shell_quote(&repo)
    );
    run_git_checked(handle, &cmd, "Échec de git pull").await
}

pub async fn remote_git_push(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let cmd = format!(
        "git -c core.fsmonitor=false -C {} push 2>&1",
        shell_quote(&repo)
    );
    run_git_checked(handle, &cmd, "Échec de git push").await
}

pub async fn remote_git_checkout(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
    branch: &str,
    create_new: bool,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let safe_branch = validate_git_ref(branch)?;
    let flag = if create_new { "-b " } else { "" };
    let cmd = format!(
        "git -c core.fsmonitor=false -C {} checkout {flag}{} -- 2>&1",
        shell_quote(&repo),
        shell_quote(&safe_branch)
    );
    run_git_checked(handle, &cmd, "Échec de git checkout").await
}

pub async fn remote_git_stage(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
    file_path: Option<&str>,
    unstage: bool,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let q_repo = shell_quote(&repo);
    let cmd = match (file_path.map(str::trim).filter(|s| !s.is_empty()), unstage) {
        (Some(fp), false) => {
            let safe_fp = validate_rel_git_path(fp)?;
            format!(
                "git -c core.fsmonitor=false -C {q_repo} add -- {} 2>&1",
                shell_quote(&safe_fp)
            )
        }
        (Some(fp), true) => {
            let safe_fp = validate_rel_git_path(fp)?;
            format!(
                "git -c core.fsmonitor=false -C {q_repo} reset HEAD -- {} 2>&1",
                shell_quote(&safe_fp)
            )
        }
        (None, false) => format!("git -c core.fsmonitor=false -C {q_repo} add -A 2>&1"),
        (None, true) => format!("git -c core.fsmonitor=false -C {q_repo} reset HEAD 2>&1"),
    };
    run_git_checked(handle, &cmd, "Échec de l'opération Git stage").await
}

pub async fn remote_git_commit(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
    message: &str,
    stage_all: bool,
    push_after: bool,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let clean_msg = message.trim();
    if clean_msg.is_empty() {
        return Err("Le message de commit ne peut pas être vide.".to_string());
    }
    let q_repo = shell_quote(&repo);
    let q_msg = shell_quote(clean_msg);
    let mut cmd = String::new();
    if stage_all {
        cmd.push_str(&format!(
            "git -c core.fsmonitor=false -C {q_repo} add -A 2>&1 && "
        ));
    }
    cmd.push_str(&format!(
        "git -c core.fsmonitor=false -C {q_repo} commit -m {q_msg} 2>&1"
    ));
    if push_after {
        cmd.push_str(&format!(
            " && git -c core.fsmonitor=false -C {q_repo} push 2>&1"
        ));
    }
    run_git_checked(handle, &cmd, "Échec du commit Git").await
}

pub async fn remote_git_stash(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
    action: &str,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let sub = match action {
        "push" => "push -u",
        "pop" => "pop",
        _ => return Err("Action stash non supportée.".to_string()),
    };
    let cmd = format!(
        "git -c core.fsmonitor=false -C {} stash {sub} 2>&1",
        shell_quote(&repo)
    );
    run_git_checked(handle, &cmd, "Échec de git stash").await
}

pub async fn remote_git_discard_file(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_repo_path: &str,
    file_path: &str,
    is_untracked: bool,
) -> Result<String, String> {
    let repo = validate_remote_path(raw_repo_path)?;
    let safe_fp = validate_rel_git_path(file_path)?;
    let q_repo = shell_quote(&repo);
    let q_fp = shell_quote(&safe_fp);
    let cmd = if is_untracked {
        format!("git -c core.fsmonitor=false -C {q_repo} clean -f -- {q_fp} 2>&1")
    } else {
        format!("git -c core.fsmonitor=false -C {q_repo} checkout -- {q_fp} 2>&1")
    };
    run_git_checked(handle, &cmd, "Impossible d'annuler les modifications").await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_git_refs_strictly() {
        assert!(validate_git_ref("main").is_ok());
        assert!(validate_git_ref("feat/ssh-git_v1.0").is_ok());
        assert!(validate_git_ref("--upload-pack=evil").is_err());
        assert!(validate_git_ref("main;whoami").is_err());
        assert!(validate_git_ref("a..b").is_err());
    }

    #[test]
    fn parses_porcelain_status_branches_and_log() {
        let porcelain =
            "## main...origin/main [ahead 2, behind 1]\nM  src/app.ts\n M README.md\n?? temp.log\n";
        let (branch, up, ahead, behind, changes) = parse_git_status_porcelain(porcelain);
        assert_eq!(branch.as_deref(), Some("main"));
        assert_eq!(up.as_deref(), Some("origin/main"));
        assert_eq!(ahead, 2);
        assert_eq!(behind, 1);
        assert_eq!(changes.len(), 3);
        assert!(changes[0].staged);
        assert!(!changes[1].staged);
        assert_eq!(changes[2].status, "untracked");

        let branches = parse_git_branches("  develop\n* main\n");
        assert_eq!(branches.len(), 2);
        assert!(branches[1].is_current);

        let log =
            parse_git_log("abcdef123456\x1fabcdef1\x1ffix: deploy\x1fJessica\x1f2 hours ago\n");
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].short_hash, "abcdef1");
        assert_eq!(log[0].message, "fix: deploy");
    }
}
