use tauri::AppHandle;

const ICON_DEFAULT_DARK: &[u8] = include_bytes!("../icons/variants/default-dark.png");
const ICON_BRIGHT: &[u8] = include_bytes!("../icons/variants/bright.png");
const ICON_TWILIGHT: &[u8] = include_bytes!("../icons/variants/twilight.png");
const ICON_LEAF: &[u8] = include_bytes!("../icons/variants/leaf.png");
const ICON_GLASS: &[u8] = include_bytes!("../icons/variants/glass.png");
const ICON_SPOOKIE: &[u8] = include_bytes!("../icons/variants/spookie.png");

pub fn resolve_icon_bytes(icon_id: &str, is_dark: bool) -> &'static [u8] {
    match icon_id {
        "bright" => ICON_BRIGHT,
        "twilight" => ICON_TWILIGHT,
        "leaf" => ICON_LEAF,
        "glass" => ICON_GLASS,
        "spookie" => ICON_SPOOKIE,
        "default-dark" => ICON_DEFAULT_DARK,
        _ => {
            if is_dark {
                ICON_DEFAULT_DARK
            } else {
                ICON_BRIGHT
            }
        }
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
