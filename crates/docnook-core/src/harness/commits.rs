use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use nooki_git::{get_repo_status, run_git, PlannedCommit};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::harness::drift::compute_doc_health;
use crate::harness::packer::ContextPack;
use crate::harness::runtime::{noop_sink, ExecutionBudgets, RunContext};
use crate::harness::{invoke_provider_once, resolve_provider_model, ProviderCall};
use crate::index::{IndexStats, RepoIndex};
use crate::models::{AiConfig, AiRole, DriftSeverity, PageDriftInfo};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiCommitPlanResponse {
    pub model_used: String,
    pub commits: Vec<PlannedCommit>,
    /// Doc pages impacted by the current working tree or recent code commits (0 LLM calls).
    pub impacted_doc_pages: Vec<PageDriftInfo>,
}

#[derive(Debug, Deserialize)]
struct RawAiPlan {
    commits: Vec<PlannedCommit>,
}

pub fn extract_and_validate_plan(
    raw_text: &str,
    changed_files: &[String],
) -> Result<Vec<PlannedCommit>, String> {
    let trimmed = raw_text.trim();
    let json_candidate = if let Some(start) = trimmed.find('{') {
        if let Some(end) = trimmed.rfind('}') {
            &trimmed[start..=end]
        } else {
            trimmed
        }
    } else {
        trimmed
    };

    let parsed: RawAiPlan = serde_json::from_str(json_candidate)
        .map_err(|e| format!("Plan de commits IA invalide (JSON illisible) : {e}"))?;

    let valid_set: HashSet<&str> = changed_files.iter().map(String::as_str).collect();
    let mut assigned: HashSet<String> = HashSet::new();
    let mut cleaned: Vec<PlannedCommit> = Vec::new();

    for c in parsed.commits {
        let msg = c.message.trim().to_string();
        if msg.is_empty() {
            continue;
        }
        let mut files = Vec::new();
        for f in c.files {
            if valid_set.contains(f.as_str()) && assigned.insert(f.clone()) {
                files.push(f);
            }
        }
        if !files.is_empty() {
            cleaned.push(PlannedCommit {
                message: msg,
                files,
            });
        }
    }

    // Ensure no changed file is silently dropped
    let remaining: Vec<String> = changed_files
        .iter()
        .filter(|f| !assigned.contains(*f))
        .cloned()
        .collect();
    if !remaining.is_empty() {
        if let Some(last) = cleaned.last_mut() {
            last.files.extend(remaining);
        } else {
            cleaned.push(PlannedCommit {
                message: "chore: update project files".to_string(),
                files: remaining,
            });
        }
    }

    if cleaned.is_empty() {
        return Err("L'IA n'a produit aucun commit exploitable".to_string());
    }
    Ok(cleaned)
}

fn build_diff_summary_for_commit_plan(repo_path: &str, changed_files: &[String]) -> String {
    let mut out = String::new();
    let max_total = 14_000usize;

    if changed_files.len() > 80 {
        let mut by_dir: HashMap<String, usize> = HashMap::new();
        for f in changed_files {
            let dir = f
                .split('/')
                .next()
                .map(String::from)
                .unwrap_or_else(|| ".".to_string());
            *by_dir.entry(dir).or_insert(0) += 1;
        }
        out.push_str("Directory summary (large changeset):\n");
        let mut dirs: Vec<(String, usize)> = by_dir.into_iter().collect();
        dirs.sort_by_key(|a| std::cmp::Reverse(a.1));
        for (d, count) in dirs.into_iter().take(25) {
            out.push_str(&format!("- {d}/ ({count} files)\n"));
        }
        out.push('\n');
    }

    let stat = run_git(repo_path, &["diff", "HEAD", "--stat=100"]).unwrap_or_default();
    if !stat.trim().is_empty() {
        out.push_str("Git diff --stat:\n");
        out.push_str(&stat);
        out.push('\n');
    }

    let raw_diff = run_git(repo_path, &["diff", "HEAD", "--unified=2"]).unwrap_or_default();
    if !raw_diff.trim().is_empty() {
        out.push_str("\nDiff excerpt:\n");
        for ch in raw_diff.chars() {
            if out.len() >= max_total {
                out.push_str("\n... [truncated]\n");
                break;
            }
            out.push(ch);
        }
    }

    // Include short excerpts of brand-new small untracked files if space permits
    for f in changed_files.iter().take(12) {
        if out.len() >= max_total {
            break;
        }
        let abs = Path::new(repo_path).join(f);
        if let Ok(meta) = fs::metadata(&abs) {
            if meta.len() < 4096 {
                if let Ok(text) = fs::read_to_string(&abs) {
                    if !raw_diff.contains(f) {
                        out.push_str(&format!("\nNew file {f}:\n"));
                        for ch in text.chars().take(600) {
                            if out.len() >= max_total {
                                break;
                            }
                            out.push(ch);
                        }
                        out.push('\n');
                    }
                }
            }
        }
    }

    out
}

/// Plans logical conventional commits for all pending changes in `repo_path` using the unified
/// Nooki AI Harness (`AiRole::Fast`), while also computing zero-LLM doc drift impact.
pub async fn plan_ai_commits_with_drift(
    repo_path: &str,
    ai: &AiConfig,
    commit_language: &str,
) -> Result<AiCommitPlanResponse, String> {
    let repo_owned = repo_path.to_string();
    let (status, impacted_doc_pages) = tokio::task::spawn_blocking(move || {
        let st = get_repo_status(&repo_owned)?;
        let health = compute_doc_health(Path::new(&repo_owned)).unwrap_or_default();
        let impacted: Vec<PageDriftInfo> = health
            .pages
            .into_iter()
            .filter(|p| p.severity != DriftSeverity::None)
            .collect();
        Ok::<_, String>((st, impacted))
    })
    .await
    .map_err(|e| format!("Inspection dépôt interrompue: {e}"))??;

    if status.files.is_empty() {
        return Err("Aucune modification à committer dans ce dépôt".to_string());
    }

    let changed_files: Vec<String> = status.files.iter().map(|f| f.path.clone()).collect();
    let diff_context = build_diff_summary_for_commit_plan(repo_path, &changed_files);
    let lang_hint = if commit_language.eq_ignore_ascii_case("fr") {
        "French (Conventional Commits prefix like feat:, fix:, docs:, chore: followed by French summary)"
    } else {
        "English (Conventional Commits format like feat:, fix:, docs:, refactor:, chore:)"
    };

    let system_prefix = format!(
        "You are Nooki's Git Commit Planner. Group modified files into clean, logical, atomic commits.\n\
         Language: {lang_hint}.\n\
         Rules:\n\
         1. Return ONLY valid JSON matching: {{\"commits\": [{{\"message\": \"...\", \"files\": [\"exact/path\"]}}]}}.\n\
         2. Every single changed file must appear in exactly one commit using its exact relative path.\n\
         3. Keep documentation-only changes (`docs/`, `README.md`, `CHANGELOG.md`) in their own `docs:` commit whenever code files are also modified.\n\
         4. Do not wrap the JSON in markdown commentary."
    );

    let file_list = changed_files
        .iter()
        .map(|f| format!("- {f}"))
        .collect::<Vec<_>>()
        .join("\n");
    let user_prompt = format!(
        "Repository: {}\nBranch: {}\n\nChanged files ({}):\n{}\n\n{}",
        status.repo_name,
        status.branch,
        changed_files.len(),
        file_list,
        diff_context
    );

    let pack = ContextPack {
        system_prefix,
        user_prompt,
        selected_files: changed_files.clone(),
        index_stats: IndexStats::default(),
    };

    let model = resolve_provider_model(ai, AiRole::Fast).await;
    let empty_index = RepoIndex {
        indexed_at: 0,
        files: Vec::new(),
        edges: Vec::new(),
        ranks: HashMap::new(),
        stats: IndexStats::default(),
    };
    let ctx = RunContext {
        run_id: uuid::Uuid::new_v4().to_string(),
        task_id: "ai-commit-plan".to_string(),
        cancel: CancellationToken::new(),
        sink: noop_sink(),
        budgets: ExecutionBudgets::from_config(ai),
    };

    let call = ProviderCall {
        ai,
        role: AiRole::Fast,
        model: &model,
        pack: &pack,
        index: &empty_index,
        repo_root: Path::new(repo_path),
        allow_tools: false,
    };

    let out = invoke_provider_once(&call, &ctx)
        .await
        .map_err(|e| e.message())?;
    let commits = extract_and_validate_plan(&out.text, &changed_files)?;

    Ok(AiCommitPlanResponse {
        model_used: model,
        commits,
        impacted_doc_pages,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_recovers_missing_files_from_ai_commit_plan() {
        let changed = vec![
            "src/auth.rs".to_string(),
            "docs/02-architecture/index.md".to_string(),
            "Cargo.toml".to_string(),
        ];
        let raw = r#"```json
        {
          "commits": [
            { "message": "feat(auth): harden token validation", "files": ["src/auth.rs", "nonexistent.rs"] },
            { "message": "docs: update architecture guide", "files": ["docs/02-architecture/index.md"] }
          ]
        }
        ```"#;
        let plan = extract_and_validate_plan(raw, &changed).unwrap();
        assert_eq!(plan.len(), 2);
        assert_eq!(plan[0].files, vec!["src/auth.rs"]);
        assert!(plan[1]
            .files
            .contains(&"docs/02-architecture/index.md".to_string()));
        assert!(plan[1].files.contains(&"Cargo.toml".to_string()));
    }
}
