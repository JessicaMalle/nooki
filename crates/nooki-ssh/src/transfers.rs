use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags};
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
/// Upper bound on files enqueued by one recursive transfer (runaway / hostile tree guard).
pub const MAX_RECURSIVE_FILES: usize = 20_000;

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
            file_mode: None,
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

    #[allow(clippy::too_many_arguments)]
    pub fn enqueue_download(
        &self,
        host_id: String,
        sftp: Arc<SftpSession>,
        remote_path: String,
        local_path: String,
        bytes_total: u64,
        file_mode: Option<u32>,
        resume: bool,
    ) -> TransferItem {
        // Deduplicate concurrent active downloads of the exact same remote file
        if let Some(existing) = self
            .items
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .find(|it| {
                it.host_id == host_id
                    && it.direction == TransferDirection::Download
                    && it.remote_path == remote_path
                    && matches!(it.state, TransferState::Queued | TransferState::Running)
            })
            .cloned()
        {
            return existing;
        }
        // Never silently overwrite an existing local file (resume keeps its original target).
        let local_path = if resume {
            local_path
        } else {
            unique_local_path(&local_path)
        };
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
            file_mode,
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
                file_mode,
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
        if out.len() >= MAX_RECURSIVE_FILES {
            return Err(format!(
                "Trop de fichiers (> {MAX_RECURSIVE_FILES}) : transfert récursif interrompu."
            ));
        }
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

/// Collects `(remote_file, local_file, size, mode)` tuples and creates local directories recursively.
pub async fn collect_recursive_download(
    sftp: &SftpSession,
    remote_path: &str,
    local_dir: &Path,
    depth: usize,
    out: &mut Vec<(String, String, u64, Option<u32>)>,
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
        if out.len() >= MAX_RECURSIVE_FILES {
            return Err(format!(
                "Trop de fichiers (> {MAX_RECURSIVE_FILES}) : transfert récursif interrompu."
            ));
        }
        out.push((
            remote_path.to_string(),
            local_target.to_string_lossy().to_string(),
            meta.size.unwrap_or(0),
            meta.permissions,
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

/// Remote upload destination plan, computed before streaming.
struct UploadPlan {
    /// Real destination (symlinks are written THROUGH, never replaced).
    dest: String,
    /// Existing destination attributes, if any.
    existing_mode: Option<u32>,
    /// The destination belongs to another user: write in place to keep its ownership.
    write_in_place: bool,
}

async fn plan_upload(sftp: &SftpSession, remote_path: &str) -> UploadPlan {
    let dest = match sftp.symlink_metadata(remote_path).await {
        Ok(m) if m.is_symlink() => sftp
            .canonicalize(remote_path)
            .await
            .unwrap_or_else(|_| remote_path.to_string()),
        _ => remote_path.to_string(),
    };
    let existing = sftp.metadata(&dest).await.ok();
    let my_uid = sftp.metadata(".").await.ok().and_then(|m| m.uid);
    let write_in_place = match (existing.as_ref().and_then(|m| m.uid), my_uid) {
        (Some(owner), Some(me)) => owner != me,
        _ => false,
    };
    UploadPlan {
        existing_mode: existing.and_then(|m| m.permissions).map(|p| p & 0o7777),
        dest,
        write_in_place,
    }
}

/// Opens the remote `.nooki-part` file safely.
///
/// SECURITY: the part name is predictable (needed for resume), so in shared writable
/// directories an attacker could plant `file.nooki-part -> ~/.ssh/authorized_keys`.
/// - fresh upload: remove any pre-existing entry (removes a symlink itself, never its
///   target), then create with O_EXCL + mode 0600;
/// - resume: only reopen a REGULAR file (never a symlink), without O_CREAT.
async fn open_remote_part(
    sftp: &SftpSession,
    part_remote: &str,
    resume_offset: u64,
) -> Result<russh_sftp::client::fs::File, TransferRunError> {
    if resume_offset > 0 {
        let meta = sftp.symlink_metadata(part_remote).await.map_err(|e| {
            TransferRunError::Failed(format!("Fichier partiel distant introuvable : {e}"))
        })?;
        if meta.is_symlink() || !meta.is_regular() {
            return Err(TransferRunError::Failed(
                "Reprise refusée : le fichier partiel distant n'est pas un fichier normal (lien symbolique suspect)."
                    .to_string(),
            ));
        }
        let mut f = sftp
            .open_with_flags(part_remote, OpenFlags::WRITE)
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!(
                    "Impossible de reprendre le fichier distant : {e}"
                ))
            })?;
        f.seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| TransferRunError::Failed(format!("Seek distant impossible : {e}")))?;
        return Ok(f);
    }

    if let Ok(meta) = sftp.symlink_metadata(part_remote).await {
        if meta.is_dir() && !meta.is_symlink() {
            return Err(TransferRunError::Failed(format!(
                "« {part_remote} » existe déjà et est un dossier."
            )));
        }
        let _ = sftp.remove_file(part_remote).await;
    }
    let mut attrs = FileAttributes::empty();
    attrs.permissions = Some(0o600);
    sftp.open_with_flags_and_attributes(
        part_remote,
        OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
        attrs,
    )
    .await
    .map_err(|e| TransferRunError::Failed(format!("Impossible de créer le fichier distant : {e}")))
}

#[cfg(unix)]
fn local_upload_mode(local_path: &str) -> u32 {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(local_path)
        .map(|m| m.permissions().mode() & 0o755)
        .unwrap_or(0o644)
}

#[cfg(not(unix))]
fn local_upload_mode(_local_path: &str) -> u32 {
    0o644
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

    let plan = plan_upload(sftp, remote_path).await;

    // Foreign-owned destination: stream directly into it (keeps owner/group/mode, no resume).
    if plan.write_in_place {
        let mut remote_file = sftp
            .open_with_flags(&plan.dest, OpenFlags::TRUNCATE | OpenFlags::WRITE)
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!("Impossible d'écrire « {} » : {e}", plan.dest))
            })?;
        stream_copy(
            &mut local_file,
            &mut remote_file,
            0,
            None,
            token,
            items,
            on_update,
            id,
        )
        .await?;
        remote_file
            .flush()
            .await
            .map_err(|e| TransferRunError::Failed(format!("Erreur flush SFTP : {e}")))?;
        return Ok(());
    }

    let part_remote = part_path(&plan.dest);
    let mut resume_offset = 0u64;
    if resume {
        if let Ok(m) = sftp.symlink_metadata(&part_remote).await {
            let existing = m.size.unwrap_or(0);
            if m.is_regular() && existing > 0 && existing < bytes_total {
                resume_offset = existing;
            }
        }
    }
    if resume_offset > 0 {
        local_file
            .seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!("Impossible de reprendre la lecture locale : {e}"))
            })?;
    }

    let mut remote_file = open_remote_part(sftp, &part_remote, resume_offset).await?;
    stream_copy(
        &mut local_file,
        &mut remote_file,
        resume_offset,
        None,
        token,
        items,
        on_update,
        id,
    )
    .await?;
    remote_file
        .flush()
        .await
        .map_err(|e| TransferRunError::Failed(format!("Erreur flush SFTP : {e}")))?;
    drop(remote_file);

    // Preserve the destination's permissions (or the local mode for new files) BEFORE the
    // atomic rename, so secrets never transit through a world-readable state.
    let final_mode = plan
        .existing_mode
        .unwrap_or_else(|| local_upload_mode(local_path));
    let mut attrs = FileAttributes::empty();
    attrs.permissions = Some(final_mode);
    let _ = sftp.set_metadata(&part_remote, attrs).await;

    if !sftp
        .posix_rename(&part_remote, &plan.dest)
        .await
        .unwrap_or(false)
    {
        if let Err(e) = sftp.rename(&part_remote, &plan.dest).await {
            let _ = sftp.remove_file(&part_remote).await;
            return Err(TransferRunError::Failed(format!(
                "Impossible de finaliser l'upload : {e}"
            )));
        }
    }
    Ok(())
}

/// Opens the local `.nooki-part` safely (O_EXCL + 0600 for fresh downloads; resume only on
/// regular files, never through a symlink).
async fn open_local_part(
    part_local: &str,
    resume_offset: u64,
) -> Result<tokio::fs::File, TransferRunError> {
    if resume_offset > 0 {
        let meta = tokio::fs::symlink_metadata(part_local).await.map_err(|e| {
            TransferRunError::Failed(format!("Fichier partiel local introuvable : {e}"))
        })?;
        if !meta.file_type().is_file() {
            return Err(TransferRunError::Failed(
                "Reprise refusée : le fichier partiel local n'est pas un fichier normal."
                    .to_string(),
            ));
        }
        let mut f = tokio::fs::OpenOptions::new()
            .write(true)
            .open(part_local)
            .await
            .map_err(|e| {
                TransferRunError::Failed(format!("Impossible de reprendre le fichier local : {e}"))
            })?;
        f.seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| TransferRunError::Failed(format!("Seek local impossible : {e}")))?;
        return Ok(f);
    }

    if let Ok(meta) = tokio::fs::symlink_metadata(part_local).await {
        if meta.is_dir() {
            return Err(TransferRunError::Failed(format!(
                "« {part_local} » existe déjà et est un dossier."
            )));
        }
        let _ = tokio::fs::remove_file(part_local).await;
    }
    let mut opts = tokio::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    opts.mode(0o600);
    opts.open(part_local).await.map_err(|e| {
        TransferRunError::Failed(format!("Impossible de créer le fichier local : {e}"))
    })
}

/// Returns a non-existing sibling path (`name (1).ext`, `name (2).ext`, …) so a download
/// never silently overwrites an existing local file.
pub fn unique_local_path(desired: &str) -> String {
    let p = Path::new(desired);
    if std::fs::symlink_metadata(p).is_err() {
        return desired.to_string();
    }
    let parent = p.parent().map(Path::to_path_buf).unwrap_or_default();
    let stem = p
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("fichier")
        .to_string();
    let ext = p.extension().and_then(|s| s.to_str()).map(String::from);
    for i in 1..10_000 {
        let name = match &ext {
            Some(e) => format!("{stem} ({i}).{e}"),
            None => format!("{stem} ({i})"),
        };
        let candidate = parent.join(name);
        if std::fs::symlink_metadata(&candidate).is_err() {
            return candidate.to_string_lossy().to_string();
        }
    }
    desired.to_string()
}

/// Local permissions for a downloaded file: mirror the remote mode without ever granting
/// group/other write (and keep 0600 when the remote mode is unknown).
pub fn safe_local_mode(remote_mode: Option<u32>) -> u32 {
    remote_mode.map(|m| m & 0o755).unwrap_or(0o600)
}

#[allow(clippy::too_many_arguments)]
async fn run_download(
    sftp: &SftpSession,
    remote_path: &str,
    local_path: &str,
    bytes_total: u64,
    file_mode: Option<u32>,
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
        if let Ok(m) = tokio::fs::symlink_metadata(&part_local).await {
            let existing = m.len();
            if m.file_type().is_file() && existing > 0 && existing < bytes_total {
                resume_offset = existing;
            }
        }
    }
    if resume_offset > 0 {
        remote_file
            .seek(SeekFrom::Start(resume_offset))
            .await
            .map_err(|e| TransferRunError::Failed(format!("Seek distant impossible : {e}")))?;
    }

    let mut local_file = open_local_part(&part_local, resume_offset).await?;

    // A hostile server could stream far more than the announced size to fill the local disk.
    let hard_cap = bytes_total
        .saturating_mul(2)
        .max(bytes_total.saturating_add(64 * 1024 * 1024));
    stream_copy(
        &mut remote_file,
        &mut local_file,
        resume_offset,
        Some(hard_cap),
        token,
        items,
        on_update,
        id,
    )
    .await?;

    local_file
        .flush()
        .await
        .map_err(|e| TransferRunError::Failed(format!("Erreur flush local : {e}")))?;
    drop(local_file);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = tokio::fs::set_permissions(
            &part_local,
            std::fs::Permissions::from_mode(safe_local_mode(file_mode)),
        )
        .await;
    }
    #[cfg(not(unix))]
    let _ = file_mode;

    tokio::fs::rename(&part_local, local_path)
        .await
        .map_err(|e| {
            TransferRunError::Failed(format!("Impossible de finaliser le fichier local : {e}"))
        })?;
    Ok(())
}

/// Shared chunked copy loop with cancellation, progress events and an optional hard size cap.
#[allow(clippy::too_many_arguments)]
async fn stream_copy<R, W>(
    reader: &mut R,
    writer: &mut W,
    start_offset: u64,
    hard_cap: Option<u64>,
    token: &CancellationToken,
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
) -> Result<(), TransferRunError>
where
    R: tokio::io::AsyncRead + Unpin,
    W: tokio::io::AsyncWrite + Unpin,
{
    let mut buf = vec![0u8; TRANSFER_CHUNK_BYTES];
    let mut done = start_offset;
    let started = Instant::now();
    let mut last_emit = Instant::now();

    if start_offset > 0 {
        update_item(items, on_update, id, |it| {
            it.bytes_done = start_offset;
        });
    }

    loop {
        if token.is_cancelled() {
            // Keep `.nooki-part` so the user can resume later
            return Err(TransferRunError::Cancelled);
        }
        let n = reader
            .read(&mut buf)
            .await
            .map_err(|e| TransferRunError::Failed(format!("Erreur de lecture : {e}")))?;
        if n == 0 {
            break;
        }
        writer
            .write_all(&buf[..n])
            .await
            .map_err(|e| TransferRunError::Failed(format!("Erreur d'écriture : {e}")))?;
        done += n as u64;
        if let Some(cap) = hard_cap {
            if done > cap {
                return Err(TransferRunError::Failed(
                    "Transfert interrompu : le serveur envoie bien plus de données que la taille annoncée."
                        .to_string(),
                ));
            }
        }
        if last_emit.elapsed() >= PROGRESS_EMIT_INTERVAL {
            let elapsed = started.elapsed().as_secs_f64().max(0.001);
            let transferred = done.saturating_sub(start_offset);
            let speed = (transferred as f64 / elapsed) as u64;
            update_item(items, on_update, id, |it| {
                it.bytes_done = done;
                it.speed_bps = speed;
            });
            last_emit = Instant::now();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn unique_local_path_never_overwrites_existing_files() {
        let tmp = TempDir::new().unwrap();
        let desired = tmp.path().join("report.pdf");
        assert_eq!(
            unique_local_path(desired.to_str().unwrap()),
            desired.to_string_lossy()
        );
        std::fs::write(&desired, b"x").unwrap();
        let next = unique_local_path(desired.to_str().unwrap());
        assert!(next.ends_with("report (1).pdf"));
        std::fs::write(&next, b"y").unwrap();
        assert!(unique_local_path(desired.to_str().unwrap()).ends_with("report (2).pdf"));
    }

    #[test]
    fn downloaded_files_never_get_group_or_world_write() {
        assert_eq!(safe_local_mode(Some(0o600)), 0o600);
        assert_eq!(safe_local_mode(Some(0o100644)), 0o644);
        assert_eq!(safe_local_mode(Some(0o777)), 0o755);
        assert_eq!(safe_local_mode(Some(0o666)), 0o644);
        assert_eq!(safe_local_mode(None), 0o600);
    }
}
