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
pub const MAX_LIST_ENTRIES: usize = 20_000;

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
        // Defensive bound against hostile/huge directories (memory DoS).
        if entries.len() >= MAX_LIST_ENTRIES {
            break;
        }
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
                is_lossy: false,
                content: String::new(),
                base64_data: None,
                mime_hint,
            });
        }
        // SECURITY: never trust the advertised size; a malicious server can stream more bytes
        // than announced. Read with a hard bound instead of `sftp.read()` (unbounded).
        let (bytes, overflow) = read_bounded(sftp, &path, MAX_IMAGE_PREVIEW_BYTES as usize).await?;
        if overflow {
            return Ok(RemoteFilePreview {
                path,
                name,
                size,
                modified_at,
                is_binary: true,
                truncated: true,
                is_lossy: false,
                content: String::new(),
                base64_data: None,
                mime_hint,
            });
        }
        let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
        return Ok(RemoteFilePreview {
            path,
            name,
            size,
            modified_at,
            is_binary: true,
            truncated: false,
            is_lossy: false,
            content: String::new(),
            base64_data: Some(encoded),
            mime_hint,
        });
    }

    let limit = max_bytes.clamp(1024, 2 * 1024 * 1024);
    let (buf, overflow) = read_bounded(sftp, &path, limit).await?;
    let truncated = overflow || size > buf.len() as u64;

    let is_binary = is_probably_binary(&buf);
    // Editing a non UTF-8 file through a lossy String would silently corrupt it on save
    // (every invalid byte becomes U+FFFD): flag it so the UI keeps it read-only.
    let is_lossy = !is_binary && std::str::from_utf8(&buf).is_err();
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
        is_lossy,
        content,
        base64_data: None,
        mime_hint,
    })
}

/// Reads at most `limit` bytes. Returns `(bytes, overflow)` where `overflow` is true when the
/// file is larger than `limit` (one extra byte is probed, never buffered beyond the bound).
async fn read_bounded(
    sftp: &SftpSession,
    path: &str,
    limit: usize,
) -> Result<(Vec<u8>, bool), String> {
    let mut file = sftp
        .open(path)
        .await
        .map_err(|e| format!("Impossible d'ouvrir « {path} » : {e}"))?;
    let mut buf = Vec::with_capacity(limit.min(256 * 1024));
    let mut chunk = vec![0u8; 32 * 1024];
    loop {
        let room = limit + 1 - buf.len();
        if room == 0 {
            break;
        }
        let to_read = chunk.len().min(room);
        let n = file
            .read(&mut chunk[..to_read])
            .await
            .map_err(|e| format!("Erreur de lecture SFTP sur « {path} » : {e}"))?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let overflow = buf.len() > limit;
    if overflow {
        buf.truncate(limit);
    }
    Ok((buf, overflow))
}

/// Resolves the real file that must be written: if `path` is a symlink we write THROUGH it
/// (to its canonical target) instead of replacing the link by a regular file.
async fn resolve_write_target(sftp: &SftpSession, path: &str) -> Result<String, String> {
    match sftp.symlink_metadata(path).await {
        Ok(m) if m.is_symlink() => sftp
            .canonicalize(path)
            .await
            .map_err(|e| format!("Impossible de résoudre le lien « {path} » : {e}")),
        _ => Ok(path.to_string()),
    }
}

fn split_parent_and_name(path: &str) -> (String, String) {
    match path.rsplit_once('/') {
        Some(("", name)) => ("/".to_string(), name.to_string()),
        Some((parent, name)) => (parent.to_string(), name.to_string()),
        None => (".".to_string(), path.to_string()),
    }
}

async fn write_in_place(sftp: &SftpSession, path: &str, content: &[u8]) -> Result<(), String> {
    let mut file = sftp
        .open_with_flags(path, OpenFlags::TRUNCATE | OpenFlags::WRITE)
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

/// Saves a remote text file safely:
/// - optimistic concurrency: refuses to overwrite if the file changed since it was opened;
/// - writes through symlinks instead of replacing them;
/// - unpredictable temp name created with O_EXCL and mode 0600 (no symlink race, no leak);
/// - preserves the ORIGINAL permissions (e.g. 0600 secrets never become 0644);
/// - if the file belongs to another user, writes in place to preserve its ownership.
///
/// Returns the new modification time.
pub async fn write_file_atomic(
    sftp: &SftpSession,
    raw_path: &str,
    content: &[u8],
    expected_modified_at: Option<i64>,
) -> Result<Option<i64>, String> {
    let requested = validate_remote_path(raw_path)?;
    let path = resolve_write_target(sftp, &requested).await?;
    let existing = sftp.metadata(&path).await.ok();

    if let Some(ref meta) = existing {
        if meta.is_dir() {
            return Err(format!("« {path} » est un dossier."));
        }
        if let (Some(expected), Some(current)) = (expected_modified_at, meta.mtime) {
            if i64::from(current) != expected {
                return Err(
                    "Le fichier a été modifié sur le serveur depuis son ouverture : rouvre-le avant d'enregistrer pour ne pas écraser ces changements."
                        .to_string(),
                );
            }
        }
    }

    let (parent, name) = split_parent_and_name(&path);
    let tmp_path = join_posix(
        &parent,
        &format!(".{name}.nooki-tmp-{}", uuid::Uuid::new_v4().simple()),
    );

    let mut tmp_attrs = FileAttributes::empty();
    tmp_attrs.permissions = Some(0o600);
    let tmp_created = async {
        let mut file = sftp
            .open_with_flags_and_attributes(
                &tmp_path,
                OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
                tmp_attrs,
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

    let mut renamed = false;
    if tmp_created.is_ok() {
        let tmp_meta = sftp.metadata(&tmp_path).await.ok();
        let foreign_owner = match (&existing, &tmp_meta) {
            (Some(orig), Some(tmp)) => matches!((orig.uid, tmp.uid), (Some(a), Some(b)) if a != b),
            _ => false,
        };
        if !foreign_owner {
            let final_mode = existing
                .as_ref()
                .and_then(|m| m.permissions)
                .map(|p| p & 0o7777)
                .unwrap_or(0o644);
            let mut attrs = FileAttributes::empty();
            attrs.permissions = Some(final_mode);
            let _ = sftp.set_metadata(&tmp_path, attrs).await;

            if sftp.posix_rename(&tmp_path, &path).await.unwrap_or(false)
                || (existing.is_none() && sftp.rename(&tmp_path, &path).await.is_ok())
            {
                renamed = true;
            }
        }
        if !renamed {
            let _ = sftp.remove_file(&tmp_path).await;
        }
    }

    if !renamed {
        // Fallback (no posix-rename extension, foreign owner, restricted dir):
        // in-place truncate+write keeps inode, owner and permissions untouched.
        if existing.is_some() {
            write_in_place(sftp, &path, content).await?;
        } else {
            let mut attrs = FileAttributes::empty();
            attrs.permissions = Some(0o644);
            let mut file = sftp
                .open_with_flags_and_attributes(
                    &path,
                    OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
                    attrs,
                )
                .await
                .map_err(|e| format!("Impossible de créer « {path} » : {e}"))?;
            file.write_all(content)
                .await
                .map_err(|e| format!("Erreur d'écriture sur « {path} » : {e}"))?;
            file.flush()
                .await
                .map_err(|e| format!("Erreur de flush sur « {path} » : {e}"))?;
        }
    }

    Ok(sftp
        .metadata(&path)
        .await
        .ok()
        .and_then(|m| m.mtime)
        .map(i64::from))
}

pub async fn create_dir(sftp: &SftpSession, raw_path: &str) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    sftp.create_dir(&path)
        .await
        .map_err(|e| format!("Impossible de créer le dossier « {path} » : {e}"))
}

pub async fn create_empty_file(sftp: &SftpSession, raw_path: &str) -> Result<(), String> {
    let path = validate_remote_path(raw_path)?;
    // O_EXCL: atomic "create only if absent" (no TOCTOU, never follows a planted symlink).
    let mut file = sftp
        .open_with_flags(
            &path,
            OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| format!("Impossible de créer « {path} » (existe déjà ?) : {e}"))?;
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

/// Resolves the canonical location of `path` WITHOUT following a final symlink
/// (canonical parent + basename), so deleting a link never targets what it points to.
async fn canonical_no_follow(sftp: &SftpSession, path: &str) -> Result<String, String> {
    let (parent, name) = split_parent_and_name(path.trim_end_matches('/'));
    if name.is_empty() || name == "." || name == ".." {
        return Err("Refus de supprimer un chemin ambigu.".to_string());
    }
    let canon_parent = sftp
        .canonicalize(&parent)
        .await
        .map_err(|e| format!("Impossible de résoudre « {parent} » : {e}"))?;
    Ok(join_posix(&canon_parent, &name))
}

/// Safety net against catastrophic recursive deletions (`/`, `//`, `/./etc`, `/home`, `~`...).
fn is_protected_recursive_target(canonical: &str, home: Option<&str>) -> bool {
    let depth = canonical.split('/').filter(|s| !s.is_empty()).count();
    if depth < 2 {
        return true;
    }
    if let Some(h) = home {
        let h = h.trim_end_matches('/');
        if !h.is_empty() && canonical.trim_end_matches('/') == h {
            return true;
        }
    }
    false
}

pub async fn delete_path(
    sftp: &SftpSession,
    raw_path: &str,
    recursive: bool,
) -> Result<(), String> {
    let validated = validate_remote_path(raw_path)?;
    if is_dangerous_delete_target(&validated) {
        return Err("Refus de supprimer un chemin système protégé.".to_string());
    }
    let path = canonical_no_follow(sftp, &validated).await?;
    if path == "/" {
        return Err("Refus de supprimer la racine du serveur.".to_string());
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
    let home = sftp.canonicalize(".").await.ok();
    if is_protected_recursive_target(&path, home.as_deref()) {
        return Err(format!(
            "Suppression récursive refusée par sécurité : « {path} » est un dossier système ou ton dossier personnel."
        ));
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
    fn protects_system_and_home_directories_from_recursive_delete() {
        assert!(is_protected_recursive_target("/", None));
        assert!(is_protected_recursive_target("/etc", None));
        assert!(is_protected_recursive_target("/home", None));
        assert!(is_protected_recursive_target(
            "/home/deploy",
            Some("/home/deploy")
        ));
        assert!(!is_protected_recursive_target(
            "/home/deploy/old-site",
            Some("/home/deploy")
        ));
        assert!(!is_protected_recursive_target("/var/www", None));
        assert_eq!(
            split_parent_and_name("/var/www/app"),
            ("/var/www".to_string(), "app".to_string())
        );
        assert_eq!(
            split_parent_and_name("/etc"),
            ("/".to_string(), "etc".to_string())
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
