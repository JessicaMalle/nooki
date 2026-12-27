use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::auth::{enriched_path, redact_secrets};
use crate::ops::{
    detect_operation_state, run_git, validate_git_ref, validate_git_repo, CommitInfo,
    RepoOperationState,
};

fn run_git_bisect(repo_path: &str, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(args)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("Échec lancement git bisect: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => String::new(),
    };

    if output.status.success() {
        Ok(combined)
    } else if combined.is_empty() {
        Err(format!("git {:?} a échoué", args))
    } else {
        Err(redact_secrets(&combined))
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BisectVerdict {
    Good,
    Bad,
    Skip,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BisectState {
    pub active: bool,
    pub current_hash: String,
    pub current_short_hash: String,
    pub current_message: String,
    pub steps_remaining: Option<usize>,
    pub culprit: Option<CommitInfo>,
    pub raw_status: String,
}

fn read_commit_info(repo_path: &str, rev: &str) -> Option<CommitInfo> {
    let out = run_git(
        repo_path,
        &["show", "-s", "--format=%H%x1f%h%x1f%s%x1f%an%x1f%ar", rev],
    )
    .ok()?;
    let line = out.lines().next()?;
    let parts: Vec<&str> = line.split('\x1f').collect();
    if parts.len() < 5 {
        return None;
    }
    Some(CommitInfo {
        hash: parts[0].to_string(),
        short_hash: parts[1].to_string(),
        message: parts[2].to_string(),
        author: parts[3].to_string(),
        date_relative: parts[4].to_string(),
        is_pushed: false,
    })
}

fn parse_culprit_hash(output: &str) -> Option<String> {
    for line in output.lines() {
        for needle in [" is the first bad commit", " is the first 'bad' commit"] {
            if let Some((first, _)) = line.split_once(needle) {
                let trimmed = first.trim();
                if trimmed.len() >= 7 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Some(trimmed.to_string());
                }
            }
        }
        for needle in ["# first bad commit: [", "# first 'bad' commit: ["] {
            if let Some((_, rest)) = line.split_once(needle) {
                if let Some((hash, _)) = rest.split_once(']') {
                    let trimmed = hash.trim();
                    if trimmed.len() >= 7 && trimmed.chars().all(|c| c.is_ascii_hexdigit()) {
                        return Some(trimmed.to_string());
                    }
                }
            }
        }
    }
    None
}

fn parse_steps_remaining(output: &str) -> Option<usize> {
    // Matches e.g. "(roughly 3 steps)" or "(roughly 1 step)" or "(roughly 0 steps)"
    if let Some(pos) = output.find("roughly ") {
        let rest = &output[pos + "roughly ".len()..];
        let num_str: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(n) = num_str.parse::<usize>() {
            return Some(n);
        }
    }
    None
}

fn build_bisect_state(repo_path: &str, last_output: &str) -> Result<BisectState, String> {
    let active = detect_operation_state(repo_path) == RepoOperationState::Bisect;
    if !active {
        return Ok(BisectState {
            active: false,
            current_hash: String::new(),
            current_short_hash: String::new(),
            current_message: String::new(),
            steps_remaining: None,
            culprit: None,
            raw_status: last_output.trim().to_string(),
        });
    }

    let head = read_commit_info(repo_path, "HEAD");
    let culprit_hash = parse_culprit_hash(last_output).or_else(|| {
        let log = run_git_bisect(repo_path, &["bisect", "log"]).unwrap_or_default();
        parse_culprit_hash(&log)
    });
    let culprit = culprit_hash.and_then(|h| read_commit_info(repo_path, &h));
    let steps_remaining = if culprit.is_some() {
        Some(0)
    } else {
        parse_steps_remaining(last_output)
    };

    Ok(BisectState {
        active: true,
        current_hash: head.as_ref().map(|c| c.hash.clone()).unwrap_or_default(),
        current_short_hash: head
            .as_ref()
            .map(|c| c.short_hash.clone())
            .unwrap_or_default(),
        current_message: head.as_ref().map(|c| c.message.clone()).unwrap_or_default(),
        steps_remaining,
        culprit,
        raw_status: last_output.trim().to_string(),
    })
}

pub fn get_bisect_state(repo_path: &str) -> Result<BisectState, String> {
    validate_git_repo(repo_path)?;
    if detect_operation_state(repo_path) != RepoOperationState::Bisect {
        return build_bisect_state(repo_path, "");
    }
    let log = run_git_bisect(repo_path, &["bisect", "log"]).unwrap_or_default();
    build_bisect_state(repo_path, &log)
}

pub fn bisect_start(repo_path: &str, bad_ref: &str, good_ref: &str) -> Result<BisectState, String> {
    validate_git_repo(repo_path)?;
    let state = detect_operation_state(repo_path);
    if state != RepoOperationState::None && state != RepoOperationState::Bisect {
        return Err(
            "Une autre opération Git est en cours. Termine-la avant de lancer Bisect.".to_string(),
        );
    }
    let bad = validate_git_ref(bad_ref, "Commit mauvais")?;
    let good = validate_git_ref(good_ref, "Commit bon")?;
    if state == RepoOperationState::Bisect {
        let _ = run_git_bisect(repo_path, &["bisect", "reset"]);
    }
    run_git_bisect(repo_path, &["bisect", "start"])?;
    run_git_bisect(repo_path, &["bisect", "bad", &bad])?;
    let out = run_git_bisect(repo_path, &["bisect", "good", &good])?;
    build_bisect_state(repo_path, &out)
}

pub fn bisect_mark(repo_path: &str, verdict: BisectVerdict) -> Result<BisectState, String> {
    validate_git_repo(repo_path)?;
    if detect_operation_state(repo_path) != RepoOperationState::Bisect {
        return Err("Aucun bisect en cours".to_string());
    }
    let arg = match verdict {
        BisectVerdict::Good => "good",
        BisectVerdict::Bad => "bad",
        BisectVerdict::Skip => "skip",
    };
    let out = run_git_bisect(repo_path, &["bisect", arg])?;
    build_bisect_state(repo_path, &out)
}

pub fn bisect_reset(repo_path: &str) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    run_git_bisect(repo_path, &["bisect", "reset"])?;
    Ok("Bisect terminé, retour sur la branche d'origine".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::init_git_repo;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn parses_quoted_and_unquoted_bisect_culprit_lines() {
        assert_eq!(
            parse_culprit_hash("f276934e3e12de5d1fba1efea51ed560c30a4e17 is the first bad commit"),
            Some("f276934e3e12de5d1fba1efea51ed560c30a4e17".to_string())
        );
        assert_eq!(
            parse_culprit_hash(
                "f276934e3e12de5d1fba1efea51ed560c30a4e17 is the first 'bad' commit"
            ),
            Some("f276934e3e12de5d1fba1efea51ed560c30a4e17".to_string())
        );
        assert_eq!(
            parse_culprit_hash(
                "# first 'bad' commit: [f276934e3e12de5d1fba1efea51ed560c30a4e17] commit #5"
            ),
            Some("f276934e3e12de5d1fba1efea51ed560c30a4e17".to_string())
        );
    }

    #[test]
    fn finds_exact_culprit_commit_and_resets_cleanly() {
        let dir = tempdir().unwrap();
        let repo = dir.path().to_string_lossy().to_string();
        init_git_repo(&repo, None, "main", false, false).unwrap();
        run_git(&repo, &["config", "user.name", "Nooki Test"]).unwrap();
        run_git(&repo, &["config", "user.email", "test@nooki.local"]).unwrap();

        let mut hashes = Vec::new();
        for i in 1..=8 {
            let content = if i >= 5 {
                format!("BUG at step {i}\n")
            } else {
                format!("OK at step {i}\n")
            };
            fs::write(dir.path().join("app.txt"), content).unwrap();
            run_git(&repo, &["add", "app.txt"]).unwrap();
            run_git(&repo, &["commit", "-m", &format!("commit #{i}")]).unwrap();
            hashes.push(
                run_git(&repo, &["rev-parse", "HEAD"])
                    .unwrap()
                    .trim()
                    .to_string(),
            );
        }

        let mut state = bisect_start(&repo, "HEAD", &hashes[0]).unwrap();
        assert!(state.active);

        let mut guard = 0;
        while state.culprit.is_none() && guard < 10 {
            guard += 1;
            let content = fs::read_to_string(dir.path().join("app.txt")).unwrap();
            let verdict = if content.contains("BUG") {
                BisectVerdict::Bad
            } else {
                BisectVerdict::Good
            };
            state = bisect_mark(&repo, verdict).unwrap();
        }

        let culprit = state.culprit.unwrap_or_else(|| {
            let log = run_git_bisect(&repo, &["bisect", "log"]).unwrap_or_default();
            panic!(
                "bisect must find culprit commit (raw_status={}, log={})",
                state.raw_status, log
            )
        });
        assert_eq!(culprit.hash, hashes[4]); // commit #5
        assert_eq!(culprit.message, "commit #5");

        bisect_reset(&repo).unwrap();
        let after = get_bisect_state(&repo).unwrap();
        assert!(!after.active);
        let branch = run_git(&repo, &["rev-parse", "--abbrev-ref", "HEAD"])
            .unwrap()
            .trim()
            .to_string();
        assert_eq!(branch, "main");
    }
}
