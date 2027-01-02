use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::Arc;

use docnook_core::docs::{load_manifest, scan_parent_folder};
use docnook_core::models::{RepoSummary, ScannedRepoCandidate};
use nooki_core::config::{
    config_guard, find_space_by_id, load_nooki_config, resolve_default_clone_dir, save_nooki_config,
};
use nooki_core::icons::{
    delete_icon_file, pick_space_color, read_icon_as_data_url, save_space_icon_file,
    validate_hex_color, validate_lucide_icon_name,
};
use nooki_core::models::{
    ModulesConfig, NookiConfig, ProjectGroup, ProjectSortMode, SpaceEntry, SpaceKind,
    UniversalSearchHit,
};
use nooki_core::rename::{
    execute_directory_rename, preflight_directory_rename, rollback_directory_rename,
    validate_display_name, DirectoryRenamePlan,
};
use nooki_core::search::UniversalSearchIndex;
use nooki_ssh::SshManager;
use nooki_terminal::{validate_shell_path, TerminalManager};
use serde::Serialize;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use uuid::Uuid;

use crate::app_icon::{apply_and_persist_app_icon, apply_dock_icon, resolve_theme_is_dark};
use crate::commands::{allow_space_assets, build_project_summary, rebuild_universal_search_index};
use crate::tray::refresh_tray_menu;
use crate::watcher::MultiSpaceWatcher;
use crate::windows::{
    broadcast_sync, list_open_windows as list_windows_impl, open_detached_space_window,
    open_quick_capture_window, open_sanctuary_window, show_and_focus_window, OpenWindowInfo,
};

#[tauri::command]
pub fn get_nooki_config(window: WebviewWindow) -> Result<NookiConfig, String> {
    let mut config = load_nooki_config()?;
    if window.label() != "main" {
        config.ssh = Default::default();
    }
    Ok(config)
}

#[tauri::command]
pub fn set_app_icon_preview(
    app: AppHandle,
    icon_id: String,
    is_dark: bool,
    persist: Option<bool>,
) -> Result<(), String> {
    if persist.unwrap_or(false) {
        apply_and_persist_app_icon(&app, &icon_id, is_dark);
    } else {
        apply_dock_icon(&app, &icon_id, is_dark);
    }
    Ok(())
}

#[tauri::command]
pub fn save_nooki_config_cmd(
    app: AppHandle,
    terminal: State<'_, Arc<TerminalManager>>,
    ssh: State<'_, Arc<SshManager>>,
    mut config: NookiConfig,
) -> Result<NookiConfig, String> {
    if !config.terminal.shell.trim().is_empty() {
        validate_shell_path(&config.terminal.shell)?;
    }
    let _guard = config_guard()?;
    // A settings snapshot is never authoritative for SSH identities or project roots.
    let previous = load_nooki_config()?;
    config.github_session.clone_from(&previous.github_session);
    config.gitnook_session.clone_from(&previous.gitnook_session);
    if !config.github.token.is_empty() {
        config.github_session = uuid::Uuid::new_v4().to_string();
    }
    if !config.gitnook.token.is_empty() {
        config.gitnook_session = uuid::Uuid::new_v4().to_string();
    }
    nooki_core::credentials::prepare(
        &mut config,
        Some(&previous),
        &nooki_core::secrets::OsKeyringSecretStore::new(),
    )?;
    config.commit_name = previous.commit_name;
    config.commit_email = previous.commit_email;
    config.ssh = previous.ssh;
    config.spaces = previous.spaces;
    config.config_version = previous.config_version;
    config.project_layouts = previous.project_layouts;
    save_nooki_config(&config)?;
    if !config.modules.terminal {
        terminal.close_all();
    }
    if !config.modules.ssh {
        ssh.disconnect_all_blocking_safe();
    }
    for s in &config.spaces {
        let _ = allow_space_assets(&app, s);
    }
    refresh_tray_menu(&app, &config.modules);
    let is_dark = resolve_theme_is_dark(&config.theme);
    apply_and_persist_app_icon(&app, &config.app_icon, is_dark);
    broadcast_sync(&app, "nooki:config-updated", &config);
    Ok(config)
}

#[tauri::command]
pub fn apply_module_profile(
    app: AppHandle,
    terminal: State<'_, Arc<TerminalManager>>,
    ssh: State<'_, Arc<SshManager>>,
    profile: String,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.modules = ModulesConfig::from_profile(&profile);
    if profile == "product_builder" {
        cfg.ui_bridge_mode = true;
        cfg.ai.preview_before_commit = true;
    } else if profile == "dev_duo" {
        cfg.ui_bridge_mode = false;
    }
    save_nooki_config(&cfg)?;
    if !cfg.modules.terminal {
        terminal.close_all();
    }
    if !cfg.modules.ssh {
        ssh.disconnect_all_blocking_safe();
    }
    refresh_tray_menu(&app, &cfg.modules);
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn update_modules(
    app: AppHandle,
    terminal: State<'_, Arc<TerminalManager>>,
    ssh: State<'_, Arc<SshManager>>,
    modules: ModulesConfig,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.modules = modules;
    save_nooki_config(&cfg)?;
    if !cfg.modules.terminal {
        terminal.close_all();
    }
    if !cfg.modules.ssh {
        ssh.disconnect_all_blocking_safe();
    }
    refresh_tray_menu(&app, &cfg.modules);
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn set_active_space(app: AppHandle, space_id: String) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(space) = cfg.spaces.iter_mut().find(|s| s.id == space_id) {
        space.last_opened_at = Some(chrono::Utc::now().timestamp());
        cfg.active_space_id = Some(space_id);
        save_nooki_config(&cfg)?;
        broadcast_sync(&app, "nooki:config-updated", &cfg);
    }
    Ok(cfg)
}

#[tauri::command]
pub fn create_empty_project(app: AppHandle, name: String) -> Result<String, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let id =
        nooki_core::projects::create(&mut cfg, &nooki_core::config::nooki_config_dir()?, &name)?;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(id)
}

#[tauri::command]
pub fn change_project_root(
    app: AppHandle,
    window: WebviewWindow,
    terminal: State<'_, Arc<TerminalManager>>,
    watcher: State<'_, MultiSpaceWatcher>,
    project_id: String,
    root_id: Option<String>,
    path: Option<String>,
) -> Result<String, String> {
    if window.label() != "main" {
        return Err("Modifie les dossiers depuis la fenêtre principale.".into());
    }
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let old_path = root_id.as_ref().and_then(|id| {
        cfg.project_layouts
            .get(&project_id)?
            .roots
            .iter()
            .find(|r| &r.id == id)
            .map(|r| r.path.clone())
    });
    if let Some(id) = &root_id {
        if terminal.count_active_sessions_for_space(id) > 0 {
            return Err("Ferme les terminaux de ce dossier avant de le retirer.".into());
        }
    }
    let target = if let Some(path) = path {
        nooki_core::projects::attach(&mut cfg, &project_id, Path::new(&path), root_id.as_deref())?
    } else {
        nooki_core::projects::detach(
            &mut cfg,
            &project_id,
            root_id.as_deref().ok_or("Choisis un dossier")?,
        )?;
        project_id
    };
    save_nooki_config(&cfg)?;
    if let Some(old) = root_id {
        watcher.suspend_space_watch(&old);
    }
    if let Some(path) = old_path {
        deny_removed_assets(&app, &cfg, &path)?;
    }
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(target)
}

#[tauri::command]
pub fn add_local_repo(app: AppHandle, path: String) -> Result<RepoSummary, String> {
    let p = Path::new(path.trim());
    if !p.is_dir() {
        return Err("Le dossier sélectionné est introuvable".to_string());
    }
    let canon = fs::canonicalize(p)
        .unwrap_or_else(|_| p.to_path_buf())
        .to_string_lossy()
        .to_string();

    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(existing) = cfg
        .spaces
        .iter()
        .find(|s| s.path == canon && s.kind == SpaceKind::Project)
    {
        return Ok(build_project_summary(existing));
    }
    if cfg
        .project_layouts
        .values()
        .flat_map(|l| &l.roots)
        .any(|s| s.path == canon)
    {
        return Err("Ce dossier est déjà associé à un projet.".into());
    }

    let manifest = load_manifest(Path::new(&canon));
    let folder_name = Path::new(&canon)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("Projet")
        .to_string();
    let id = Uuid::new_v4().to_string();
    let entry = SpaceEntry {
        id: id.clone(),
        kind: SpaceKind::Project,
        name: manifest
            .as_ref()
            .map(|m| m.name.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or(folder_name),
        path: canon,
        color: Some(pick_space_color(cfg.spaces.len())),
        emoji: Some(
            manifest
                .as_ref()
                .map(|m| m.icon.clone())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "📚".to_string()),
        ),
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

    allow_space_assets(&app, &entry)?;
    let summary = build_project_summary(&entry);
    cfg.spaces.push(entry);
    cfg.active_space_id = Some(id);
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(summary)
}

#[tauri::command]
pub fn add_multiple_repos(app: AppHandle, paths: Vec<String>) -> Result<Vec<RepoSummary>, String> {
    let mut added = Vec::new();
    for p in paths {
        if let Ok(summary) = add_local_repo(app.clone(), p) {
            added.push(summary);
        }
    }
    Ok(added)
}

fn deny_removed_assets(app: &AppHandle, cfg: &NookiConfig, path: &str) -> Result<(), String> {
    if !cfg
        .spaces
        .iter()
        .chain(cfg.project_layouts.values().flat_map(|l| &l.roots))
        .any(|s| Path::new(&s.path).starts_with(path))
    {
        app.asset_protocol_scope()
            .forbid_directory(path, true)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn remove_repo(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    terminal: State<'_, Arc<TerminalManager>>,
    repo_id: String,
) -> Result<NookiConfig, String> {
    terminal.close_space_sessions(&repo_id);
    watcher.suspend_space_watch(&repo_id);
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(icon) = cfg
        .spaces
        .iter()
        .find(|s| s.id == repo_id)
        .and_then(|s| s.icon_file.clone())
    {
        delete_icon_file(&icon);
    }
    let mut removed = cfg
        .spaces
        .iter()
        .filter(|s| s.id == repo_id)
        .map(|s| s.path.clone())
        .collect::<Vec<_>>();
    if let Some(layout) = cfg.project_layouts.remove(&repo_id) {
        for root in layout.roots {
            terminal.close_space_sessions(&root.id);
            watcher.suspend_space_watch(&root.id);
            removed.push(root.path);
        }
    }
    cfg.spaces.retain(|s| s.id != repo_id);
    for path in removed {
        deny_removed_assets(&app, &cfg, &path)?;
    }
    for s in &mut cfg.spaces {
        if s.linked_grimoire_id.as_deref() == Some(repo_id.as_str()) {
            s.linked_grimoire_id = None;
        }
    }
    cfg.ssh.project_links.remove(repo_id.as_str());
    if cfg.active_space_id.as_deref() == Some(repo_id.as_str()) {
        cfg.active_space_id = cfg
            .spaces
            .iter()
            .find(|s| s.kind == SpaceKind::Project)
            .or_else(|| cfg.spaces.first())
            .map(|s| s.id.clone());
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn scan_folder(parent_path: String) -> Result<Vec<ScannedRepoCandidate>, String> {
    let cfg = load_nooki_config()?;
    let existing: HashSet<String> = cfg
        .spaces
        .iter()
        .filter(|s| s.kind == SpaceKind::Project)
        .map(|s| s.path.clone())
        .collect();
    scan_parent_folder(Path::new(parent_path.trim()), &existing)
}

#[tauri::command]
pub fn set_space_color(
    app: AppHandle,
    space_id: String,
    color: String,
) -> Result<NookiConfig, String> {
    let clean = validate_hex_color(&color)?;
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == space_id)
        .ok_or_else(|| "Espace introuvable".to_string())?;
    space.color = Some(clean);
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn set_space_lucide_icon(
    app: AppHandle,
    space_id: String,
    lucide_icon: Option<String>,
) -> Result<NookiConfig, String> {
    let clean = match lucide_icon {
        Some(n) if !n.trim().is_empty() => Some(validate_lucide_icon_name(&n)?),
        _ => None,
    };
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == space_id)
        .ok_or_else(|| "Espace introuvable".to_string())?;
    space.lucide_icon = clean;
    if space.lucide_icon.is_some() {
        if let Some(old) = space.icon_file.take() {
            delete_icon_file(&old);
        }
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn set_space_icon_file(
    app: AppHandle,
    space_id: String,
    source_path: String,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if !cfg.spaces.iter().any(|s| s.id == space_id) {
        return Err("Espace introuvable".to_string());
    }
    let filename = save_space_icon_file(&space_id, &source_path)?;
    if let Some(space) = cfg.spaces.iter_mut().find(|s| s.id == space_id) {
        if let Some(old) = space.icon_file.take() {
            if old != filename {
                delete_icon_file(&old);
            }
        }
        space.icon_file = Some(filename);
        space.lucide_icon = None;
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn clear_space_icon_file(app: AppHandle, space_id: String) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(space) = cfg.spaces.iter_mut().find(|s| s.id == space_id) {
        if let Some(old) = space.icon_file.take() {
            delete_icon_file(&old);
        }
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn get_space_icons() -> Result<HashMap<String, String>, String> {
    let cfg = load_nooki_config()?;
    let mut out = HashMap::new();
    for s in &cfg.spaces {
        if let Some(ref fname) = s.icon_file {
            if let Some(url) = read_icon_as_data_url(fname) {
                out.insert(s.id.clone(), url);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub fn set_space_push_target(
    app: AppHandle,
    space_id: String,
    push_target: String,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space = nooki_core::projects::root_mut(&mut cfg, &space_id)?;
    space.push_target = if push_target.trim().is_empty() {
        "__all__".to_string()
    } else {
        push_target.trim().to_string()
    };
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn set_project_linked_grimoire(
    app: AppHandle,
    project_id: String,
    grimoire_id: Option<String>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(ref gid) = grimoire_id {
        let valid = cfg
            .spaces
            .iter()
            .any(|s| s.id == *gid && s.kind == SpaceKind::Grimoire);
        if !valid {
            return Err("Grimoire cible introuvable".to_string());
        }
    }
    let proj = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == project_id && s.kind == SpaceKind::Project)
        .ok_or_else(|| "Projet introuvable".to_string())?;
    proj.linked_grimoire_id = grimoire_id;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn get_default_clone_dir() -> Result<String, String> {
    let cfg = load_nooki_config()?;
    Ok(resolve_default_clone_dir(&cfg.default_clone_dir))
}

#[tauri::command]
pub async fn rebuild_search_index() -> Result<usize, String> {
    let cfg = load_nooki_config()?;
    tokio::task::spawn_blocking(move || rebuild_universal_search_index(&cfg))
        .await
        .map_err(|e| format!("Indexation interrompue: {e}"))?
}

#[tauri::command]
pub async fn universal_search(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<UniversalSearchHit>, String> {
    let q = query.trim().to_string();
    let max_hits = limit.unwrap_or(25);
    let cfg = load_nooki_config()?;
    tokio::task::spawn_blocking(move || {
        if q.is_empty() {
            return Ok(Vec::new());
        }
        let idx = UniversalSearchIndex::open_default()?;
        let hits = idx.query(&q, max_hits)?;
        if hits.is_empty() {
            let _ = rebuild_universal_search_index(&cfg);
            let idx2 = UniversalSearchIndex::open_default()?;
            return idx2.query(&q, max_hits);
        }
        Ok(hits)
    })
    .await
    .map_err(|e| format!("Recherche universelle interrompue: {e}"))?
}

#[tauri::command]
pub fn watch_space(
    app: AppHandle,
    window: WebviewWindow,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    let _ = allow_space_assets(&app, space);
    watcher.watch_space_for_window(
        app,
        window.label().to_string(),
        space.id.clone(),
        Path::new(&space.path),
        space.kind,
    )
}

#[tauri::command]
pub fn stop_watching(window: WebviewWindow, watcher: State<'_, MultiSpaceWatcher>) {
    watcher.unwatch_window(window.label());
}

#[tauri::command]
pub fn open_sanctuary_window_cmd(app: AppHandle) -> Result<String, String> {
    open_sanctuary_window(&app)
}

#[tauri::command]
pub fn open_quick_capture_window_cmd(app: AppHandle) -> Result<String, String> {
    open_quick_capture_window(&app)
}

#[tauri::command]
pub fn open_detached_space_window_cmd(
    app: AppHandle,
    space_id: String,
    mode: String,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    let _ = allow_space_assets(&app, space);
    open_detached_space_window(&app, &space.id, &space.name, &mode)
}

#[tauri::command]
pub fn list_open_windows_cmd(app: AppHandle) -> Vec<OpenWindowInfo> {
    list_windows_impl(&app)
}

#[tauri::command]
pub fn focus_window_cmd(app: AppHandle, label: String) -> bool {
    show_and_focus_window(&app, &label)
}

#[tauri::command]
pub fn set_project_rail_prefs(
    app: AppHandle,
    sort_mode: ProjectSortMode,
    grouped: bool,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.project_sort_mode = sort_mode;
    cfg.project_rail_grouped = grouped;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn toggle_space_pinned(app: AppHandle, space_id: String) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == space_id)
        .ok_or_else(|| "Espace introuvable".to_string())?;
    space.pinned = !space.pinned;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn create_project_group(
    app: AppHandle,
    name: String,
    color: Option<String>,
    emoji: Option<String>,
) -> Result<NookiConfig, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Le nom du groupe ne peut pas être vide".to_string());
    }
    let validated_color = match color.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) => Some(validate_hex_color(c)?),
        None => None,
    };
    let clean_emoji = emoji
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .map(String::from);

    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let next_order = cfg
        .project_groups
        .iter()
        .map(|g| g.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;
    let color_final = validated_color.or_else(|| Some(pick_space_color(cfg.project_groups.len())));
    cfg.project_groups.push(ProjectGroup {
        id: Uuid::new_v4().to_string(),
        name: trimmed.to_string(),
        color: color_final,
        emoji: clean_emoji,
        collapsed: false,
        sort_order: next_order,
    });
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn update_project_group(
    app: AppHandle,
    group_id: String,
    name: String,
    color: Option<String>,
    emoji: Option<String>,
) -> Result<NookiConfig, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Le nom du groupe ne peut pas être vide".to_string());
    }
    let validated_color = match color.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) => Some(validate_hex_color(c)?),
        None => None,
    };
    let clean_emoji = emoji
        .as_deref()
        .map(str::trim)
        .filter(|e| !e.is_empty())
        .map(String::from);

    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let group = cfg
        .project_groups
        .iter_mut()
        .find(|g| g.id == group_id)
        .ok_or_else(|| "Groupe introuvable".to_string())?;
    group.name = trimmed.to_string();
    if validated_color.is_some() {
        group.color = validated_color;
    }
    group.emoji = clean_emoji;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn delete_project_group(app: AppHandle, group_id: String) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.project_groups.retain(|g| g.id != group_id);
    for s in &mut cfg.spaces {
        if s.group_id.as_deref() == Some(group_id.as_str()) {
            s.group_id = None;
        }
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn toggle_project_group_collapsed(
    app: AppHandle,
    group_id: String,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let group = cfg
        .project_groups
        .iter_mut()
        .find(|g| g.id == group_id)
        .ok_or_else(|| "Groupe introuvable".to_string())?;
    group.collapsed = !group.collapsed;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn assign_project_group(
    app: AppHandle,
    space_id: String,
    group_id: Option<String>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(ref gid) = group_id {
        if !cfg.project_groups.iter().any(|g| g.id == *gid) {
            return Err("Groupe cible introuvable".to_string());
        }
    }
    let space = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == space_id && s.kind == SpaceKind::Project)
        .ok_or_else(|| "Projet introuvable".to_string())?;
    space.group_id = group_id;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn auto_group_projects_by_folder(
    app: AppHandle,
    overwrite_existing: Option<bool>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.auto_group_projects_by_parent_folder(overwrite_existing.unwrap_or(false));
    cfg.project_rail_grouped = true;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn reorder_projects(
    app: AppHandle,
    ordered_ids: Vec<String>,
    moved_space_id: Option<String>,
    new_group_id: Option<Option<String>>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let (Some(sid), Some(gid_opt)) = (moved_space_id, new_group_id) {
        if let Some(ref gid) = gid_opt {
            if !cfg.project_groups.iter().any(|g| g.id == *gid) {
                return Err("Groupe cible introuvable".to_string());
            }
        }
        if let Some(space) = cfg
            .spaces
            .iter_mut()
            .find(|s| s.id == sid && s.kind == SpaceKind::Project)
        {
            space.group_id = gid_opt;
        }
    }
    for (idx, sid) in ordered_ids.iter().enumerate() {
        if let Some(space) = cfg.spaces.iter_mut().find(|s| s.id == *sid) {
            space.sort_order = idx as i32;
        }
    }
    cfg.project_sort_mode = ProjectSortMode::Manual;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn move_project_drop(
    app: AppHandle,
    space_id: String,
    update_group: bool,
    target_group_id: Option<String>,
    pinned: Option<bool>,
    ordered_ids: Option<Vec<String>>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.apply_project_drop(
        &space_id,
        update_group,
        target_group_id,
        pinned,
        ordered_ids.as_deref(),
    )?;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn create_group_with_projects(
    app: AppHandle,
    name: String,
    color: Option<String>,
    emoji: Option<String>,
    project_ids: Vec<String>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.create_group_with_projects(&name, color, emoji, &project_ids)?;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn reorder_project_groups(
    app: AppHandle,
    ordered_group_ids: Vec<String>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    for (idx, gid) in ordered_group_ids.iter().enumerate() {
        if let Some(group) = cfg.project_groups.iter_mut().find(|g| g.id == *gid) {
            group.sort_order = idx as i32;
        }
    }
    cfg.project_sort_mode = ProjectSortMode::Manual;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn set_rail_width(app: AppHandle, width: u32) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.rail_width = if width <= 120 {
        72
    } else {
        width.clamp(180, 360)
    };
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[derive(Debug, Clone, Serialize)]
pub struct RenameSpaceResult {
    pub config: NookiConfig,
    pub old_path: String,
    pub new_path: String,
    pub folder_renamed: bool,
}

#[tauri::command]
pub fn rename_space(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    terminal: State<'_, Arc<TerminalManager>>,
    space_id: String,
    new_name: String,
    rename_folder: bool,
    new_folder_name: Option<String>,
) -> Result<RenameSpaceResult, String> {
    let valid_display = validate_display_name(&new_name)?;
    if rename_folder {
        let active_terms = terminal.count_active_sessions_for_space(&space_id);
        if active_terms > 0 {
            return Err(format!(
                "Impossible de renommer le dossier sur le disque : {active_terms} session(s) de terminal sont encore actives dans ce projet. Ferme-les d'abord."
            ));
        }
    }
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;

    let idx = cfg
        .spaces
        .iter()
        .position(|s| s.id == space_id)
        .ok_or_else(|| "Espace introuvable dans Nooki.".to_string())?;

    let space_kind = cfg.spaces[idx].kind;
    if rename_folder && nooki_core::projects::managed(&cfg, &space_id) {
        return Err("Le dossier interne de Nooki ne peut pas être renommé.".into());
    }
    let old_path_str = cfg.spaces[idx].path.clone();
    let old_path = Path::new(&old_path_str);

    if rename_folder && space_kind == SpaceKind::Sanctuary {
        return Err(
            "Le dossier du Sas de décharge est protégé contre le renommage disque.".to_string(),
        );
    }

    let plan = if rename_folder {
        let folder_input = new_folder_name
            .as_deref()
            .ok_or_else(|| "Le nouveau nom de dossier est requis.".to_string())?;
        let planned = preflight_directory_rename(old_path, folder_input)?;

        if let DirectoryRenamePlan::Rename {
            old_path: ref old_canon,
            new_path: ref target_path,
            ..
        } = planned
        {
            // Guard: refuse if another Nooki space already points to the target path or lives inside old_path
            for other in cfg
                .spaces
                .iter()
                .chain(cfg.project_layouts.values().flat_map(|l| &l.roots))
                .filter(|s| s.id != space_id)
            {
                let other_p = fs::canonicalize(&other.path)
                    .unwrap_or_else(|_| Path::new(&other.path).to_path_buf());
                if other_p == *target_path {
                    return Err(format!(
                        "Un autre espace Nooki (« {} ») utilise déjà ce chemin.",
                        other.name
                    ));
                }
                if other_p.starts_with(old_canon) {
                    return Err(format!(
                        "Un autre espace Nooki (« {} ») se trouve à l'intérieur de ce dossier. Renomme-le ou retire-le d'abord.",
                        other.name
                    ));
                }
            }
        }
        Some(planned)
    } else {
        None
    };

    // Suspend OS file watcher before renaming the folder on disk
    let suspended_windows = if matches!(plan, Some(DirectoryRenamePlan::Rename { .. })) {
        watcher.suspend_space_watch(&space_id)
    } else {
        Vec::new()
    };

    let (final_path_str, folder_renamed) = match &plan {
        Some(p @ DirectoryRenamePlan::Rename { .. }) => match execute_directory_rename(p) {
            Ok(new_p) => (new_p.to_string_lossy().to_string(), true),
            Err(err) => {
                watcher.resume_space_watch(
                    app.clone(),
                    &suspended_windows,
                    &space_id,
                    old_path,
                    space_kind,
                );
                return Err(err);
            }
        },
        Some(DirectoryRenamePlan::NoOp(p)) => (p.to_string_lossy().to_string(), false),
        None => (old_path_str.clone(), false),
    };

    cfg.spaces[idx].name = valid_display;
    cfg.spaces[idx].path = final_path_str.clone();

    if let Err(save_err) = save_nooki_config(&cfg) {
        // Transactional rollback: restore original folder name on disk if config persistence fails
        if let Some(ref p) = plan {
            rollback_directory_rename(p);
        }
        watcher.resume_space_watch(
            app.clone(),
            &suspended_windows,
            &space_id,
            old_path,
            space_kind,
        );
        return Err(format!(
            "Impossible de sauvegarder la configuration Nooki (dossier restauré) : {save_err}"
        ));
    }

    let _ = allow_space_assets(&app, &cfg.spaces[idx]);
    if !suspended_windows.is_empty() {
        watcher.resume_space_watch(
            app.clone(),
            &suspended_windows,
            &space_id,
            Path::new(&final_path_str),
            space_kind,
        );
    }

    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(RenameSpaceResult {
        config: cfg,
        old_path: old_path_str,
        new_path: final_path_str,
        folder_renamed,
    })
}

#[tauri::command]
pub fn forget_credential(app: AppHandle, kind: String) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    nooki_core::credentials::forget(&mut cfg, &kind)?;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}
