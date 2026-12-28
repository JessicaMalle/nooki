use std::path::Path;

use base64::Engine;
use russh_sftp::client::fs::Metadata;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use crate::host_config::validate_remote_path;
use crate::models::{RemoteDirEntry, RemoteEntryKind, RemoteFilePreview, RemoteFileStat};

pub const DEFAULT_PREVIEW_MAX_BYTES: usize = 512 * 1024;
pub const MAX_IMAGE_PREVIEW_BYTES: u64 = 5 * 1024 * 1024;
const MAX_RECURSIVE_DELETE_DEPTH: usize = 32;

pub fn join_posix(base: &str, name: &str) -> String {
    let clean_name = name.trim_matches('/');
    if base == "/" || base.is_empty() {
        format!("/{clean_name}")
    } else {
        format!("{}/{}", base.trim_end_matches('/'), clean_name)
    }
}

pub fn format_permissions_display(mode: u32) -> String {
    let file_type = match mode & 0o170000 {
        0o040000 => 'd',
        0o120000 => 'l',
        0o100000 => '-',
        0o020000 => 'c',
        0o060000 => 'b',
        0o010000 => 'p',
        0o140000 => 's',
        _ => '-',
    };
    let flags = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    let mut s = String::with_capacity(10);
    s.push(file_type);
    for (bit, ch) in flags {
        s.push(if mode & bit != 0 { ch } else { '-' });
    }
    s
}

pub fn format_permissions_octal(mode: Option<u32>) -> Option<String> {
    mode.map(|m| format!("{:04o}", m & 0o7777))
}

fn entry_kind_from_metadata(meta: &Metadata) -> RemoteEntryKind {
    if meta.is_symlink() {
        RemoteEntryKind::Symlink
    } else if meta.is_dir() {
        RemoteEntryKind::Dir
    } else if meta.is_regular() {
        RemoteEntryKind::File
    } else {
        RemoteEntryKind::Other
    }
}

pub fn guess_mime_hint(name: &str) -> String {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".md") || lower.ends_with(".mdx") || lower.ends_with(".markdown") {
        "markdown".to_string()
    } else if lower.ends_with(".png") {
        "image/png".to_string()
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg".to_string()
    } else if lower.ends_with(".webp") {
        "image/webp".to_string()
    } else if lower.ends_with(".gif") {
        "image/gif".to_string()
    } else if lower.ends_with(".svg") {
        "image/svg+xml".to_string()
    } else if lower.ends_with(".pdf") {
        "application/pdf".to_string()
    } else {
        "text/plain".to_string()
    }
}

pub fn is_raster_image_mime(mime: &str) -> bool {
    matches!(
        mime,
        "image/png" | "image/jpeg" | "image/webp" | "image/gif"
    )
}

pub fn is_probably_binary(bytes: &[u8]) -> bool {
    if bytes.is_empty() {
        return false;
    }
    let sample_len = bytes.len().min(8192);
    bytes[..sample_len].contains(&0)
}

fn is_dangerous_delete_target(path: &str) -> bool {
    let normalized = path.trim();
    normalized.is_empty()
        || normalized == "/"
        || normalized == "."
        || normalized == ".."
        || normalized == "/*"
}

pub async fn list_dir(
    sftp: &SftpSession,
    raw_path: &str,
    show_hidden: bool,
) -> Result<(String, Vec<RemoteDirEntry>), String> {
    let validated = validate_remote_path(raw_path)?;
    let canonical = sftp
        .canonicalize(&validated)
        .await
        .map_err(|e| format!("Impossible de résoudre le dossier « {validated} » : {e}"))?;

    let read_dir = sftp
        .read_dir(&canonical)
        .await
        .map_err(|e| format!("Impossible de lire le dossier « {canonical} » : {e}"))?;

    let mut entries = Vec::new();
    for item in read_dir {
        let name = item.file_name();
        if name == "." || name == ".." {
            continue;
        }
        let is_hidden = name.starts_with('.');
        if !show_hidden && is_hidden {
            continue;
        }

        let full_path = join_posix(&canonical, &name);
        let meta = item.metadata();
        let kind = entry_kind_from_metadata(&meta);
        let mut symlink_is_dir = false;
        let mut symlink_target = None;

        if kind == RemoteEntryKind::Symlink {
            symlink_target = sftp.read_link(&full_path).await.ok();
            if let Ok(target_meta) = sftp.metadata(&full_path).await {
                symlink_is_dir = target_meta.is_dir();
            }
        }

        let perm_display = meta
            .permissions
            .map(format_permissions_display)
            .unwrap_or_else(|| "----------".to_string());

        entries.push(RemoteDirEntry {
            name,
            path: full_path,
            kind,
            symlink_is_dir,
            symlink_target,
            size: meta.size.unwrap_or(0),
            modified_at: meta.mtime.map(i64::from),
            permissions_octal: format_permissions_octal(meta.permissions),
            permissions_display: perm_display,
            uid: meta.uid,
            gid: meta.gid,
            is_hidden,
        });
    }

    // Finder-like default ordering: directories (and dir symlinks) first, then case-insensitive name
    entries.sort_by(|a, b| {
        let a_dir = a.kind == RemoteEntryKind::Dir || a.symlink_is_dir;
        let b_dir = b.kind == RemoteEntryKind::Dir || b.symlink_is_dir;
        b_dir
            .cmp(&a_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            .then_with(|| a.name.cmp(&b.name))
    });

    Ok((canonical, entries))
}

pub async fn stat_path(sftp: &SftpSession, raw_path: &str) -> Result<RemoteFileStat, String> {
    let path = validate_remote_path(raw_path)?;
    let meta = sftp
        .symlink_metadata(&path)
        .await
        .map_err(|e| format!("Impossible de lire les infos de « {path} » : {e}"))?;
    let kind = entry_kind_from_metadata(&meta);
    let mut symlink_is_dir = false;
    let mut symlink_target = None;
    if kind == RemoteEntryKind::Symlink {
        symlink_target = sftp.read_link(&path).await.ok();
        if let Ok(tm) = sftp.metadata(&path).await {
            symlink_is_dir = tm.is_dir();
        }
    }
    Ok(RemoteFileStat {
        path,
        kind,
        symlink_is_dir,
        symlink_target,
        size: meta.size.unwrap_or(0),
        modified_at: meta.mtime.map(i64::from),
        accessed_at: meta.atime.map(i64::from),
        permissions_octal: format_permissions_octal(meta.permissions),
        permissions_display: meta
            .permissions
            .map(format_permissions_display)
            .unwrap_or_else(|| "----------".to_string()),
        uid: meta.uid,
        gid: meta.gid,
    })
}

pub async fn read_preview(
    sftp: &SftpSession,
    raw_path: &str,
    max_bytes: usize,
) -> Result<RemoteFilePreview, String> {
    let path = validate_remote_path(raw_path)?;
    let name = Path::new(&path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&path)
        .to_string();
    let meta = sftp
        .metadata(&path)
        .await
        .map_err(|e| format!("Impossible de lire les métadonnées de « {path} » : {e}"))?;
    if meta.is_dir() {
        return Err("Impossible de prévisualiser un dossier.".to_string());
    }

    let size = meta.size.unwrap_or(0);
    let modified_at = meta.mtime.map(i64::from);
    let mime_hint = guess_mime_hint(&name);

    if is_raster_image_mime(&mime_hint) {
        if size > MAX_IMAGE_PREVIEW_BYTES {
            return Ok(RemoteFilePreview {
                path,
                name,
                size,
                modified_at,
                is_binary: true,
                truncated: true,
                content: String::new(),
                base64_data: None,
                mime_hint,
            });
        }
        let bytes = sftp
            .read(&path)
            .await
            .map_err(|e| format!("Impossible de charger l'image « {path} » : {e}"))?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
        return Ok(RemoteFilePreview {
            path,
            name,
            size,
            modified_at,
            is_binary: true,
            truncated: false,
            content: String::new(),
            base64_data: Some(encoded),
            mime_hint,
        });
    }

    let limit = max_bytes.clamp(1024, 2 * 1024 * 1024);
    let mut file = sftp
        .open(&path)
        .await
        .map_err(|e| format!("Impossible d'ouvrir « {path} » : {e}"))?;

    let mut buf = Vec::with_capacity(limit.min(size as usize + 1));
    let mut chunk = vec![0u8; 32 * 1024];
    let mut truncated = false;

    loop {
        if buf.len() >= limit {
            truncated = size > buf.len() as u64;
            break;
        }
        let to_read = chunk.len().min(limit - buf.len());
        let n = file
            .read(&mut chunk[..to_read])
            .await
            .map_err(|e| format!("Erreur de lecture SFTP sur « {path} » : {e}"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }

    let is_binary = is_probably_binary(&buf);
    let content = if is_binary {
        String::new()
    } else {
        String::from_utf8_lossy(&buf).into_owned()
    };

    Ok(RemoteFilePreview {
        path,
        name,
        size,
        modified_at,
        is_binary,
        truncated,
        content,
        base64_data: None,
        mime_hint,
    })
}

pub async fn write_file_atomic(
    sftp: &SftpSession,
    raw_path: &str,
    content: &[u8],
) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    let tmp_path = format!("{path}.nooki-tmp-{}", uuid::Uuid::new_v4().simple());

    let write_tmp = async {
        let mut file = sftp
            .open_with_flags(
                &tmp_path,
                OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
            )
            .await
            .map_err(|e| format!("Impossible de créer le fichier temporaire : {e}"))?;
        file.write_all(content)
            .await
            .map_err(|e| format!("Erreur d'écriture SFTP : {e}"))?;
        file.flush()
            .await
            .map_err(|e| format!("Erreur de flush SFTP : {e}"))?;
        Ok::<(), String>(())
    }
    .await;

    if write_tmp.is_ok() {
        // Prefer POSIX atomic overwrite rename when supported by the server
        if sftp.posix_rename(&tmp_path, &path).await.unwrap_or(false) {
            return Ok(());
        }
        if sftp.rename(&tmp_path, &path).await.is_ok() {
            return Ok(());
        }
        let _ = sftp.remove_file(&tmp_path).await;
    }

    // Fallback: direct truncate + write (e.g. restrictive SFTP servers)
    let mut file = sftp
        .open_with_flags(
            &path,
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| format!("Impossible d'ouvrir « {path} » en écriture : {e}"))?;
    file.write_all(content)
        .await
        .map_err(|e| format!("Erreur d'écriture sur « {path} » : {e}"))?;
    file.flush()
        .await
        .map_err(|e| format!("Erreur de flush sur « {path} » : {e}"))?;
    Ok(())
}

pub async fn create_dir(sftp: &SftpSession, raw_path: &str) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    sftp.create_dir(&path)
        .await
        .map_err(|e| format!("Impossible de créer le dossier « {path} » : {e}"))
}

pub async fn create_empty_file(sftp: &SftpSession, raw_path: &str) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    if sftp.try_exists(&path).await.unwrap_or(false) {
        return Err(format!("Le fichier « {path} » existe déjà."));
    }
    let mut file = sftp
        .open_with_flags(&path, OpenFlags::CREATE | OpenFlags::WRITE)
        .await
        .map_err(|e| format!("Impossible de créer « {path} » : {e}"))?;
    file.flush()
        .await
        .map_err(|e| format!("Erreur de création de « {path} » : {e}"))
}

pub async fn rename_path(sftp: &SftpSession, old_raw: &str, new_raw: &str) -> Result<(), String> {
    let old_path = validate_remote_path(old_raw)?;
    let new_path = validate_remote_path(new_raw)?;
    if sftp.try_exists(&new_path).await.unwrap_or(false) {
        return Err(format!("Une entrée existe déjà à « {new_path} »."));
    }
    sftp.rename(&old_path, &new_path)
        .await
        .map_err(|e| format!("Impossible de renommer « {old_path} » : {e}"))
}

pub async fn chmod_path(sftp: &SftpSession, raw_path: &str, mode: u32) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    let sanitized_mode = mode & 0o7777;
    let mut attrs = FileAttributes::empty();
    attrs.permissions = Some(sanitized_mode);
    sftp.set_metadata(&path, attrs)
        .await
        .map_err(|e| format!("Impossible de modifier les permissions de « {path} » : {e}"))
}

pub async fn delete_path(
    sftp: &SftpSession,
    raw_path: &str,
    recursive: bool,
) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    if is_dangerous_delete_target(&path) {
        return Err("Refus de supprimer un chemin système protégé.".to_string());
    }
    let meta = sftp
        .symlink_metadata(&path)
        .await
        .map_err(|e| format!("Impossible d'inspecter « {path} » : {e}"))?;
    if meta.is_symlink() || !meta.is_dir() {
        return sftp
            .remove_file(&path)
            .await
            .map_err(|e| format!("Impossible de supprimer « {path} » : {e}"));
    }
    if !recursive {
        return sftp
            .remove_dir(&path)
            .await
            .map_err(|e| format!("Impossible de supprimer le dossier « {path} » : {e}"));
    }
    remove_dir_recursive(sftp, &path, 0).await
}

async fn remove_dir_recursive(
    sftp: &SftpSession,
    dir_path: &str,
    depth: usize,
) -> Result<(), String> {
    if depth > MAX_RECURSIVE_DELETE_DEPTH {
        return Err("Profondeur maximale atteinte lors de la suppression récursive.".to_string());
    }
    if is_dangerous_delete_target(dir_path) {
        return Err("Refus de supprimer un chemin système protégé.".to_string());
    }
    let entries = sftp
        .read_dir(dir_path)
        .await
        .map_err(|e| format!("Impossible de lire « {dir_path} » : {e}"))?;

    for entry in entries {
        let name = entry.file_name();
        if name == "." || name == ".." {
            continue;
        }
        let child = join_posix(dir_path, &name);
        let meta = entry.metadata();
        if meta.is_dir() && !meta.is_symlink() {
            Box::pin(remove_dir_recursive(sftp, &child, depth + 1)).await?;
        } else {
            sftp.remove_file(&child)
                .await
                .map_err(|e| format!("Impossible de supprimer « {child} » : {e}"))?;
        }
    }

    sftp.remove_dir(dir_path)
        .await
        .map_err(|e| format!("Impossible de supprimer le dossier « {dir_path} » : {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_posix_permissions() {
        assert_eq!(format_permissions_display(0o040755), "drwxr-xr-x");
        assert_eq!(format_permissions_display(0o100644), "-rw-r--r--");
        assert_eq!(format_permissions_display(0o120777), "lrwxrwxrwx");
        assert_eq!(
            format_permissions_octal(Some(0o100640)).as_deref(),
            Some("0640")
        );
    }

    #[test]
    fn blocks_dangerous_delete_targets() {
        assert!(is_dangerous_delete_target("/"));
        assert!(is_dangerous_delete_target(""));
        assert!(is_dangerous_delete_target("."));
        assert!(is_dangerous_delete_target(".."));
        assert!(!is_dangerous_delete_target("/tmp/test-dir"));
    }

    #[test]
    fn detects_binary_payloads() {
        assert!(!is_probably_binary(b"hello world\n"));
        assert!(is_probably_binary(&[0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    }
}
