use tauri::AppHandle;

// Windows uses the full silhouette, including when a theme replaces the executable icon.
macro_rules! app_icon {
    ($name:literal) => {{
        #[cfg(windows)]
        const PNG: &[u8] = include_bytes!(concat!("../icons/windows/", $name, ".png"));
        #[cfg(not(windows))]
        const PNG: &[u8] = include_bytes!(concat!("../icons/variants/", $name, ".png"));
        PNG
    }};
}

pub fn resolve_icon_bytes(icon_id: &str, is_dark: bool) -> &'static [u8] {
    match icon_id {
        "bright" => app_icon!("bright"),
        "twilight" => app_icon!("twilight"),
        "leaf" => app_icon!("leaf"),
        "glass" => app_icon!("glass"),
        "spookie" => app_icon!("spookie"),
        "default-dark" => app_icon!("default-dark"),
        _ if is_dark => app_icon!("default-dark"),
        _ => app_icon!("bright"),
    }
}

#[cfg(target_os = "macos")]
pub fn apply_dock_icon(app: &AppHandle, icon_id: &str, is_dark: bool) {
    let bytes = resolve_icon_bytes(icon_id, is_dark);
    let _ = app.run_on_main_thread(move || {
        use objc2::{AnyThread, MainThreadMarker};
        use objc2_app_kit::{NSApplication, NSImage};
        use objc2_foundation::NSData;

        if let Some(mtm) = MainThreadMarker::new() {
            let data = NSData::with_bytes(bytes);
            if let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) {
                let ns_app = NSApplication::sharedApplication(mtm);
                unsafe {
                    ns_app.setApplicationIconImage(Some(&image));
                }
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
pub fn apply_dock_icon(app: &AppHandle, icon_id: &str, is_dark: bool) {
    use tauri::Manager;
    let bytes = resolve_icon_bytes(icon_id, is_dark);
    if let Ok(img) = tauri::image::Image::from_bytes(bytes) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_icon(img);
        }
    }
}
