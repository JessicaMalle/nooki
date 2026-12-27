use std::fs;
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::auth::{enriched_path, redact_secrets};
use crate::ops::{
    cleanup_rebase_msgs, detect_operation_state, git_dir_path, list_conflicted_files, run_git,
    validate_commit_hash, validate_git_ref, validate_git_repo, GitOpOutcome, RepoOperationState,
};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RewriteAction {
    Pick,
    Reword,
    Squash,
    Drop,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RewritePlanEntry {
    pub hash: String,
    pub action: RewriteAction,
    pub message: Option<String>,
}

fn ensure_no_operation_in_progress(repo_path: &str) -> Result<(), String> {
    match detect_operation_state(repo_path) {
        RepoOperationState::None => Ok(()),
        state => Err(format!(
            "Une opération Git ({state:?}) est déjà en cours. Termine-la ou annule-la d'abord."
        )),
    }
}

fn has_dirty_worktree(repo_path: &str) -> bool {
    run_git(repo_path, &["status", "--porcelain=v1", "-uno"])
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
}

pub fn reword_commit(
    repo_path: &str,
    hash: &str,
    new_message: &str,
) -> Result<GitOpOutcome, String> {
    validate_git_repo(repo_path)?;
    ensure_no_operation_in_progress(repo_path)?;
    let clean_hash = validate_commit_hash(hash)?;
    let msg = new_message.trim();
    if msg.is_empty() {
        return Err("Le nouveau message de commit ne peut pas être vide".to_string());
    }

    let head_full = run_git(repo_path, &["rev-parse", "HEAD"])?
        .trim()
        .to_string();
    let target_full = run_git(repo_path, &["rev-parse", &clean_hash])?
        .trim()
        .to_string();

    if head_full == target_full {
        // --only ensures staged files are NOT accidentally swept into the amended commit.
        run_git(repo_path, &["commit", "--amend", "--only", "-m", msg])?;
        return Ok(GitOpOutcome {
            status: "ok".to_string(),
            message: "Commit renommé avec succès".to_string(),
            conflicts: Vec::new(),
        });
    }

    let parent = run_git(
        repo_path,
        &["rev-parse", "--verify", &format!("{target_full}^")],
    )
    .ok()
    .map(|s| s.trim().to_string())
    .filter(|s| !s.is_empty());

    let range_commits = if let Some(ref base) = parent {
        run_git(
            repo_path,
            &["rev-list", "--reverse", &format!("{base}..HEAD")],
        )?
    } else {
        run_git(repo_path, &["rev-list", "--reverse", "HEAD"])?
    };

    let entries: Vec<RewritePlanEntry> = range_commits
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|h| {
            if h == target_full {
                RewritePlanEntry {
                    hash: h.to_string(),
                    action: RewriteAction::Reword,
                    message: Some(msg.to_string()),
                }
            } else {
                RewritePlanEntry {
                    hash: h.to_string(),
                    action: RewriteAction::Pick,
                    message: None,
                }
            }
        })
        .collect();

    if entries.is_empty() {
        return Err("Commit introuvable dans l'historique de la branche courante".to_string());
    }

    let autostash = has_dirty_worktree(repo_path);
    rewrite_history_plan(repo_path, parent.as_deref(), &entries, autostash)
}

pub fn rewrite_history_plan(
    repo_path: &str,
    base_commit: Option<&str>,
    entries: &[RewritePlanEntry],
    autostash: bool,
) -> Result<GitOpOutcome, String> {
    validate_git_repo(repo_path)?;
    ensure_no_operation_in_progress(repo_path)?;

    if entries.is_empty() {
        return Err("Le plan de réorganisation est vide".to_string());
    }

    if !autostash && has_dirty_worktree(repo_path) {
        return Err(
            "Tu as des modifications non commitées. Active l'auto-stash ou mets-les de côté (Stash) avant de réorganiser l'historique."
                .to_string(),
        );
    }

    let mut seen_kept = false;
    for entry in entries {
        validate_commit_hash(&entry.hash)?;
        match entry.action {
            RewriteAction::Drop => {}
            RewriteAction::Squash => {
                if !seen_kept {
                    return Err(
                        "Impossible de fusionner (Squash) le tout premier commit de la liste : il n'a pas de commit parent dans la sélection."
                            .to_string(),
                    );
                }
            }
            RewriteAction::Pick | RewriteAction::Reword => {
                seen_kept = true;
            }
        }
        if entry.action == RewriteAction::Reword
            && entry
                .message
                .as_deref()
                .map(str::trim)
                .unwrap_or("")
                .is_empty()
        {
            return Err("Un commit marqué « Renommer » doit avoir un message non vide".to_string());
        }
    }

    if let Some(base) = base_commit {
        validate_commit_hash(base)?;
    }

    let git_dir = git_dir_path(repo_path)?;
    let msg_dir = git_dir.join("nooki-rebase-msgs");
    let _ = fs::remove_dir_all(&msg_dir);
    fs::create_dir_all(&msg_dir)
        .map_err(|e| format!("Création dossier temporaire rebase impossible: {e}"))?;

    let mut todo_lines: Vec<String> = Vec::new();
    for (idx, entry) in entries.iter().enumerate() {
        let hash = entry.hash.trim();
        match entry.action {
            RewriteAction::Pick => {
                todo_lines.push(format!("pick {hash}"));
            }
            RewriteAction::Drop => {
                todo_lines.push(format!("drop {hash}"));
            }
            RewriteAction::Reword => {
                let msg = entry.message.as_deref().unwrap_or("").trim();
                let filename = format!("msg_{idx}.txt");
                fs::write(msg_dir.join(&filename), format!("{msg}\n"))
                    .map_err(|e| format!("Écriture message commit impossible: {e}"))?;
                todo_lines.push(format!("pick {hash}"));
                todo_lines.push(format!(
                    "exec git commit --amend -F \"$(git rev-parse --git-dir)/nooki-rebase-msgs/{filename}\""
                ));
            }
            RewriteAction::Squash => {
                todo_lines.push(format!("fixup {hash}"));
                if let Some(custom_msg) = entry
                    .message
                    .as_deref()
                    .map(str::trim)
                    .filter(|m| !m.is_empty())
                {
                    let filename = format!("msg_{idx}.txt");
                    fs::write(msg_dir.join(&filename), format!("{custom_msg}\n"))
                        .map_err(|e| format!("Écriture message squash impossible: {e}"))?;
                    todo_lines.push(format!(
                        "exec git commit --amend -F \"$(git rev-parse --git-dir)/nooki-rebase-msgs/{filename}\""
                    ));
                }
            }
        }
    }

    let todo_path = msg_dir.join("todo.txt");
    fs::write(&todo_path, format!("{}\n", todo_lines.join("\n")))
        .map_err(|e| format!("Écriture plan rebase impossible: {e}"))?;

    let mut args = vec!["rebase", "-i"];
    if autostash {
        args.push("--autostash");
    }
    let base_owned: String;
    if let Some(base) = base_commit {
        base_owned = base.trim().to_string();
        args.push(&base_owned);
    } else {
        args.push("--root");
    }

    #[cfg(windows)]
    let seq_editor = "cmd /C copy /Y \"%NOOKI_TODO_FILE%\"";
    #[cfg(not(windows))]
    let seq_editor = "sh -c 'cp \"$NOOKI_TODO_FILE\" \"$1\"' _";

    let output = Command::new("git")
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(&args)
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .env("GIT_SEQUENCE_EDITOR", seq_editor)
        .env("NOOKI_TODO_FILE", &todo_path)
        .output()
        .map_err(|e| format!("Échec lancement git rebase: {e}"))?;

    if output.status.success() {
        cleanup_rebase_msgs(repo_path);
        return Ok(GitOpOutcome {
            status: "ok".to_string(),
            message: "Historique réorganisé avec succès".to_string(),
            conflicts: Vec::new(),
        });
    }

    let conflicts = list_conflicted_files(repo_path);
    if !conflicts.is_empty() || detect_operation_state(repo_path) == RepoOperationState::Rebase {
        return Ok(GitOpOutcome {
            status: "conflict".to_string(),
            message: format!(
                "Réorganisation en pause : {} conflit(s) à résoudre",
                conflicts.len()
            ),
            conflicts,
        });
    }

    cleanup_rebase_msgs(repo_path);
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let msg = if !stderr.is_empty() { stderr } else { stdout };
    Err(if msg.is_empty() {
        "La réorganisation de l'historique a échoué".to_string()
    } else {
        redact_secrets(&msg)
    })
}

pub fn cherry_pick_commit(repo_path: &str, hash: &str) -> Result<GitOpOutcome, String> {
    validate_git_repo(repo_path)?;
    ensure_no_operation_in_progress(repo_path)?;
    let clean_hash = validate_commit_hash(hash)?;

    let output = Command::new("git")
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(["cherry-pick", &clean_hash])
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .output()
        .map_err(|e| format!("Échec lancement git cherry-pick: {e}"))?;

    if output.status.success() {
        return Ok(GitOpOutcome {
            status: "ok".to_string(),
            message: format!(
                "Commit {} appliqué avec succès",
                &clean_hash[..clean_hash.len().min(7)]
            ),
            conflicts: Vec::new(),
        });
    }

    let conflicts = list_conflicted_files(repo_path);
    if !conflicts.is_empty() || detect_operation_state(repo_path) == RepoOperationState::CherryPick
    {
        return Ok(GitOpOutcome {
            status: "conflict".to_string(),
            message: format!("Cherry-pick en conflit sur {} fichier(s)", conflicts.len()),
            conflicts,
        });
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let msg = if !stderr.is_empty() { stderr } else { stdout };
    Err(if msg.is_empty() {
        "Échec du cherry-pick".to_string()
    } else {
        redact_secrets(&msg)
    })
}

pub fn revert_commit(repo_path: &str, hash: &str) -> Result<GitOpOutcome, String> {
    validate_git_repo(repo_path)?;
    ensure_no_operation_in_progress(repo_path)?;
    let clean_hash = validate_commit_hash(hash)?;

    let output = Command::new("git")
        .arg("-c")
        .arg("protocol.ext.allow=never")
        .arg("-C")
        .arg(repo_path)
        .args(["revert", "--no-edit", &clean_hash])
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true")
        .output()
        .map_err(|e| format!("Échec lancement git revert: {e}"))?;

    if output.status.success() {
        return Ok(GitOpOutcome {
            status: "ok".to_string(),
            message: format!(
                "Commit {} annulé (revert créé)",
                &clean_hash[..clean_hash.len().min(7)]
            ),
            conflicts: Vec::new(),
        });
    }

    let conflicts = list_conflicted_files(repo_path);
    if !conflicts.is_empty() || detect_operation_state(repo_path) == RepoOperationState::Revert {
        return Ok(GitOpOutcome {
            status: "conflict".to_string(),
            message: format!("Revert en conflit sur {} fichier(s)", conflicts.len()),
            conflicts,
        });
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let msg = if !stderr.is_empty() { stderr } else { stdout };
    Err(if msg.is_empty() {
        "Échec du revert".to_string()
    } else {
        redact_secrets(&msg)
    })
}

pub fn reset_soft_commit(repo_path: &str, target_ref: &str) -> Result<String, String> {
    validate_git_repo(repo_path)?;
    ensure_no_operation_in_progress(repo_path)?;
    let clean_ref = validate_git_ref(target_ref, "Référence cible")?;
    run_git(repo_path, &["reset", "--soft", &clean_ref])?;
    Ok("Commit annulé : les modifications sont conservées dans ton espace de travail".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ops::{
        abort_git_operation, continue_git_operation, get_commit_history, get_project_conflicts,
        init_git_repo, resolve_project_conflict, ProjectConflictChoice,
    };
    use tempfile::tempdir;

    fn setup_repo_with_commits(names: &[(&str, &str, &str)]) -> (tempfile::TempDir, String) {
        let dir = tempdir().unwrap();
        let repo = dir.path().to_string_lossy().to_string();
        init_git_repo(&repo, None, "main", false, false).unwrap();
        run_git(&repo, &["config", "user.name", "Nooki Test"]).unwrap();
        run_git(&repo, &["config", "user.email", "test@nooki.local"]).unwrap();
        for (file, content, msg) in names {
            fs::write(dir.path().join(file), content).unwrap();
            run_git(&repo, &["add", file]).unwrap();
            run_git(&repo, &["commit", "-m", msg]).unwrap();
        }
        (dir, repo)
    }

    #[test]
    fn rewords_head_and_older_commit() {
        let (_dir, repo) = setup_repo_with_commits(&[
            ("a.txt", "a\n", "feat: first"),
            ("b.txt", "b\n", "feat: second"),
            ("c.txt", "c\n", "feat: third"),
        ]);

        let hist = get_commit_history(&repo, 10, None).unwrap();
        // Reword HEAD
        let res = reword_commit(&repo, &hist[0].hash, "feat: third renamed").unwrap();
        assert_eq!(res.status, "ok");

        // Reword older commit (second)
        let hist2 = get_commit_history(&repo, 10, None).unwrap();
        assert_eq!(hist2[0].message, "feat: third renamed");
        let res2 = reword_commit(&repo, &hist2[1].hash, "feat: second renamed").unwrap();
        assert_eq!(res2.status, "ok");

        let hist3 = get_commit_history(&repo, 10, None).unwrap();
        assert_eq!(hist3[0].message, "feat: third renamed");
        assert_eq!(hist3[1].message, "feat: second renamed");
        assert_eq!(hist3[2].message, "feat: first");
    }

    #[test]
    fn reorders_squashes_and_drops_commits() {
        let (_dir, repo) = setup_repo_with_commits(&[
            ("base.txt", "base\n", "chore: base"),
            ("a.txt", "a\n", "feat: A"),
            ("b.txt", "b\n", "feat: B"),
            ("c.txt", "c\n", "feat: C"),
            ("d.txt", "d\n", "chore: drop me"),
        ]);

        let hist = get_commit_history(&repo, 10, None).unwrap();
        // hist is newest-first: [D, C, B, A, base]
        let base_hash = hist[4].hash.clone();
        let a_hash = hist[3].hash.clone();
        let b_hash = hist[2].hash.clone();
        let c_hash = hist[1].hash.clone();
        let d_hash = hist[0].hash.clone();

        // Plan: put B first, squash A into B with custom message, keep C, drop D
        let plan = vec![
            RewritePlanEntry {
                hash: b_hash,
                action: RewriteAction::Pick,
                message: None,
            },
            RewritePlanEntry {
                hash: a_hash,
                action: RewriteAction::Squash,
                message: Some("feat: B + A combined".to_string()),
            },
            RewritePlanEntry {
                hash: c_hash,
                action: RewriteAction::Reword,
                message: Some("feat: C polished".to_string()),
            },
            RewritePlanEntry {
                hash: d_hash,
                action: RewriteAction::Drop,
                message: None,
            },
        ];

        let outcome = rewrite_history_plan(&repo, Some(&base_hash), &plan, false).unwrap();
        assert_eq!(outcome.status, "ok");

        let final_hist = get_commit_history(&repo, 10, None).unwrap();
        assert_eq!(final_hist.len(), 3);
        assert_eq!(final_hist[0].message, "feat: C polished");
        assert_eq!(final_hist[1].message, "feat: B + A combined");
        assert_eq!(final_hist[2].message, "chore: base");
    }

    #[test]
    fn cherry_pick_revert_and_conflict_resolution() {
        let (dir, repo) = setup_repo_with_commits(&[("shared.txt", "line1\n", "init")]);

        // Create feature branch with a non-conflicting and a conflicting commit
        run_git(&repo, &["switch", "-c", "feature"]).unwrap();
        fs::write(dir.path().join("feat.txt"), "hello\n").unwrap();
        run_git(&repo, &["add", "feat.txt"]).unwrap();
        run_git(&repo, &["commit", "-m", "feat: add feat.txt"]).unwrap();
        let feat_hash = run_git(&repo, &["rev-parse", "HEAD"])
            .unwrap()
            .trim()
            .to_string();

        fs::write(dir.path().join("shared.txt"), "from feature\n").unwrap();
        run_git(&repo, &["add", "shared.txt"]).unwrap();
        run_git(&repo, &["commit", "-m", "feat: edit shared"]).unwrap();
        let conflict_hash = run_git(&repo, &["rev-parse", "HEAD"])
            .unwrap()
            .trim()
            .to_string();

        // Back to main and create competing edit on shared.txt
        run_git(&repo, &["switch", "main"]).unwrap();
        fs::write(dir.path().join("shared.txt"), "from main\n").unwrap();
        run_git(&repo, &["add", "shared.txt"]).unwrap();
        run_git(&repo, &["commit", "-m", "main: edit shared"]).unwrap();

        // 1. Clean cherry-pick
        let cp_ok = cherry_pick_commit(&repo, &feat_hash).unwrap();
        assert_eq!(cp_ok.status, "ok");
        assert!(dir.path().join("feat.txt").exists());

        // 2. Revert that commit
        let latest = run_git(&repo, &["rev-parse", "HEAD"])
            .unwrap()
            .trim()
            .to_string();
        let rev = revert_commit(&repo, &latest).unwrap();
        assert_eq!(rev.status, "ok");
        assert!(!dir.path().join("feat.txt").exists());

        // 3. Soft reset HEAD~1
        reset_soft_commit(&repo, "HEAD~1").unwrap();
        // Reset working tree clean for conflict test
        run_git(&repo, &["checkout", "--", "."]).unwrap();
        let _ = fs::remove_file(dir.path().join("feat.txt"));
        run_git(&repo, &["reset", "--hard", "HEAD"]).unwrap();

        // 4. Conflicting cherry-pick -> resolve -> continue
        let cp_conflict = cherry_pick_commit(&repo, &conflict_hash).unwrap();
        assert_eq!(cp_conflict.status, "conflict");
        assert_eq!(cp_conflict.conflicts, vec!["shared.txt".to_string()]);

        let details = get_project_conflicts(&repo).unwrap();
        assert_eq!(details.len(), 1);
        assert!(details[0].ours.contains("from main"));
        assert!(details[0].theirs.contains("from feature"));

        resolve_project_conflict(&repo, "shared.txt", ProjectConflictChoice::Theirs).unwrap();
        let cont = continue_git_operation(&repo).unwrap();
        assert_eq!(cont.status, "ok");
        assert_eq!(
            fs::read_to_string(dir.path().join("shared.txt")).unwrap(),
            "from feature\n"
        );

        // 5. Abort when nothing is in progress should error cleanly
        assert!(abort_git_operation(&repo).is_err());
    }
}
