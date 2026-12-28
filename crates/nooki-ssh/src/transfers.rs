use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt, SeekFrom};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::models::{TransferDirection, TransferItem, TransferState};
use crate::sftp;

const TRANSFER_CHUNK_BYTES: usize = 64 * 1024;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);
const MAX_CONCURRENT_TRANSFERS: usize = 3;
const MAX_TRANSFER_DEPTH: usize = 32;

pub type TransferUpdateCallback = Arc<dyn Fn(TransferItem) + Send + Sync>;

pub struct TransferQueue {
    items: Arc<Mutex<HashMap<String, TransferItem>>>,
    tokens: Arc<Mutex<HashMap<String, CancellationToken>>>,
    semaphore: Arc<Semaphore>,
    on_update: Arc<Mutex<Option<TransferUpdateCallback>>>,
}

impl Default for TransferQueue {
    fn default() -> Self {
        Self {
            items: Arc::new(Mutex::new(HashMap::new())),
            tokens: Arc::new(Mutex::new(HashMap::new())),
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_TRANSFERS)),
            on_update: Arc::new(Mutex::new(None)),
        }
    }
}

fn part_path(dest: &str) -> String {
    format!("{dest}.nooki-part")
}

impl TransferQueue {
    pub fn set_callback(&self, cb: Option<TransferUpdateCallback>) {
        *self.on_update.lock().unwrap_or_else(|e| e.into_inner()) = cb;
    }

    fn emit(on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>, item: &TransferItem) {
        if let Some(cb) = on_update.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            cb(item.clone());
        }
    }

    pub fn get(&self, transfer_id: &str) -> Option<TransferItem> {
        self.items
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(transfer_id)
            .cloned()
    }

    pub fn list(&self) -> Vec<TransferItem> {
        let map = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<TransferItem> = map.values().cloned().collect();
        out.sort_by_key(|a| std::cmp::Reverse(a.started_at));
        out
    }

    pub fn cancel(&self, transfer_id: &str) -> bool {
        if let Some(tok) = self
            .tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(transfer_id)
            .cloned()
        {
            tok.cancel();
            return true;
        }
        false
    }

    pub fn clear_finished(&self) -> usize {
        let mut map = self.items.lock().unwrap_or_else(|e| e.into_inner());
        let before = map.len();
        map.retain(|_, v| matches!(v.state, TransferState::Queued | TransferState::Running));
        before - map.len()
    }

    pub fn enqueue_upload(
        &self,
        host_id: String,
        sftp: Arc<SftpSession>,
        local_path: String,
        remote_path: String,
        resume: bool,
    ) -> TransferItem {
        // Deduplicate concurrent active uploads targeting the exact same remote path
        if let Some(existing) = self
            .items
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .find(|it| {
                it.host_id == host_id
                    && it.direction == TransferDirection::Upload
                    && it.remote_path == remote_path
                    && matches!(it.state, TransferState::Queued | TransferState::Running)
            })
            .cloned()
        {
            return existing;
        }
        let file_name = Path::new(&local_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("upload")
            .to_string();
        let bytes_total = std::fs::metadata(&local_path).map(|m| m.len()).unwrap_or(0);
        let id = Uuid::new_v4().to_string();
        let item = TransferItem {
            id: id.clone(),
            host_id,
            direction: TransferDirection::Upload,
            file_name,
            local_path: local_path.clone(),
            remote_path: remote_path.clone(),
            bytes_done: 0,
            bytes_total,
            state: TransferState::Queued,
            error: None,
            speed_bps: 0,
            started_at: chrono::Utc::now().timestamp_millis(),
            finished_at: None,
        };
        let token = CancellationToken::new();
        self.items
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.clone(), item.clone());
        self.tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.clone(), token.clone());
        Self::emit(&self.on_update, &item);

        let items = Arc::clone(&self.items);
        let tokens = Arc::clone(&self.tokens);
        let sem = Arc::clone(&self.semaphore);
        let on_update = Arc::clone(&self.on_update);

        tokio::spawn(async move {
            let _permit = match tokio::select! {
                p = sem.acquire() => p.ok(),
                _ = token.cancelled() => None,
            } {
                Some(p) => p,
                None => {
                    finish_item(
                        &items,
                        &tokens,
                        &on_update,
                        &id,
                        TransferState::Cancelled,
                        None,
                    );
                    return;
                }
            };

            update_item(&items, &on_update, &id, |it| {
                it.state = TransferState::Running;
            });

            let res = run_upload(
                &sftp,
                &local_path,
                &remote_path,
                bytes_total,
                resume,
                &token,
                &items,
                &on_update,
                &id,
            )
            .await;

            match res {
                Ok(()) => finish_item(
                    &items,
                    &tokens,
                    &on_update,
                    &id,
                    TransferState::Completed,
                    None,
                ),
                Err(TransferRunError::Cancelled) => finish_item(
                    &items,
                    &tokens,
                    &on_update,
                    &id,
                    TransferState::Cancelled,
                    None,
                ),
                Err(TransferRunError::Failed(msg)) => finish_item(
                    &items,
                    &tokens,
                    &on_update,
                    &id,
                    TransferState::Failed,
                    Some(msg),
                ),
            }
        });

        item
    }

    pub fn enqueue_download(
        &self,
        host_id: String,
        sftp: Arc<SftpSession>,
        remote_path: String,
        local_path: String,
        bytes_total: u64,
        resume: bool,
    ) -> TransferItem {
        // Deduplicate concurrent active downloads targeting the exact same local path
        if let Some(existing) = self
            .items
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .find(|it| {
                it.host_id == host_id
                    && it.direction == TransferDirection::Download
                    && it.local_path == local_path
                    && matches!(it.state, TransferState::Queued | TransferState::Running)
            })
            .cloned()
        {
            return existing;
        }
        let file_name = Path::new(&remote_path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("download")
            .to_string();
        let id = Uuid::new_v4().to_string();
        let item = TransferItem {
            id: id.clone(),
            host_id,
            direction: TransferDirection::Download,
            file_name,
            local_path: local_path.clone(),
            remote_path: remote_path.clone(),
            bytes_done: 0,
            bytes_total,
            state: TransferState::Queued,
            error: None,
            speed_bps: 0,
            started_at: chrono::Utc::now().timestamp_millis(),
            finished_at: None,
        };
        let token = CancellationToken::new();
        self.items
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.clone(), item.clone());
        self.tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id.clone(), token.clone());
        Self::emit(&self.on_update, &item);

        let items = Arc::clone(&self.items);
        let tokens = Arc::clone(&self.tokens);
        let sem = Arc::clone(&self.semaphore);
        let on_update = Arc::clone(&self.on_update);

        tokio::spawn(async move {
            let _permit = match tokio::select! {
                p = sem.acquire() => p.ok(),
                _ = token.cancelled() => None,
            } {
                Some(p) => p,
                None => {
                    finish_item(
                        &items,
                        &tokens,
                        &on_update,
                        &id,
                        TransferState::Cancelled,
                        None,
                    );
                    return;
                }
            };

            update_item(&items, &on_update, &id, |it| {
                it.state = TransferState::Running;
            });

            let res = run_download(
                &sftp,
                &remote_path,
                &local_path,
                bytes_total,
                resume,
                &token,
                &items,
                &on_update,
                &id,
            )
            .await;

            match res {
                Ok(()) => finish_item(
                    &items,
                    &tokens,
                    &on_update,
                    &id,
                    TransferState::Completed,
                    None,
                ),
                Err(TransferRunError::Cancelled) => finish_item(
                    &items,
                    &tokens,
                    &on_update,
                    &id,
                    TransferState::Cancelled,
                    None,
                ),
                Err(TransferRunError::Failed(msg)) => finish_item(
                    &items,
                    &tokens,
                    &on_update,
                    &id,
                    TransferState::Failed,
                    Some(msg),
                ),
            }
        });

        item
    }
}

/// Collects `(local_file, remote_file)` pairs and creates remote directories recursively.
pub async fn collect_recursive_upload(
    sftp: &SftpSession,
    local_root: &Path,
    remote_dir: &str,
    depth: usize,
    out: &mut Vec<(String, String)>,
) -> Result<(), String> {
    if depth > MAX_TRANSFER_DEPTH {
        return Err("Profondeur maximale de dossiers atteinte (upload).".to_string());
    }
    let meta = std::fs::symlink_metadata(local_root)
        .map_err(|e| format!("Impossible de lire « {} » : {e}", local_root.display()))?;
    if meta.is_symlink() {
        return Ok(());
    }
    let name = local_root
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Nom de fichier local invalide.".to_string())?;
    let remote_target = sftp::join_posix(remote_dir, name);

    if meta.is_file() {
        out.push((local_root.to_string_lossy().to_string(), remote_target));
        return Ok(());
    }
    if meta.is_dir() {
        if !sftp.try_exists(&remote_target).await.unwrap_or(false) {
            let _ = sftp.create_dir(&remote_target).await;
        }
        let entries = std::fs::read_dir(local_root).map_err(|e| {
            format!(
                "Impossible de lire le dossier « {} » : {e}",
                local_root.display()
            )
        })?;
        for entry in entries.flatten() {
            let child = entry.path();
            Box::pin(collect_recursive_upload(
                sftp,
                &child,
                &remote_target,
                depth + 1,
                out,
            ))
            .await?;
        }
    }
    Ok(())
}

/// Collects `(remote_file, local_file, size)` pairs and creates local directories recursively.
pub async fn collect_recursive_download(
    sftp: &SftpSession,
    remote_path: &str,
    local_dir: &Path,
    depth: usize,
    out: &mut Vec<(String, String, u64)>,
) -> Result<(), String> {
    if depth > MAX_TRANSFER_DEPTH {
        return Err("Profondeur maximale de dossiers atteinte (download).".to_string());
    }
    let meta = sftp
        .symlink_metadata(remote_path)
        .await
        .map_err(|e| format!("Impossible d'inspecter « {remote_path} » : {e}"))?;
    let name = Path::new(remote_path)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "Nom de fichier distant invalide.".to_string())?;
    let local_target = local_dir.join(name);

    if meta.is_dir() && !meta.is_symlink() {
        let _ = std::fs::create_dir_all(&local_target);
        let entries = sftp
            .read_dir(remote_path)
            .await
            .map_err(|e| format!("Impossible de lire « {remote_path} » : {e}"))?;
        for entry in entries {
            let child_name = entry.file_name();
            if child_name == "." || child_name == ".." {
                continue;
            }
            let child_remote = sftp::join_posix(remote_path, &child_name);
            Box::pin(collect_recursive_download(
                sftp,
                &child_remote,
                &local_target,
                depth + 1,
                out,
            ))
            .await?;
        }
    } else if !meta.is_symlink() {
        out.push((
            remote_path.to_string(),
            local_target.to_string_lossy().to_string(),
            meta.size.unwrap_or(0),
        ));
    }
    Ok(())
}

enum TransferRunError {
    Cancelled,
    Failed(String),
}

fn update_item(
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
    f: impl FnOnce(&mut TransferItem),
) {
    let snapshot = {
        let mut map = items.lock().unwrap_or_else(|e| e.into_inner());
        let Some(it) = map.get_mut(id) else {
            return;
        };
        f(it);
        it.clone()
    };
    TransferQueue::emit(on_update, &snapshot);
}

fn finish_item(
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    tokens: &Arc<Mutex<HashMap<String, CancellationToken>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
    state: TransferState,
    error: Option<String>,
) {
    tokens.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
    update_item(items, on_update, id, |it| {
        it.state = state;
        it.error = error;
        it.speed_bps = 0;
        it.finished_at = Some(chrono::Utc::now().timestamp_millis());
        if state == TransferState::Completed {
            it.bytes_done = it.bytes_total.max(it.bytes_done);
        }
    });
}

#[allow(clippy::too_many_arguments)]
async fn run_upload(
    sftp: &SftpSession,
    local_path: &str,
    remote_path: &str,
    bytes_total: u64,
    resume: bool,
    token: &CancellationToken,
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
) -> Result<(), TransferRunError> {
    let mut local_file = tokio::fs::File::open(local_path).await.map_err(|e| {
        TransferRunError::Failed(format!("Impossible d'ouvrir le fichier local : {e}"))
    })?;

    let part_remote = part_path(remote_path);
    let mut resume_offset = 0u64;
    if resume {
        if let Ok(m) = sftp.metadata(&part_remote).await {
            let existing = m.size.unwrap_or(0);
            if existing > 0 && existing < bytes_total {
                resume_offset = existing;
            }
        }
    }

    let mut remote_file = if resume_offset > 0 {
        local_file
            .seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!("Impossible de reprendre la lecture locale : {e}"))
            })?;
        let mut f = sftp
            .open_with_flags(&part_remote, OpenFlags::WRITE | OpenFlags::CREATE)
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!(
                    "Impossible de reprendre le fichier distant : {e}"
                ))
            })?;
        f.seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| TransferRunError::Failed(format!("Seek distant impossible : {e}")))?;
        f
    } else {
        sftp.open_with_flags(
            &part_remote,
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| {
            TransferRunError::Failed(format!("Impossible de créer le fichier distant : {e}"))
        })?
    };

    let mut buf = vec![0u8; TRANSFER_CHUNK_BYTES];
    let mut done = resume_offset;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    if resume_offset > 0 {
        update_item(items, on_update, id, |it| {
            it.bytes_done = resume_offset;
        });
    }

    loop {
        if token.is_cancelled() {
            // Keep `.nooki-part` so the user can resume later
            return Err(TransferRunError::Cancelled);
        }
        let n = local_file
            .read(&mut buf)
            .await
            .map_err(|e| TransferRunError::Failed(format!("Erreur lecture locale : {e}")))?;
        if n == 0 {
            break;
        }
        if let Err(e) = remote_file.write_all(&buf[..n]).await {
            return Err(TransferRunError::Failed(format!(
                "Erreur écriture distante : {e}"
            )));
        }
        done += n as u64;
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            let elapsed = started.elapsed().as_secs_f64().max(0.001);
            let transferred = done.saturating_sub(resume_offset);
            let speed = (transferred as f64 / elapsed) as u64;
            update_item(items, on_update, id, |it| {
                it.bytes_done = done;
                it.speed_bps = speed;
            });
            last_emit = Instant::now();
        }
    }

    remote_file
        .flush()
        .await
        .map_err(|e| TransferRunError::Failed(format!("Erreur flush SFTP : {e}")))?;
    drop(remote_file);

    if !sftp
        .posix_rename(&part_remote, remote_path)
        .await
        .unwrap_or(false)
    {
        if let Err(e) = sftp.rename(&part_remote, remote_path).await {
            let _ = sftp.remove_file(&part_remote).await;
            return Err(TransferRunError::Failed(format!(
                "Impossible de finaliser l'upload : {e}"
            )));
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_download(
    sftp: &SftpSession,
    remote_path: &str,
    local_path: &str,
    bytes_total: u64,
    resume: bool,
    token: &CancellationToken,
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
) -> Result<(), TransferRunError> {
    if let Some(parent) = Path::new(local_path).parent() {
        let _ = tokio::fs::create_dir_all(parent).await;
    }

    let mut remote_file = sftp.open(remote_path).await.map_err(|e| {
        TransferRunError::Failed(format!("Impossible d'ouvrir le fichier distant : {e}"))
    })?;

    let part_local = part_path(local_path);
    let mut resume_offset = 0u64;
    if resume {
        if let Ok(m) = tokio::fs::metadata(&part_local).await {
            let existing = m.len();
            if existing > 0 && existing < bytes_total {
                resume_offset = existing;
            }
        }
    }

    let mut local_file = if resume_offset > 0 {
        remote_file
            .seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| TransferRunError::Failed(format!("Seek distant impossible : {e}")))?;
        let mut f = tokio::fs::OpenOptions::new()
            .write(true)
            .open(&part_local)
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!("Impossible de reprendre le fichier local : {e}"))
            })?;
        f.seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| TransferRunError::Failed(format!("Seek local impossible : {e}")))?;
        f
    } else {
        tokio::fs::File::create(&part_local).await.map_err(|e| {
            TransferRunError::Failed(format!("Impossible de créer le fichier local : {e}"))
        })?
    };

    let mut buf = vec![0u8; TRANSFER_CHUNK_BYTES];
    let mut done = resume_offset;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    if resume_offset > 0 {
        update_item(items, on_update, id, |it| {
            it.bytes_done = resume_offset;
        });
    }

    loop {
        if token.is_cancelled() {
            // Keep `.nooki-part` so the user can resume later
            return Err(TransferRunError::Cancelled);
        }
        let n = match remote_file.read(&mut buf).await {
            Ok(n) => n,
            Err(e) => {
                return Err(TransferRunError::Failed(format!(
                    "Erreur lecture distante : {e}"
                )));
            }
        };
        if n == 0 {
            break;
        }
        if let Err(e) = local_file.write_all(&buf[..n]).await {
            return Err(TransferRunError::Failed(format!(
                "Erreur écriture locale : {e}"
            )));
        }
        done += n as u64;
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            let elapsed = started.elapsed().as_secs_f64().max(0.001);
            let transferred = done.saturating_sub(resume_offset);
            let speed = (transferred as f64 / elapsed) as u64;
            update_item(items, on_update, id, |it| {
                it.bytes_done = done;
                it.speed_bps = speed;
            });
            last_emit = Instant::now();
        }
    }

    local_file
        .flush()
        .await
        .map_err(|e| TransferRunError::Failed(format!("Erreur flush local : {e}")))?;
    drop(local_file);

    tokio::fs::rename(&part_local, local_path)
        .await
        .map_err(|e| {
            TransferRunError::Failed(format!("Impossible de finaliser le fichier local : {e}"))
        })?;
    Ok(())
}
