use nooki_core::credentials::{authenticated, Purpose};
use std::path::{Path, PathBuf};

use docnook_core::harness::triage::{suggest_dump_triage, DumpTriageSuggestion};
use nooki_core::config::{config_guard, find_space_by_id, load_nooki_config, save_nooki_config};
use nooki_core::icons::pick_space_color;
use nooki_core::models::{SpaceEntry, SpaceKind};
use nooki_forge::resolve_github_token;
use nooki_git::{
    add_remote, clone_repo, commit_and_sync_vault, get_vault_git_status, init_vault_repo,
    resolve_vault_conflicts, set_remote_url, VaultConflictResolution, VaultGitStatusInfo,
    VaultSyncResult,
};
use nooki_notes::{
    add_dump_entry, add_task, append_quick_capture, build_grimoire_card, create_folder,
    create_note, delete_note, delete_task, ensure_default_sanctuary, get_backlinks, index_grimoire,
    list_dump_entries, list_file_tree, list_global_tasks, list_project_tasks, list_tasks,
    move_dump_entry_to_grimoire, move_dump_entry_to_project_doc, read_grimoire_meta, read_note,
    rename_note, save_pasted_image, search_notes, toggle_task, update_dump_entry_content,
    update_dump_entry_status, write_grimoire_meta, write_note, BacklinkItem, DumpEntry,
    FileTreeNode, GlobalTodoItem, GrimoireCard, GrimoireMeta, GrimoireSettingsUpdate,
    NoteIndexItem, NoteSearchResult, TodoItem,
};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::commands::{allow_space_assets, to_docnook_ai_config};
use crate::watcher::MultiSpaceWatcher;
use crate::windows::broadcast_sync;

fn ensure_sanctuary_path() -> Result<(String, PathBuf), String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let sid = ensure_default_sanctuary(&mut cfg)?;
    save_nooki_config(&cfg)?;
    let space = find_space_by_id(&cfg, &sid)?;
    Ok((sid, PathBuf::from(&space.path)))
}

#[tauri::command]
pub fn list_grimoire_cards(app: AppHandle) -> Result<Vec<GrimoireCard>, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let _ = ensure_default_sanctuary(&mut cfg);
    let _ = save_nooki_config(&cfg);
    let sid = cfg.sanctuary_space_id.as_deref();
    let mut cards = Vec::new();
    for s in &cfg.spaces {
        if s.kind == SpaceKind::Grimoire || s.kind == SpaceKind::Sanctuary {
            let _ = allow_space_assets(&app, s);
            cards.push(build_grimoire_card(s, sid));
        }
    }
    Ok(cards)
}

#[tauri::command]
pub fn add_existing_grimoire(app: AppHandle, path: String) -> Result<GrimoireCard, String> {
    let target = PathBuf::from(path.trim());
    if !target.is_dir() {
        return Err("Le dossier sélectionné n'existe pas".to_string());
    }
    let canon = target
        .canonicalize()
        .unwrap_or(target)
        .to_string_lossy()
        .to_string();

    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(existing) = cfg.spaces.iter().find(|s| s.path == canon) {
        let _ = allow_space_assets(&app, existing);
        return Ok(build_grimoire_card(
            existing,
            cfg.sanctuary_space_id.as_deref(),
        ));
    }

    let meta = read_grimoire_meta(Path::new(&canon));
    let folder = Path::new(&canon)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Grimoire")
        .to_string();
    let entry = SpaceEntry {
        id: Uuid::new_v4().to_string(),
        kind: SpaceKind::Grimoire,
        name: meta.name.unwrap_or(folder),
        path: canon,
        color: Some(pick_space_color(cfg.spaces.len())),
        emoji: meta.emoji.or_else(|| Some("📓".to_string())),
        icon_file: None,
        lucide_icon: None,
        push_target: "__all__".to_string(),
        pinned: false,
        group_id: None,
        sort_order: cfg.spaces.len() as i32,
        pinned_paths: Vec::new(),
        auto_sync_enabled: false,
        auto_sync_interval_secs: 300,
        linked_grimoire_id: None,
        tickets_storage: nooki_core::models::TicketStorageMode::default(),
        last_opened_at: Some(chrono::Utc::now().timestamp()),
    };
    let _ = allow_space_assets(&app, &entry);
    let card = build_grimoire_card(&entry, cfg.sanctuary_space_id.as_deref());
    cfg.spaces.push(entry);
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(card)
}

#[tauri::command]
pub fn create_new_grimoire(
    app: AppHandle,
    path: String,
    name: Option<String>,
    description: Option<String>,
    emoji: Option<String>,
    visibility: Option<String>,
    remote_url: Option<String>,
) -> Result<GrimoireCard, String> {
    let target = PathBuf::from(path.trim());
    init_vault_repo(&target, remote_url.as_deref())?;
    if name.is_some() || description.is_some() || emoji.is_some() || visibility.is_some() {
        let meta = GrimoireMeta {
            name: name.clone(),
            description,
            emoji: emoji.clone(),
            visibility,
            ..Default::default()
        };
        write_grimoire_meta(&target, &meta)?;
    }
    add_existing_grimoire(app, target.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn clone_grimoire_cmd(
    app: AppHandle,
    url: String,
    parent_dir: String,
    folder_name: String,
) -> Result<GrimoireCard, String> {
    let cfg = authenticated(Purpose::Git)?;
    let cloned = tokio::task::spawn_blocking(move || {
        let gh_tok = resolve_github_token(&cfg.github).map(|(t, _)| t);
        clone_repo(
            &url,
            &parent_dir,
            &folder_name,
            &cfg.gitnook,
            &cfg.github,
            gh_tok.as_deref(),
        )
    })
    .await
    .map_err(|e| format!("Clonage grimoire interrompu: {e}"))??;
    add_existing_grimoire(app, cloned)
}

#[tauri::command]
pub fn update_grimoire_settings_cmd(
    app: AppHandle,
    update: GrimoireSettingsUpdate,
) -> Result<GrimoireCard, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let sid = cfg.sanctuary_space_id.clone();
    let entry = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == update.id && s.kind != SpaceKind::Project)
        .ok_or_else(|| "Grimoire introuvable".to_string())?;

    if let Some(enabled) = update.auto_sync_enabled {
        entry.auto_sync_enabled = enabled;
    }
    if let Some(interval) = update.auto_sync_interval_secs {
        entry.auto_sync_interval_secs = interval.max(30);
    }

    let repo_path = PathBuf::from(&entry.path);
    let mut meta = read_grimoire_meta(&repo_path);
    if let Some(v) = update.name.filter(|s| !s.trim().is_empty()) {
        entry.name = v.trim().to_string();
        meta.name = Some(entry.name.clone());
    }
    if let Some(v) = update.slug {
        meta.slug = Some(v);
    }
    if let Some(v) = update.description {
        meta.description = Some(v);
    }
    if let Some(v) = update.emoji.filter(|s| !s.trim().is_empty()) {
        entry.emoji = Some(v.clone());
        meta.emoji = Some(v);
    }
    if let Some(v) = update.visibility {
        meta.visibility = Some(v);
    }
    if let Some(v) = update.assets_dir {
        meta.assets_dir = Some(v);
    }
    if let Some(v) = update.capture_mode {
        meta.capture_mode = Some(v);
    }
    if let Some(v) = update.journal_dir {
        meta.journal_dir = Some(v);
    }
    if let Some(v) = update.inbox_file {
        meta.inbox_file = Some(v);
    }
    write_grimoire_meta(&repo_path, &meta)?;

    if let Some(remote) = update.remote_url.filter(|u| !u.trim().is_empty()) {
        let rp = entry.path.clone();
        if add_remote(&rp, "origin", &remote).is_err() {
            set_remote_url(&rp, "origin", &remote)?;
        }
    }

    let card = build_grimoire_card(entry, sid.as_deref());
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(card)
}

#[tauri::command]
pub fn toggle_pinned_note(
    app: AppHandle,
    grimoire_id: String,
    rel_path: String,
) -> Result<Vec<String>, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == grimoire_id)
        .ok_or_else(|| "Grimoire introuvable".to_string())?;
    if let Some(pos) = space.pinned_paths.iter().position(|p| p == &rel_path) {
        space.pinned_paths.remove(pos);
    } else {
        space.pinned_paths.push(rel_path);
    }
    let pinned = space.pinned_paths.clone();
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(pinned)
}

#[tauri::command]
pub fn list_note_tree(grimoire_id: String) -> Result<Vec<FileTreeNode>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    let root = Path::new(&space.path);
    let meta = read_grimoire_meta(root);
    let assets = meta.assets_dir.as_deref().unwrap_or("assets");
    list_file_tree(root, assets)
}

#[tauri::command]
pub fn index_grimoire_notes(grimoire_id: String) -> Result<Vec<NoteIndexItem>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    let root = Path::new(&space.path);
    let meta = read_grimoire_meta(root);
    let assets = meta.assets_dir.as_deref().unwrap_or("assets");
    index_grimoire(root, assets)
}

#[tauri::command]
pub fn read_note_file(grimoire_id: String, rel_path: String) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    read_note(Path::new(&space.path), &rel_path)
}

#[tauri::command]
pub fn write_note_file(
    watcher: State<'_, MultiSpaceWatcher>,
    grimoire_id: String,
    rel_path: String,
    content: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    watcher.mark_internal_write(&grimoire_id);
    write_note(Path::new(&space.path), &rel_path, &content)
}

#[tauri::command]
pub fn create_note_file(
    watcher: State<'_, MultiSpaceWatcher>,
    grimoire_id: String,
    rel_path: String,
    initial_content: Option<String>,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    watcher.mark_internal_write(&grimoire_id);
    create_note(
        Path::new(&space.path),
        &rel_path,
        initial_content.as_deref().unwrap_or(""),
    )
}

#[tauri::command]
pub fn create_note_folder(
    watcher: State<'_, MultiSpaceWatcher>,
    grimoire_id: String,
    rel_path: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    watcher.mark_internal_write(&grimoire_id);
    create_folder(Path::new(&space.path), &rel_path)
}

#[tauri::command]
pub fn rename_note_file(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    grimoire_id: String,
    old_rel: String,
    new_rel: String,
) -> Result<String, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space_path = find_space_by_id(&cfg, &grimoire_id)?.path.clone();
    watcher.mark_internal_write(&grimoire_id);
    let normalized = rename_note(Path::new(&space_path), &old_rel, &new_rel)?;
    if cfg.remap_space_pinned_paths(&grimoire_id, &old_rel, &normalized) {
        save_nooki_config(&cfg)?;
        broadcast_sync(&app, "nooki:config-updated", &cfg);
    }
    Ok(normalized)
}

#[tauri::command]
pub fn delete_note_file(
    watcher: State<'_, MultiSpaceWatcher>,
    grimoire_id: String,
    rel_path: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    watcher.mark_internal_write(&grimoire_id);
    delete_note(Path::new(&space.path), &rel_path)
}

#[tauri::command]
pub fn get_note_backlinks(
    grimoire_id: String,
    rel_path: String,
) -> Result<Vec<BacklinkItem>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    let root = Path::new(&space.path);
    let meta = read_grimoire_meta(root);
    let assets = meta.assets_dir.as_deref().unwrap_or("assets");
    get_backlinks(root, &rel_path, assets)
}

#[tauri::command]
pub fn search_grimoire_notes(
    grimoire_id: String,
    query: String,
) -> Result<Vec<NoteSearchResult>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    let root = Path::new(&space.path);
    let meta = read_grimoire_meta(root);
    let assets = meta.assets_dir.as_deref().unwrap_or("assets");
    search_notes(root, &query, assets)
}

#[tauri::command]
pub fn save_note_pasted_image(
    grimoire_id: String,
    filename_hint: String,
    base64_data: String,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    let root = Path::new(&space.path);
    let meta = read_grimoire_meta(root);
    let assets = meta.assets_dir.as_deref().unwrap_or("assets");
    save_pasted_image(root, assets, &filename_hint, &base64_data)
}

#[tauri::command]
pub fn append_grimoire_quick_capture(
    watcher: State<'_, MultiSpaceWatcher>,
    grimoire_id: String,
    content: String,
    tags: Vec<String>,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?;
    let root = Path::new(&space.path);
    let meta = read_grimoire_meta(root);
    watcher.mark_internal_write(&grimoire_id);
    append_quick_capture(
        root,
        &content,
        &tags,
        meta.capture_mode.as_deref().unwrap_or("daily"),
        meta.journal_dir.as_deref().unwrap_or("journal"),
        meta.inbox_file.as_deref().unwrap_or("inbox.md"),
    )
}

#[tauri::command]
pub async fn get_vault_git_status_cmd(grimoire_id: String) -> Result<VaultGitStatusInfo, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &grimoire_id)?.clone();
    tokio::task::spawn_blocking(move || get_vault_git_status(Path::new(&space.path)))
        .await
        .map_err(|e| format!("Statut Git grimoire interrompu: {e}"))?
}

#[tauri::command]
pub async fn commit_and_sync_vault_cmd(
    app: AppHandle,
    grimoire_id: String,
    message: Option<String>,
    push: bool,
) -> Result<VaultSyncResult, String> {
    let cfg = authenticated(Purpose::Git)?;
    let space = find_space_by_id(&cfg, &grimoire_id)?.clone();
    if space.kind == SpaceKind::Project {
        return Err(
            "Sécurité ADR-001 : commit_and_sync_vault est réservé aux Grimoires et au Sanctuaire."
                .to_string(),
        );
    }
    let res = tokio::task::spawn_blocking(move || {
        commit_and_sync_vault(
            Path::new(&space.path),
            message,
            push,
            &cfg.gitnook,
            &cfg.github,
        )
    })
    .await
    .map_err(|e| format!("Synchronisation grimoire interrompue: {e}"))??;
    broadcast_sync(&app, "nooki:git-status-changed", grimoire_id);
    Ok(res)
}

#[tauri::command]
pub async fn resolve_vault_git_conflicts_cmd(
    app: AppHandle,
    grimoire_id: String,
    resolutions: Vec<VaultConflictResolution>,
) -> Result<VaultSyncResult, String> {
    let cfg = authenticated(Purpose::Git)?;
    let space = find_space_by_id(&cfg, &grimoire_id)?.clone();
    let res = tokio::task::spawn_blocking(move || {
        resolve_vault_conflicts(
            Path::new(&space.path),
            resolutions,
            &cfg.gitnook,
            &cfg.github,
        )
    })
    .await
    .map_err(|e| format!("Résolution conflits interrompue: {e}"))??;
    broadcast_sync(&app, "nooki:git-status-changed", grimoire_id);
    Ok(res)
}

// ── Mental Dump Sanctuary ─────────────────────────────────────────────

#[tauri::command]
pub fn list_dump_entries_cmd() -> Result<Vec<DumpEntry>, String> {
    let (_, path) = ensure_sanctuary_path()?;
    list_dump_entries(&path)
}

#[tauri::command]
pub fn add_dump_entry_cmd(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    content: String,
    category: Option<String>,
) -> Result<DumpEntry, String> {
    let (sid, path) = ensure_sanctuary_path()?;
    watcher.mark_internal_write(&sid);
    let entry = add_dump_entry(&path, &content, category)?;
    broadcast_sync(&app, "nooki:dump-updated", &entry.id);
    Ok(entry)
}

#[tauri::command]
pub fn update_dump_entry_status_cmd(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    file_path: String,
    status: String,
    moved_to: Option<String>,
) -> Result<DumpEntry, String> {
    let (sid, path) = ensure_sanctuary_path()?;
    watcher.mark_internal_write(&sid);
    let entry = update_dump_entry_status(&path, &file_path, &status, moved_to)?;
    broadcast_sync(&app, "nooki:dump-updated", &entry.id);
    Ok(entry)
}

#[tauri::command]
pub fn update_dump_entry_content_cmd(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    file_path: String,
    content: String,
    category: Option<Option<String>>,
) -> Result<DumpEntry, String> {
    let (sid, path) = ensure_sanctuary_path()?;
    watcher.mark_internal_write(&sid);
    let entry = update_dump_entry_content(&path, &file_path, &content, category)?;
    broadcast_sync(&app, "nooki:dump-updated", &entry.id);
    Ok(entry)
}

#[tauri::command]
pub fn move_dump_entry_to_grimoire_cmd(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    entry_file_path: String,
    target_grimoire_id: String,
    mode: String,
    target_rel_path: Option<String>,
    new_note_title: Option<String>,
) -> Result<(DumpEntry, String), String> {
    let (sid, dump_path) = ensure_sanctuary_path()?;
    let cfg = load_nooki_config()?;
    let target = find_space_by_id(&cfg, &target_grimoire_id)?;
    watcher.mark_internal_write(&sid);
    watcher.mark_internal_write(&target_grimoire_id);
    let res = move_dump_entry_to_grimoire(
        &dump_path,
        &entry_file_path,
        Path::new(&target.path),
        &target.name,
        &mode,
        target_rel_path,
        new_note_title,
    )?;
    broadcast_sync(&app, "nooki:dump-updated", &res.0.id);
    if mode == "add_task" {
        broadcast_sync(&app, "nooki:tasks-updated", &target_grimoire_id);
    }
    Ok(res)
}

#[tauri::command]
pub fn move_dump_entry_to_project_doc_cmd(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    entry_file_path: String,
    project_id: String,
    section_dir: String,
    title: String,
    as_task: bool,
) -> Result<(DumpEntry, String), String> {
    let (sid, dump_path) = ensure_sanctuary_path()?;
    let cfg = load_nooki_config()?;
    let project = find_space_by_id(&cfg, &project_id)?;
    watcher.mark_internal_write(&sid);
    watcher.mark_internal_write(&project_id);
    let res = move_dump_entry_to_project_doc(
        &dump_path,
        &entry_file_path,
        Path::new(&project.path),
        &project.name,
        &section_dir,
        &title,
        as_task,
    )?;
    broadcast_sync(&app, "nooki:dump-updated", &res.0.id);
    if as_task {
        broadcast_sync(&app, "nooki:tasks-updated", &project_id);
    }
    Ok(res)
}

#[tauri::command]
pub async fn suggest_dump_triage_ai(content: String) -> Result<DumpTriageSuggestion, String> {
    let cfg = authenticated(Purpose::Ai)?;
    let ai = to_docnook_ai_config(&cfg);
    suggest_dump_triage(&content, &cfg.spaces, &ai, &cfg.locale).await
}

// ── Tasks (Per-Space & Global) ────────────────────────────────────────

#[tauri::command]
pub fn list_space_tasks(space_id: String) -> Result<Vec<TodoItem>, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    let root = Path::new(&space.path);
    match space.kind {
        SpaceKind::Project => list_project_tasks(root),
        SpaceKind::Grimoire | SpaceKind::Sanctuary => {
            let meta = read_grimoire_meta(root);
            let assets = meta.assets_dir.as_deref().unwrap_or("assets");
            list_tasks(root, assets)
        }
    }
}

#[tauri::command]
pub fn list_all_tasks() -> Result<Vec<GlobalTodoItem>, String> {
    let cfg = load_nooki_config()?;
    Ok(list_global_tasks(&cfg.spaces))
}

#[tauri::command]
pub fn add_space_task(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    rel_path: Option<String>,
    text: String,
    due_date: Option<String>,
    tags: Vec<String>,
) -> Result<TodoItem, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    let default_rel = rel_path.or_else(|| {
        if space.kind == SpaceKind::Project {
            Some("TODO.md".to_string())
        } else {
            None
        }
    });
    watcher.mark_internal_write(&space_id);
    let item = add_task(Path::new(&space.path), default_rel, &text, due_date, &tags)?;
    broadcast_sync(&app, "nooki:tasks-updated", &space_id);
    Ok(item)
}

#[tauri::command]
pub fn toggle_space_task(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    rel_path: String,
    line_number: usize,
) -> Result<TodoItem, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    watcher.mark_internal_write(&space_id);
    let item = toggle_task(Path::new(&space.path), &rel_path, line_number)?;
    broadcast_sync(&app, "nooki:tasks-updated", &space_id);
    Ok(item)
}

#[tauri::command]
pub fn delete_space_task(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    rel_path: String,
    line_number: usize,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    watcher.mark_internal_write(&space_id);
    delete_task(Path::new(&space.path), &rel_path, line_number)?;
    broadcast_sync(&app, "nooki:tasks-updated", &space_id);
    Ok(())
}
