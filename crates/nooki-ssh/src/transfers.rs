use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::sftp::SftpSession;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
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

const MAX_DOWNLOAD: u64 = 16 * 1024 * 1024 * 1024;
#[cfg(unix)]
#[path = "staging_unix.rs"]
mod staging;
#[cfg(windows)]
#[path = "staging_windows.rs"]
mod staging;

fn checked_child(dir: &Path, name: &str) -> Result<std::path::PathBuf, String> {
    sftp::validate_entry(name)?;
    if name.contains(['\\', ':'])
        || name.ends_with('.')
        || Path::new(name).components().count() != 1
    {
        return Err("Nom de destination non sûr.".into());
    }
    Ok(dir.join(name))
}
fn check_directory(path: &Path) -> Result<(), String> {
    let meta = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if !meta.is_dir() || meta.is_symlink() {
        return Err("Destination indirecte refusée.".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return Err("Jonction Windows refusée.".into());
        }
    }
    if path.canonicalize().map_err(|e| e.to_string())? != path {
        return Err("Le dossier de destination a changé.".into());
    }
    Ok(())
}
pub(crate) fn check_space(parent: &Path, total: u64) -> Result<(), String> {
    if total > MAX_DOWNLOAD {
        return Err("Limite de téléchargement de 16 Gio dépassée.".into());
    }
    #[cfg(unix)]
    {
        let stats = rustix::fs::statvfs(parent).map_err(|e| e.to_string())?;
        let available = stats.f_bavail.saturating_mul(stats.f_frsize);
        if available < total.saturating_add(64 * 1024 * 1024) {
            return Err("Espace disque insuffisant.".into());
        }
    }
    #[cfg(windows)]
    if staging::available(parent).map_err(|e| e.to_string())?
        < total.saturating_add(64 * 1024 * 1024)
    {
        return Err("Espace disque insuffisant.".into());
    }
    Ok(())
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
            sftp.create_dir(&remote_target)
                .await
                .map_err(|e| e.to_string())?;
        }
        let dest = sftp
            .symlink_metadata(&remote_target)
            .await
            .map_err(|e| e.to_string())?;
        if dest.is_symlink() || !dest.is_dir() {
            return Err("Destination distante indirecte refusée.".into());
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
    let local_target = checked_child(local_dir, name)?;
    check_directory(local_dir)?;

    if meta.is_dir() && !meta.is_symlink() {
        #[cfg(not(unix))]
        let builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        match builder.create(&local_target) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e.to_string()),
        }
        check_directory(&local_target)?;
        let entries = sftp
            .bounded_dir(remote_path)
            .await
            .map_err(|e| format!("Impossible de lire « {remote_path} » : {e}"))?;
        for (child_name, _) in entries {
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
    } else if meta.is_regular() && !meta.is_symlink() {
        if out.len() >= MAX_RECURSIVE_FILES {
            return Err(format!(
                "Trop de fichiers (> {MAX_RECURSIVE_FILES}) : transfert récursif interrompu."
            ));
        }
        out.push((
            remote_path.to_string(),
            local_target.to_string_lossy().to_string(),
            meta.size.ok_or("Taille distante inconnue.")?,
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

#[allow(clippy::too_many_arguments)]
async fn run_upload(
    sftp: &SftpSession,
    local_path: &str,
    remote_path: &str,
    bytes_total: u64,
    _resume: bool,
    token: &CancellationToken,
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
) -> Result<(), TransferRunError> {
    use TransferRunError::Failed;
    let original = std::fs::symlink_metadata(local_path).map_err(|e| Failed(e.to_string()))?;
    if !original.is_file() || original.len() != bytes_total {
        return Err(Failed("Fichier local modifié.".into()));
    }
    let mut options = tokio::fs::OpenOptions::new();
    options.read(true);
    #[cfg(unix)]
    options.custom_flags(rustix::fs::OFlags::NOFOLLOW.bits() as i32);
    let mut source = options
        .open(local_path)
        .await
        .map_err(|e| Failed(e.to_string()))?;
    let old = sftp::inspect(sftp, remote_path).await.map_err(Failed)?;
    let (temp, mut file) = sftp::stage(sftp, remote_path).await.map_err(Failed)?;
    let result = async {
        stream_copy(
            &mut source,
            &mut file,
            0,
            Some(bytes_total),
            token,
            items,
            on_update,
            id,
        )
        .await?;
        if token.is_cancelled() {
            return Err(TransferRunError::Cancelled);
        }
        let now = source.metadata().await.map_err(|e| Failed(e.to_string()))?;
        if now.len() != bytes_total || now.modified().ok() != original.modified().ok() {
            return Err(Failed("Fichier local modifié.".into()));
        }
        sftp::publish(sftp, remote_path, &temp, file, old, bytes_total)
            .await
            .map_err(Failed)
    }
    .await;
    if result.is_err() {
        let _ = sftp.remove_file(&temp).await;
    }
    result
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

/// A fresh private temporary per attempt. Never reopen a path based on size alone.
#[allow(clippy::too_many_arguments)]
async fn run_download(
    sftp: &SftpSession,
    remote_path: &str,
    local_path: &str,
    bytes_total: u64,
    _file_mode: Option<u32>,
    _resume: bool,
    token: &CancellationToken,
    items: &Arc<Mutex<HashMap<String, TransferItem>>>,
    on_update: &Arc<Mutex<Option<TransferUpdateCallback>>>,
    id: &str,
) -> Result<(), TransferRunError> {
    use TransferRunError::Failed;
    let dest = Path::new(local_path);
    let parent = dest
        .parent()
        .ok_or_else(|| Failed("Destination invalide.".into()))?;
    check_directory(parent).map_err(Failed)?;
    check_space(parent, bytes_total).map_err(Failed)?;
    let expected = sftp::inspect(sftp, remote_path).await.map_err(Failed)?;
    if expected.is_none() {
        return Err(Failed("Fichier source disparu.".into()));
    }
    let mut remote = sftp
        .open(remote_path)
        .await
        .map_err(|e| Failed(e.to_string()))?;
    if remote
        .metadata()
        .await
        .map_err(|e| Failed(e.to_string()))?
        .size
        != Some(bytes_total)
    {
        return Err(Failed("La source distante a changé.".into()));
    }
    let staged = staging::PrivateFile::new_in(parent).map_err(|e| Failed(e.to_string()))?;
    let mut file = tokio::fs::File::from_std(
        staged
            .as_file()
            .try_clone()
            .map_err(|e| Failed(e.to_string()))?,
    );
    stream_copy(
        &mut remote,
        &mut file,
        0,
        Some(bytes_total),
        token,
        items,
        on_update,
        id,
    )
    .await?;
    file.flush().await.map_err(|e| Failed(e.to_string()))?;
    file.sync_all().await.map_err(|e| Failed(e.to_string()))?;
    drop(file);
    if expected.is_none() || sftp::inspect(sftp, remote_path).await.map_err(Failed)? != expected {
        return Err(Failed("La source distante a changé.".into()));
    }
    check_directory(parent).map_err(Failed)?;
    if token.is_cancelled() {
        return Err(TransferRunError::Cancelled);
    }
    staged
        .persist_noclobber(dest)
        .map_err(|e| Failed(format!("Finalisation sans écrasement impossible : {e}")))?;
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
            return Err(TransferRunError::Cancelled);
        }
        let n = tokio::select! {
            _=token.cancelled()=>return Err(TransferRunError::Cancelled),
            result=tokio::time::timeout(Duration::from_secs(60),reader.read(&mut buf))=>result,
        }
        .map_err(|_| TransferRunError::Failed("Lecture interrompue (délai dépassé).".into()))?
        .map_err(|e| TransferRunError::Failed(format!("Erreur de lecture : {e}")))?;
        if n == 0 {
            if hard_cap.is_some_and(|size| done != size) {
                return Err(TransferRunError::Failed("Transfert incomplet.".into()));
            }
            break;
        }
        done = done
            .checked_add(n as u64)
            .ok_or_else(|| TransferRunError::Failed("Taille invalide.".into()))?;
        if hard_cap.is_some_and(|size| done > size) {
            return Err(TransferRunError::Failed("Taille annoncée dépassée.".into()));
        }
        tokio::select!{
            _=token.cancelled()=>return Err(TransferRunError::Cancelled),
            result=tokio::time::timeout(Duration::from_secs(60),writer.write_all(&buf[..n]))=>result,
        }.map_err(|_|TransferRunError::Failed("Écriture interrompue (délai dépassé).".into()))?
            .map_err(|e| TransferRunError::Failed(e.to_string()))?;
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
    fn late_collision_preserves_existing_file() {
        let dir = TempDir::new().unwrap();
        let dst = dir.path().canonicalize().unwrap().join("report");
        let temp = staging::PrivateFile::new_in(&dir.path().canonicalize().unwrap()).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                temp.as_file().metadata().unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        std::fs::write(&dst, "original").unwrap();
        assert!(temp.persist_noclobber(&dst).is_err());
        assert_eq!(std::fs::read_to_string(dst).unwrap(), "original");
        for name in ["..", "a/b", "a\\b", "x:y"] {
            assert!(checked_child(dir.path(), name).is_err());
        }
        #[cfg(unix)]
        {
            let link = dir.path().join("link");
            std::os::unix::fs::symlink(dir.path(), &link).unwrap();
            assert!(check_directory(&link).is_err());
        }
    }
    #[test]
    fn concurrent_publications_never_replace_each_other() {
        let dir = TempDir::new().unwrap();
        let parent = dir.path().canonicalize().unwrap();
        let first = staging::PrivateFile::new_in(&parent).unwrap();
        let second = staging::PrivateFile::new_in(&parent).unwrap();
        let dst = parent.join("same");
        first.persist_noclobber(&dst).unwrap();
        assert!(second.persist_noclobber(&dst).is_err());
    }
    #[tokio::test]
    async fn exact_length_required_before_publication() {
        for expected in [2, 3, 4] {
            let mut out = Vec::new();
            let result = stream_copy(
                &mut &b"abc"[..],
                &mut out,
                0,
                Some(expected),
                &CancellationToken::new(),
                &Default::default(),
                &Default::default(),
                "test",
            )
            .await;
            assert_eq!(result.is_ok(), expected == 3);
            assert!(out.len() as u64 <= expected);
        }
    }
}
