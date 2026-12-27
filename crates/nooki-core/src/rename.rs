use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use uuid::Uuid;

const RESERVED_NAMES: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DirectoryRenamePlan {
    NoOp(PathBuf),
    Rename {
        old_path: PathBuf,
        new_path: PathBuf,
        case_only: bool,
    },
}

pub fn validate_display_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Le nom ne peut pas être vide.".to_string());
    }
    if trimmed.chars().count() > 120 {
        return Err("Le nom est trop long (maximum 120 caractères).".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err("Le nom contient des caractères de contrôle non autorisés.".to_string());
    }
    Ok(trimmed.to_string())
}

pub fn validate_folder_name(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Le nom du dossier ne peut pas être vide.".to_string());
    }
    if trimmed.len() > 255 {
        return Err("Le nom du dossier est trop long (maximum 255 octets).".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Les noms « . » et « .. » sont réservés par le système.".to_string());
    }
    if trimmed.ends_with('.') {
        return Err("Le nom du dossier ne peut pas se terminer par un point.".to_string());
    }
    for ch in trimmed.chars() {
        if ch.is_control()
            || matches!(
                ch,
                '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0'
            )
        {
            return Err(format!(
                "Le caractère « {ch} » n'est pas autorisé dans un nom de dossier."
            ));
        }
    }
    let upper = trimmed.to_ascii_uppercase();
    let stem = upper.split('.').next().unwrap_or(&upper);
    if RESERVED_NAMES.contains(&stem) {
        return Err(format!(
            "Le nom « {trimmed} » est réservé par le système d'exploitation."
        ));
    }
    Ok(trimmed.to_string())
}

#[cfg(unix)]
fn is_same_inode(a: &Path, b: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    match (fs::symlink_metadata(a), fs::symlink_metadata(b)) {
        (Ok(ma), Ok(mb)) => ma.dev() == mb.dev() && ma.ino() == mb.ino(),
        _ => false,
    }
}

#[cfg(not(unix))]
fn is_same_inode(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(ca), Ok(cb)) => ca == cb,
        _ => false,
    }
}

fn describe_io_error(err: &io::Error, target: &Path) -> String {
    let name = target
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("le dossier");
    match err.kind() {
        io::ErrorKind::PermissionDenied => format!(
            "Permission refusée par le système pour renommer vers « {name} ». Vérifie les droits d'accès du dossier parent ou ferme les applications qui le verrouillent."
        ),
        io::ErrorKind::NotFound => {
            "Le dossier source est introuvable sur le disque (il a peut-être déjà été déplacé ou supprimé).".to_string()
        }
        io::ErrorKind::AlreadyExists => format!(
            "Impossible de renommer : un fichier ou dossier nommé « {name} » existe déjà."
        ),
        _ => format!("Erreur système lors du renommage du dossier : {err}"),
    }
}

/// Validates and plans a safe single-level directory rename without modifying disk state.
pub fn preflight_directory_rename(
    old_path: &Path,
    new_folder_name: &str,
) -> Result<DirectoryRenamePlan, String> {
    let valid_name = validate_folder_name(new_folder_name)?;

    let meta = fs::symlink_metadata(old_path).map_err(|e| {
        if e.kind() == io::ErrorKind::NotFound {
            format!(
                "Le dossier actuel est introuvable sur le disque : {}",
                old_path.display()
            )
        } else {
            describe_io_error(&e, old_path)
        }
    })?;
    if meta.file_type().is_symlink() {
        return Err(
            "Ce projet pointe vers un lien symbolique ; renomme le dossier cible directement dans le Finder pour éviter de casser des liens."
                .to_string(),
        );
    }
    if !meta.is_dir() {
        return Err("Le chemin configuré n'est pas un dossier valide.".to_string());
    }

    let old_canon = fs::canonicalize(old_path)
        .map_err(|e| format!("Impossible de résoudre le chemin réel du dossier : {e}"))?;

    if old_canon.parent().is_none() {
        return Err("Impossible de renommer la racine du disque.".to_string());
    }
    if let Some(home) = dirs::home_dir() {
        if let Ok(home_canon) = fs::canonicalize(home) {
            if old_canon == home_canon {
                return Err("Impossible de renommer ton dossier personnel (~).".to_string());
            }
        }
    }

    let parent = old_canon
        .parent()
        .ok_or_else(|| "Dossier parent introuvable.".to_string())?;
    let old_name = old_canon
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| "Nom actuel du dossier invalide.".to_string())?;

    if old_name == valid_name {
        return Ok(DirectoryRenamePlan::NoOp(old_canon));
    }

    let new_path = parent.join(&valid_name);
    let case_only = old_name.to_lowercase() == valid_name.to_lowercase()
        && is_same_inode(&old_canon, &new_path);

    if !case_only && fs::symlink_metadata(&new_path).is_ok() {
        let parent_name = parent
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("le dossier parent");
        return Err(format!(
            "Un fichier ou dossier nommé « {valid_name} » existe déjà dans « {parent_name} ». Aucune modification n'a été effectuée."
        ));
    }

    Ok(DirectoryRenamePlan::Rename {
        old_path: old_canon,
        new_path,
        case_only,
    })
}

/// Executes a preflighted directory rename. Handles macOS case-insensitive APFS case-only renames
/// safely via a 2-step temporary path with automatic rollback on step 2 failure.
pub fn execute_directory_rename(plan: &DirectoryRenamePlan) -> Result<PathBuf, String> {
    match plan {
        DirectoryRenamePlan::NoOp(p) => Ok(p.clone()),
        DirectoryRenamePlan::Rename {
            old_path,
            new_path,
            case_only,
        } => {
            if *case_only {
                let parent = old_path
                    .parent()
                    .ok_or_else(|| "Dossier parent introuvable.".to_string())?;
                let tmp_path = parent.join(format!(".nooki-rename-tmp-{}", Uuid::new_v4()));
                fs::rename(old_path, &tmp_path).map_err(|e| describe_io_error(&e, new_path))?;
                if let Err(e) = fs::rename(&tmp_path, new_path) {
                    let _ = fs::rename(&tmp_path, old_path);
                    return Err(describe_io_error(&e, new_path));
                }
            } else {
                if fs::symlink_metadata(new_path).is_ok() {
                    let name = new_path
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or("cible");
                    return Err(format!(
                        "Un fichier ou dossier nommé « {name} » vient d'apparaître à cet emplacement. Opération annulée."
                    ));
                }
                fs::rename(old_path, new_path).map_err(|e| describe_io_error(&e, new_path))?;
            }

            // Return canonical path preserving exact target case on APFS
            Ok(fs::canonicalize(new_path).unwrap_or_else(|_| new_path.clone()))
        }
    }
}

/// Best-effort rollback if saving config.json fails after the filesystem rename succeeded.
pub fn rollback_directory_rename(plan: &DirectoryRenamePlan) {
    if let DirectoryRenamePlan::Rename {
        old_path,
        new_path,
        case_only,
    } = plan
    {
        if *case_only {
            if let Some(parent) = new_path.parent() {
                let tmp = parent.join(format!(".nooki-rollback-tmp-{}", Uuid::new_v4()));
                if fs::rename(new_path, &tmp).is_ok() {
                    let _ = fs::rename(&tmp, old_path);
                }
            }
        } else {
            let _ = fs::rename(new_path, old_path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn validates_display_and_folder_names_strictly() {
        assert!(validate_display_name("   ").is_err());
        assert!(validate_display_name("Bad\nName").is_err());
        assert_eq!(validate_display_name("  My App  ").unwrap(), "My App");

        for bad in [
            "", "   ", ".", "..", "a/b", "a\\b", "foo:bar", "bad*name", "ends.", "CON", "nul.txt",
        ] {
            assert!(
                validate_folder_name(bad).is_err(),
                "expected folder name `{bad}` to be rejected"
            );
        }
        assert_eq!(
            validate_folder_name("  aetherloom-v2  ").unwrap(),
            "aetherloom-v2"
        );
    }

    #[test]
    fn refuses_collision_and_leaves_both_directories_intact() {
        let tmp = TempDir::new().unwrap();
        let dir_a = tmp.path().join("project-a");
        let dir_b = tmp.path().join("project-b");
        fs::create_dir(&dir_a).unwrap();
        fs::create_dir(&dir_b).unwrap();
        fs::write(dir_a.join("a.txt"), "from-a").unwrap();
        fs::write(dir_b.join("b.txt"), "from-b").unwrap();

        let err = preflight_directory_rename(&dir_a, "project-b").unwrap_err();
        assert!(err.contains("existe déjà"));
        assert!(dir_a.join("a.txt").is_file());
        assert!(dir_b.join("b.txt").is_file());
    }

    #[test]
    fn renames_directory_cleanly_and_handles_case_only_rename() {
        let tmp = TempDir::new().unwrap();
        let original = tmp.path().join("MyGame");
        fs::create_dir(&original).unwrap();
        fs::write(original.join("README.md"), "# Hello").unwrap();

        // No-op when exact same name
        let noop = preflight_directory_rename(&original, "MyGame").unwrap();
        assert!(matches!(noop, DirectoryRenamePlan::NoOp(_)));

        // Case-only rename (critical on macOS APFS!)
        let case_plan = preflight_directory_rename(&original, "mygame").unwrap();
        let renamed_case = execute_directory_rename(&case_plan).unwrap();
        assert!(renamed_case.join("README.md").is_file());
        let entries: Vec<String> = fs::read_dir(tmp.path())
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(entries, vec!["mygame".to_string()]);

        // Standard rename to a brand new name
        let std_plan = preflight_directory_rename(&renamed_case, "super-game").unwrap();
        let renamed_std = execute_directory_rename(&std_plan).unwrap();
        assert_eq!(
            renamed_std.file_name().and_then(|s| s.to_str()),
            Some("super-game")
        );
        assert_eq!(
            fs::read_to_string(renamed_std.join("README.md")).unwrap(),
            "# Hello"
        );
    }
}
