use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use nooki_core::models::SshHostProfile;
use russh::client::Handle;
use russh_sftp::client::SftpSession;
use tokio::sync::{oneshot, Mutex as AsyncMutex};

use crate::exec::{self, LogChunkCallback, LogClosedCallback, SshLogStreamManager};
use crate::git;
use crate::host_config::validate_host_profile;
use crate::models::{
    DiskUsageReport, DockerContainerInfo, RemoteDirEntry, RemoteFilePreview, RemoteFileStat,
    RemoteGitStatus, RemoteSearchHit, RemoteSearchMode, RemoteSecurityAudit, RemoteSystemMetrics,
    SshAuthPrompt, SshConnectionInfo, SshConnectionState, SshHostKeyChallenge, SshLogSourceKind,
    SshPtyAttachPayload, SshPtySessionInfo, SshSnippetResult, SystemdUnitInfo, TransferItem,
};
use crate::pty::{PtyChangedCallback, PtyOutputCallback, SshPtyManager};
use crate::secrets::{default_secret_store, host_passphrase_key, host_password_key, SecretStore};
use crate::session::{connect_and_authenticate, NookiSshHandler};
use crate::sftp;
use crate::transfers::TransferQueue;
use crate::tunnels::{SshActiveTunnel, SshTunnelManager};

#[derive(Clone, Default)]
pub struct SshCallbacks {
    pub on_connection_changed: Option<Arc<dyn Fn(SshConnectionInfo) + Send + Sync>>,
    pub on_host_key_challenge: Option<Arc<dyn Fn(SshHostKeyChallenge) + Send + Sync>>,
    pub on_auth_prompt: Option<Arc<dyn Fn(SshAuthPrompt) + Send + Sync>>,
    pub on_transfer_update: Option<Arc<dyn Fn(TransferItem) + Send + Sync>>,
    pub on_pty_output: Option<PtyOutputCallback>,
    pub on_pty_sessions_changed: Option<PtyChangedCallback>,
    pub on_log_chunk: Option<LogChunkCallback>,
    pub on_log_closed: Option<LogClosedCallback>,
}

struct ActiveSession {
    handle: Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    sftp: Arc<SftpSession>,
    info: SshConnectionInfo,
}

pub struct SshManager {
    sessions: Arc<AsyncMutex<HashMap<String, ActiveSession>>>,
    states: Arc<Mutex<HashMap<String, SshConnectionInfo>>>,
    pending_host_keys: Arc<Mutex<HashMap<String, oneshot::Sender<bool>>>>,
    pending_auth: Arc<Mutex<HashMap<String, oneshot::Sender<Option<String>>>>>,
    callbacks: Arc<Mutex<SshCallbacks>>,
    secrets: Arc<dyn SecretStore>,
    transfers: TransferQueue,
    pty: SshPtyManager,
    logs: SshLogStreamManager,
    tunnels: SshTunnelManager,
}

impl Default for SshManager {
    fn default() -> Self {
        Self::new(default_secret_store())
    }
}

impl SshManager {
    pub fn new(secrets: Arc<dyn SecretStore>) -> Self {
        Self {
            sessions: Arc::new(AsyncMutex::new(HashMap::new())),
            states: Arc::new(Mutex::new(HashMap::new())),
            pending_host_keys: Arc::new(Mutex::new(HashMap::new())),
            pending_auth: Arc::new(Mutex::new(HashMap::new())),
            callbacks: Arc::new(Mutex::new(SshCallbacks::default())),
            secrets,
            transfers: TransferQueue::default(),
            pty: SshPtyManager::default(),
            logs: SshLogStreamManager::default(),
            tunnels: SshTunnelManager::default(),
        }
    }

    pub fn set_callbacks(&self, callbacks: SshCallbacks) {
        self.transfers
            .set_callback(callbacks.on_transfer_update.clone());
        self.pty.set_callbacks(
            callbacks.on_pty_output.clone(),
            callbacks.on_pty_sessions_changed.clone(),
        );
        self.logs.set_callbacks(
            callbacks.on_log_chunk.clone(),
            callbacks.on_log_closed.clone(),
        );
        *self.callbacks.lock().unwrap_or_else(|e| e.into_inner()) = callbacks;
    }

    fn emit_state(&self, info: SshConnectionInfo) {
        self.states
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(info.host_id.clone(), info.clone());
        if let Some(cb) = self
            .callbacks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .on_connection_changed
            .clone()
        {
            cb(info);
        }
    }

    pub fn list_connections(&self) -> Vec<SshConnectionInfo> {
        self.states
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .cloned()
            .collect()
    }

    // ── Secrets (OS Keyring only) ────────────────────────────────────

    pub fn set_host_secret(&self, host_id: &str, kind: &str, value: &str) -> Result<(), String> {
        let key = match kind {
            "password" => host_password_key(host_id),
            "passphrase" => host_passphrase_key(host_id),
            _ => return Err("Type de secret inconnu.".to_string()),
        };
        if value.is_empty() {
            self.secrets.delete_secret(&key)
        } else {
            self.secrets.set_secret(&key, value)
        }
    }

    pub fn delete_host_secret(&self, host_id: &str, kind: &str) -> Result<(), String> {
        let key = match kind {
            "password" => host_password_key(host_id),
            "passphrase" => host_passphrase_key(host_id),
            _ => return Err("Type de secret inconnu.".to_string()),
        };
        self.secrets.delete_secret(&key)
    }

    pub fn has_host_secret(&self, host_id: &str, kind: &str) -> bool {
        let key = match kind {
            "password" => host_password_key(host_id),
            "passphrase" => host_passphrase_key(host_id),
            _ => return false,
        };
        self.secrets
            .get_secret(&key)
            .ok()
            .flatten()
            .is_some_and(|v| !v.is_empty())
    }

    // ── Interactive prompts resolution ───────────────────────────────

    pub fn resolve_host_key_challenge(&self, challenge_id: &str, approved: bool) -> bool {
        let sender = self
            .pending_host_keys
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(challenge_id);
        if let Some(tx) = sender {
            let _ = tx.send(approved);
            true
        } else {
            false
        }
    }

    pub fn submit_auth_prompt(&self, prompt_id: &str, secret: Option<String>) -> bool {
        let sender = self
            .pending_auth
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(prompt_id);
        if let Some(tx) = sender {
            let _ = tx.send(secret);
            true
        } else {
            false
        }
    }

    // ── Connection Lifecycle ─────────────────────────────────────────

    pub async fn connect(&self, profile: &SshHostProfile) -> Result<SshConnectionInfo, String> {
        validate_host_profile(profile)?;

        // Return existing active session if already connected
        if let Some(existing) = self.sessions.lock().await.get(&profile.id) {
            return Ok(existing.info.clone());
        }

        self.emit_state(SshConnectionInfo {
            host_id: profile.id.clone(),
            state: SshConnectionState::Connecting,
            remote_home: None,
            server_banner: None,
            last_error: None,
            connected_at: None,
            sftp_ready: false,
        });

        let pending_hk = Arc::clone(&self.pending_host_keys);
        let cbs_hk = Arc::clone(&self.callbacks);
        let states_hk = Arc::clone(&self.states);
        let on_host_key = Arc::new(move |challenge: SshHostKeyChallenge| {
            let (tx, rx) = oneshot::channel();
            if !challenge.mismatch {
                pending_hk
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(challenge.challenge_id.clone(), tx);
                let info = SshConnectionInfo {
                    host_id: challenge.host_id.clone(),
                    state: SshConnectionState::HostKeyPrompt,
                    remote_home: None,
                    server_banner: None,
                    last_error: None,
                    connected_at: None,
                    sftp_ready: false,
                };
                states_hk
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(info.host_id.clone(), info.clone());
                if let Some(cb) = cbs_hk
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .on_connection_changed
                    .clone()
                {
                    cb(info);
                }
            }
            if let Some(cb) = cbs_hk
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .on_host_key_challenge
                .clone()
            {
                cb(challenge);
            }
            rx
        });

        let pending_auth = Arc::clone(&self.pending_auth);
        let cbs_auth = Arc::clone(&self.callbacks);
        let states_auth = Arc::clone(&self.states);
        let on_auth_prompt = Arc::new(move |prompt: SshAuthPrompt| {
            let (tx, rx) = oneshot::channel();
            pending_auth
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(prompt.prompt_id.clone(), tx);
            let info = SshConnectionInfo {
                host_id: prompt.host_id.clone(),
                state: SshConnectionState::AuthPrompt,
                remote_home: None,
                server_banner: None,
                last_error: None,
                connected_at: None,
                sftp_ready: false,
            };
            states_auth
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(info.host_id.clone(), info.clone());
            if let Some(cb) = cbs_auth
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .on_connection_changed
                .clone()
            {
                cb(info);
            }
            if let Some(cb) = cbs_auth
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .on_auth_prompt
                .clone()
            {
                cb(prompt);
            }
            rx
        });

        match connect_and_authenticate(profile, &self.secrets, on_host_key, on_auth_prompt).await {
            Ok((handle, sftp, remote_home)) => {
                let info = SshConnectionInfo {
                    host_id: profile.id.clone(),
                    state: SshConnectionState::Connected,
                    remote_home: Some(remote_home),
                    server_banner: None,
                    last_error: None,
                    connected_at: Some(chrono::Utc::now().timestamp()),
                    sftp_ready: true,
                };
                self.sessions.lock().await.insert(
                    profile.id.clone(),
                    ActiveSession {
                        handle: Arc::new(AsyncMutex::new(handle)),
                        sftp,
                        info: info.clone(),
                    },
                );
                self.emit_state(info.clone());
                Ok(info)
            }
            Err(err) => {
                self.emit_state(SshConnectionInfo {
                    host_id: profile.id.clone(),
                    state: SshConnectionState::Error,
                    remote_home: None,
                    server_banner: None,
                    last_error: Some(err.clone()),
                    connected_at: None,
                    sftp_ready: false,
                });
                Err(err)
            }
        }
    }

    pub async fn disconnect(&self, host_id: &str) {
        self.tunnels.stop_host(host_id);
        self.logs.stop_host_streams(host_id);
        self.pty.close_host_sessions(host_id);
        let removed = self.sessions.lock().await.remove(host_id);
        if let Some(sess) = removed {
            let _ = sess.sftp.close().await;
            let guard = sess.handle.lock().await;
            let _ = guard
                .disconnect(russh::Disconnect::ByApplication, "", "")
                .await;
        }
        self.emit_state(SshConnectionInfo {
            host_id: host_id.to_string(),
            state: SshConnectionState::Disconnected,
            remote_home: None,
            server_banner: None,
            last_error: None,
            connected_at: None,
            sftp_ready: false,
        });
    }

    pub fn disconnect_all_blocking_safe(&self) {
        self.tunnels.stop_all();
        self.logs.stop_all();
        self.pty.close_all();
        // Cancel any pending prompts
        for (_, tx) in self
            .pending_host_keys
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
        {
            let _ = tx.send(false);
        }
        for (_, tx) in self
            .pending_auth
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
        {
            let _ = tx.send(None);
        }
        // Cancel running transfers
        for item in self.transfers.list() {
            let _ = self.transfers.cancel(&item.id);
        }
        let sessions = Arc::clone(&self.sessions);
        let states = Arc::clone(&self.states);
        let callbacks = Arc::clone(&self.callbacks);
        if let Ok(rt) = tokio::runtime::Handle::try_current() {
            rt.spawn(async move {
                let drained: Vec<(String, ActiveSession)> = sessions.lock().await.drain().collect();
                for (host_id, sess) in drained {
                    let _ = sess.sftp.close().await;
                    let guard = sess.handle.lock().await;
                    let _ = guard
                        .disconnect(russh::Disconnect::ByApplication, "", "")
                        .await;
                    let info = SshConnectionInfo {
                        host_id: host_id.clone(),
                        state: SshConnectionState::Disconnected,
                        remote_home: None,
                        server_banner: None,
                        last_error: None,
                        connected_at: None,
                        sftp_ready: false,
                    };
                    states
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .insert(host_id, info.clone());
                    if let Some(cb) = callbacks
                        .lock()
                        .unwrap_or_else(|e| e.into_inner())
                        .on_connection_changed
                        .clone()
                    {
                        cb(info);
                    }
                }
            });
        }
    }

    async fn get_sftp(&self, host_id: &str) -> Result<Arc<SftpSession>, String> {
        self.sessions
            .lock()
            .await
            .get(host_id)
            .map(|s| Arc::clone(&s.sftp))
            .ok_or_else(|| "Non connecté à ce serveur SSH.".to_string())
    }

    async fn get_handle(
        &self,
        host_id: &str,
    ) -> Result<Arc<AsyncMutex<Handle<NookiSshHandler>>>, String> {
        self.sessions
            .lock()
            .await
            .get(host_id)
            .map(|s| Arc::clone(&s.handle))
            .ok_or_else(|| "Non connecté à ce serveur SSH.".to_string())
    }

    // ── SFTP Operations ──────────────────────────────────────────────

    pub async fn list_dir(
        &self,
        host_id: &str,
        path: &str,
        show_hidden: bool,
    ) -> Result<(String, Vec<RemoteDirEntry>), String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::list_dir(&sftp, path, show_hidden).await
    }

    pub async fn stat(&self, host_id: &str, path: &str) -> Result<RemoteFileStat, String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::stat_path(&sftp, path).await
    }

    pub async fn read_preview(
        &self,
        host_id: &str,
        path: &str,
        max_bytes: Option<usize>,
    ) -> Result<RemoteFilePreview, String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::read_preview(
            &sftp,
            path,
            max_bytes.unwrap_or(sftp::DEFAULT_PREVIEW_MAX_BYTES),
        )
        .await
    }

    pub async fn write_file(
        &self,
        host_id: &str,
        path: &str,
        content: &str,
        expected_modified_at: Option<i64>,
    ) -> Result<Option<i64>, String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::write_file_atomic(&sftp, path, content.as_bytes(), expected_modified_at).await
    }

    pub async fn mkdir(&self, host_id: &str, path: &str) -> Result<(), String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::create_dir(&sftp, path).await
    }

    pub async fn create_file(&self, host_id: &str, path: &str) -> Result<(), String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::create_empty_file(&sftp, path).await
    }

    pub async fn rename(
        &self,
        host_id: &str,
        old_path: &str,
        new_path: &str,
    ) -> Result<(), String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::rename_path(&sftp, old_path, new_path).await
    }

    pub async fn delete(&self, host_id: &str, path: &str, recursive: bool) -> Result<(), String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::delete_path(&sftp, path, recursive).await
    }

    pub async fn chmod(&self, host_id: &str, path: &str, mode: u32) -> Result<(), String> {
        let sftp = self.get_sftp(host_id).await?;
        sftp::chmod_path(&sftp, path, mode).await
    }

    // ── Transfer Queue ───────────────────────────────────────────────

    pub async fn enqueue_upload(
        &self,
        host_id: &str,
        local_path: String,
        remote_dir: &str,
    ) -> Result<Vec<TransferItem>, String> {
        let sftp = self.get_sftp(host_id).await?;
        let mut pairs = Vec::new();
        crate::transfers::collect_recursive_upload(
            &sftp,
            std::path::Path::new(&local_path),
            remote_dir,
            0,
            &mut pairs,
        )
        .await?;
        let mut queued = Vec::with_capacity(pairs.len());
        for (lp, rp) in pairs {
            queued.push(self.transfers.enqueue_upload(
                host_id.to_string(),
                Arc::clone(&sftp),
                lp,
                rp,
                false,
            ));
        }
        Ok(queued)
    }

    pub async fn enqueue_download(
        &self,
        host_id: &str,
        remote_path: String,
        local_dir: &str,
    ) -> Result<Vec<TransferItem>, String> {
        let sftp = self.get_sftp(host_id).await?;
        let mut entries = Vec::new();
        crate::transfers::collect_recursive_download(
            &sftp,
            &remote_path,
            std::path::Path::new(local_dir),
            0,
            &mut entries,
        )
        .await?;
        let mut queued = Vec::with_capacity(entries.len());
        for (rp, lp, size, mode) in entries {
            queued.push(self.transfers.enqueue_download(
                host_id.to_string(),
                Arc::clone(&sftp),
                rp,
                lp,
                size,
                mode,
                false,
            ));
        }
        Ok(queued)
    }

    pub async fn resume_transfer(&self, transfer_id: &str) -> Result<TransferItem, String> {
        let prev = self
            .transfers
            .get(transfer_id)
            .ok_or_else(|| "Transfert introuvable.".to_string())?;
        let sftp = self.get_sftp(&prev.host_id).await?;
        match prev.direction {
            crate::models::TransferDirection::Upload => Ok(self.transfers.enqueue_upload(
                prev.host_id,
                sftp,
                prev.local_path,
                prev.remote_path,
                true,
            )),
            crate::models::TransferDirection::Download => Ok(self.transfers.enqueue_download(
                prev.host_id,
                sftp,
                prev.remote_path,
                prev.local_path,
                prev.bytes_total,
                prev.file_mode,
                true,
            )),
        }
    }

    pub fn list_transfers(&self) -> Vec<TransferItem> {
        self.transfers.list()
    }

    pub fn cancel_transfer(&self, transfer_id: &str) -> bool {
        self.transfers.cancel(transfer_id)
    }

    pub fn clear_finished_transfers(&self) -> usize {
        self.transfers.clear_finished()
    }

    // ── Remote PTY Terminal ──────────────────────────────────────────

    pub fn list_pty_sessions(&self, host_id: Option<&str>) -> Vec<SshPtySessionInfo> {
        self.pty.list_sessions(host_id)
    }

    pub async fn create_pty_session(
        &self,
        host_id: &str,
        initial_cwd: Option<&str>,
        title: Option<&str>,
        cols: u16,
        rows: u16,
    ) -> Result<SshPtySessionInfo, String> {
        let handle_arc = self.get_handle(host_id).await?;
        let channel = {
            let guard = handle_arc.lock().await;
            guard
                .channel_open_session()
                .await
                .map_err(|e| format!("Impossible d'ouvrir le canal terminal SSH : {e}"))?
        };
        self.pty
            .create_session(host_id, channel, initial_cwd, title, cols, rows)
            .await
    }

    pub fn attach_pty_session(&self, session_id: &str) -> Result<SshPtyAttachPayload, String> {
        self.pty.attach_session(session_id)
    }

    pub fn write_pty(&self, session_id: &str, data: &str) -> Result<(), String> {
        self.pty.write_input(session_id, data)
    }

    pub fn resize_pty(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.pty.resize_session(session_id, cols, rows)
    }

    pub fn cd_pty(&self, session_id: &str, remote_dir: &str) -> Result<(), String> {
        self.pty.cd_session(session_id, remote_dir)
    }

    pub fn clear_pty_scrollback(&self, session_id: &str) -> Result<(), String> {
        self.pty.clear_scrollback(session_id)
    }

    pub fn close_pty_session(&self, session_id: &str) -> Result<(), String> {
        self.pty.close_session(session_id)
    }

    // ── Phase 3: Search, Metrics, Systemd, Docker & Live Logs ────────

    pub async fn search_remote(
        &self,
        host_id: &str,
        base_path: &str,
        query: &str,
        mode: RemoteSearchMode,
    ) -> Result<Vec<RemoteSearchHit>, String> {
        let handle = self.get_handle(host_id).await?;
        exec::remote_search(&handle, base_path, query, mode).await
    }

    pub async fn fetch_metrics(&self, host_id: &str) -> Result<RemoteSystemMetrics, String> {
        let handle = self.get_handle(host_id).await?;
        exec::fetch_system_metrics(&handle).await
    }

    pub async fn list_systemd_units(&self, host_id: &str) -> Result<Vec<SystemdUnitInfo>, String> {
        let handle = self.get_handle(host_id).await?;
        exec::list_systemd_units(&handle).await
    }

    pub async fn control_systemd_unit(
        &self,
        host_id: &str,
        unit: &str,
        action: &str,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        exec::control_systemd_unit(&handle, unit, action).await
    }

    pub async fn list_docker_containers(
        &self,
        host_id: &str,
    ) -> Result<Vec<DockerContainerInfo>, String> {
        let handle = self.get_handle(host_id).await?;
        exec::list_docker_containers(&handle).await
    }

    pub async fn control_docker_container(
        &self,
        host_id: &str,
        target: &str,
        action: &str,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        exec::control_docker_container(&handle, target, action).await
    }

    pub async fn start_log_stream(
        &self,
        host_id: &str,
        source_kind: SshLogSourceKind,
        target: &str,
        tail_lines: u32,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        self.logs
            .start_stream(host_id, &handle, source_kind, target, tail_lines)
            .await
    }

    pub fn stop_log_stream(&self, stream_id: &str) -> bool {
        self.logs.stop_stream(stream_id)
    }

    // ── Phase 5: Tunnels, Disk Usage, Security Audit & Snippets ──────

    pub fn list_active_tunnels(&self, host_id: Option<&str>) -> Vec<SshActiveTunnel> {
        self.tunnels.list(host_id)
    }

    pub async fn start_tunnel(
        &self,
        host_id: &str,
        name: &str,
        local_port: u16,
        remote_host: &str,
        remote_port: u16,
    ) -> Result<SshActiveTunnel, String> {
        let handle = self.get_handle(host_id).await?;
        self.tunnels
            .start_local_forward(host_id, name, handle, local_port, remote_host, remote_port)
            .await
    }

    pub fn stop_tunnel(&self, tunnel_id: &str) -> bool {
        self.tunnels.stop(tunnel_id)
    }

    pub async fn analyze_disk_usage(
        &self,
        host_id: &str,
        base_path: &str,
    ) -> Result<DiskUsageReport, String> {
        let handle = self.get_handle(host_id).await?;
        exec::analyze_disk_usage(&handle, base_path).await
    }

    pub async fn fetch_security_audit(&self, host_id: &str) -> Result<RemoteSecurityAudit, String> {
        let handle = self.get_handle(host_id).await?;
        exec::fetch_security_audit(&handle).await
    }

    pub async fn run_snippet(
        &self,
        host_id: &str,
        command: &str,
    ) -> Result<SshSnippetResult, String> {
        let handle = self.get_handle(host_id).await?;
        exec::run_snippet(&handle, command).await
    }

    // ── Phase 6: Simplified Remote Git Management ────────────────────

    pub async fn git_discover_repos(
        &self,
        host_id: &str,
        search_root: &str,
    ) -> Result<Vec<String>, String> {
        let handle = self.get_handle(host_id).await?;
        git::discover_git_repos(&handle, search_root).await
    }

    pub async fn git_status(&self, host_id: &str, path: &str) -> Result<RemoteGitStatus, String> {
        let handle = self.get_handle(host_id).await?;
        git::get_remote_git_status(&handle, path).await
    }

    pub async fn git_diff(
        &self,
        host_id: &str,
        repo_path: &str,
        file_path: Option<&str>,
        staged: bool,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::get_remote_git_diff(&handle, repo_path, file_path, staged).await
    }

    pub async fn git_fetch(&self, host_id: &str, repo_path: &str) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_fetch(&handle, repo_path).await
    }

    pub async fn git_pull(&self, host_id: &str, repo_path: &str) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_pull(&handle, repo_path).await
    }

    pub async fn git_push(&self, host_id: &str, repo_path: &str) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_push(&handle, repo_path).await
    }

    pub async fn git_checkout(
        &self,
        host_id: &str,
        repo_path: &str,
        branch: &str,
        create_new: bool,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_checkout(&handle, repo_path, branch, create_new).await
    }

    pub async fn git_stage(
        &self,
        host_id: &str,
        repo_path: &str,
        file_path: Option<&str>,
        unstage: bool,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_stage(&handle, repo_path, file_path, unstage).await
    }

    pub async fn git_commit(
        &self,
        host_id: &str,
        repo_path: &str,
        message: &str,
        stage_all: bool,
        push_after: bool,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_commit(&handle, repo_path, message, stage_all, push_after).await
    }

    pub async fn git_stash(
        &self,
        host_id: &str,
        repo_path: &str,
        action: &str,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_stash(&handle, repo_path, action).await
    }

    pub async fn git_discard_file(
        &self,
        host_id: &str,
        repo_path: &str,
        file_path: &str,
        is_untracked: bool,
    ) -> Result<String, String> {
        let handle = self.get_handle(host_id).await?;
        git::remote_git_discard_file(&handle, repo_path, file_path, is_untracked).await
    }
}
