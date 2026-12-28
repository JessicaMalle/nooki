use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::OpenFlags;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Semaphore;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::models::{TransferDirection, TransferItem, TransferState};

const TRANSFER_CHUNK_BYTES: usize = 64 * 1024;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);
const MAX_CONCURRENT_TRANSFERS: usize = 3;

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

impl TransferQueue {
    pub fn set_callback(&self, cb: Option<TransferUpdateCallback>) {
        *self.on_update.lock().unwrap_or_else(|e| e.into_inner()) = cb;
    }

    fn emit(on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>, item: &TransferItem) {
        if let Some(cb) = on_update.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            cb(item.clone());
        }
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
    ) -> TransferItem {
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
                Err(TransferRunError::Cancelled) => {
                    finish_item(
                        &items,
                        &tokens,
                        &on_update,
                        &id,
                        TransferState::Cancelled,
                        None,
                    );
                }
                Err(TransferRunError::Failed(msg)) => {
                    finish_item(
                        &items,
                        &tokens,
                        &on_update,
                        &id,
                        TransferState::Failed,
                        Some(msg),
                    );
                }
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
    ) -> TransferItem {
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
                Err(TransferRunError::Cancelled) => {
                    finish_item(
                        &items,
                        &tokens,
                        &on_update,
                        &id,
                        TransferState::Cancelled,
                        None,
                    );
                }
                Err(TransferRunError::Failed(msg)) => {
                    finish_item(
                        &items,
                        &tokens,
                        &on_update,
                        &id,
                        TransferState::Failed,
                        Some(msg),
                    );
                }
            }
        });

        item
    }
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

async fn run_upload(
    sftp: &SftpSession,
    local_path: &str,
    remote_path: &str,
    token: &CancellationToken,
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
) -> Result<(), TransferRunError> {
    let mut local_file = tokio::fs::File::open(local_path).await.map_err(|e| {
        TransferRunError::Failed(format!("Impossible d'ouvrir le fichier local : {e}"))
    })?;

    let tmp_remote = format!("{remote_path}.nooki-tmp-{}", Uuid::new_v4().simple());
    let mut remote_file = sftp
        .open_with_flags(
            &tmp_remote,
            OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE,
        )
        .await
        .map_err(|e| {
            TransferRunError::Failed(format!("Impossible de créer le fichier distant : {e}"))
        })?;

    let mut buf = vec![0u8; TRANSFER_CHUNK_BYTES];
    let mut done = 0u64;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    loop {
        if token.is_cancelled() {
            let _ = sftp.remove_file(&tmp_remote).await;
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
            let _ = sftp.remove_file(&tmp_remote).await;
            return Err(TransferRunError::Failed(format!(
                "Erreur écriture distante : {e}"
            )));
        }
        done += n as u64;
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            let elapsed = started.elapsed().as_secs_f64().max(0.001);
            let speed = (done as f64 / elapsed) as u64;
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
        .posix_rename(&tmp_remote, remote_path)
        .await
        .unwrap_or(false)
    {
        if let Err(e) = sftp.rename(&tmp_remote, remote_path).await {
            // Fallback: remove destination if needed or clean up tmp
            let _ = sftp.remove_file(&tmp_remote).await;
            return Err(TransferRunError::Failed(format!(
                "Impossible de finaliser l'upload : {e}"
            )));
        }
    }
    Ok(())
}

async fn run_download(
    sftp: &SftpSession,
    remote_path: &str,
    local_path: &str,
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

    let tmp_local = format!("{local_path}.nooki-tmp-{}", Uuid::new_v4().simple());
    let mut local_file = tokio::fs::File::create(&tmp_local).await.map_err(|e| {
        TransferRunError::Failed(format!("Impossible de créer le fichier local : {e}"))
    })?;

    let mut buf = vec![0u8; TRANSFER_CHUNK_BYTES];
    let mut done = 0u64;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    loop {
        if token.is_cancelled() {
            drop(local_file);
            let _ = tokio::fs::remove_file(&tmp_local).await;
            return Err(TransferRunError::Cancelled);
        }
        let n = match remote_file.read(&mut buf).await {
            Ok(n) => n,
            Err(e) => {
                drop(local_file);
                let _ = tokio::fs::remove_file(&tmp_local).await;
                return Err(TransferRunError::Failed(format!(
                    "Erreur lecture distante : {e}"
                )));
            }
        };
        if n == 0 {
            break;
        }
        if let Err(e) = local_file.write_all(&buf[..n]).await {
            drop(local_file);
            let _ = tokio::fs::remove_file(&tmp_local).await;
            return Err(TransferRunError::Failed(format!(
                "Erreur écriture locale : {e}"
            )));
        }
        done += n as u64;
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            let elapsed = started.elapsed().as_secs_f64().max(0.001);
            let speed = (done as f64 / elapsed) as u64;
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

    tokio::fs::rename(&tmp_local, local_path)
        .await
        .map_err(|e| {
            TransferRunError::Failed(format!("Impossible de finaliser le fichier local : {e}"))
        })?;
    Ok(())
}
