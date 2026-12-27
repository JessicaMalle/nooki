use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use uuid::Uuid;

/// Writes a complete file beside its destination and atomically replaces it.
/// `unix_mode` is applied to the temporary file before the rename.
pub fn write_atomic(path: &Path, contents: &[u8], unix_mode: Option<u32>) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| format!("Chemin sans dossier parent: {}", path.display()))?;
    fs::create_dir_all(parent)
        .map_err(|e| format!("Impossible de créer le dossier parent: {e}"))?;
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| format!("Nom de fichier invalide: {}", path.display()))?;
    let temp_path = parent.join(format!(".{file_name}.{}.tmp", Uuid::new_v4()));

    let result: Result<(), String> = (|| {
        let mut file = {
            let mut opts = fs::OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            if let Some(mode) = unix_mode {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(mode);
            }
            opts.open(&temp_path)
                .map_err(|e| format!("Impossible de créer le fichier temporaire: {e}"))?
        };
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

/// Resolves a relative path safely inside `root`, rejecting any traversal or symlink escape.
pub fn resolve_safe_path(root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let trimmed = rel_path.trim().replace('\\', "/");
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return Err("Chemin relatif invalide".to_string());
    }
    let rel = Path::new(&trimmed);
    let mut clean = PathBuf::new();
    for comp in rel.components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(format!("Traversée de chemin refusée: {rel_path}"));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("Chemin relatif vide".to_string());
    }

    let canon_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let candidate = canon_root.join(&clean);

    // Check existing ancestor for symlink escape
    let mut probe = candidate.as_path();
    while !probe.exists() {
        match probe.parent() {
            Some(parent) => probe = parent,
            None => break,
        }
    }
    if probe.exists() {
        let canon_probe = fs::canonicalize(probe)
            .map_err(|e| format!("Impossible de vérifier le chemin cible: {e}"))?;
        if !canon_probe.starts_with(&canon_root) {
            return Err(format!("Accès hors du dépôt refusé: {rel_path}"));
        }
    }
    Ok(candidate)
}

/// Ensures directory exists with restricted permissions (`0700` on Unix).
pub fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir)
        .map_err(|e| format!("Impossible de créer le dossier {}: {e}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn replaces_content_without_leaving_temp_files() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("page.md");
        write_atomic(&path, b"old", Some(0o600)).unwrap();
        write_atomic(&path, b"new\n", Some(0o600)).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new\n");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn resolve_safe_path_rejects_traversal_and_absolute_paths() {
        let dir = tempdir().unwrap();
        assert!(resolve_safe_path(dir.path(), "../secret.txt").is_err());
        assert!(resolve_safe_path(dir.path(), "/etc/passwd").is_err());
        assert!(resolve_safe_path(dir.path(), "docs/../../etc").is_err());
        assert!(resolve_safe_path(dir.path(), "").is_err());
        let ok = resolve_safe_path(dir.path(), "docs/guide.md").unwrap();
        assert!(ok.ends_with("docs/guide.md"));
    }
}
