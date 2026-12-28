use std::path::Path;
use std::sync::Arc;

use nooki_core::config::{find_space_by_id, load_nooki_config};
use nooki_core::models::SpaceKind;
use nooki_terminal::{
    detect_available_shells, TerminalAttachPayload, TerminalManager, TerminalSessionInfo,
    TerminalShellOption,
};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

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
pub fn terminal_list_shells() -> Vec<TerminalShellOption> {
    detect_available_shells()
}

#[tauri::command]
pub fn terminal_list_sessions(
    manager: State<'_, Arc<TerminalManager>>,
    space_id: Option<String>,
) -> Vec<TerminalSessionInfo> {
    manager.list_sessions(space_id.as_deref())
}

#[tauri::command]
pub fn terminal_create_session(
    manager: State<'_, Arc<TerminalManager>>,
    space_id: String,
    title: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<TerminalSessionInfo, String> {
    let cfg = load_nooki_config()?;
    if !cfg.modules.terminal {
        return Err(
            "Le module Terminal est désactivé. Active-le dans Paramètres → Modules.".to_string(),
        );
    }
    let space = find_space_by_id(&cfg, &space_id)?;
    if space.kind != SpaceKind::Project {
        return Err("Le terminal intégré est réservé aux espaces Projet.".to_string());
    }

    let preferred_shell = if cfg.terminal.shell.trim().is_empty() {
        None
    } else {
        Some(cfg.terminal.shell.as_str())
    };

    manager.create_session(
        &space.id,
        Path::new(&space.path),
        preferred_shell,
        title.as_deref(),
        cols.unwrap_or(100),
        rows.unwrap_or(30),
    )
}

#[tauri::command]
pub fn terminal_attach_session(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<TerminalAttachPayload, String> {
    manager.attach_session(&session_id)
}

#[tauri::command]
pub fn terminal_write(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    manager.write_input(&session_id, &data)
}

#[tauri::command]
pub fn terminal_resize(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    manager.resize_session(&session_id, cols, rows)
}

#[tauri::command]
pub fn terminal_rename_session(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
    title: String,
) -> Result<TerminalSessionInfo, String> {
    manager.rename_session(&session_id, &title)
}

#[tauri::command]
pub fn terminal_clear_scrollback(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<(), String> {
    manager.clear_scrollback(&session_id)
}

#[tauri::command]
pub fn terminal_return_to_root(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<(), String> {
    manager.return_to_root(&session_id)
}

#[tauri::command]
pub fn terminal_close_session(
    manager: State<'_, Arc<TerminalManager>>,
    session_id: String,
) -> Result<(), String> {
    manager.close_session(&session_id)
}

#[tauri::command]
pub fn terminal_close_space_sessions(
    manager: State<'_, Arc<TerminalManager>>,
    space_id: String,
) -> usize {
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
