mod ai;
mod config;
mod docs;
mod fsutil;
mod git;
mod gitnook;
mod models;
mod watcher;

use std::collections::HashSet;
use std::fs;
use std::path::Path;

use chrono::Utc;
use tauri::{AppHandle, Manager, State};
use uuid::Uuid;

use crate::config::{config_guard, find_repo_by_id, load_config, save_config};
use crate::docs::{
    build_repo_workspace, count_docs, create_doc_page, create_doc_page_with_content,
    delete_doc_page, effective_assets_dir, effective_docs_dir, effective_root_files,
    init_docnook_repo, load_manifest, read_doc_page, save_doc_asset, save_doc_page,
    scan_parent_folder, search_across_repos,
};
use crate::git::{
    clone_repo, commit_doc_changes, get_doc_git_status, get_file_at_commit, get_file_history,
    pull_repo, push_repo, quick_git_summary, resolve_doc_conflict, restore_file_version,
};
use crate::models::{
    AiDocResult, AppConfig, CliAvailability, ConflictChoice, DocNookManifest, DocPageContent,
    DocPageMeta, GitCommitItem, GitDocStatus, GitNookConnectionInfo, RemoteRepoItem, RepoEntry,
    RepoSummary, RepoWorkspaceData, ScannedRepoCandidate, SearchHit, SyncResult,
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
        ahead: git_sum.ahead,
        behind: git_sum.behind,
        has_remote: git_sum.has_remote,
        remotes: git_sum.remotes,
        last_commit_message: git_sum.last_commit_message,
        last_commit_timestamp: git_sum.last_commit_timestamp,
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
    repo_id: String,
    rel_path: String,
    body: String,
    frontmatter: Option<DocPageMeta>,
) -> Result<i64, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    save_doc_page(
        Path::new(&repo.path),
        &rel_path,
        &body,
        frontmatter.as_ref(),
    )
}

#[tauri::command]
fn create_page(
    repo_id: String,
    parent_dir: String,
    title: String,
    icon: String,
    as_folder_index: bool,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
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
    repo_id: String,
    parent_dir: String,
    title: String,
    icon: String,
    body: String,
    frontmatter: Option<DocPageMeta>,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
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
fn delete_page(repo_id: String, rel_path: String) -> Result<(), String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    delete_doc_page(Path::new(&repo.path), &rel_path)
}

#[tauri::command]
fn save_asset(
    repo_id: String,
    page_rel_path: String,
    filename: String,
    base64_data: String,
) -> Result<String, String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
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
fn git_restore_file(repo_id: String, commit_hash: String, rel_path: String) -> Result<(), String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
    restore_file_version(Path::new(&repo.path), &commit_hash, &rel_path)
}

#[tauri::command]
fn git_resolve_conflict(
    repo_id: String,
    rel_path: String,
    choice: ConflictChoice,
    custom_content: Option<String>,
) -> Result<(), String> {
    let cfg = load_config()?;
    let repo = find_repo_by_id(&cfg, &repo_id)?;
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
    ai::check_cli_availability().await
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
    ai::ai_edit_page(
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
    ai::ai_generate_page(
        Path::new(&repo.path),
        &section_dir,
        &instruction,
        &cfg.locale,
        &cfg.ai,
    )
    .await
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
            ai_edit_doc_page,
            ai_generate_doc_page,
        ])
        .run(tauri::generate_context!())
        .expect("error while running docnook application");
}
