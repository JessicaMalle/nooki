use std::path::Path;
#[cfg(target_os = "macos")]
use std::process::Command;
#[cfg(not(target_os = "macos"))]
use std::process::{Command, Stdio};

#[cfg(target_os = "macos")]
fn read_text_os() -> Result<String, String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};

    let pasteboard = NSPasteboard::generalPasteboard();
    let text = unsafe { pasteboard.stringForType(NSPasteboardTypeString) };
    Ok(text.map(|s| s.to_string()).unwrap_or_default())
}

#[cfg(target_os = "macos")]
fn write_text_os(text: &str) -> Result<(), String> {
    use objc2_app_kit::{NSPasteboard, NSPasteboardTypeString};
    use objc2_foundation::NSString;

    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    let ns_text = NSString::from_str(text);
    let ok = unsafe { pasteboard.setString_forType(&ns_text, NSPasteboardTypeString) };
    if ok {
        Ok(())
    } else {
        Err("Impossible d'écrire dans le presse-papiers macOS".to_string())
    }
}

#[cfg(target_os = "linux")]
fn read_text_os() -> Result<String, String> {
    let candidates: &[(&str, &[&str])] = &[
        ("wl-paste", &["--no-newline"]),
        ("xclip", &["-selection", "clipboard", "-o"]),
        ("xsel", &["--clipboard", "--output"]),
    ];
    for (bin, args) in candidates {
        if let Ok(output) = Command::new(bin).args(*args).output() {
            if output.status.success() {
                return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
            }
        }
    }
    Err("Aucun outil de presse-papiers disponible (wl-paste, xclip ou xsel)".to_string())
}

#[cfg(target_os = "linux")]
fn write_text_os(text: &str) -> Result<(), String> {
    use std::io::Write;

    let candidates: &[(&str, &[&str])] = &[
        ("wl-copy", &[]),
        ("xclip", &["-selection", "clipboard"]),
        ("xsel", &["--clipboard", "--input"]),
    ];
    for (bin, args) in candidates {
        if let Ok(mut child) = Command::new(bin)
            .args(*args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes());
            }
            if child.wait().map(|s| s.success()).unwrap_or(false) {
                return Ok(());
            }
        }
    }
    Err("Aucun outil de presse-papiers disponible (wl-copy, xclip ou xsel)".to_string())
}

#[cfg(target_os = "windows")]
fn read_text_os() -> Result<String, String> {
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-Command", "Get-Clipboard -Raw"])
        .output()
        .map_err(|e| format!("Erreur lecture presse-papiers : {e}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    } else {
        Ok(String::new())
    }
}

#[cfg(target_os = "windows")]
fn write_text_os(text: &str) -> Result<(), String> {
    use std::io::Write;

    let mut child = Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-Command",
            "$input | Out-String -Stream | Set-Clipboard",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Erreur écriture presse-papiers : {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("Erreur écriture presse-papiers : {e}"))?;
    }
    let status = child
        .wait()
        .map_err(|e| format!("Erreur écriture presse-papiers : {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Échec de l'écriture dans le presse-papiers Windows".to_string())
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn read_text_os() -> Result<String, String> {
    Err("Lecture presse-papiers non supportée sur cette plateforme".to_string())
}

#[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
fn write_text_os(_text: &str) -> Result<(), String> {
    Err("Écriture presse-papiers non supportée sur cette plateforme".to_string())
}

fn validate_reveal_path(raw: &str) -> Result<&Path, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Chemin vide".to_string());
    }
    let path = Path::new(trimmed);
    if !path.exists() {
        return Err(format!("Chemin introuvable : {trimmed}"));
    }
    Ok(path)
}

#[tauri::command]
pub async fn clipboard_read_text() -> Result<String, String> {
    read_text_os()
}

#[tauri::command]
pub async fn clipboard_write_text(text: String) -> Result<(), String> {
    write_text_os(&text)
}

#[tauri::command]
pub async fn reveal_in_file_manager(path: String) -> Result<(), String> {
    let target = validate_reveal_path(&path)?;

    #[cfg(target_os = "macos")]
    {
        let mut cmd = Command::new("open");
        if target.is_file() {
            cmd.arg("-R").arg(target);
        } else {
            cmd.arg(target);
        }
        let status = cmd
            .status()
            .map_err(|e| format!("Impossible d'ouvrir le Finder : {e}"))?;
        if !status.success() {
            return Err("Le Finder n'a pas pu ouvrir ce chemin".to_string());
        }
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        let mut cmd = Command::new("explorer");
        if target.is_file() {
            cmd.arg(format!("/select,{}", target.display()));
        } else {
            cmd.arg(target);
        }
        let _ = cmd
            .spawn()
            .map_err(|e| format!("Impossible d'ouvrir l'Explorateur : {e}"))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        let dir = if target.is_dir() {
            target
        } else {
            target.parent().unwrap_or(target)
        };
        let status = Command::new("xdg-open")
            .arg(dir)
            .status()
            .map_err(|e| format!("Impossible d'ouvrir le gestionnaire de fichiers : {e}"))?;
        if !status.success() {
            return Err("Impossible d'ouvrir ce dossier".to_string());
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    {
        let _ = target;
        Err("Ouverture dans le gestionnaire de fichiers non supportée".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_reveal_path_rejects_empty_and_missing() {
        assert!(validate_reveal_path("").is_err());
        assert!(validate_reveal_path("   ").is_err());
        assert!(validate_reveal_path("/definitely/not/a/real/nooki/path-12345").is_err());
    }

    #[test]
    fn validate_reveal_path_accepts_existing_temp_dir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let ok = validate_reveal_path(dir.path().to_str().unwrap());
        assert!(ok.is_ok());
    }
}
