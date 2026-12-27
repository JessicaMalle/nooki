use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::auth::{enriched_path, redact_secrets};
use crate::ops::{
    list_conflicted_files, run_git, validate_branch_name, validate_git_ref, validate_git_repo,
    GitOpOutcome,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BranchInfo {
    pub name: String,
    pub is_current: bool,
    pub upstream: Option<String>,
    pub last_commit_short: String,
    pub last_commit_message: String,
    pub last_commit_date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StashEntry {
    pub index: usize,
    pub reference: String,
    pub message: String,
    pub date_relative: String,
}

pub fn list_branches(repo_path: &str) -> Result<Vec<BranchInfo>, String> {
    validate_git_repo(repo_path)?;
    let fmt = "%(HEAD)%1f%(refname:short)%1f%(upstream:short)%1f%(objectname:short)%1f%(contents:subject)%1f%(committerdate:relative)";
    let raw = run_git(
        repo_path,
        &[
            "for-each-ref",
            "--sort=-committerdate",
            &format!("--format={fmt}"),
            "refs/heads",
        ],
    )?;

    let mut branches = Vec::new();
    for line in raw.lines() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 6 {
            continue;
        }
        branches.push(BranchInfo {
            is_current: parts[0].trim() == "*",
            name: parts[1].trim().to_string(),
            upstream: if parts[2].trim().is_empty() {
                None
            } else {
                Some(parts[2].trim().to_string())
            },
            last_commit_short: parts[3].trim().to_string(),
            last_commit_message: parts[4].trim().to_string(),
            last_commit_date: parts[5].trim().to_string(),
        });
    }
    Ok(branches)
}

pub fn switch_branch(repo_path: &str, name: &str) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let clean = validate_branch_name(name)?;
    if run_git(repo_path, &["switch", &clean]).is_err() {
        run_git(repo_path, &["checkout", &clean])?;
    }
    Ok(format!("Branche active : {clean}"))
}

pub fn create_branch(
    repo_path: &str,
    name: &str,
    start_point: Option<&str>,
    checkout: bool,
) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Le nom de la branche ne peut pas être vide".to_string());
    }
    let clean = validate_branch_name(trimmed)?;
    let start = match start_point.map(str::trim).filter(|s| !s.is_empty()) {
        Some(s) => Some(validate_git_ref(s, "Point de départ")?),
        None => None,
    };

    if checkout {
        match start.as_deref() {
            Some(sp) => {
                run_git(repo_path, &["switch", "-c", &clean, sp])?;
            }
            None => {
                run_git(repo_path, &["switch", "-c", &clean])?;
            }
        }
        Ok(format!("Branche '{clean}' créée et activée"))
    } else {
        match start.as_deref() {
            Some(sp) => {
                run_git(repo_path, &["branch", &clean, sp])?;
            }
            None => {
                run_git(repo_path, &["branch", &clean])?;
            }
        }
        Ok(format!("Branche '{clean}' créée"))
    }
}

pub fn delete_branch(repo_path: &str, name: &str, force: bool) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let clean = validate_branch_name(name)?;
    let current = run_git(repo_path, &["rev-parse", "--abbrev-ref", "HEAD"])
        .unwrap_or_default()
        .trim()
        .to_string();
    if current == clean {
        return Err("Impossible de supprimer la branche actuellement active".to_string());
    }
    let flag = if force { "-D" } else { "-d" };
    run_git(repo_path, &["branch", flag, &clean])?;
    Ok(format!("Branche '{clean}' supprimée"))
}

pub fn list_stashes(repo_path: &str) -> Result<Vec<StashEntry>, String> {
    validate_git_repo(repo_path)?;
    let raw =
        run_git(repo_path, &["stash", "list", "--format=%gd%x1f%gs%x1f%cr"]).unwrap_or_default();
    let mut out = Vec::new();
    for (idx, line) in raw.lines().enumerate() {
        let parts: Vec<&str> = line.split('\x1f').collect();
        if parts.len() < 3 {
            continue;
        }
        out.push(StashEntry {
            index: idx,
            reference: parts[0].trim().to_string(),
            message: parts[1].trim().to_string(),
            date_relative: parts[2].trim().to_string(),
        });
    }
    Ok(out)
}

pub fn create_stash(
    repo_path: &str,
    message: Option<&str>,
    include_untracked: bool,
) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let mut args = vec!["stash", "push"];
    if include_untracked {
        args.push("-u");
    }
    let trimmed = message.map(str::trim).filter(|m| !m.is_empty());
    if let Some(msg) = trimmed {
        args.push("-m");
        args.push(msg);
    }
    let out = run_git(repo_path, &args)?;
    if out.contains("No local changes to save") {
        return Err("Aucune modification locale à mettre de côté".to_string());
    }
    Ok("Modifications mises de côté (stash)".to_string())
}

pub fn apply_stash(repo_path: &str, index: usize, pop: bool) -> Result<GitOpOutcome, String> {
    validate_git_repo(repo_path)?;
    let sub = if pop { "pop" } else { "apply" };
    let stash_ref = format!("stash@{{{index}}}");

    let output = Command::new("git")
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(["stash", sub, &stash_ref])
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|e| format!("Échec lancement git stash: {e}"))?;

    if output.status.success() {
        return Ok(GitOpOutcome {
            status: "ok".to_string(),
            message: if pop {
                format!("{stash_ref} restauré et retiré de la pile")
            } else {
                format!("{stash_ref} appliqué")
            },
            conflicts: Vec::new(),
        });
    }

    let conflicts = list_conflicted_files(repo_path);
    if !conflicts.is_empty() {
        return Ok(GitOpOutcome {
            status: "conflict".to_string(),
            message: format!("Conflit lors de l'application de {stash_ref}"),
            conflicts,
        });
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let msg = if !stderr.is_empty() { stderr } else { stdout };
    Err(if msg.is_empty() {
        format!("Échec de git stash {sub}")
    } else {
        redact_secrets(&msg)
    })
}

pub fn drop_stash(repo_path: &str, index: usize) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    let stash_ref = format!("stash@{{{index}}}");
    run_git(repo_path, &["stash", "drop", &stash_ref])?;
    Ok(format!("{stash_ref} supprimé"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::init_git_repo;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn manages_branches_and_stashes() {
        let dir = tempdir().unwrap();
        let repo = dir.path().to_string_lossy().to_string();
        init_git_repo(&repo, None, "main", true, false).unwrap();
        run_git(&repo, &["config", "user.name", "Nooki Test"]).unwrap();
        run_git(&repo, &["config", "user.email", "test@nooki.local"]).unwrap();
        run_git(&repo, &["add", "-A"]).unwrap();
        run_git(&repo, &["commit", "-m", "initial"]).unwrap();

        create_branch(&repo, "feat/ui", None, true).unwrap();
        let branches = list_branches(&repo).unwrap();
        assert_eq!(branches.len(), 2);
        assert!(branches.iter().any(|b| b.name == "feat/ui" && b.is_current));

        // Cannot delete active branch
        assert!(delete_branch(&repo, "feat/ui", false).is_err());

        // Stash workflow
        fs::write(dir.path().join("draft.txt"), "wip\n").unwrap();
        create_stash(&repo, Some("wip ui"), true).unwrap();
        assert!(!dir.path().join("draft.txt").exists());
        let stashes = list_stashes(&repo).unwrap();
        assert_eq!(stashes.len(), 1);
        assert!(stashes[0].message.contains("wip ui"));

        let pop_res = apply_stash(&repo, 0, true).unwrap();
        assert_eq!(pop_res.status, "ok");
        assert!(dir.path().join("draft.txt").exists());
        assert!(list_stashes(&repo).unwrap().is_empty());

        switch_branch(&repo, "main").unwrap();
        delete_branch(&repo, "feat/ui", false).unwrap();
        assert_eq!(list_branches(&repo).unwrap().len(), 1);
    }
}
