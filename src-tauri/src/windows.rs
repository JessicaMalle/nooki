use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Debug, Clone, Serialize)]
pub struct OpenWindowInfo {
    pub label: String,
    pub title: String,
    pub visible: bool,
}

pub fn show_and_focus_window(app: &AppHandle, label: &str) -> bool {
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
        true
    } else {
        false
    }
}

pub fn open_sanctuary_window(app: &AppHandle) -> Result<String, String> {
    let label = "sanctuary";
    if show_and_focus_window(app, label) {
        return Ok(label.to_string());
    }

    let url = WebviewUrl::App("index.html?window=sanctuary".into());
    let builder = WebviewWindowBuilder::new(app, label, url)
        .title("Nooki — Sas de décharge")
        .inner_size(980.0, 760.0)
        .min_inner_size(680.0, 520.0)
        .center();

    builder
        .build()
        .map_err(|e| format!("Impossible d'ouvrir la fenêtre Sanctuaire : {e}"))?;

    Ok(label.to_string())
}

pub fn open_quick_capture_window(app: &AppHandle) -> Result<String, String> {
    let label = "quick-capture";
    if show_and_focus_window(app, label) {
        return Ok(label.to_string());
    }

    let url = WebviewUrl::App("index.html?window=quick-capture".into());
    WebviewWindowBuilder::new(app, label, url)
        .title("Nooki — Capture rapide")
        .inner_size(560.0, 380.0)
        .min_inner_size(440.0, 300.0)
        .always_on_top(true)
        .center()
        .build()
        .map_err(|e| format!("Impossible d'ouvrir la capture rapide : {e}"))?;

    Ok(label.to_string())
}

pub fn open_detached_space_window(
    app: &AppHandle,
    space_id: &str,
    space_name: &str,
    mode: &str,
) -> Result<String, String> {
    let safe_id: String = space_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(24)
        .collect();
    let safe_mode: String = mode
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(16)
        .collect();
    let label = format!("space-{safe_id}-{safe_mode}");

    if show_and_focus_window(app, &label) {
        return Ok(label);
    }

    let query = format!("index.html?window=space&spaceId={space_id}&mode={safe_mode}");
    let url = WebviewUrl::App(query.into());
    let title = format!("Nooki — {space_name}");

    WebviewWindowBuilder::new(app, &label, url)
        .title(&title)
        .inner_size(1180.0, 800.0)
        .min_inner_size(760.0, 520.0)
        .center()
        .build()
        .map_err(|e| format!("Impossible de détacher la fenêtre : {e}"))?;

    Ok(label)
}

pub fn list_open_windows(app: &AppHandle) -> Vec<OpenWindowInfo> {
    app.webview_windows()
        .into_iter()
        .map(|(label, win)| OpenWindowInfo {
            label,
            title: win.title().unwrap_or_default(),
            visible: win.is_visible().unwrap_or(false),
        })
        .collect()
}

pub fn broadcast_sync<T: Serialize + Clone>(app: &AppHandle, event: &str, payload: T) {
    let _ = app.emit(event, payload);
}
