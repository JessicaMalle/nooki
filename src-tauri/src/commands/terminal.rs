use std::path::{Path, PathBuf};
use std::sync::Arc;

use nooki_core::config::{load_nooki_config, nooki_config_dir};
use nooki_core::models::SpaceKind;
use nooki_core::projects::root as find_space_by_id;
use nooki_terminal::{
    clear_project_history, delete_project_history_entry, detect_available_shells,
    list_project_history, TerminalAttachPayload, TerminalHistoryEntry, TerminalManager,
    TerminalSessionInfo, TerminalShellOption,
};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

fn terminal_history_root() -> Result<PathBuf, String> {
    Ok(nooki_config_dir()?.join("terminal-history"))
}

fn authorize(window: &tauri::WebviewWindow, space: &str) -> Result<(), String> {
    if crate::windows::terminal_access(window.label(), space) {
        Ok(())
    } else {
        Err("Accès au terminal refusé pour cette fenêtre.".into())
    }
}

fn validate_external_http_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err("URL invalide ou trop longue.".to_string());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL invalide : caractères de contrôle ou espaces interdits.".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err(
            "Seuls les liens http:// et https:// peuvent être ouverts depuis le terminal."
                .to_string(),
        );
    }
    Ok(trimmed.to_string())
}

#[tauri::command]
pub fn terminal_subscribe(
    window: tauri::WebviewWindow,
    streams: State<'_, crate::windows::PrivateStreams>,
    channel: tauri::ipc::Channel<serde_json::Value>,
) {
    streams.register(window.label(), channel);
}

#[tauri::command]
pub fn terminal_list_shells() -> Vec<TerminalShellOption> {
    detect_available_shells()
}

#[tauri::command]
pub fn terminal_list_sessions(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    space_id: Option<String>,
) -> Vec<TerminalSessionInfo> {
    manager
        .list_sessions(space_id.as_deref())
        .into_iter()
        .filter(|x| authorize(&window, &x.space_id).is_ok())
        .collect()
}

#[tauri::command]
pub fn terminal_create_session(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    space_id: String,
    shell: Option<String>,
    title: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<TerminalSessionInfo, String> {
    authorize(&window, &space_id)?;
    let _guard = nooki_core::config::config_guard()?;
    let cfg = load_nooki_config()?;
    if !cfg.modules.terminal {
        return Err(
            "Le module Terminal est désactivé. Active-le dans Paramètres → Modules.".to_string(),
        );
    }
    let space = find_space_by_id(&cfg, &space_id)?;
    if nooki_core::projects::managed(&cfg, &space_id) {
        return Err("Associe d'abord un dossier de travail à ce projet.".into());
    }
    if space.kind != SpaceKind::Project {
        return Err("Le terminal intégré est réservé aux espaces Projet.".to_string());
    }

    let explicit_shell = shell.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let preferred_shell = if explicit_shell.is_some() {
        explicit_shell
    } else if cfg.terminal.shell.trim().is_empty() {
        None
    } else {
        Some(cfg.terminal.shell.as_str())
    };

    let history_root = terminal_history_root()?;
    manager.create_session_with_history(
        &space.id,
        Path::new(&space.path),
        preferred_shell,
        title.as_deref(),
        cols.unwrap_or(100),
        rows.unwrap_or(30),
        Some(&history_root),
    )
}

#[tauri::command]
pub fn terminal_list_history(
    window: tauri::WebviewWindow,
    space_id: String,
    limit: Option<usize>,
) -> Result<Vec<TerminalHistoryEntry>, String> {
    authorize(&window, &space_id)?;
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    if space.kind != SpaceKind::Project {
        return Err("L'historique terminal est réservé aux espaces Projet.".to_string());
    }
    let root = terminal_history_root()?;
    list_project_history(&root, &space.id, limit)
}

#[tauri::command]
pub fn terminal_delete_history_entry(
    window: tauri::WebviewWindow,
    space_id: String,
    command: String,
) -> Result<(), String> {
    authorize(&window, &space_id)?;
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    if space.kind != SpaceKind::Project {
        return Err("L'historique terminal est réservé aux espaces Projet.".to_string());
    }
    let root = terminal_history_root()?;
    delete_project_history_entry(&root, &space.id, &command)
}

#[tauri::command]
pub fn terminal_clear_history(
    window: tauri::WebviewWindow,
    space_id: String,
) -> Result<(), String> {
    authorize(&window, &space_id)?;
    let cfg = load_nooki_config()?;
    let space = find_space_by_id(&cfg, &space_id)?;
    if space.kind != SpaceKind::Project {
        return Err("L'historique terminal est réservé aux espaces Projet.".to_string());
    }
    let root = terminal_history_root()?;
    clear_project_history(&root, &space.id)
}

#[tauri::command]
pub fn terminal_attach_session(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<TerminalAttachPayload, String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.attach_session(&session_id)
}

#[tauri::command]
pub fn terminal_write(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.write_input(&session_id, &data)
}

#[tauri::command]
pub fn terminal_resize(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.resize_session(&session_id, cols, rows)
}

#[tauri::command]
pub fn terminal_rename_session(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
    title: String,
) -> Result<TerminalSessionInfo, String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.rename_session(&session_id, &title)
}

#[tauri::command]
pub fn terminal_clear_scrollback(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<(), String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.clear_scrollback(&session_id)
}

#[tauri::command]
pub fn terminal_return_to_root(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<(), String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.return_to_root(&session_id)
}

#[tauri::command]
pub fn terminal_close_session(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<(), String> {
    authorize(&window, &manager.session_space(&session_id)?)?;
    manager.close_session(&session_id)
}

#[tauri::command]
pub fn terminal_close_space_sessions(
    window: tauri::WebviewWindow,
    manager: State<'_, Arc<TerminalManager>>,
    space_id: String,
) -> usize {
    if authorize(&window, &space_id).is_err() {
        return 0;
    }
    manager.close_space_sessions(&space_id)
}

#[tauri::command]
pub fn terminal_open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let safe_url = validate_external_http_url(&url)?;
    app.opener()
        .open_url(safe_url, None::<&str>)
        .map_err(|e| format!("Impossible d'ouvrir le lien : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_url_validation_allows_only_http_and_https() {
        assert!(validate_external_http_url("https://localhost:5173/app").is_ok());
        assert!(validate_external_http_url("http://127.0.0.1:1424").is_ok());
        assert!(validate_external_http_url("file:///etc/passwd").is_err());
        assert!(validate_external_http_url("javascript:alert(1)").is_err());
        assert!(validate_external_http_url("ssh://evil.host").is_err());
        assert!(validate_external_http_url("https://example.com\ncurl evil").is_err());
    }
}
