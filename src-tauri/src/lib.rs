mod watcher;

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::Arc;

use chrono::Utc;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use docnook_core::config::{config_guard, find_repo_by_id, load_config, save_config};
use docnook_core::docs::{
    build_repo_workspace, count_docs, create_doc_page, create_doc_page_with_content,
    delete_doc_page, effective_assets_dir, effective_docs_dir, effective_root_files,
    init_docnook_repo, load_manifest, read_doc_page, save_doc_asset, save_doc_page,
    scan_parent_folder, search_across_repos,
};
use docnook_core::git::{
    clone_repo, commit_doc_changes, get_doc_git_status, get_file_at_commit, get_file_history,
    pull_repo, push_repo, quick_git_summary, resolve_doc_conflict, restore_file_version,
};
use docnook_core::gitnook;
use docnook_core::harness::{
    self, ai_edit_page_streamed, ai_generate_page_streamed,
    drift::compute_doc_health as compute_repo_doc_health,
    orchestrator::{
        apply_page_proposals, execute_multi_page_run, propose_bootstrap_blueprint,
        specs_from_blueprint, specs_from_drift, MultiPageRunRequest, RunStore,
    },
    runtime::{ExecutionBudgets, RunContext},
    EditPageRequest, GeneratePageRequest, HarnessManager,
};
use docnook_core::index::{index_repository, RepoIndexSummary};
use docnook_core::models::{
    AiDocResult, AiRole, AppConfig, ApplyProposalItem, ApplyProposalsResult, BlueprintPageSpec,
    BootstrapPlan, CliAvailability, ConflictChoice, DocHealthReport, DocNookManifest,
    DocPageContent, DocPageMeta, GitCommitItem, GitDocStatus, GitNookConnectionInfo,
    PersistedRunSnapshot, RemoteRepoItem, RepoEntry, RepoSummary, RepoWorkspaceData,
    RunHistoryItem, RunKind, ScannedRepoCandidate, SearchHit, StartHarnessJobResponse, SyncResult,
};

use crate::watcher::DocWatcherState;

fn allow_repo_assets(app: &AppHandle, repo_path: &Path) -> Result<(), String> {
    let manifest = load_manifest(repo_path);
    let docs_dir = repo_path.join(effective_docs_dir(manifest.as_ref()));
    let assets_dir = repo_path.join(effective_assets_dir(manifest.as_ref()));
    let mut directories = vec![docs_dir.clone()];
    if assets_dir != docs_dir {
        directories.push(assets_dir);
    }
    for directory in directories {
        if directory.is_dir() {
            app.asset_protocol_scope()
                .allow_directory(&directory, true)
                .map_err(|e| format!("Impossible d'autoriser les assets du dépôt: {e}"))?;
        }
    }
    for root_file in effective_root_files(manifest.as_ref()) {
        let path = repo_path.join(root_file);
        if path.is_file() {
            app.asset_protocol_scope()
                .allow_file(&path)
                .map_err(|e| format!("Impossible d'autoriser un fichier racine: {e}"))?;
        }
    }
    Ok(())
}

fn build_summary(entry: &RepoEntry) -> RepoSummary {
    let root = Path::new(&entry.path);
    let manifest = load_manifest(root);
    let initialized = manifest.is_some();
    let name = manifest
        .as_ref()
        .map(|m| m.name.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| entry.name.clone());
    let icon = manifest
        .as_ref()
        .map(|m| m.icon.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| entry.icon.clone());
    let description = manifest
        .as_ref()
        .map(|m| m.description.clone())
        .unwrap_or_default();
    let doc_count = if root.is_dir() {
        count_docs(root, manifest.as_ref())
    } else {
        0
    };
    let git_sum = if root.is_dir() {
        quick_git_summary(root)
    } else {
        Default::default()
    };

    RepoSummary {
        id: entry.id.clone(),
        name,
        path: entry.path.clone(),
        icon,
        description,
        initialized,
        doc_count,
        is_git_repo: git_sum.is_git_repo,
        branch: git_sum.branch,
        doc_dirty_count: git_sum.doc_dirty_count,
        code_dirty_count: git_sum.code_dirty_count,
        code_commits_since_doc: git_sum.code_commits_since_doc,
        recent_code_files: git_sum.recent_code_files,
        ahead: git_sum.ahead,
        behind: git_sum.behind,
        has_remote: git_sum.has_remote,
        remotes: git_sum.remotes,
        last_commit_message: git_sum.last_commit_message,
        last_commit_timestamp: git_sum.last_commit_timestamp,
        last_opened_at: entry.last_opened_at,
    }
}

#[tauri::command]
fn get_config() -> Result<AppConfig, String> {
    load_config()
}

#[tauri::command]
fn update_config(config: AppConfig) -> Result<AppConfig, String> {
    let _guard = config_guard()?;
    save_config(&config)?;
    Ok(config)
}

#[tauri::command]
async fn list_repos() -> Result<Vec<RepoSummary>, String> {
    let cfg = load_config()?;
    let repos = cfg.repos.clone();
    let mut tasks = tokio::task::JoinSet::new();
    for (index, entry) in repos.into_iter().enumerate() {
        tasks.spawn_blocking(move || (index, build_summary(&entry)));
    }

    let mut summaries = Vec::with_capacity(tasks.len());
    while let Some(result) = tasks.join_next().await {
        let (index, summary) = result.map_err(|e| format!("Resume de dépôt interrompu: {e}"))?;
        summaries.push((index, summary));
    }
    summaries.sort_by_key(|(index, _)| *index);
    Ok(summaries.into_iter().map(|(_, summary)| summary).collect())
}

#[tauri::command]
fn add_local_repo(path: String) -> Result<RepoSummary, String> {
    let p = Path::new(path.trim());
    if !p.is_dir() {
        return Err("Le dossier sélectionné est introuvable".to_string());
    }
    let canon = fs::canonicalize(p)
        .unwrap_or_else(|_| p.to_path_buf())
        .to_string_lossy()
        .to_string();

    let _guard = config_guard()?;
    let mut cfg = load_config()?;
    if let Some(existing) = cfg.repos.iter().find(|r| r.path == canon) {
        return Ok(build_summary(existing));
    }

    let manifest = load_manifest(Path::new(&canon));
    let folder_name = Path::new(&canon)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Projet")
        .to_string();
    let entry = RepoEntry {
        id: Uuid::new_v4().to_string(),
        name: manifest
            .as_ref()
            .map(|m| m.name.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or(folder_name),
        path: canon,
        icon: manifest
            .as_ref()
            .map(|m| m.icon.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "📚".to_string()),
        pinned: false,
        last_opened_at: Some(Utc::now().timestamp()),
    };

    let summary = build_summary(&entry);
    cfg.repos.push(entry);
    save_config(&cfg)?;
    Ok(summary)
}

#[tauri::command]
fn add_multiple_repos(paths: Vec<String>) -> Result<Vec<RepoSummary>, String> {
    let mut added = Vec::new();
    for path in paths {
        added.push(add_local_repo(path)?);
    }
    Ok(added)
}

#[tauri::command]
fn remove_repo(repo_id: String) -> Result<(), String> {
    let _guard = config_guard()?;
    let mut cfg = load_config()?;
    cfg.repos.retain(|r| r.id != repo_id);
    save_config(&cfg)
}

#[tauri::command]
async fn scan_folder(parent_path: String) -> Result<Vec<ScannedRepoCandidate>, String> {
    let cfg = load_config()?;
    let existing: HashSet<String> = cfg.repos.iter().map(|r| r.path.clone()).collect();
    tokio::task::spawn_blocking(move || scan_parent_folder(Path::new(&parent_path), &existing))
        .await
        .map_err(|e| format!("Scan de dossier interrompu: {e}"))?
}

#[tauri::command]
async fn open_repo_workspace(
    app: AppHandle,
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
) -> Result<RepoWorkspaceData, String> {
    let entry = {
        let _guard = config_guard()?;
        let mut cfg = load_config()?;
        let idx = cfg
            .repos
            .iter()
            .position(|r| r.id == repo_id)
            .ok_or_else(|| "Dépôt introuvable".to_string())?;
        cfg.repos[idx].last_opened_at = Some(Utc::now().timestamp());
        let entry = cfg.repos[idx].clone();
        save_config(&cfg)?;
        entry
    };
    allow_repo_assets(&app, Path::new(&entry.path))?;
    let watch_id = entry.id.clone();
    let watch_path = entry.path.clone();
    let data = tokio::task::spawn_blocking(move || {
        let summary = build_summary(&entry);
        build_repo_workspace(&entry, summary)
    })
    .await
    .map_err(|e| format!("Ouverture du workspace interrompue: {e}"))??;
    watcher.watch_repo(app, watch_id, Path::new(&watch_path))?;
    Ok(data)
}

/// Lightweight refresh of the active repository's doc tree and summary WITHOUT
/// recreating the filesystem watcher or rewriting `config.json`.
#[tauri::command]
async fn refresh_repo_tree(repo_id: String) -> Result<RepoWorkspaceData, String> {
    let cfg = load_config()?;
    let entry = find_repo_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || {
        let summary = build_summary(&entry);
        build_repo_workspace(&entry, summary)
    })
    .await
    .map_err(|e| format!("Actualisation du workspace interrompue: {e}"))?
}

#[tauri::command]
fn stop_watching(watcher: State<'_, DocWatcherState>) {
    watcher.stop();
}

#[tauri::command]
fn init_docnook(
    app: AppHandle,
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    name: String,
    icon: String,
    description: String,
    section_ids: Vec<String>,
) -> Result<DocNookManifest, String> {
    let _guard = config_guard()?;
    let mut cfg = load_config()?;
    let idx = cfg
        .repos
        .iter()
        .position(|r| r.id == repo_id)
        .ok_or_else(|| "Dépôt introuvable".to_string())?;
    let repo_path = cfg.repos[idx].path.clone();
    watcher.mark_internal_write();
    let manifest = init_docnook_repo(
        Path::new(&repo_path),
        &name,
        &icon,
        &description,
        &section_ids,
    )?;

    cfg.repos[idx].name = manifest.name.clone();
    cfg.repos[idx].icon = manifest.icon.clone();
    save_config(&cfg)?;

    watcher.watch_repo(app, repo_id, Path::new(&repo_path))?;
    Ok(manifest)
}

#[tauri::command]
fn read_page(repo_id: String, rel_path: String) -> Result<DocPageContent, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    read_doc_page(Path::new(&repo.path), &rel_path)
}

#[tauri::command]
fn save_page(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    rel_path: String,
    body: String,
    frontmatter: Option<DocPageMeta>,
) -> Result<i64, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    save_doc_page(
        Path::new(&repo.path),
        &rel_path,
        &body,
        frontmatter.as_ref(),
    )
}

#[tauri::command]
fn create_page(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    parent_dir: String,
    title: String,
    icon: String,
    as_folder_index: bool,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    create_doc_page(
        Path::new(&repo.path),
        &parent_dir,
        &title,
        &icon,
        as_folder_index,
    )
}

#[tauri::command]
fn create_page_with_content(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    parent_dir: String,
    title: String,
    icon: String,
    body: String,
    frontmatter: Option<DocPageMeta>,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    create_doc_page_with_content(
        Path::new(&repo.path),
        &parent_dir,
        &title,
        &icon,
        &body,
        frontmatter.as_ref(),
    )
}

#[tauri::command]
fn delete_page(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    rel_path: String,
) -> Result<(), String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    delete_doc_page(Path::new(&repo.path), &rel_path)
}

#[tauri::command]
fn save_asset(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    page_rel_path: String,
    filename: String,
    base64_data: String,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    save_doc_asset(
        Path::new(&repo.path),
        &page_rel_path,
        &filename,
        &base64_data,
    )
}

#[tauri::command]
async fn search_docs(query: String, limit: Option<usize>) -> Result<Vec<SearchHit>, String> {
    let cfg = load_config()?;
    let repos = cfg.repos.clone();
    tokio::task::spawn_blocking(move || search_across_repos(&repos, &query, limit.unwrap_or(40)))
        .await
        .map_err(|e| format!("Recherche interrompue: {e}"))
}

#[tauri::command]
fn git_doc_status(repo_id: String) -> Result<GitDocStatus, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    get_doc_git_status(Path::new(&repo.path))
}

#[tauri::command]
fn git_commit_docs(repo_id: String, files: Vec<String>, message: String) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    commit_doc_changes(Path::new(&repo.path), &files, &message)
}

#[tauri::command]
async fn git_pull_repo(repo_id: String, remote: Option<String>) -> Result<SyncResult, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let gitnook_cfg = cfg.gitnook.clone();
    tokio::task::spawn_blocking(move || {
        pull_repo(Path::new(&repo.path), remote.as_deref(), &gitnook_cfg)
    })
    .await
    .map_err(|e| format!("Tâche interrompue: {e}"))?
}

#[tauri::command]
async fn git_push_repo(repo_id: String, remote: Option<String>) -> Result<SyncResult, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let gitnook_cfg = cfg.gitnook.clone();
    tokio::task::spawn_blocking(move || {
        push_repo(Path::new(&repo.path), remote.as_deref(), &gitnook_cfg)
    })
    .await
    .map_err(|e| format!("Tâche interrompue: {e}"))?
}

#[tauri::command]
async fn git_clone_and_add(url: String, target_parent_dir: String) -> Result<RepoSummary, String> {
    let cfg = load_config()?;
    let gitnook_cfg = cfg.gitnook.clone();
    let dest = tokio::task::spawn_blocking(move || {
        clone_repo(&url, Path::new(&target_parent_dir), &gitnook_cfg)
    })
    .await
    .map_err(|e| format!("Clonage interrompu: {e}"))??;

    match add_local_repo(dest.to_string_lossy().to_string()) {
        Ok(summary) => Ok(summary),
        Err(error) => {
            if dest.exists() {
                if let Err(cleanup_error) = fs::remove_dir_all(&dest) {
                    return Err(format!(
                        "{error}; nettoyage du clonage impossible: {cleanup_error}"
                    ));
                }
            }
            Err(error)
        }
    }
}

#[tauri::command]
fn git_file_history(
    repo_id: String,
    rel_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitItem>, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    get_file_history(Path::new(&repo.path), &rel_path, limit.unwrap_or(30))
}

#[tauri::command]
fn git_file_at_commit(
    repo_id: String,
    commit_hash: String,
    rel_path: String,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    get_file_at_commit(Path::new(&repo.path), &commit_hash, &rel_path)
}

#[tauri::command]
fn git_restore_file(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    commit_hash: String,
    rel_path: String,
) -> Result<(), String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    restore_file_version(Path::new(&repo.path), &commit_hash, &rel_path)
}

#[tauri::command]
fn git_resolve_conflict(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    rel_path: String,
    choice: ConflictChoice,
    custom_content: Option<String>,
) -> Result<(), String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    resolve_doc_conflict(
        Path::new(&repo.path),
        &rel_path,
        choice,
        custom_content.as_deref(),
    )
}

#[tauri::command]
async fn test_gitnook_connection(
    url: String,
    token: String,
) -> Result<GitNookConnectionInfo, String> {
    gitnook::test_connection(&url, &token).await
}

#[tauri::command]
async fn list_gitnook_repos() -> Result<Vec<RemoteRepoItem>, String> {
    let cfg = load_config()?;
    gitnook::list_repos(&cfg.gitnook).await
}

#[tauri::command]
async fn check_ai_availability() -> CliAvailability {
    harness::check_cli_availability().await
}

#[tauri::command]
async fn refresh_ai_availability() -> CliAvailability {
    harness::check_cli_availability_with_refresh(true).await
}

#[tauri::command]
async fn ai_edit_doc_page(
    repo_id: String,
    rel_path: String,
    current_body: Option<String>,
    instruction: String,
) -> Result<AiDocResult, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    harness::ai_edit_page(
        Path::new(&repo.path),
        &rel_path,
        current_body.as_deref(),
        &instruction,
        &cfg.locale,
        &cfg.ai,
    )
    .await
}

#[tauri::command]
async fn ai_generate_doc_page(
    repo_id: String,
    section_dir: String,
    instruction: String,
) -> Result<AiDocResult, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    harness::ai_generate_page(
        Path::new(&repo.path),
        &section_dir,
        &instruction,
        &cfg.locale,
        &cfg.ai,
    )
    .await
}

#[tauri::command]
async fn start_ai_edit_job(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    rel_path: String,
    current_body: Option<String>,
    instruction: String,
    role: Option<AiRole>,
) -> Result<StartHarnessJobResponse, String> {
    if instruction.trim().is_empty() {
        return Err("Instruction IA vide".to_string());
    }
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let run_id = Uuid::new_v4().to_string();
    let task_id = format!("{run_id}:1");
    let cancel = manager.register_run(&run_id);
    let mgr = Arc::clone(&manager);
    let run_id_bg = run_id.clone();
    let emit_app = app.clone();
    let sink = Arc::new(move |ev| {
        let _ = emit_app.emit("harness://event", &ev);
    });

    let ctx = RunContext {
        run_id: run_id.clone(),
        task_id: task_id.clone(),
        budgets: ExecutionBudgets::from_config(&cfg.ai),
        cancel,
        sink,
    };

    tokio::spawn(async move {
        let _ = ai_edit_page_streamed(
            &EditPageRequest {
                repo_root: Path::new(&repo.path),
                rel_path: &rel_path,
                current_body: current_body.as_deref(),
                instruction: &instruction,
                locale: &cfg.locale,
                ai: &cfg.ai,
                role: role.unwrap_or(AiRole::Fast),
            },
            &ctx,
        )
        .await;
        mgr.finish_run(&run_id_bg);
    });

    Ok(StartHarnessJobResponse { run_id, task_id })
}

#[tauri::command]
async fn start_ai_generate_job(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    section_dir: String,
    instruction: String,
    role: Option<AiRole>,
) -> Result<StartHarnessJobResponse, String> {
    if instruction.trim().is_empty() {
        return Err("Instruction IA vide".to_string());
    }
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let run_id = Uuid::new_v4().to_string();
    let task_id = format!("{run_id}:1");
    let cancel = manager.register_run(&run_id);
    let mgr = Arc::clone(&manager);
    let run_id_bg = run_id.clone();
    let emit_app = app.clone();
    let sink = Arc::new(move |ev| {
        let _ = emit_app.emit("harness://event", &ev);
    });

    let ctx = RunContext {
        run_id: run_id.clone(),
        task_id: task_id.clone(),
        budgets: ExecutionBudgets::from_config(&cfg.ai),
        cancel,
        sink,
    };

    tokio::spawn(async move {
        let _ = ai_generate_page_streamed(
            &GeneratePageRequest {
                repo_root: Path::new(&repo.path),
                section_dir: &section_dir,
                instruction: &instruction,
                locale: &cfg.locale,
                ai: &cfg.ai,
                role: role.unwrap_or(AiRole::Reasoning),
            },
            &ctx,
        )
        .await;
        mgr.finish_run(&run_id_bg);
    });

    Ok(StartHarnessJobResponse { run_id, task_id })
}

#[tauri::command]
fn cancel_harness_job(manager: State<'_, Arc<HarnessManager>>, run_id: String) -> bool {
    manager.cancel_run(&run_id)
}

#[tauri::command]
async fn get_repo_index_summary(repo_id: String) -> Result<RepoIndexSummary, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || {
        let index = index_repository(Path::new(&repo.path))?;
        Ok(index.summary())
    })
    .await
    .map_err(|e| format!("Indexation du dépôt interrompue: {e}"))?
}

#[tauri::command]
async fn compute_doc_health(repo_id: String) -> Result<DocHealthReport, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || compute_repo_doc_health(Path::new(&repo.path)))
        .await
        .map_err(|e| format!("Analyse de santé documentaire interrompue: {e}"))?
}

#[tauri::command]
async fn propose_bootstrap_plan(
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
) -> Result<BootstrapPlan, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let run_id = format!("blueprint:{repo_id}");
    let cancel = manager.register_run(&run_id);
    let result = propose_bootstrap_blueprint(Path::new(&repo.path), &cfg.locale, &cfg.ai, cancel)
        .await
        .map_err(String::from);
    manager.finish_run(&run_id);
    result
}

#[tauri::command]
async fn start_bootstrap_run(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    pages: Vec<BlueprintPageSpec>,
    auto_apply_auto_pages: Option<bool>,
) -> Result<StartHarnessJobResponse, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let run_id = Uuid::new_v4().to_string();
    let specs = specs_from_blueprint(&run_id, &pages, &cfg.locale);
    if specs.is_empty() {
        return Err("Aucune page sélectionnée dans le Blueprint".to_string());
    }
    let first_task_id = specs[0].task_id.clone();
    let cancel = manager.register_run(&run_id);
    let mgr = Arc::clone(&manager);
    let run_id_bg = run_id.clone();
    let emit_app = app.clone();
    let watcher_app = app.clone();
    let auto_apply = auto_apply_auto_pages.unwrap_or(false);
    let sink = Arc::new(move |ev| {
        let _ = emit_app.emit("harness://event", &ev);
    });

    tokio::spawn(async move {
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<DocWatcherState>() {
                w.mark_internal_write();
            }
        }
        let _ = execute_multi_page_run(MultiPageRunRequest {
            repo_root: Path::new(&repo.path),
            run_id: &run_id_bg,
            kind: RunKind::Bootstrap,
            specs,
            locale: &cfg.locale,
            ai: &cfg.ai,
            auto_apply_auto_pages: auto_apply,
            cancel,
            sink,
        })
        .await;
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<DocWatcherState>() {
                w.mark_internal_write();
            }
        }
        mgr.finish_run(&run_id_bg);
    });

    Ok(StartHarnessJobResponse {
        run_id,
        task_id: first_task_id,
    })
}

#[tauri::command]
async fn start_drift_sync_run(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    rel_paths: Vec<String>,
    auto_apply_auto_pages: Option<bool>,
) -> Result<StartHarnessJobResponse, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let run_id = Uuid::new_v4().to_string();
    let repo_path_owned = repo.path.clone();
    let run_id_for_specs = run_id.clone();
    let locale_for_specs = cfg.locale.clone();
    let specs = tokio::task::spawn_blocking(move || {
        specs_from_drift(
            Path::new(&repo_path_owned),
            &run_id_for_specs,
            &rel_paths,
            &locale_for_specs,
        )
    })
    .await
    .map_err(|e| format!("Préparation drift sync interrompue: {e}"))??;

    if specs.is_empty() {
        return Err("Aucune page en drift à synchroniser".to_string());
    }
    let first_task_id = specs[0].task_id.clone();
    let cancel = manager.register_run(&run_id);
    let mgr = Arc::clone(&manager);
    let run_id_bg = run_id.clone();
    let emit_app = app.clone();
    let watcher_app = app.clone();
    let auto_apply = auto_apply_auto_pages.unwrap_or(false);
    let sink = Arc::new(move |ev| {
        let _ = emit_app.emit("harness://event", &ev);
    });

    tokio::spawn(async move {
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<DocWatcherState>() {
                w.mark_internal_write();
            }
        }
        let _ = execute_multi_page_run(MultiPageRunRequest {
            repo_root: Path::new(&repo.path),
            run_id: &run_id_bg,
            kind: RunKind::DriftSync,
            specs,
            locale: &cfg.locale,
            ai: &cfg.ai,
            auto_apply_auto_pages: auto_apply,
            cancel,
            sink,
        })
        .await;
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<DocWatcherState>() {
                w.mark_internal_write();
            }
        }
        mgr.finish_run(&run_id_bg);
    });

    Ok(StartHarnessJobResponse {
        run_id,
        task_id: first_task_id,
    })
}

#[tauri::command]
async fn retry_failed_harness_run(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    failed_run_id: String,
    auto_apply_auto_pages: Option<bool>,
) -> Result<StartHarnessJobResponse, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?.clone();
    let store = RunStore::open(Path::new(&repo.path))?;
    let prev_kind = store
        .load_run(&failed_run_id)?
        .map(|r| r.kind)
        .unwrap_or(RunKind::Bootstrap);
    let mut specs = store.load_failed_specs(&failed_run_id)?;
    if specs.is_empty() {
        return Err("Aucune tâche en échec à relancer".to_string());
    }
    let new_run_id = Uuid::new_v4().to_string();
    for (idx, spec) in specs.iter_mut().enumerate() {
        spec.task_id = format!("{new_run_id}:{}", idx + 1);
    }
    let first_task_id = specs[0].task_id.clone();
    let cancel = manager.register_run(&new_run_id);
    let mgr = Arc::clone(&manager);
    let run_id_bg = new_run_id.clone();
    let emit_app = app.clone();
    let watcher_app = app.clone();
    let auto_apply = auto_apply_auto_pages.unwrap_or(false);
    let sink = Arc::new(move |ev| {
        let _ = emit_app.emit("harness://event", &ev);
    });

    tokio::spawn(async move {
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<DocWatcherState>() {
                w.mark_internal_write();
            }
        }
        let _ = execute_multi_page_run(MultiPageRunRequest {
            repo_root: Path::new(&repo.path),
            run_id: &run_id_bg,
            kind: prev_kind,
            specs,
            locale: &cfg.locale,
            ai: &cfg.ai,
            auto_apply_auto_pages: auto_apply,
            cancel,
            sink,
        })
        .await;
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<DocWatcherState>() {
                w.mark_internal_write();
            }
        }
        mgr.finish_run(&run_id_bg);
    });

    Ok(StartHarnessJobResponse {
        run_id: new_run_id,
        task_id: first_task_id,
    })
}

#[tauri::command]
fn get_latest_harness_run(repo_id: String) -> Result<Option<PersistedRunSnapshot>, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    let store = RunStore::open(Path::new(&repo.path))?;
    store.load_latest_run()
}

#[tauri::command]
fn apply_harness_proposals(
    watcher: State<'_, DocWatcherState>,
    repo_id: String,
    items: Vec<ApplyProposalItem>,
    kind_label: String,
) -> Result<ApplyProposalsResult, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write();
    apply_page_proposals(Path::new(&repo.path), &items, &kind_label)
}

#[tauri::command]
fn list_harness_run_history(
    repo_id: String,
    limit: Option<usize>,
) -> Result<Vec<RunHistoryItem>, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    let store = RunStore::open(Path::new(&repo.path))?;
    store.list_run_history(limit.unwrap_or(25))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let cfg = load_config().map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            for repo in cfg.repos {
                allow_repo_assets(app.handle(), Path::new(&repo.path))
                    .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
            }
            Ok(())
        })
        .manage(DocWatcherState::default())
        .manage(Arc::new(HarnessManager::default()))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_config,
            update_config,
            list_repos,
            add_local_repo,
            add_multiple_repos,
            remove_repo,
            scan_folder,
            open_repo_workspace,
            refresh_repo_tree,
            stop_watching,
            init_docnook,
            read_page,
            save_page,
            create_page,
            create_page_with_content,
            delete_page,
            save_asset,
            search_docs,
            git_doc_status,
            git_commit_docs,
            git_pull_repo,
            git_push_repo,
            git_clone_and_add,
            git_file_history,
            git_file_at_commit,
            git_restore_file,
            git_resolve_conflict,
            test_gitnook_connection,
            list_gitnook_repos,
            check_ai_availability,
            refresh_ai_availability,
            ai_edit_doc_page,
            ai_generate_doc_page,
            start_ai_edit_job,
            start_ai_generate_job,
            cancel_harness_job,
            get_repo_index_summary,
            compute_doc_health,
            propose_bootstrap_plan,
            start_bootstrap_run,
            start_drift_sync_run,
            retry_failed_harness_run,
            get_latest_harness_run,
            apply_harness_proposals,
            list_harness_run_history,
        ])
        .run(tauri::generate_context!())
        .expect("error while running docnook application");
}
