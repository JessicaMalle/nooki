use std::sync::Arc;

use nooki_core::models::ModulesConfig;
use nooki_ssh::SshManager;
use nooki_terminal::TerminalManager;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::windows::{open_quick_capture_window, open_sanctuary_window, show_and_focus_window};

const TRAY_ID: &str = "nooki-tray";

fn build_tray_menu(
    app: &AppHandle,
    modules: &ModulesConfig,
) -> Result<Menu<tauri::Wry>, tauri::Error> {
    let menu = Menu::new(app)?;
    let open_i = MenuItem::with_id(app, "open_main", "Ouvrir Nooki", true, None::<&str>)?;
    menu.append(&open_i)?;

    if modules.sanctuary || modules.tasks {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        let capture_i = MenuItem::with_id(
            app,
            "quick_capture",
            "Capture rapide (Sas / Tâche)",
            true,
            None::<&str>,
        )?;
        menu.append(&capture_i)?;
        if modules.sanctuary {
            let zen_i = MenuItem::with_id(
                app,
                "open_sanctuary",
                "Ouvrir le Sas Zen",
                true,
                None::<&str>,
            )?;
            menu.append(&zen_i)?;
        }
    }

    if modules.git {
        menu.append(&PredefinedMenuItem::separator(app)?)?;
        let ai_commit_i = MenuItem::with_id(
            app,
            "tray_ai_commit",
            "Commit IA (projet actif)",
            true,
            None::<&str>,
        )?;
        let push_i =
            MenuItem::with_id(app, "tray_push", "Push (projet actif)", true, None::<&str>)?;
        menu.append(&ai_commit_i)?;
        menu.append(&push_i)?;
    }

    menu.append(&PredefinedMenuItem::separator(app)?)?;
    let update_i = MenuItem::with_id(
        app,
        "tray_check_updates",
        "Rechercher une mise à jour…",
        true,
        None::<&str>,
    )?;
    menu.append(&update_i)?;
    let quit_i = MenuItem::with_id(app, "quit", "Quitter Nooki", true, None::<&str>)?;
    menu.append(&quit_i)?;
    Ok(menu)
}

pub fn setup_tray(
    app: &AppHandle,
    modules: &ModulesConfig,
) -> Result<(), Box<dyn std::error::Error>> {
    let menu = build_tray_menu(app, modules)?;
    #[cfg(windows)]
    let tray_icon_bytes = include_bytes!("../icons/windows/default-dark.png");
    #[cfg(not(windows))]
    let tray_icon_bytes = include_bytes!("../icons/tray-icon.png");
    let tray_img = Image::from_bytes(tray_icon_bytes)?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon_templated(tray_img)
        .tooltip("Nooki")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open_main" => {
                show_and_focus_window(app, "main");
            }
            "quick_capture" => {
                let _ = open_quick_capture_window(app);
            }
            "open_sanctuary" => {
                let _ = open_sanctuary_window(app);
            }
            "tray_ai_commit" => {
                show_and_focus_window(app, "main");
                let _ = app.emit("tray-ai-commit", ());
            }
            "tray_push" => {
                show_and_focus_window(app, "main");
                let _ = app.emit("tray-push", ());
            }
            "tray_check_updates" => {
                show_and_focus_window(app, "main");
                let _ = app.emit("tray-check-updates", ());
            }
            "quit" => {
                let host = app.state::<crate::commands::collab::Host>();
                let Ok(service) = host.0.try_lock() else {
                    return;
                };
                if let Some(running) = service.as_ref() {
                    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
                    let subs = running.active_subscribers();
                    let origin = running.origin.clone();
                    drop(service);
                    let handle = app.clone();
                    app.dialog()
                        .message(format!(
                            "Le serveur collaboratif Nooki est actif sur {origin} ({subs} flux temps réel connecté(s)). Quitter interrompt la synchronisation de l’équipe et l’accès Web."
                        ))
                        .title("Nooki Server")
                        .buttons(MessageDialogButtons::OkCancelCustom(
                            "Arrêter et quitter".into(),
                            "Rester en ligne".into(),
                        ))
                        .show(move |confirmed| {
                            if confirmed {
                                if let Some(cw) =
                                    handle.try_state::<Arc<crate::commands::collab::CollabWatchers>>()
                                {
                                    cw.stop_all();
                                }
                                if let Some(s) = handle.try_state::<Arc<SshManager>>() {
                                    s.disconnect_all_blocking_safe();
                                }
                                if let Some(t) = handle.try_state::<Arc<TerminalManager>>() {
                                    t.close_all();
                                }
                                if let Some(w) =
                                    handle.try_state::<crate::watcher::MultiSpaceWatcher>()
                                {
                                    w.stop_all();
                                }
                                tauri::async_runtime::spawn(async move {
                                    let host = handle.state::<crate::commands::collab::Host>();
                                    if let Some(server) = host.0.lock().await.take() {
                                        let _ = server.shutdown().await;
                                    }
                                    handle.exit(0);
                                });
                            }
                        });
                    return;
                }
                drop(service);
                if let Some(cw) = app.try_state::<Arc<crate::commands::collab::CollabWatchers>>() {
                    cw.stop_all();
                }
                if let Some(s) = app.try_state::<Arc<SshManager>>() {
                    s.disconnect_all_blocking_safe();
                }
                if let Some(t) = app.try_state::<Arc<TerminalManager>>() {
                    t.close_all();
                }
                if let Some(w) = app.try_state::<crate::watcher::MultiSpaceWatcher>() {
                    w.stop_all();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    if win.is_visible().unwrap_or(false) && win.is_focused().unwrap_or(false) {
                        let _ = win.hide();
                    } else {
                        show_and_focus_window(app, "main");
                    }
                }
            }
        })
        .build(app)?;

    Ok(())
}

pub fn refresh_tray_menu(app: &AppHandle, modules: &ModulesConfig) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_tray_menu(app, modules) {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

pub fn set_tray_host_status(app: &AppHandle, origin: Option<&str>) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let tip = match origin {
            Some(addr) => format!("Nooki · Serveur Équipe actif ({addr})"),
            None => "Nooki".to_string(),
        };
        let _ = tray.set_tooltip(Some(tip));
    }
}
