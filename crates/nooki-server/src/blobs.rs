//! Disk-backed binary blob storage (Schema v2). Keeps binary payloads out of SQLite.
use base64::Engine;
use nooki_collab::{err, id, Result};
use std::{
    collections::HashSet,
    fs::{self, OpenOptions},
    io::{Seek, SeekFrom, Write},
    path::{Path, PathBuf},
};

pub fn safe_segment(value: &str) -> Result<&str> {
    if value.is_empty()
        || value.len() > 128
        || !value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("Identifiant de fichier invalide".into());
    }
    Ok(value)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    ring::digest::digest(&ring::digest::SHA256, bytes)
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

pub fn blob_path(root: &Path, project: &str, blob_id: &str) -> Result<PathBuf> {
    let p = safe_segment(project)?;
    let b = safe_segment(blob_id)?;
    Ok(root.join("blobs").join(p).join(format!("{b}.bin")))
}

pub fn staging_path(root: &Path, project: &str, blob_id: &str) -> Result<PathBuf> {
    let p = safe_segment(project)?;
    let b = safe_segment(blob_id)?;
    Ok(root
        .join("blobs")
        .join("staging")
        .join(format!("{p}__{b}.b64")))
}

fn open_private_write(path: &Path, create_new: bool) -> Result<fs::File> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    let mut opts = OpenOptions::new();
    opts.write(true).read(true);
    if create_new {
        opts.create_new(true);
    } else {
        opts.create(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    opts.open(path).map_err(err)
}

pub fn write_atomic_bytes(dest: &Path, bytes: &[u8]) -> Result<()> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(err)?;
    }
    let tmp = dest.with_extension(format!("tmp-{}", id()));
    {
        let mut f = open_private_write(&tmp, true)?;
        f.write_all(bytes).map_err(err)?;
        f.sync_data().map_err(err)?;
    }
    fs::rename(&tmp, dest).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        err(e)
    })
}

pub fn reset_staging(root: &Path, project: &str, blob_id: &str) -> Result<()> {
    let path = staging_path(root, project, blob_id)?;
    if path.exists() {
        let _ = fs::remove_file(&path);
    }
    Ok(())
}

pub fn staging_len(root: &Path, project: &str, blob_id: &str) -> Result<i64> {
    let path = staging_path(root, project, blob_id)?;
    match fs::metadata(&path) {
        Ok(m) => i64::try_from(m.len()).map_err(err),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(0),
        Err(e) => Err(err(e)),
    }
}

pub fn append_staging_chunk(
    root: &Path,
    project: &str,
    blob_id: &str,
    expected_offset: i64,
    chunk: &str,
) -> Result<i64> {
    let path = staging_path(root, project, blob_id)?;
    let mut file = open_private_write(&path, false)?;
    let current = i64::try_from(file.metadata().map_err(err)?.len()).map_err(err)?;
    if current != expected_offset {
        return Ok(current);
    }
    file.seek(SeekFrom::End(0)).map_err(err)?;
    file.write_all(chunk.as_bytes()).map_err(err)?;
    file.sync_data().map_err(err)?;
    Ok(current + chunk.len() as i64)
}

pub fn finalize_staging_to_blob(
    root: &Path,
    project: &str,
    blob_id: &str,
    expected_encoded_size: i64,
) -> Result<(String, usize)> {
    let stage = staging_path(root, project, blob_id)?;
    let raw_b64 = fs::read_to_string(&stage).map_err(|_| "Fichier incomplet")?;
    if raw_b64.len() as i64 != expected_encoded_size {
        return Err("Fichier incomplet".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw_b64.trim())
        .map_err(|_| "Contenu invalide")?;
    let hash = sha256_hex(&bytes);
    if blob_id != hash || bytes.is_empty() {
        return Err("Empreinte du fichier incorrecte".into());
    }
    let dest = blob_path(root, project, blob_id)?;
    write_atomic_bytes(&dest, &bytes)?;
    let _ = fs::remove_file(&stage);
    Ok((hash, bytes.len()))
}

pub fn write_finalized_blob_from_b64(
    root: &Path,
    project: &str,
    blob_id: &str,
    raw_b64: &str,
) -> Result<usize> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw_b64.trim())
        .map_err(|_| "Contenu invalide")?;
    let hash = sha256_hex(&bytes);
    if blob_id != hash || bytes.is_empty() {
        return Err("Empreinte du fichier incorrecte".into());
    }
    let dest = blob_path(root, project, blob_id)?;
    write_atomic_bytes(&dest, &bytes)?;
    Ok(bytes.len())
}

pub fn read_blob_bytes(root: &Path, project: &str, blob_id: &str) -> Result<Vec<u8>> {
    let path = blob_path(root, project, blob_id)?;
    fs::read(&path).map_err(|_| "Accès refusé".into())
}

pub fn read_blob_base64(root: &Path, project: &str, blob_id: &str) -> Result<String> {
    let bytes = read_blob_bytes(root, project, blob_id)?;
    Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
}

pub fn prune_orphan_staging(root: &Path, active_staging: &HashSet<(String, String)>) {
    let staging_dir = root.join("blobs").join("staging");
    let Ok(entries) = fs::read_dir(&staging_dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(s) = name.to_str() else {
            continue;
        };
        if let Some(stem) = s.strip_suffix(".b64") {
            if let Some((proj, bid)) = stem.split_once("__") {
                if active_staging.contains(&(proj.to_owned(), bid.to_owned())) {
                    continue;
                }
            }
        }
        let _ = fs::remove_file(entry.path());
    }
}

pub fn project_disk_bytes(root: &Path, project: &str) -> u64 {
    let Ok(p) = safe_segment(project) else {
        return 0;
    };
    let dir = root.join("blobs").join(p);
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .filter_map(|e| e.metadata().ok())
        .filter(|m| m.is_file())
        .map(|m| m.len())
        .sum()
}
