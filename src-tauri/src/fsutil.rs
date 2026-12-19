use std::fs;
use std::io::Write;
use std::path::Path;

use uuid::Uuid;

/// Writes a complete file beside its destination and atomically replaces it.
/// `unix_mode` is applied to the temporary file before the rename.
pub fn write_atomic(path: &Path, contents: &[u8], unix_mode: Option<u32>) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Chemin sans dossier parent: {}", path.display()))?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Nom de fichier invalide: {}", path.display()))?;
    let temp_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));

    let result: Result<(), String> = (|| {
        let mut file = fs::File::create(&temp_path)
            .map_err(|e| format!("Impossible de créer le fichier temporaire: {e}"))?;
        file.write_all(contents)
            .map_err(|e| format!("Impossible d'écrire le fichier temporaire: {e}"))?;
        file.sync_all()
            .map_err(|e| format!("Impossible de synchroniser le fichier temporaire: {e}"))?;
        drop(file);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if let Some(mode) = unix_mode {
                fs::set_permissions(&temp_path, fs::Permissions::from_mode(mode))
                    .map_err(|e| format!("Impossible de définir les permissions: {e}"))?;
            } else if let Ok(metadata) = fs::metadata(path) {
                fs::set_permissions(&temp_path, metadata.permissions())
                    .map_err(|e| format!("Impossible de conserver les permissions: {e}"))?;
            }
        }

        #[cfg(not(unix))]
        let _ = unix_mode;

        fs::rename(&temp_path, path)
            .map_err(|e| format!("Impossible de remplacer le fichier: {e}"))?;
        Ok(())
    })();

    if result.is_err() {
        let _ = fs::remove_file(&temp_path);
    }
    result
}

/// Creates a complete new file without replacing an existing destination.
pub fn write_new_atomic(
    path: &Path,
    contents: &[u8],
    unix_mode: Option<u32>,
) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Chemin sans dossier parent: {}", path.display()))?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Nom de fichier invalide: {}", path.display()))?;
    let temp_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));

    write_atomic(&temp_path, contents, unix_mode)?;
    if let Err(error) = fs::hard_link(&temp_path, path) {
        let _ = fs::remove_file(&temp_path);
        return Err(format!(
            "Impossible de créer le fichier sans écrasement: {error}"
        ));
    }
    fs::remove_file(&temp_path)
        .map_err(|e| format!("Impossible de nettoyer le fichier temporaire: {e}"))
}

/// Creates a new file without ever replacing an existing destination.
pub fn write_new(path: &Path, contents: &[u8]) -> Result<(), String> {
    write_new_atomic(path, contents, None)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn replaces_content_without_leaving_temp_files() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("page.md");
        write_atomic(&path, b"old", None).unwrap();
        write_atomic(&path, b"new\n", None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new\n");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn new_files_never_overwrite_existing_content() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("asset.png");
        write_new(&path, b"first").unwrap();
        assert!(write_new(&path, b"second").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"first");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
