#[cfg(any(target_os = "macos", test))]
use std::path::Path;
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

/// Default icon baked into the signed macOS `.app` bundle (`icon.icns`).
#[cfg(target_os = "macos")]
const DEFAULT_BUNDLE_VARIANT: &str = "default-dark";

pub fn resolve_effective_variant(icon_id: &str, is_dark: bool) -> &'static str {
    match icon_id.trim() {
        "bright" => "bright",
        "twilight" => "twilight",
        "leaf" => "leaf",
        "glass" => "glass",
        "spookie" => "spookie",
        "default-dark" => "default-dark",
        _ if is_dark => "default-dark",
        _ => "bright",
    }
}

fn resolve_icon_bytes_for_variant(variant: &str) -> &'static [u8] {
    match variant {
        "bright" => app_icon!("bright"),
        "twilight" => app_icon!("twilight"),
        "leaf" => app_icon!("leaf"),
        "glass" => app_icon!("glass"),
        "spookie" => app_icon!("spookie"),
        _ => app_icon!("default-dark"),
    }
}

pub fn resolve_icon_bytes(icon_id: &str, is_dark: bool) -> &'static [u8] {
    resolve_icon_bytes_for_variant(resolve_effective_variant(icon_id, is_dark))
}

#[cfg(target_os = "macos")]
fn detect_system_is_dark() -> bool {
    use objc2_foundation::{ns_string, NSUserDefaults};

    let defaults = NSUserDefaults::standardUserDefaults();
    defaults
        .stringForKey(ns_string!("AppleInterfaceStyle"))
        .map(|style| style.to_string().eq_ignore_ascii_case("dark"))
        .unwrap_or(false)
}

#[cfg(not(target_os = "macos"))]
fn detect_system_is_dark() -> bool {
    true
}

pub fn resolve_theme_is_dark(theme: &str) -> bool {
    match theme.trim() {
        "light" => false,
        "dark" => true,
        _ => detect_system_is_dark(),
    }
}

#[cfg(any(target_os = "macos", test))]
fn is_app_bundle(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        && path.join("Contents").join("Info.plist").is_file()
}

#[cfg(target_os = "macos")]
fn apply_runtime_dock_icon_on_main(bytes: &'static [u8]) {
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
}

#[cfg(target_os = "macos")]
fn refresh_launch_services(bundle_path: std::path::PathBuf) {
    const LSREGISTER: &str = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister";

    let _ = std::thread::Builder::new()
        .name("nooki-lsregister".into())
        .spawn(move || {
            let _ = std::process::Command::new(LSREGISTER)
                .arg("-f")
                .arg(&bundle_path)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .status();
        });
}

/// Persists the chosen icon onto the running `.app` bundle via `NSWorkspace.setIcon(_:forFile:options:)`
/// so that macOS Dock (when pinned), Finder, Applications, and Spotlight keep the configured icon
/// even after Nooki is closed. Does not alter sealed bundle contents (`Contents/`).
#[cfg(target_os = "macos")]
fn persist_macos_bundle_icon(variant: &'static str, bytes: &'static [u8]) {
    use std::path::PathBuf;
    use std::sync::Mutex;

    use objc2::AnyThread;
    use objc2_app_kit::{NSImage, NSWorkspace, NSWorkspaceIconCreationOptions};
    use objc2_foundation::{NSBundle, NSData};

    static LAST_PERSISTED_VARIANT: Mutex<Option<&'static str>> = Mutex::new(None);

    let bundle_ns = NSBundle::mainBundle().bundlePath();
    let bundle_path = PathBuf::from(bundle_ns.to_string());
    if !is_app_bundle(&bundle_path) {
        return;
    }

    if let Ok(guard) = LAST_PERSISTED_VARIANT.lock() {
        if *guard == Some(variant) {
            return;
        }
    }

    let custom_icon_file = bundle_path.join("Icon\r");
    let had_custom_icon = custom_icon_file.exists();
    let workspace = NSWorkspace::sharedWorkspace();
    let options = NSWorkspaceIconCreationOptions::empty();

    let updated = if variant == DEFAULT_BUNDLE_VARIANT {
        if !had_custom_icon {
            if let Ok(mut guard) = LAST_PERSISTED_VARIANT.lock() {
                *guard = Some(variant);
            }
            return;
        }
        workspace.setIcon_forFile_options(None, &bundle_ns, options)
    } else {
        let data = NSData::with_bytes(bytes);
        let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) else {
            return;
        };
        if had_custom_icon {
            // Clear any previous custom Finder icon first so macOS refreshes its icon descriptor.
            let _ = workspace.setIcon_forFile_options(None, &bundle_ns, options);
        }
        workspace.setIcon_forFile_options(Some(&image), &bundle_ns, options)
    };

    if updated {
        if let Ok(mut guard) = LAST_PERSISTED_VARIANT.lock() {
            *guard = Some(variant);
        }
        refresh_launch_services(bundle_path);
    }
}

/// Applies the icon to the running app only (live preview without touching the `.app` bundle).
#[cfg(target_os = "macos")]
pub fn apply_dock_icon(app: &AppHandle, icon_id: &str, is_dark: bool) {
    let bytes = resolve_icon_bytes(icon_id, is_dark);
    let _ = app.run_on_main_thread(move || {
        apply_runtime_dock_icon_on_main(bytes);
    });
}

/// Applies the icon to the running app AND persists it to the macOS `.app` bundle so it survives quit.
#[cfg(target_os = "macos")]
pub fn apply_and_persist_app_icon(app: &AppHandle, icon_id: &str, is_dark: bool) {
    let variant = resolve_effective_variant(icon_id, is_dark);
    let bytes = resolve_icon_bytes_for_variant(variant);
    let _ = app.run_on_main_thread(move || {
        apply_runtime_dock_icon_on_main(bytes);
        persist_macos_bundle_icon(variant, bytes);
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

#[cfg(not(target_os = "macos"))]
pub fn apply_and_persist_app_icon(app: &AppHandle, icon_id: &str, is_dark: bool) {
    apply_dock_icon(app, icon_id, is_dark);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn resolves_explicit_and_dynamic_variants() {
        assert_eq!(resolve_effective_variant("spookie", true), "spookie");
        assert_eq!(resolve_effective_variant("spookie", false), "spookie");
        assert_eq!(resolve_effective_variant("leaf", false), "leaf");
        assert_eq!(resolve_effective_variant("bright", true), "bright");
        assert_eq!(resolve_effective_variant("twilight", true), "twilight");
        assert_eq!(resolve_effective_variant("glass", false), "glass");
        assert_eq!(resolve_effective_variant("dynamic", true), "default-dark");
        assert_eq!(resolve_effective_variant("dynamic", false), "bright");
        assert_eq!(resolve_effective_variant("unknown", true), "default-dark");
        assert_eq!(resolve_effective_variant("unknown", false), "bright");
    }

    #[test]
    fn resolves_explicit_theme_darkness() {
        assert!(!resolve_theme_is_dark("light"));
        assert!(resolve_theme_is_dark("dark"));
    }

    #[test]
    fn detects_real_macos_app_bundles_only() {
        let dir = tempfile::tempdir().unwrap();
        let dev_dir = dir.path().join("debug");
        fs::create_dir_all(&dev_dir).unwrap();
        assert!(!is_app_bundle(&dev_dir));

        let fake_app = dir.path().join("Empty.app");
        fs::create_dir_all(&fake_app).unwrap();
        assert!(!is_app_bundle(&fake_app));

        let real_app = dir.path().join("Nooki.app");
        fs::create_dir_all(real_app.join("Contents")).unwrap();
        fs::write(real_app.join("Contents/Info.plist"), "<plist/>").unwrap();
        assert!(is_app_bundle(&real_app));
    }
}
