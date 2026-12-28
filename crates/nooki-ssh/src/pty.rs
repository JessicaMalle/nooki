use std::collections::{HashMap, VecDeque};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use russh::ChannelMsg;
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::host_config::interactive_cd_arg;
use crate::models::{SshPtyAttachPayload, SshPtyOutputEvent, SshPtySessionInfo};

pub const MAX_SSH_PTY_TOTAL: usize = 16;
pub const MAX_SSH_PTY_PER_HOST: usize = 6;
pub const MAX_SCROLLBACK_BYTES: usize = 256 * 1024;
pub const MAX_WRITE_BYTES: usize = 512 * 1024;
const OUTPUT_COALESCE_SLEEP: Duration = Duration::from_millis(6);
const OUTPUT_BATCH_MAX_BYTES: usize = 32 * 1024;

pub type PtyOutputCallback = Arc<dyn Fn(SshPtyOutputEvent) + Send + Sync>;
pub type PtyChangedCallback = Arc<dyn Fn(&str) + Send + Sync>;

enum PtyCommand {
    Write(Vec<u8>),
    Resize { cols: u16, rows: u16 },
    Close,
}

struct PtySessionState {
    title: String,
    cwd: String,
    alive: bool,
    exit_code: Option<i32>,
    cols: u16,
    rows: u16,
    scrollback: VecDeque<u8>,
    seq: u64,
}

struct PtySessionEntry {
    id: String,
    host_id: String,
    created_at: i64,
    state: Arc<Mutex<PtySessionState>>,
    tx: mpsc::UnboundedSender<PtyCommand>,
    closed: Arc<AtomicBool>,
}

impl PtySessionEntry {
    fn info(&self) -> SshPtySessionInfo {
        let st = self.state.lock().unwrap_or_else(|e| e.into_inner());
        SshPtySessionInfo {
            id: self.id.clone(),
            host_id: self.host_id.clone(),
            title: st.title.clone(),
            cwd: st.cwd.clone(),
            created_at: self.created_at,
            alive: st.alive,
            exit_code: st.exit_code,
            cols: st.cols,
            rows: st.rows,
        }
    }
}

pub fn append_scrollback(buf: &mut VecDeque<u8>, data: &[u8]) {
    for &b in data {
        buf.push_back(b);
    }
    while buf.len() > MAX_SCROLLBACK_BYTES {
        buf.pop_front();
    }
}

/// Builds the keystrokes used to `cd` the interactive remote shell into `path`.
///
/// SECURITY:
/// - only universally safe characters are allowed (see `interactive_cd_arg`), because the
///   interactive shell may be bash, zsh, fish or csh with different quoting rules: a remote
///   directory name like `x\';touch pwned;'` would otherwise execute code in fish;
/// - `Ctrl-U` first clears any half-typed command line so we never append to e.g. `rm -rf `;
/// - the leading space keeps the command out of history (HISTCONTROL=ignorespace / fish).
pub fn build_ssh_cd_command(path: &str) -> Option<String> {
    interactive_cd_arg(path).map(|arg| format!("\u{15} cd {arg}\r"))
}

#[derive(Default)]
pub struct SshPtyManager {
    sessions: Mutex<HashMap<String, Arc<PtySessionEntry>>>,
    on_output: Mutex<Option<PtyOutputCallback>>,
    on_changed: Mutex<Option<PtyChangedCallback>>,
}

impl SshPtyManager {
    pub fn set_callbacks(
        &self,
        on_output: Option<PtyOutputCallback>,
        on_changed: Option<PtyChangedCallback>,
    ) {
        *self.on_output.lock().unwrap_or_else(|e| e.into_inner()) = on_output;
        *self.on_changed.lock().unwrap_or_else(|e| e.into_inner()) = on_changed;
    }

    fn emit_changed(&self, host_id: &str) {
        if let Some(cb) = self
            .on_changed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
        {
            cb(host_id);
        }
    }

    pub fn list_sessions(&self, host_id: Option<&str>) -> Vec<SshPtySessionInfo> {
        let map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<SshPtySessionInfo> = map
            .values()
            .filter(|s| host_id.is_none_or(|id| s.host_id == id))
            .map(|s| s.info())
            .collect();
        out.sort_by_key(|s| s.created_at);
        out
    }

    pub async fn create_session(
        &self,
        host_id: &str,
        channel: russh::Channel<russh::client::Msg>,
        initial_cwd: Option<&str>,
        title: Option<&str>,
        cols: u16,
        rows: u16,
    ) -> Result<SshPtySessionInfo, String> {
        {
            let map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            if map.len() >= MAX_SSH_PTY_TOTAL {
                return Err(format!(
                    "Limite atteinte ({MAX_SSH_PTY_TOTAL} terminaux SSH actifs)."
                ));
            }
            let per_host = map.values().filter(|s| s.host_id == host_id).count();
            if per_host >= MAX_SSH_PTY_PER_HOST {
                return Err(format!(
                    "Limite atteinte ({MAX_SSH_PTY_PER_HOST} terminaux pour ce serveur)."
                ));
            }
        }

        let safe_cols = cols.clamp(20, 400);
        let safe_rows = rows.clamp(5, 200);
        channel
            .request_pty(
                false,
                "xterm-256color",
                safe_cols as u32,
                safe_rows as u32,
                0,
                0,
                &[],
            )
            .await
            .map_err(|e| format!("Impossible d'ouvrir le PTY SSH : {e}"))?;
        channel
            .request_shell(false)
            .await
            .map_err(|e| format!("Impossible de démarrer le shell distant : {e}"))?;

        let session_id = Uuid::new_v4().to_string();
        let cwd = initial_cwd.unwrap_or("~").to_string();
        let session_title = title
            .map(str::trim)
            .filter(|t| !t.is_empty())
            .map(String::from)
            .unwrap_or_else(|| "SSH".to_string());

        let state = Arc::new(Mutex::new(PtySessionState {
            title: session_title,
            cwd: cwd.clone(),
            alive: true,
            exit_code: None,
            cols: safe_cols,
            rows: safe_rows,
            scrollback: VecDeque::new(),
            seq: 0,
        }));
        let closed = Arc::new(AtomicBool::new(false));
        let (tx, mut rx) = mpsc::unbounded_channel::<PtyCommand>();

        let entry = Arc::new(PtySessionEntry {
            id: session_id.clone(),
            host_id: host_id.to_string(),
            created_at: chrono::Utc::now().timestamp_millis(),
            state: Arc::clone(&state),
            tx: tx.clone(),
            closed: Arc::clone(&closed),
        });

        self.sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(session_id.clone(), Arc::clone(&entry));

        if let Some(cmd) = initial_cwd
            .map(str::trim)
            .filter(|d| !d.is_empty() && *d != "~")
            .and_then(build_ssh_cd_command)
        {
            let _ = tx.send(PtyCommand::Write(cmd.into_bytes()));
        }

        let out_cb = self
            .on_output
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let changed_cb = self
            .on_changed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let host_id_owned = host_id.to_string();
        let session_id_owned = session_id.clone();

        tokio::spawn(async move {
            let mut channel = channel;
            let mut pending: Vec<u8> = Vec::new();
            let mut last_flush = Instant::now();

            let flush_pending = |pending: &mut Vec<u8>| {
                if pending.is_empty() {
                    return;
                }
                let text = String::from_utf8_lossy(pending).into_owned();
                let seq = {
                    let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
                    append_scrollback(&mut st.scrollback, pending);
                    st.seq += 1;
                    st.seq
                };
                pending.clear();
                if let Some(ref cb) = out_cb {
                    cb(SshPtyOutputEvent {
                        session_id: session_id_owned.clone(),
                        host_id: host_id_owned.clone(),
                        seq,
                        data: text,
                    });
                }
            };

            loop {
                tokio::select! {
                    cmd = rx.recv() => {
                        match cmd {
                            Some(PtyCommand::Write(bytes)) => {
                                let _ = channel.data(&bytes[..]).await;
                            }
                            Some(PtyCommand::Resize { cols, rows }) => {
                                let _ = channel.window_change(cols as u32, rows as u32, 0, 0).await;
                            }
                            Some(PtyCommand::Close) | None => {
                                closed.store(true, Ordering::SeqCst);
                                let _ = channel.eof().await;
                                let _ = channel.close().await;
                                break;
                            }
                        }
                    }
                    msg = channel.wait() => {
                        match msg {
                            Some(ChannelMsg::Data { ref data }) | Some(ChannelMsg::ExtendedData { ref data, .. }) => {
                                pending.extend_from_slice(data);
                                if pending.len() >= OUTPUT_BATCH_MAX_BYTES
                                    || last_flush.elapsed() >= OUTPUT_COALESCE_SLEEP
                                {
                                    flush_pending(&mut pending);
                                    last_flush = Instant::now();
                                }
                            }
                            Some(ChannelMsg::ExitStatus { exit_status }) => {
                                flush_pending(&mut pending);
                                let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
                                st.exit_code = Some(exit_status as i32);
                            }
                            Some(ChannelMsg::Close) | Some(ChannelMsg::Eof) | None => {
                                flush_pending(&mut pending);
                                break;
                            }
                            _ => {}
                        }
                    }
                    _ = tokio::time::sleep(OUTPUT_COALESCE_SLEEP), if !pending.is_empty() => {
                        flush_pending(&mut pending);
                        last_flush = Instant::now();
                    }
                }
            }

            {
                let mut st = state.lock().unwrap_or_else(|e| e.into_inner());
                st.alive = false;
            }
            if let Some(ref cb) = changed_cb {
                cb(&host_id_owned);
            }
        });

        let info = entry.info();
        self.emit_changed(host_id);
        Ok(info)
    }

    pub fn attach_session(&self, session_id: &str) -> Result<SshPtyAttachPayload, String> {
        let entry = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("Session PTY SSH introuvable : {session_id}"))?;
        let st = entry.state.lock().unwrap_or_else(|e| e.into_inner());
        let bytes: Vec<u8> = st.scrollback.iter().copied().collect();
        let snapshot = String::from_utf8_lossy(&bytes).into_owned();
        let seq = st.seq;
        drop(st);
        Ok(SshPtyAttachPayload {
            session: entry.info(),
            snapshot,
            seq,
        })
    }

    pub fn write_input(&self, session_id: &str, data: &str) -> Result<(), String> {
        if data.len() > MAX_WRITE_BYTES {
            return Err("Entrée terminal trop volumineuse.".to_string());
        }
        let entry = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("Session PTY SSH introuvable : {session_id}"))?;
        if entry.closed.load(Ordering::SeqCst) {
            return Ok(());
        }
        entry
            .tx
            .send(PtyCommand::Write(data.as_bytes().to_vec()))
            .map_err(|_| "Session PTY SSH fermée.".to_string())
    }

    pub fn resize_session(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let entry = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("Session PTY SSH introuvable : {session_id}"))?;
        let safe_cols = cols.clamp(20, 400);
        let safe_rows = rows.clamp(5, 200);
        {
            let mut st = entry.state.lock().unwrap_or_else(|e| e.into_inner());
            st.cols = safe_cols;
            st.rows = safe_rows;
        }
        let _ = entry.tx.send(PtyCommand::Resize {
            cols: safe_cols,
            rows: safe_rows,
        });
        Ok(())
    }

    pub fn cd_session(&self, session_id: &str, remote_dir: &str) -> Result<(), String> {
        let entry = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("Session PTY SSH introuvable : {session_id}"))?;
        let cmd = build_ssh_cd_command(remote_dir).ok_or_else(|| {
            "Ce dossier contient des caractères spéciaux : synchronisation automatique du terminal ignorée par sécurité.".to_string()
        })?;
        {
            let mut st = entry.state.lock().unwrap_or_else(|e| e.into_inner());
            st.cwd = remote_dir.to_string();
        }
        let _ = entry.tx.send(PtyCommand::Write(cmd.into_bytes()));
        Ok(())
    }

    pub fn clear_scrollback(&self, session_id: &str) -> Result<(), String> {
        let entry = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("Session PTY SSH introuvable : {session_id}"))?;
        let mut st = entry.state.lock().unwrap_or_else(|e| e.into_inner());
        st.scrollback.clear();
        Ok(())
    }

    pub fn close_session(&self, session_id: &str) -> Result<(), String> {
        let removed = self
            .sessions
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(session_id);
        if let Some(entry) = removed {
            entry.closed.store(true, Ordering::SeqCst);
            let _ = entry.tx.send(PtyCommand::Close);
            self.emit_changed(&entry.host_id);
        }
        Ok(())
    }

    pub fn close_host_sessions(&self, host_id: &str) {
        let to_close: Vec<Arc<PtySessionEntry>> = {
            let mut map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            let ids: Vec<String> = map
                .values()
                .filter(|s| s.host_id == host_id)
                .map(|s| s.id.clone())
                .collect();
            ids.into_iter().filter_map(|id| map.remove(&id)).collect()
        };
        if !to_close.is_empty() {
            for entry in to_close {
                entry.closed.store(true, Ordering::SeqCst);
                let _ = entry.tx.send(PtyCommand::Close);
            }
            self.emit_changed(host_id);
        }
    }

    pub fn close_all(&self) {
        let to_close: Vec<Arc<PtySessionEntry>> = {
            let mut map = self.sessions.lock().unwrap_or_else(|e| e.into_inner());
            map.drain().map(|(_, v)| v).collect()
        };
        let mut hosts = std::collections::HashSet::new();
        for entry in to_close {
            entry.closed.store(true, Ordering::SeqCst);
            let _ = entry.tx.send(PtyCommand::Close);
            hosts.insert(entry.host_id.clone());
        }
        for host_id in hosts {
            self.emit_changed(&host_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrollback_is_strictly_bounded() {
        let mut buf = VecDeque::new();
        let big = vec![b'a'; MAX_SCROLLBACK_BYTES + 1024];
        append_scrollback(&mut buf, &big);
        assert_eq!(buf.len(), MAX_SCROLLBACK_BYTES);
    }

    #[test]
    fn cd_command_clears_line_and_refuses_shell_specific_payloads() {
        assert_eq!(
            build_ssh_cd_command("/var/www/my app").as_deref(),
            Some("\u{15} cd /var/www/my\\ app\r")
        );
        assert!(build_ssh_cd_command("/var/www/my app;whoami").is_none());
        assert!(build_ssh_cd_command("/tmp/x\\';touch pwned;'").is_none());
    }
}
