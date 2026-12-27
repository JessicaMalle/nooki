use std::fs;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD;
use base64::Engine as _;

use crate::config::nooki_config_dir;
use crate::fsutil::{ensure_private_dir, write_atomic};

const MAX_ICON_BYTES: u64 = 5 * 1024 * 1024;

const PALETTE: [&str; 6] = [
    "#9333ea", "#db2777", "#6366f1", "#a855f7", "#ec4899", "#14b8a6",
];

pub fn pick_space_color(index: usize) -> String {
    PALETTE[index % PALETTE.len()].to_string()
}

pub fn icons_dir() -> Result<PathBuf, String> {
    Ok(nooki_config_dir()?.join("icons"))
}

pub fn mime_for_extension(ext: &str) -> Option<&'static str> {
    match ext.to_ascii_lowercase().as_str() {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "svg" => Some("image/svg+xml"),
        _ => None,
    }
}

pub fn validate_icon_filename(name: &str) -> Result<&str, String> {
    if name.is_empty() || name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        return Err("Nom de fichier d'icône invalide".to_string());
    }
    Ok(name)
}

pub fn validate_hex_color(color: &str) -> Result<String, String> {
    let trimmed = color.trim();
    if trimmed.len() != 7
        || !trimmed.starts_with('#')
        || !trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Couleur invalide (format #RRGGBB requis)".to_string());
    }
    Ok(trimmed.to_ascii_lowercase())
}

pub fn validate_lucide_icon_name(name: &str) -> Result<String, String> {
    let trimmed = name.trim();
    if trimmed.is_empty()
        || trimmed.len() > 40
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("Nom d'icône invalide".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn save_space_icon_file(space_id: &str, source_path: &str) -> Result<String, String> {
    if space_id.is_empty()
        || !space_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err("Identifiant d'espace invalide".to_string());
    }

    let src = Path::new(source_path);
    let meta = fs::metadata(src).map_err(|_| "Fichier image introuvable".to_string())?;
    if !meta.is_file() {
        return Err("Le chemin sélectionné n'est pas un fichier".to_string());
    }
    if meta.len() > MAX_ICON_BYTES {
        return Err("L'image dépasse la limite de 5 Mo".to_string());
    }

    let ext = src
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .filter(|e| mime_for_extension(e).is_some())
        .ok_or_else(|| {
            "Format d'image non supporté (PNG, JPG, WebP, GIF ou SVG requis)".to_string()
        })?;

    let dir = icons_dir()?;
    ensure_private_dir(&dir)?;

    let bytes = fs::read(src).map_err(|e| format!("Lecture image impossible: {e}"))?;
    let filename = format!("{space_id}.{ext}");
    let dest = dir.join(&filename);
    write_atomic(&dest, &bytes, Some(0o600))?;
    Ok(filename)
}

pub fn delete_icon_file(filename: &str) {
    if let Ok(clean) = validate_icon_filename(filename) {
        if let Ok(dir) = icons_dir() {
            let _ = fs::remove_file(dir.join(clean));
        }
    }
}

pub fn read_icon_as_data_url(filename: &str) -> Option<String> {
    let clean = validate_icon_filename(filename).ok()?;
    let path = icons_dir().ok()?.join(clean);
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_ICON_BYTES {
        return None;
    }
    let ext = path.extension().and_then(|e| e.to_str())?;
    let mime = mime_for_extension(ext)?;
    let bytes = fs::read(&path).ok()?;
    let b64 = STANDARD.encode(bytes);
    Some(format!("data:{mime};base64,{b64}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_hex_colors_and_lucide_names() {
        assert_eq!(validate_hex_color(" #9333EA ").unwrap(), "#9333ea");
        assert!(validate_hex_color("red").is_err());
        assert!(validate_hex_color("#fff").is_err());
        assert_eq!(validate_lucide_icon_name("gamepad-2").unwrap(), "gamepad-2");
        assert!(validate_lucide_icon_name("../evil").is_err());
    }

    #[test]
    fn validates_icon_filename() {
        assert_eq!(validate_icon_filename("proj-1.png").unwrap(), "proj-1.png");
        assert!(validate_icon_filename("../x.png").is_err());
        assert!(validate_icon_filename("a/b.png").is_err());
    }
}
