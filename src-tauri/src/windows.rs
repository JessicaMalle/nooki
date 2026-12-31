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
    let safe_id = project_label(space_id);
    let safe_mode: String = mode
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(16)
        .collect();
    let label = format!("{safe_id}{safe_mode}");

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
    if event == "nooki:config-updated" {
        // Observers reload the projection allowed for the invoking window.
        let _ = app.emit(event, ());
    } else {
        let _ = app.emit(event, payload);
    }
}

fn project_label(space_id: &str) -> String {
    let mut label = String::from("space-");
    for byte in space_id.bytes() {
        use std::fmt::Write;
        write!(label, "{byte:02x}").expect("String write");
    }
    label.push('-');
    label
}
pub fn terminal_access(label: &str, space_id: &str) -> bool {
    let space_id = space_id
        .rsplit_once("::root:")
        .filter(|(_, token)| uuid::Uuid::parse_str(token).is_ok())
        .map_or(space_id, |(project, _)| project);
    label == "main" || (!space_id.is_empty() && label.starts_with(&project_label(space_id)))
}
// Tauri's public event targets are listener-selected. Keep sensitive payloads
// on IPC channels bound by Tauri to the webview that invoked the command.
#[derive(Default)]
pub struct PrivateStreams(
    std::sync::Mutex<std::collections::HashMap<String, tauri::ipc::Channel<serde_json::Value>>>,
);

impl PrivateStreams {
    pub fn register(&self, label: &str, channel: tauri::ipc::Channel<serde_json::Value>) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(label.to_owned(), channel);
    }
    pub fn remove(&self, label: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }
    fn send<T: Serialize>(&self, space: Option<&str>, event: &str, payload: T) {
        let channels: Vec<_> = self
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|(label, _)| can_receive(label, space))
            .map(|(_, ch)| ch.clone())
            .collect();
        if channels.is_empty() {
            return;
        }
        let msg = serde_json::json!({"event":event,"payload":payload});
        for channel in channels {
            let _ = channel.send(msg.clone());
        }
    }
}
fn can_receive(label: &str, space: Option<&str>) -> bool {
    label == "main" || space.is_some_and(|id| terminal_access(label, id))
}
pub fn emit_terminal<T: Serialize>(app: &AppHandle, space_id: &str, event: &str, payload: &T) {
    app.state::<PrivateStreams>()
        .send(Some(space_id), event, payload);
}
pub fn emit_ssh<T: Serialize>(app: &AppHandle, event: &str, payload: T) {
    app.state::<PrivateStreams>().send(None, event, payload);
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_project_and_main_can_share_a_terminal() {
        let space = "123456789012345678901234567890";
        let label = format!("{}docs", project_label(space));
        assert!(terminal_access(&label, space));
        let root = format!("{space}::root:{}", uuid::Uuid::new_v4());
        assert!(terminal_access(&label, &root));
        assert!(!terminal_access(&project_label("other"), &root));
        assert!(can_receive("main", None));
        assert!(!can_receive(&label, None));
        assert!(!can_receive(&label, Some("other")));
        assert!(can_receive(&label, Some(space)));
        assert!(terminal_access("main", space));
        assert!(!terminal_access(&label, &space[..24]));
        for win in ["sanctuary", "quick-capture", "space-other"] {
            assert!(!terminal_access(win, space));
        }
    }
    #[test]
    fn privileged_commands_have_explicit_window_roles() {
        use serde_json::Value;
        let roles: Value = serde_json::from_str(include_str!("../permissions/roles.json")).unwrap();
        let mut assigned = std::collections::BTreeSet::new();
        for role in roles["permission"].as_array().unwrap() {
            for name in role["commands"]["allow"].as_array().unwrap() {
                let name = name.as_str().unwrap();
                assert!(assigned.insert(name), "duplicate command {name}");
                if name.starts_with("ssh_")
                    || matches!(
                        name,
                        "save_nooki_config_cmd" | "forget_credential" | "update_modules"
                    )
                {
                    assert_eq!(role["identifier"], "main-only", "{name}");
                }
                if name.starts_with("terminal_") {
                    assert_eq!(role["identifier"], "project-tools", "{name}");
                }
            }
        }
        let registered = include_str!("lib.rs")
            .lines()
            .filter_map(|line| {
                line.trim()
                    .strip_prefix("commands::")?
                    .strip_suffix(',')?
                    .rsplit("::")
                    .next()
            })
            .collect::<std::collections::BTreeSet<_>>();
        assert_eq!(assigned, registered);
        for entry in
            std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities")).unwrap()
        {
            let cap: Value =
                serde_json::from_slice(&std::fs::read(entry.unwrap().path()).unwrap()).unwrap();
            for permission in cap["permissions"].as_array().unwrap() {
                match permission.as_str().unwrap() {
                    "main-only" => assert_eq!(cap["windows"], serde_json::json!(["main"])),
                    "project-tools" => {
                        assert_eq!(cap["windows"], serde_json::json!(["main", "space-*"]))
                    }
                    "core:default"
                    | "core:event:default"
                    | "core:event:allow-emit"
                    | "core:event:allow-emit-to" => panic!("unrestricted events"),
                    _ => {}
                }
            }
        }
    }
}
