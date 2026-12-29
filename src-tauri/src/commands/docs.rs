use nooki_core::credentials::{authenticated, Purpose};
use std::path::Path;
use std::sync::Arc;

use chrono::Utc;
use docnook_core::docs::{
    build_repo_workspace, create_doc_page, create_doc_page_with_content, delete_doc_page,
    init_docnook_repo, read_doc_page, save_doc_asset, save_doc_page, search_across_repos,
};
use docnook_core::git::{
    clone_repo, commit_doc_changes, get_doc_git_status, get_file_at_commit, get_file_history,
    pull_repo, push_repo, resolve_doc_conflict, restore_file_version,
};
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
    AiDocResult, AiRole, ApplyProposalItem, ApplyProposalsResult, BlueprintPageSpec, BootstrapPlan,
    CliAvailability, ConflictChoice, DocHealthReport, DocNookManifest, DocPageContent, DocPageMeta,
    GitCommitItem, GitDocStatus, PersistedRunSnapshot, RepoSummary, RepoWorkspaceData,
    RunHistoryItem, RunKind, SearchHit, StartHarnessJobResponse, SyncResult,
};
use nooki_core::config::{config_guard, find_space_by_id, load_nooki_config, save_nooki_config};
use nooki_core::models::SpaceKind;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use uuid::Uuid;

use crate::commands::spaces::add_local_repo;
use crate::commands::{
    allow_space_assets, build_project_summary, to_docnook_ai_config, to_docnook_gitnook_config,
    to_docnook_repo_entry,
};
use crate::watcher::MultiSpaceWatcher;
use crate::windows::broadcast_sync;

#[tauri::command]
pub async fn list_repos() -> Result<Vec<RepoSummary>, String> {
    let cfg = load_nooki_config()?;
    let projects: Vec<_> = cfg
        .spaces
        .into_iter()
        .filter(|s| s.kind == SpaceKind::Project)
        .collect();
    let mut tasks = tokio::task::JoinSet::new();
    for (index, entry) in projects.into_iter().enumerate() {
        tasks.spawn_blocking(move || (index, build_project_summary(&entry)));
    }
    let mut summaries = Vec::with_capacity(tasks.len());
    while let Some(res) = tasks.join_next().await {
        let (index, summary) = res.map_err(|e| format!("Résumé dépôt interrompu: {e}"))?;
        summaries.push((index, summary));
    }
    summaries.sort_by_key(|(index, _)| *index);
    Ok(summaries.into_iter().map(|(_, s)| s).collect())
}

#[tauri::command]
pub async fn open_repo_workspace(
    app: AppHandle,
    window: WebviewWindow,
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
) -> Result<RepoWorkspaceData, String> {
    let space = {
        let _guard = config_guard()?;
        let mut cfg = load_nooki_config()?;
        let space_ref = cfg
            .spaces
            .iter_mut()
            .find(|s| s.id == repo_id)
            .ok_or_else(|| format!("Dépôt introuvable: {repo_id}"))?;
        space_ref.last_opened_at = Some(Utc::now().timestamp());
        let cloned = space_ref.clone();
        save_nooki_config(&cfg)?;
        cloned
    };

    allow_space_assets(&app, &space)?;
    let _ = watcher.watch_space_for_window(
        app,
        window.label().to_string(),
        space.id.clone(),
        Path::new(&space.path),
        space.kind,
    );

    let space_bg = space.clone();
    tokio::task::spawn_blocking(move || {
        let summary = build_project_summary(&space_bg);
        let entry = to_docnook_repo_entry(&space_bg);
        build_repo_workspace(&entry, summary)
    })
    .await
    .map_err(|e| format!("Ouverture workspace interrompue: {e}"))?
}

#[tauri::command]
pub async fn refresh_repo_tree(repo_id: String) -> Result<RepoWorkspaceData, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || {
        let summary = build_project_summary(&space);
        let entry = to_docnook_repo_entry(&space);
        build_repo_workspace(&entry, summary)
    })
    .await
    .map_err(|e| format!("Actualisation workspace interrompue: {e}"))?
}

#[tauri::command]
pub fn init_docnook(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    name: String,
    icon: String,
    description: String,
    section_ids: Vec<String>,
) -> Result<DocNookManifest, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    watcher.mark_internal_write(&repo_id);
    let manifest = init_docnook_repo(
        Path::new(&space.path),
        &name,
        &icon,
        &description,
        &section_ids,
    )?;
    allow_space_assets(&app, &space)?;
    Ok(manifest)
}

#[tauri::command]
pub fn read_page(repo_id: String, rel_path: String) -> Result<DocPageContent, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    read_doc_page(Path::new(&space.path), &rel_path)
}

#[tauri::command]
pub fn save_page(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    rel_path: String,
    body: String,
    frontmatter: Option<DocPageMeta>,
) -> Result<i64, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write(&repo_id);
    save_doc_page(
        Path::new(&space.path),
        &rel_path,
        &body,
        frontmatter.as_ref(),
    )
}

#[tauri::command]
pub fn create_page(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    parent_dir: String,
    title: String,
    icon: String,
    as_folder_index: bool,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write(&repo_id);
    create_doc_page(
        Path::new(&space.path),
        &parent_dir,
        &title,
        &icon,
        as_folder_index,
    )
}

#[tauri::command]
pub fn create_page_with_content(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    parent_dir: String,
    title: String,
    icon: String,
    body: String,
    frontmatter: Option<DocPageMeta>,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write(&repo_id);
    create_doc_page_with_content(
        Path::new(&space.path),
        &parent_dir,
        &title,
        &icon,
        &body,
        frontmatter.as_ref(),
    )
}

#[tauri::command]
pub fn delete_page(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    rel_path: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write(&repo_id);
    delete_doc_page(Path::new(&space.path), &rel_path)
}

#[tauri::command]
pub fn save_asset(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    page_rel_path: String,
    filename: String,
    base64_data: String,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    watcher.mark_internal_write(&repo_id);
    let rel = save_doc_asset(
        Path::new(&space.path),
        &page_rel_path,
        &filename,
        &base64_data,
    )?;
    allow_space_assets(&app, &space)?;
    Ok(rel)
}

#[tauri::command]
pub async fn search_docs(query: String, limit: Option<usize>) -> Result<Vec<SearchHit>, String> {
    let cfg = load_nooki_config()?;
    let repos: Vec<_> = cfg
        .spaces
        .iter()
        .filter(|s| s.kind == SpaceKind::Project)
        .map(to_docnook_repo_entry)
        .collect();
    let max_hits = limit.unwrap_or(40);
    tokio::task::spawn_blocking(move || search_across_repos(&repos, &query, max_hits))
        .await
        .map_err(|e| format!("Recherche docs interrompue: {e}"))
}

#[tauri::command]
pub async fn git_doc_status(repo_id: String) -> Result<GitDocStatus, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || get_doc_git_status(Path::new(&space.path)))
        .await
        .map_err(|e| format!("Statut Git doc interrompu: {e}"))?
}

#[tauri::command]
pub async fn git_commit_docs(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    files: Vec<String>,
    message: String,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    watcher.mark_internal_write(&repo_id);
    let res = tokio::task::spawn_blocking(move || {
        commit_doc_changes(Path::new(&space.path), &files, &message)
    })
    .await
    .map_err(|e| format!("Commit doc interrompu: {e}"))??;
    broadcast_sync(&app, "nooki:git-status-changed", repo_id);
    Ok(res)
}

#[tauri::command]
pub async fn git_pull_repo(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    remote: Option<String>,
) -> Result<SyncResult, String> {
    let cfg = authenticated(Purpose::GitNook)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let gn = to_docnook_gitnook_config(&cfg);
    watcher.mark_internal_write(&repo_id);
    let res = tokio::task::spawn_blocking(move || {
        pull_repo(Path::new(&space.path), remote.as_deref(), &gn)
    })
    .await
    .map_err(|e| format!("Pull interrompu: {e}"))??;
    broadcast_sync(&app, "nooki:git-status-changed", repo_id);
    Ok(res)
}

#[tauri::command]
pub async fn git_push_repo(
    app: AppHandle,
    repo_id: String,
    remote: Option<String>,
) -> Result<SyncResult, String> {
    let cfg = authenticated(Purpose::GitNook)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let gn = to_docnook_gitnook_config(&cfg);
    let res = tokio::task::spawn_blocking(move || {
        push_repo(Path::new(&space.path), remote.as_deref(), &gn)
    })
    .await
    .map_err(|e| format!("Push interrompu: {e}"))??;
    broadcast_sync(&app, "nooki:git-status-changed", repo_id);
    Ok(res)
}

#[tauri::command]
pub async fn git_clone_and_add(
    app: AppHandle,
    url: String,
    target_parent_dir: String,
) -> Result<RepoSummary, String> {
    let cfg = authenticated(Purpose::GitNook)?;
    let gn = to_docnook_gitnook_config(&cfg);
    let cloned_path =
        tokio::task::spawn_blocking(move || clone_repo(&url, Path::new(&target_parent_dir), &gn))
            .await
            .map_err(|e| format!("Clonage interrompu: {e}"))??;
    add_local_repo(app, cloned_path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn git_file_history(
    repo_id: String,
    rel_path: String,
    limit: Option<usize>,
) -> Result<Vec<GitCommitItem>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let max_items = limit.unwrap_or(30);
    tokio::task::spawn_blocking(move || {
        get_file_history(Path::new(&space.path), &rel_path, max_items)
    })
    .await
    .map_err(|e| format!("Historique fichier interrompu: {e}"))?
}

#[tauri::command]
pub async fn git_file_at_commit(
    repo_id: String,
    commit_hash: String,
    rel_path: String,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || {
        get_file_at_commit(Path::new(&space.path), &commit_hash, &rel_path)
    })
    .await
    .map_err(|e| format!("Lecture version historique interrompue: {e}"))?
}

#[tauri::command]
pub async fn git_restore_file(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    commit_hash: String,
    rel_path: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    watcher.mark_internal_write(&repo_id);
    tokio::task::spawn_blocking(move || {
        restore_file_version(Path::new(&space.path), &commit_hash, &rel_path)
    })
    .await
    .map_err(|e| format!("Restauration fichier interrompue: {e}"))?
}

#[tauri::command]
pub async fn git_resolve_conflict(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    rel_path: String,
    choice: ConflictChoice,
    custom_content: Option<String>,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    watcher.mark_internal_write(&repo_id);
    tokio::task::spawn_blocking(move || {
        resolve_doc_conflict(
            Path::new(&space.path),
            &rel_path,
            choice,
            custom_content.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Résolution conflit interrompue: {e}"))?
}

// ── AI Documentation Harness ──────────────────────────────────────────

#[tauri::command]
pub async fn check_ai_availability() -> CliAvailability {
    harness::check_cli_availability().await
}

#[tauri::command]
pub async fn refresh_ai_availability() -> CliAvailability {
    harness::check_cli_availability_with_refresh(true).await
}

#[tauri::command]
pub async fn ai_edit_doc_page(
    repo_id: String,
    rel_path: String,
    current_body: Option<String>,
    instruction: String,
) -> Result<AiDocResult, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
    harness::ai_edit_page(
        Path::new(&space.path),
        &rel_path,
        current_body.as_deref(),
        &instruction,
        &cfg.locale,
        &ai,
    )
    .await
}

#[tauri::command]
pub async fn ai_generate_doc_page(
    repo_id: String,
    section_dir: String,
    instruction: String,
) -> Result<AiDocResult, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
    harness::ai_generate_page(
        Path::new(&space.path),
        &section_dir,
        &instruction,
        &cfg.locale,
        &ai,
    )
    .await
}

#[tauri::command]
pub async fn start_ai_edit_job(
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
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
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
        budgets: ExecutionBudgets::from_config(&ai),
        cancel,
        sink,
    };

    tokio::spawn(async move {
        let _ = ai_edit_page_streamed(
            &EditPageRequest {
                repo_root: Path::new(&space.path),
                rel_path: &rel_path,
                current_body: current_body.as_deref(),
                instruction: &instruction,
                locale: &cfg.locale,
                ai: &ai,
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
pub async fn start_ai_generate_job(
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
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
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
        budgets: ExecutionBudgets::from_config(&ai),
        cancel,
        sink,
    };

    tokio::spawn(async move {
        let _ = ai_generate_page_streamed(
            &GeneratePageRequest {
                repo_root: Path::new(&space.path),
                section_dir: &section_dir,
                instruction: &instruction,
                locale: &cfg.locale,
                ai: &ai,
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
pub fn cancel_harness_job(manager: State<'_, Arc<HarnessManager>>, run_id: String) -> bool {
    manager.cancel_run(&run_id)
}

#[tauri::command]
pub async fn get_repo_index_summary(repo_id: String) -> Result<RepoIndexSummary, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || {
        let index = index_repository(Path::new(&space.path))?;
        Ok(index.summary())
    })
    .await
    .map_err(|e| format!("Indexation interrompue: {e}"))?
}

#[tauri::command]
pub async fn compute_doc_health(repo_id: String) -> Result<DocHealthReport, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    tokio::task::spawn_blocking(move || compute_repo_doc_health(Path::new(&space.path)))
        .await
        .map_err(|e| format!("Analyse de santé documentaire interrompue: {e}"))?
}

#[tauri::command]
pub async fn propose_bootstrap_plan(
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
) -> Result<BootstrapPlan, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
    let run_id = format!("blueprint:{repo_id}");
    let cancel = manager.register_run(&run_id);
    let result = propose_bootstrap_blueprint(Path::new(&space.path), &cfg.locale, &ai, cancel)
        .await
        .map_err(String::from);
    manager.finish_run(&run_id);
    result
}

#[tauri::command]
pub async fn start_bootstrap_run(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    pages: Vec<BlueprintPageSpec>,
    auto_apply_auto_pages: Option<bool>,
) -> Result<StartHarnessJobResponse, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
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
            if let Some(w) = watcher_app.try_state::<MultiSpaceWatcher>() {
                w.mark_internal_write(&repo_id);
            }
        }
        let _ = execute_multi_page_run(MultiPageRunRequest {
            repo_root: Path::new(&space.path),
            run_id: &run_id_bg,
            kind: RunKind::Bootstrap,
            specs,
            locale: &cfg.locale,
            ai: &ai,
            auto_apply_auto_pages: auto_apply,
            cancel,
            sink,
        })
        .await;
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<MultiSpaceWatcher>() {
                w.mark_internal_write(&repo_id);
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
pub async fn start_drift_sync_run(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    rel_paths: Vec<String>,
    auto_apply_auto_pages: Option<bool>,
) -> Result<StartHarnessJobResponse, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
    let run_id = Uuid::new_v4().to_string();
    let repo_path_owned = space.path.clone();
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
            if let Some(w) = watcher_app.try_state::<MultiSpaceWatcher>() {
                w.mark_internal_write(&repo_id);
            }
        }
        let _ = execute_multi_page_run(MultiPageRunRequest {
            repo_root: Path::new(&space.path),
            run_id: &run_id_bg,
            kind: RunKind::DriftSync,
            specs,
            locale: &cfg.locale,
            ai: &ai,
            auto_apply_auto_pages: auto_apply,
            cancel,
            sink,
        })
        .await;
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<MultiSpaceWatcher>() {
                w.mark_internal_write(&repo_id);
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
pub async fn retry_failed_harness_run(
    app: AppHandle,
    manager: State<'_, Arc<HarnessManager>>,
    repo_id: String,
    failed_run_id: String,
    auto_apply_auto_pages: Option<bool>,
) -> Result<StartHarnessJobResponse, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let space = find_space_by_id(&cfg, &repo_id)?.clone();
    let ai = to_docnook_ai_config(&cfg);
    let store = RunStore::open(Path::new(&space.path))?;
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
            if let Some(w) = watcher_app.try_state::<MultiSpaceWatcher>() {
                w.mark_internal_write(&repo_id);
            }
        }
        let _ = execute_multi_page_run(MultiPageRunRequest {
            repo_root: Path::new(&space.path),
            run_id: &run_id_bg,
            kind: prev_kind,
            specs,
            locale: &cfg.locale,
            ai: &ai,
            auto_apply_auto_pages: auto_apply,
            cancel,
            sink,
        })
        .await;
        if auto_apply {
            if let Some(w) = watcher_app.try_state::<MultiSpaceWatcher>() {
                w.mark_internal_write(&repo_id);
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
pub fn get_latest_harness_run(repo_id: String) -> Result<Option<PersistedRunSnapshot>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    let store = RunStore::open(Path::new(&space.path))?;
    store.load_latest_run()
}

#[tauri::command]
pub fn apply_harness_proposals(
    watcher: State<'_, MultiSpaceWatcher>,
    repo_id: String,
    items: Vec<ApplyProposalItem>,
    kind_label: String,
) -> Result<ApplyProposalsResult, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    watcher.mark_internal_write(&repo_id);
    apply_page_proposals(Path::new(&space.path), &items, &kind_label)
}

#[tauri::command]
pub fn list_harness_run_history(
    repo_id: String,
    limit: Option<usize>,
) -> Result<Vec<RunHistoryItem>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &repo_id)?;
    let store = RunStore::open(Path::new(&space.path))?;
    store.list_run_history(limit.unwrap_or(25))
}
