use docnook_core::harness::commits::{plan_ai_commits_with_drift, AiCommitPlanResponse};
use nooki_core::config::{config_guard, load_nooki_config, save_nooki_config};
use nooki_core::credentials::{authenticated, Purpose};
use nooki_core::projects::root as find_space_by_id;
use nooki_git::{
    abort_git_operation, add_remote, apply_stash, bisect_mark, bisect_reset, bisect_start,
    cherry_pick_commit, clone_repo, continue_git_operation, create_branch, create_stash,
    delete_branch, drop_stash, execute_commit_plan, get_bisect_state, get_commit_diff,
    get_commit_history, get_file_diff, get_project_conflicts, get_repo_status, git_fetch_all,
    git_pull, git_push, init_git_repo, inspect_directory, list_branches, list_stashes,
    remove_remote, reset_soft_commit, resolve_project_conflict, revert_commit, reword_commit,
    rewrite_history_plan, set_remote_url, switch_branch, BisectState, BisectVerdict, BranchInfo,
    CommitInfo, CommitPolicy, ExecutedCommit, GitOpOutcome, MultiPushResult, PathInspection,
    PlannedCommit, ProjectConflictChoice, ProjectConflictFile, RepoStatus, RewritePlanEntry,
    StashEntry,
};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::commands::spaces::add_local_repo;
use crate::commands::to_docnook_ai_config;
use crate::windows::broadcast_sync;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiCommitResult {
    pub model_used: String,
    pub commits: Vec<ExecutedCommit>,
}

fn resolve_repo_path(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<String, String> {
    if let Some(p) = repo_path.filter(|s| !s.trim().is_empty()) {
        return Ok(p);
    }
    let cfg = load_nooki_config()?;
    if let Some(sid) = space_id.or_else(|| cfg.active_space_id.clone()) {
        let target = find_space_by_id(&cfg, &sid)?;
        if nooki_core::projects::managed(&cfg, &sid)
            || (sid.contains("::root:")
                && !std::path::Path::new(&target.path).join(".git").exists())
        {
            return Err("Sélectionne un dépôt Git associé.".into());
        }
        return Ok(target.path.clone());
    }
    Err("Aucun projet Git sélectionné".to_string())
}

#[tauri::command]
pub async fn get_git_repo_status(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<RepoStatus, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || get_repo_status(&rp))
        .await
        .map_err(|e| format!("Statut Git interrompu: {e}"))?
}

#[tauri::command]
pub async fn get_git_file_diff(
    space_id: Option<String>,
    repo_path: Option<String>,
    file_path: String,
    status: String,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || get_file_diff(&rp, &file_path, &status))
        .await
        .map_err(|e| format!("Diff Git interrompu: {e}"))?
}

#[tauri::command]
pub async fn get_git_commit_history(
    space_id: Option<String>,
    repo_path: Option<String>,
    limit: Option<usize>,
    branch: Option<String>,
) -> Result<Vec<CommitInfo>, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    let lim = limit.unwrap_or(40);
    tokio::task::spawn_blocking(move || get_commit_history(&rp, lim, branch.as_deref()))
        .await
        .map_err(|e| format!("Historique Git interrompu: {e}"))?
}

#[tauri::command]
pub async fn get_git_commit_diff(
    space_id: Option<String>,
    repo_path: Option<String>,
    hash: String,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || get_commit_diff(&rp, &hash))
        .await
        .map_err(|e| format!("Diff commit interrompu: {e}"))?
}

#[tauri::command]
pub async fn plan_ai_commits(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<AiCommitPlanResponse, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let rp = resolve_repo_path(space_id, repo_path)?;
    let ai = to_docnook_ai_config(&cfg);
    plan_ai_commits_with_drift(&rp, &ai, &cfg.ai.commit_language).await
}

#[tauri::command]
pub async fn execute_git_commit_plan(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    commits: Vec<PlannedCommit>,
) -> Result<Vec<ExecutedCommit>, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || {
        execute_commit_plan(&rp, &commits, CommitPolicy::FullProject)
    })
    .await
    .map_err(|e| format!("Exécution commit interrompue: {e}"))??;

    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn ai_commit_now(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<AiCommitResult, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let ai = to_docnook_ai_config(&cfg);
    let plan = plan_ai_commits_with_drift(&rp, &ai, &cfg.ai.commit_language).await?;
    let planned_commits = plan.commits.clone();
    let executed = tokio::task::spawn_blocking(move || {
        execute_commit_plan(&rp, &planned_commits, CommitPolicy::FullProject)
    })
    .await
    .map_err(|e| format!("Commit IA interrompu: {e}"))??;

    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(AiCommitResult {
        model_used: plan.model_used,
        commits: executed,
    })
}

#[tauri::command]
pub fn git_add_remote(
    space_id: Option<String>,
    repo_path: Option<String>,
    name: String,
    url: String,
) -> Result<(), String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    add_remote(&rp, &name, &url)
}

#[tauri::command]
pub fn git_set_remote_url(
    space_id: Option<String>,
    repo_path: Option<String>,
    name: String,
    url: String,
) -> Result<(), String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    set_remote_url(&rp, &name, &url)
}

#[tauri::command]
pub fn git_remove_remote(
    space_id: Option<String>,
    repo_path: Option<String>,
    name: String,
) -> Result<(), String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    remove_remote(&rp, &name)
}

#[tauri::command]
pub async fn git_fetch_all_cmd(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let cfg = super::setup::project_config(&rp).await?;
    let res = tokio::task::spawn_blocking(move || git_fetch_all(&rp, &cfg.gitnook, &cfg.github))
        .await
        .map_err(|e| format!("Fetch interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_push_project(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    target: Option<String>,
    force: Option<bool>,
    force_with_lease: Option<bool>,
) -> Result<MultiPushResult, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let cfg = super::setup::project_config(&rp).await?;
    let tgt = target.unwrap_or_else(|| "__all__".to_string());
    let f = force.unwrap_or(false);
    let fwl = force_with_lease.unwrap_or(false);
    let res =
        tokio::task::spawn_blocking(move || git_push(&rp, &tgt, f, fwl, &cfg.gitnook, &cfg.github))
            .await
            .map_err(|e| format!("Push interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_pull_project(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    remote: Option<String>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let cfg = super::setup::project_config(&rp).await?;
    let res = tokio::task::spawn_blocking(move || {
        git_pull(&rp, remote.as_deref(), &cfg.gitnook, &cfg.github)
    })
    .await
    .map_err(|e| format!("Pull interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub fn inspect_directory_cmd(path: String) -> PathInspection {
    inspect_directory(&path)
}

#[tauri::command]
pub async fn init_git_project(
    app: AppHandle,
    parent_dir: String,
    folder_name: Option<String>,
    default_branch: String,
    create_readme: bool,
    initial_commit: bool,
) -> Result<docnook_core::models::RepoSummary, String> {
    let parent_for_cfg = parent_dir.clone();
    let created_path = tokio::task::spawn_blocking(move || {
        init_git_repo(
            &parent_dir,
            folder_name.as_deref(),
            &default_branch,
            create_readme,
            initial_commit,
        )
    })
    .await
    .map_err(|e| format!("Initialisation Git interrompue: {e}"))??;

    {
        let _guard = config_guard()?;
        let mut cfg = load_nooki_config()?;
        if !parent_for_cfg.trim().is_empty() {
            cfg.default_clone_dir = parent_for_cfg;
            let _ = save_nooki_config(&cfg);
        }
    }
    add_local_repo(app, created_path)
}

#[tauri::command]
pub async fn clone_remote_project(
    app: AppHandle,
    window: tauri::WebviewWindow,
    url: String,
    parent_dir: String,
    folder_name: String,
    project_id: Option<String>,
) -> Result<docnook_core::models::RepoSummary, String> {
    if let Some(id) = &project_id {
        if window.label() != "main" || !load_nooki_config()?.spaces.iter().any(|s| &s.id == id) {
            return Err("Projet indisponible".into());
        }
        let parsed = reqwest::Url::parse(&url).map_err(|_| "URL invalide")?;
        if parsed.scheme() != "https"
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.query().is_some()
            || parsed.fragment().is_some()
        {
            return Err("URL HTTPS sans identifiants requise".into());
        }
    }
    let cfg = super::setup::git_config(std::slice::from_ref(&url)).await?;
    let parent_for_cfg = parent_dir.clone();
    let cloned_path = tokio::task::spawn_blocking(move || {
        clone_repo(
            &url,
            &parent_dir,
            &folder_name,
            &cfg.gitnook,
            &cfg.github,
            None,
        )
    })
    .await
    .map_err(|e| format!("Clonage interrompu: {e}"))??;

    {
        let _guard = config_guard()?;
        let mut cfg2 = load_nooki_config()?;
        if let Some(project) = project_id {
            let id = nooki_core::projects::attach(
                &mut cfg2,
                &project,
                std::path::Path::new(&cloned_path),
                None,
            )?;
            let summary = super::build_project_summary(find_space_by_id(&cfg2, &id)?);
            save_nooki_config(&cfg2)?;
            broadcast_sync(&app, "nooki:config-updated", &cfg2);
            return Ok(summary);
        }
        if !parent_for_cfg.trim().is_empty() {
            cfg2.default_clone_dir = parent_for_cfg;
            let _ = save_nooki_config(&cfg2);
        }
    }
    add_local_repo(app, cloned_path)
}

// ── Advanced Git: History, Branches, Stash, Bisect & Conflicts ───────

#[tauri::command]
pub async fn git_reword_commit(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    hash: String,
    new_message: String,
) -> Result<GitOpOutcome, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || reword_commit(&rp, &hash, &new_message))
        .await
        .map_err(|e| format!("Renommage commit interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_rewrite_history(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    base_commit: Option<String>,
    entries: Vec<RewritePlanEntry>,
    autostash: Option<bool>,
) -> Result<GitOpOutcome, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let auto = autostash.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || {
        rewrite_history_plan(&rp, base_commit.as_deref(), &entries, auto)
    })
    .await
    .map_err(|e| format!("Réorganisation historique interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_cherry_pick(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    hash: String,
) -> Result<GitOpOutcome, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || cherry_pick_commit(&rp, &hash))
        .await
        .map_err(|e| format!("Cherry-pick interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_revert_commit(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    hash: String,
) -> Result<GitOpOutcome, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || revert_commit(&rp, &hash))
        .await
        .map_err(|e| format!("Revert interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_reset_soft(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    target_ref: String,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || reset_soft_commit(&rp, &target_ref))
        .await
        .map_err(|e| format!("Reset soft interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_get_project_conflicts(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<Vec<ProjectConflictFile>, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || get_project_conflicts(&rp))
        .await
        .map_err(|e| format!("Lecture conflits interrompue: {e}"))?
}

#[tauri::command]
pub async fn git_resolve_project_conflict(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    file_path: String,
    choice: ProjectConflictChoice,
) -> Result<(), String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    tokio::task::spawn_blocking(move || resolve_project_conflict(&rp, &file_path, choice))
        .await
        .map_err(|e| format!("Résolution conflit interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(())
}

#[tauri::command]
pub async fn git_continue_operation(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<GitOpOutcome, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || continue_git_operation(&rp))
        .await
        .map_err(|e| format!("Reprise opération interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_abort_operation(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || abort_git_operation(&rp))
        .await
        .map_err(|e| format!("Annulation opération interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_list_branches(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<Vec<BranchInfo>, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || list_branches(&rp))
        .await
        .map_err(|e| format!("Liste des branches interrompue: {e}"))?
}

#[tauri::command]
pub async fn git_switch_branch(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    name: String,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || switch_branch(&rp, &name))
        .await
        .map_err(|e| format!("Changement de branche interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_create_branch(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    name: String,
    start_point: Option<String>,
    checkout: Option<bool>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let co = checkout.unwrap_or(true);
    let res =
        tokio::task::spawn_blocking(move || create_branch(&rp, &name, start_point.as_deref(), co))
            .await
            .map_err(|e| format!("Création de branche interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_delete_branch(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    name: String,
    force: Option<bool>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let f = force.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || delete_branch(&rp, &name, f))
        .await
        .map_err(|e| format!("Suppression de branche interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_list_stashes(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<Vec<StashEntry>, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || list_stashes(&rp))
        .await
        .map_err(|e| format!("Liste des stashs interrompue: {e}"))?
}

#[tauri::command]
pub async fn git_create_stash(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    message: Option<String>,
    include_untracked: Option<bool>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let inc = include_untracked.unwrap_or(true);
    let res = tokio::task::spawn_blocking(move || create_stash(&rp, message.as_deref(), inc))
        .await
        .map_err(|e| format!("Création stash interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_apply_stash(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    index: usize,
    pop: Option<bool>,
) -> Result<GitOpOutcome, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let do_pop = pop.unwrap_or(true);
    let res = tokio::task::spawn_blocking(move || apply_stash(&rp, index, do_pop))
        .await
        .map_err(|e| format!("Application stash interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_drop_stash(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    index: usize,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || drop_stash(&rp, index))
        .await
        .map_err(|e| format!("Suppression stash interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_bisect_state(
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<BisectState, String> {
    let rp = resolve_repo_path(space_id, repo_path)?;
    tokio::task::spawn_blocking(move || get_bisect_state(&rp))
        .await
        .map_err(|e| format!("État bisect interrompu: {e}"))?
}

#[tauri::command]
pub async fn git_bisect_start(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    bad_ref: String,
    good_ref: String,
) -> Result<BisectState, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || bisect_start(&rp, &bad_ref, &good_ref))
        .await
        .map_err(|e| format!("Démarrage bisect interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_bisect_mark(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
    verdict: BisectVerdict,
) -> Result<BisectState, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || bisect_mark(&rp, verdict))
        .await
        .map_err(|e| format!("Étape bisect interrompue: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}

#[tauri::command]
pub async fn git_bisect_reset(
    app: AppHandle,
    space_id: Option<String>,
    repo_path: Option<String>,
) -> Result<String, String> {
    let rp = resolve_repo_path(space_id.clone(), repo_path)?;
    let res = tokio::task::spawn_blocking(move || bisect_reset(&rp))
        .await
        .map_err(|e| format!("Arrêt bisect interrompu: {e}"))??;
    if let Some(sid) = space_id {
        broadcast_sync(&app, "nooki:git-status-changed", sid);
    }
    Ok(res)
}
