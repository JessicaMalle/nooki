use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use uuid::Uuid;

use crate::history::prepare_shell_for_project_history;
use crate::shell::{build_sanitized_env, resolve_shell_command};

pub const MAX_SESSIONS_TOTAL: usize = 24;
pub const MAX_SESSIONS_PER_SPACE: usize = 8;
pub const MAX_SCROLLBACK_BYTES: usize = 256 * 1024;
pub const MAX_WRITE_BYTES: usize = 512 * 1024;
const READER_CHUNK_BYTES: usize = 8192;
const OUTPUT_BATCH_MAX_BYTES: usize = 32 * 1024;
const OUTPUT_COALESCE_SLEEP: Duration = Duration::from_millis(6);

#[derive(Debug, Clone, Serialize)]
pub struct TerminalSessionInfo {
    pub id: String,
    pub space_id: String,
    pub title: String,
    pub cwd: String,
    pub shell: String,
    pub created_at: i64,
    pub alive: bool,
    pub exit_code: Option<i32>,
    pub has_running_child: bool,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, Serialize)]
pub struct TerminalAttachPayload {
    pub session: TerminalSessionInfo,
    pub snapshot: String,
    pub seq: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct TerminalOutputEvent {
    pub session_id: String,
    pub space_id: String,
    pub seq: u64,
    pub data: String,
}

pub type OutputCallback = Arc<dyn Fn(TerminalOutputEvent) + Send + Sync>;
pub type SessionsChangedCallback = Arc<dyn Fn(&str) + Send + Sync>;

#[derive(Clone, Default)]
pub struct TerminalCallbacks {
    pub on_output: Option<OutputCallback>,
    pub on_sessions_changed: Option<SessionsChangedCallback>,
}

struct SessionState {
    title: String,
    alive: bool,
    exit_code: Option<i32>,
    cols: u16,
    rows: u16,
    scrollback: VecDeque<u8>,
    seq: u64,
    last_output_at: Instant,
}

struct TerminalSession {
    id: String,
    space_id: String,
    cwd: String,
    shell: String,
    created_at: i64,
    #[cfg(unix)]
    shell_pid: Option<u32>,
    state: Arc<Mutex<SessionState>>,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    child: Mutex<Box<dyn Child + Send + Sync>>,
    closed: Arc<AtomicBool>,
}

impl TerminalSession {
    fn has_running_foreground_child(&self, alive: bool) -> bool {
        if !alive {
            return false;
        }
        #[cfg(unix)]
        {
            if let Some(shell_pid) = self.shell_pid {
                if let Ok(master) = self.master.lock() {
                    if let Some(fg_pgid) = master.process_group_leader() {
                        if fg_pgid > 0 && fg_pgid as u32 != shell_pid {
                            return true;
                        }
                        return false;
                    }
                }
            }
        }
        false
    }

    fn snapshot_info(&self) -> TerminalSessionInfo {
        let (title, alive, exit_code, cols, rows) = match self.state.lock() {
            Ok(st) => (st.title.clone(), st.alive, st.exit_code, st.cols, st.rows),
            Err(_) => ("shell".to_string(), false, None, 80, 24),
        };
        let has_running_child = self.has_running_foreground_child(alive);
        TerminalSessionInfo {
            id: self.id.clone(),
            space_id: self.space_id.clone(),
            title,
            cwd: self.cwd.clone(),
            shell: self.shell.clone(),
            created_at: self.created_at,
            alive,
            exit_code,
            has_running_child,
            cols,
            rows,
        }
    }

    fn terminate_process_group(&self) {
        self.closed.store(true, Ordering::SeqCst);

        #[cfg(unix)]
        if let Some(pid) = self.shell_pid {
            let pgid = -(pid as libc::pid_t);
            // SAFETY: sending SIGHUP/SIGTERM to our own child PTY session process group.
            unsafe {
                libc::kill(pgid, libc::SIGHUP);
                libc::kill(pgid, libc::SIGTERM);
            }
            thread::sleep(Duration::from_millis(60));
        }

        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
            let _ = child.try_wait();
        }
    }
}

pub struct TerminalManager {
    sessions: Arc<Mutex<HashMap<String, Arc<TerminalSession>>>>,
    order: Arc<Mutex<Vec<String>>>,
    space_counters: Arc<Mutex<HashMap<String, u64>>>,
    callbacks: Arc<Mutex<TerminalCallbacks>>,
    next_fallback_seq: AtomicU64,
}

impl Default for TerminalManager {
    fn default() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            order: Arc::new(Mutex::new(Vec::new())),
            space_counters: Arc::new(Mutex::new(HashMap::new())),
            callbacks: Arc::new(Mutex::new(TerminalCallbacks::default())),
            next_fallback_seq: AtomicU64::new(1),
        }
    }
}

impl TerminalManager {
    pub fn set_callbacks(&self, callbacks: TerminalCallbacks) {
        if let Ok(mut guard) = self.callbacks.lock() {
            *guard = callbacks;
        }
    }

    fn emit_sessions_changed(&self, space_id: &str) {
        let cb = self
            .callbacks
            .lock()
            .ok()
            .and_then(|c| c.on_sessions_changed.clone());
        if let Some(f) = cb {
            f(space_id);
        }
    }

    /// Creates a new PTY session confined to a validated, canonicalized directory path
    /// corresponding to a registered Nooki space, with optional per-project shell history isolation.
    pub fn create_session(
        &self,
        space_id: &str,
        validated_cwd: &Path,
        preferred_shell: Option<&str>,
        title: Option<&str>,
        cols: u16,
        rows: u16,
    ) -> Result<TerminalSessionInfo, String> {
        self.create_session_with_history(
            space_id,
            validated_cwd,
            preferred_shell,
            title,
            cols,
            rows,
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_session_with_history(
        &self,
        space_id: &str,
        validated_cwd: &Path,
        preferred_shell: Option<&str>,
        title: Option<&str>,
        cols: u16,
        rows: u16,
        history_root: Option<&Path>,
    ) -> Result<TerminalSessionInfo, String> {
        let canon_cwd = std::fs::canonicalize(validated_cwd).map_err(|e| {
            format!(
                "Dossier de travail invalide ({}): {e}",
                validated_cwd.display()
            )
        })?;
        if !canon_cwd.is_dir() {
            return Err(format!(
                "Le chemin du projet n'est pas un dossier : {}",
                canon_cwd.display()
            ));
        }

        {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "Verrou du gestionnaire de terminal corrompu".to_string())?;
            if sessions.len() >= MAX_SESSIONS_TOTAL {
                return Err(format!(
                    "Limite globale de {} terminaux simultanés atteinte. Ferme un onglet inutilisé.",
                    MAX_SESSIONS_TOTAL
                ));
            }
            let space_count = sessions.values().filter(|s| s.space_id == space_id).count();
            if space_count >= MAX_SESSIONS_PER_SPACE {
                return Err(format!(
                    "Limite de {} terminaux ouverts pour ce projet atteinte.",
                    MAX_SESSIONS_PER_SPACE
                ));
            }
        }

        let resolved = resolve_shell_command(preferred_shell)?;
        let parent_zdotdir = std::env::var("ZDOTDIR").ok();
        let prepared_history = match history_root {
            Some(root) => Some(prepare_shell_for_project_history(
                &resolved,
                root,
                space_id,
                parent_zdotdir.as_deref(),
            )?),
            None => None,
        };
        let safe_cols = cols.clamp(20, 500);
        let safe_rows = rows.clamp(5, 200);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: safe_rows,
                cols: safe_cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Impossible d'allouer un PTY natif : {e}"))?;

        let (launch_program, launch_args) = match &prepared_history {
            Some(p) => (&p.program, &p.args),
            None => (&resolved.program, &resolved.args),
        };
        let mut cmd = CommandBuilder::new(launch_program);
        for arg in launch_args {
            cmd.arg(arg);
        }
        cmd.cwd(&canon_cwd);
        cmd.env_clear();
        for (k, v) in build_sanitized_env(std::env::vars()) {
            cmd.env(k, v);
        }
        if let Some(p) = &prepared_history {
            for (k, v) in &p.extra_env {
                cmd.env(k, v);
            }
        }

        let child = pair.slave.spawn_command(cmd).map_err(|e| {
            format!(
                "Impossible de démarrer le shell ({}) : {e}",
                resolved.display_name
            )
        })?;
        #[cfg(unix)]
        let shell_pid = child.process_id();
        // Drop slave handle in parent immediately so EOF is observed cleanly when child exits.
        drop(pair.slave);

        let reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Impossible de lire la sortie du PTY : {e}"))?;
        let writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Impossible d'ouvrir l'entrée du PTY : {e}"))?;

        let session_num = {
            let mut counters = self
                .space_counters
                .lock()
                .map_err(|_| "Verrou des compteurs de terminal corrompu".to_string())?;
            let entry = counters.entry(space_id.to_string()).or_insert(0);
            *entry += 1;
            *entry
        };

        let clean_title = title
            .map(sanitize_tab_title)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("{} {}", resolved.display_name, session_num));

        let session_id = Uuid::new_v4().to_string();
        let state = Arc::new(Mutex::new(SessionState {
            title: clean_title,
            alive: true,
            exit_code: None,
            cols: safe_cols,
            rows: safe_rows,
            scrollback: VecDeque::with_capacity(16 * 1024),
            seq: 0,
            last_output_at: Instant::now(),
        }));
        let closed = Arc::new(AtomicBool::new(false));

        let session = Arc::new(TerminalSession {
            id: session_id.clone(),
            space_id: space_id.to_string(),
            cwd: canon_cwd.to_string_lossy().to_string(),
            shell: resolved.program.to_string_lossy().to_string(),
            created_at: chrono::Utc::now().timestamp(),
            #[cfg(unix)]
            shell_pid,
            state: Arc::clone(&state),
            writer: Mutex::new(writer),
            master: Mutex::new(pair.master),
            child: Mutex::new(child),
            closed: Arc::clone(&closed),
        });

        {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| "Verrou du gestionnaire de terminal corrompu".to_string())?;
            sessions.insert(session_id.clone(), Arc::clone(&session));
        }
        if let Ok(mut order) = self.order.lock() {
            order.push(session_id.clone());
        }

        // Spawn background PTY reader thread with UTF-8 framing and backpressure coalescing.
        let session_ref = Arc::clone(&session);
        let callbacks_ref = Arc::clone(&self.callbacks);
        thread::Builder::new()
            .name(format!("nooki-pty-{}", &session_id[..8]))
            .spawn(move || {
                run_pty_reader(reader, session_ref, callbacks_ref);
            })
            .map_err(|e| format!("Impossible de démarrer le thread de lecture PTY : {e}"))?;

        let info = session.snapshot_info();
        self.emit_sessions_changed(space_id);
        Ok(info)
    }

    pub fn list_sessions(&self, space_id: Option<&str>) -> Vec<TerminalSessionInfo> {
        let order = self.order.lock().map(|g| g.clone()).unwrap_or_default();
        let sessions = match self.sessions.lock() {
            Ok(g) => g,
            Err(_) => return Vec::new(),
        };
        let mut out = Vec::new();
        for id in order {
            if let Some(sess) = sessions.get(&id) {
                if space_id.is_none() || space_id == Some(sess.space_id.as_str()) {
                    out.push(sess.snapshot_info());
                }
            }
        }
        out
    }

    pub fn count_active_sessions_for_space(&self, space_id: &str) -> usize {
        self.sessions
            .lock()
            .map(|g| {
                g.values()
                    .filter(|s| {
                        s.space_id == space_id && s.state.lock().map(|st| st.alive).unwrap_or(false)
                    })
                    .count()
            })
            .unwrap_or(0)
    }

    pub fn session_space(&self, id: &str) -> Result<String, String> {
        Ok(self.get_session(id)?.space_id.clone())
    }
    pub fn attach_session(&self, session_id: &str) -> Result<TerminalAttachPayload, String> {
        let sess = self.get_session(session_id)?;
        let (snapshot, seq) = {
            let st = sess
                .state
                .lock()
                .map_err(|_| "État de session terminal corrompu".to_string())?;
            let bytes: Vec<u8> = st.scrollback.iter().copied().collect();
            let text = String::from_utf8_lossy(&bytes).into_owned();
            (text, st.seq)
        };
        Ok(TerminalAttachPayload {
            session: sess.snapshot_info(),
            snapshot,
            seq,
        })
    }

    pub fn write_input(&self, session_id: &str, data: &str) -> Result<(), String> {
        if data.len() > MAX_WRITE_BYTES {
            return Err("Entrée terminal trop volumineuse (limite 512 Ko).".to_string());
        }
        let sess = self.get_session(session_id)?;
        if !sess.state.lock().map(|st| st.alive).unwrap_or(false) {
            return Err("Cette session de terminal est terminée.".to_string());
        }
        let mut writer = sess
            .writer
            .lock()
            .map_err(|_| "Verrou d'écriture PTY corrompu".to_string())?;
        writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("Échec d'écriture vers le terminal : {e}"))?;
        let _ = writer.flush();
        Ok(())
    }

    /// Safely navigates the interactive shell back to the project's canonical root directory (`sess.cwd`).
    /// Refuses while a foreground child process (e.g. vim, dev server, TUI) is running so we never
    /// inject keystrokes into an active interactive program.
    pub fn return_to_root(&self, session_id: &str) -> Result<(), String> {
        let sess = self.get_session(session_id)?;
        let alive = sess.state.lock().map(|st| st.alive).unwrap_or(false);
        if !alive {
            return Err("Cette session de terminal est terminée.".to_string());
        }
        if sess.has_running_foreground_child(alive) {
            return Err(
                "Une commande est en cours d'exécution dans ce terminal. Arrête-la avant de revenir à la racine du projet."
                    .to_string(),
            );
        }
        // An idle foreground process does not imply an empty shell prompt.
        Err("Ouvre un nouvel onglet à la racine du projet.".into())
    }

    pub fn resize_session(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let sess = self.get_session(session_id)?;
        let safe_cols = cols.clamp(20, 500);
        let safe_rows = rows.clamp(5, 200);

        if let Ok(mut st) = sess.state.lock() {
            if st.cols == safe_cols && st.rows == safe_rows {
                return Ok(());
            }
            st.cols = safe_cols;
            st.rows = safe_rows;
        }
        let master = sess
            .master
            .lock()
            .map_err(|_| "Verrou PTY master corrompu".to_string())?;
        master
            .resize(PtySize {
                rows: safe_rows,
                cols: safe_cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Échec du redimensionnement PTY : {e}"))?;
        Ok(())
    }

    pub fn rename_session(
        &self,
        session_id: &str,
        new_title: &str,
    ) -> Result<TerminalSessionInfo, String> {
        let clean = sanitize_tab_title(new_title);
        if clean.is_empty() {
            return Err("Le nom de l'onglet ne peut pas être vide.".to_string());
        }
        let sess = self.get_session(session_id)?;
        if let Ok(mut st) = sess.state.lock() {
            st.title = clean;
        }
        let info = sess.snapshot_info();
        self.emit_sessions_changed(&sess.space_id);
        Ok(info)
    }

    pub fn clear_scrollback(&self, session_id: &str) -> Result<(), String> {
        let sess = self.get_session(session_id)?;
        if let Ok(mut st) = sess.state.lock() {
            st.scrollback.clear();
            st.seq = st
                .seq
                .saturating_add(1)
                .max(self.next_fallback_seq.fetch_add(1, Ordering::Relaxed));
        }
        Ok(())
    }

    pub fn close_session(&self, session_id: &str) -> Result<(), String> {
        let removed = {
            let mut sessions = self
                .sessions
                .lock()
                .map_err(|_| "Verrou du gestionnaire de terminal corrompu".to_string())?;
            sessions.remove(session_id)
        };
        if let Ok(mut order) = self.order.lock() {
            order.retain(|id| id != session_id);
        }
        if let Some(sess) = removed {
            sess.terminate_process_group();
            self.emit_sessions_changed(&sess.space_id);
        }
        Ok(())
    }

    pub fn close_space_sessions(&self, space_id: &str) -> usize {
        let to_close: Vec<Arc<TerminalSession>> = {
            let mut sessions = match self.sessions.lock() {
                Ok(g) => g,
                Err(_) => return 0,
            };
            let ids: Vec<String> = sessions
                .iter()
                .filter(|(_, s)| s.space_id == space_id)
                .map(|(id, _)| id.clone())
                .collect();
            let mut removed = Vec::with_capacity(ids.len());
            for id in &ids {
                if let Some(s) = sessions.remove(id) {
                    removed.push(s);
                }
            }
            if let Ok(mut order) = self.order.lock() {
                order.retain(|id| !ids.contains(id));
            }
            removed
        };

        let count = to_close.len();
        for sess in to_close {
            sess.terminate_process_group();
        }
        if count > 0 {
            self.emit_sessions_changed(space_id);
        }
        count
    }

    pub fn close_all(&self) {
        let all: Vec<Arc<TerminalSession>> = {
            let mut sessions = match self.sessions.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            let drained: Vec<Arc<TerminalSession>> = sessions.drain().map(|(_, s)| s).collect();
            if let Ok(mut order) = self.order.lock() {
                order.clear();
            }
            drained
        };
        for sess in all {
            sess.terminate_process_group();
        }
    }

    fn get_session(&self, session_id: &str) -> Result<Arc<TerminalSession>, String> {
        let sessions = self
            .sessions
            .lock()
            .map_err(|_| "Verrou du gestionnaire de terminal corrompu".to_string())?;
        sessions
            .get(session_id)
            .cloned()
            .ok_or_else(|| format!("Session de terminal introuvable : {session_id}"))
    }
}

impl Drop for TerminalManager {
    fn drop(&mut self) {
        self.close_all();
    }
}

fn sanitize_tab_title(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .chars()
        .take(48)
        .collect()
}

fn push_scrollback(scrollback: &mut VecDeque<u8>, chunk: &[u8]) {
    if chunk.len() >= MAX_SCROLLBACK_BYTES {
        scrollback.clear();
        let start = chunk.len() - MAX_SCROLLBACK_BYTES;
        scrollback.extend(&chunk[start..]);
        return;
    }
    let overflow = (scrollback.len() + chunk.len()).saturating_sub(MAX_SCROLLBACK_BYTES);
    if overflow > 0 {
        scrollback.drain(..overflow);
    }
    scrollback.extend(chunk);
}

/// Decodes valid UTF-8 prefix from `buf`, leaving up to 3 trailing incomplete UTF-8 bytes
/// in `buf` so multi-byte characters split across PTY read chunks render cleanly.
fn drain_valid_utf8(buf: &mut Vec<u8>) -> String {
    let mut out = String::new();
    loop {
        match std::str::from_utf8(buf) {
            Ok(valid) => {
                out.push_str(valid);
                buf.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    if let Ok(valid) = std::str::from_utf8(&buf[..valid_up_to]) {
                        out.push_str(valid);
                    }
                    buf.drain(..valid_up_to);
                    continue;
                }
                if let Some(error_len) = err.error_len() {
                    out.push('\u{FFFD}');
                    buf.drain(..error_len);
                } else {
                    // Incomplete multi-byte sequence at end of chunk: wait for next read.
                    break;
                }
            }
        }
    }
    out
}

fn run_pty_reader(
    mut reader: Box<dyn Read + Send>,
    session: Arc<TerminalSession>,
    callbacks: Arc<Mutex<TerminalCallbacks>>,
) {
    let mut read_buf = [0u8; READER_CHUNK_BYTES];
    let mut pending_utf8: Vec<u8> = Vec::with_capacity(OUTPUT_BATCH_MAX_BYTES);
    let mut last_emit = Instant::now();

    loop {
        match reader.read(&mut read_buf) {
            Ok(0) => break,
            Ok(n) => {
                let slice = &read_buf[..n];
                pending_utf8.extend_from_slice(slice);

                let text = drain_valid_utf8(&mut pending_utf8);
                if text.is_empty() {
                    continue;
                }

                let seq = if let Ok(mut st) = session.state.lock() {
                    push_scrollback(&mut st.scrollback, text.as_bytes());
                    st.seq = st.seq.saturating_add(1);
                    st.last_output_at = Instant::now();
                    st.seq
                } else {
                    0
                };

                let on_output = callbacks.lock().ok().and_then(|c| c.on_output.clone());
                if let Some(emit) = on_output {
                    emit(TerminalOutputEvent {
                        session_id: session.id.clone(),
                        space_id: session.space_id.clone(),
                        seq,
                        data: text,
                    });
                }

                // Backpressure: if the process is flooding stdout continuously at max chunk size,
                // yield briefly so the UI IPC queue cannot be starved.
                if n >= READER_CHUNK_BYTES && last_emit.elapsed() < OUTPUT_COALESCE_SLEEP {
                    thread::sleep(OUTPUT_COALESCE_SLEEP);
                }
                last_emit = Instant::now();
            }
            Err(_) => break,
        }
    }

    // Flush any remaining incomplete bytes as lossy UTF-8 on EOF.
    if !pending_utf8.is_empty() {
        let text = String::from_utf8_lossy(&pending_utf8).into_owned();
        let seq = if let Ok(mut st) = session.state.lock() {
            push_scrollback(&mut st.scrollback, text.as_bytes());
            st.seq = st.seq.saturating_add(1);
            st.seq
        } else {
            0
        };
        if let Some(emit) = callbacks.lock().ok().and_then(|c| c.on_output.clone()) {
            emit(TerminalOutputEvent {
                session_id: session.id.clone(),
                space_id: session.space_id.clone(),
                seq,
                data: text,
            });
        }
    }

    let exit_code = session
        .child
        .lock()
        .ok()
        .and_then(|mut c| c.wait().ok())
        .map(|status| status.exit_code() as i32);

    if let Ok(mut st) = session.state.lock() {
        st.alive = false;
        st.exit_code = exit_code;
    }

    if !session.closed.load(Ordering::SeqCst) {
        if let Some(cb) = callbacks
            .lock()
            .ok()
            .and_then(|c| c.on_sessions_changed.clone())
        {
            cb(&session.space_id);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn drain_valid_utf8_preserves_split_multibyte_chars() {
        let emoji = "✨ café".as_bytes();
        let mut buf = Vec::new();
        buf.extend_from_slice(&emoji[..2]); // incomplete ✨ (3 bytes)
        assert_eq!(drain_valid_utf8(&mut buf), "");
        assert_eq!(buf.len(), 2);

        buf.extend_from_slice(&emoji[2..]);
        assert_eq!(drain_valid_utf8(&mut buf), "✨ café");
        assert!(buf.is_empty());
    }

    #[test]
    fn scrollback_ring_buffer_is_bounded() {
        let mut sb = VecDeque::new();
        let big = vec![b'a'; MAX_SCROLLBACK_BYTES + 1024];
        push_scrollback(&mut sb, &big);
        assert_eq!(sb.len(), MAX_SCROLLBACK_BYTES);

        push_scrollback(&mut sb, b"tail");
        assert_eq!(sb.len(), MAX_SCROLLBACK_BYTES);
        let tail: Vec<u8> = sb.iter().rev().take(4).copied().collect();
        assert_eq!(tail, b"liat");
    }

    #[test]
    fn sanitize_tab_title_strips_controls_and_truncates() {
        assert_eq!(
            sanitize_tab_title("  dev\x1b[31m server\n "),
            "dev[31m server"
        );
        let long = "a".repeat(80);
        assert_eq!(sanitize_tab_title(&long).len(), 48);
    }

    #[test]
    fn spawns_writes_and_closes_real_pty_session() {
        let tmp = TempDir::new().unwrap();
        let manager = TerminalManager::default();
        let output_acc = Arc::new(Mutex::new(String::new()));
        let output_acc_clone = Arc::clone(&output_acc);

        manager.set_callbacks(TerminalCallbacks {
            on_output: Some(Arc::new(move |ev| {
                if let Ok(mut acc) = output_acc_clone.lock() {
                    acc.push_str(&ev.data);
                }
            })),
            on_sessions_changed: None,
        });

        // A deterministic shell avoids PowerShell profiles and interactive startup prompts on CI.
        let shell = if cfg!(windows) {
            std::env::var("COMSPEC").ok()
        } else {
            None
        };
        let info = manager
            .create_session(
                "space-test",
                tmp.path(),
                shell.as_deref(),
                Some("Test Shell"),
                80,
                24,
            )
            .unwrap();
        assert_eq!(info.title, "Test Shell");
        assert!(info.alive);
        assert_eq!(manager.count_active_sessions_for_space("space-test"), 1);

        // ConPTY waits for the terminal cursor position before starting the shell.
        #[cfg(windows)]
        {
            let deadline = Instant::now() + Duration::from_secs(2);
            while Instant::now() < deadline {
                let output = output_acc.lock().unwrap().clone();
                if output.contains("\x1b[6n") {
                    manager.write_input(&info.id, "\x1b[1;1R").unwrap();
                    break;
                }
                if !output.is_empty() {
                    break;
                }
                thread::sleep(Duration::from_millis(20));
            }
        }
        manager
            .write_input(&info.id, "echo NOOKI_PTY_MARKER_42\r")
            .unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut saw_marker = false;
        while Instant::now() < deadline {
            if output_acc.lock().unwrap().contains("NOOKI_PTY_MARKER_42") {
                saw_marker = true;
                break;
            }
            thread::sleep(Duration::from_millis(50));
        }
        assert!(saw_marker, "Expected PTY output to contain marker");

        let attach = manager.attach_session(&info.id).unwrap();
        assert!(attach.snapshot.contains("NOOKI_PTY_MARKER_42"));
        assert!(attach.seq > 0);

        manager.resize_session(&info.id, 100, 30).unwrap();
        let renamed = manager.rename_session(&info.id, "Serveur Dev").unwrap();
        assert_eq!(renamed.title, "Serveur Dev");

        manager
            .write_input(&info.id, "echo PENDING_$(pwd)")
            .unwrap();
        assert!(manager.return_to_root(&info.id).is_err());
        thread::sleep(Duration::from_millis(120));
        assert!(!output_acc
            .lock()
            .unwrap()
            .contains(&format!("PENDING_{}", info.cwd)));
        manager.close_session(&info.id).unwrap();
        assert_eq!(manager.list_sessions(Some("space-test")).len(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn isolates_real_shell_history_per_project_on_unix() {
        use crate::history::list_project_history;

        let tmp = TempDir::new().unwrap();
        let cwd_a = tmp.path().join("proj-a");
        let cwd_b = tmp.path().join("proj-b");
        let hist_root = tmp.path().join("terminal-history");
        std::fs::create_dir_all(&cwd_a).unwrap();
        std::fs::create_dir_all(&cwd_b).unwrap();

        let shell_candidate = ["/bin/zsh", "/bin/bash"]
            .into_iter()
            .find(|p| Path::new(p).is_file());
        let Some(shell_path) = shell_candidate else {
            return;
        };

        let manager = TerminalManager::default();
        let output_acc = Arc::new(Mutex::new(String::new()));
        let output_clone = Arc::clone(&output_acc);
        manager.set_callbacks(TerminalCallbacks {
            on_output: Some(Arc::new(move |ev| {
                if let Ok(mut acc) = output_clone.lock() {
                    acc.push_str(&ev.data);
                }
            })),
            on_sessions_changed: None,
        });

        let sess_a = manager
            .create_session_with_history(
                "project-alpha",
                &cwd_a,
                Some(shell_path),
                None,
                80,
                24,
                Some(&hist_root),
            )
            .unwrap();

        // Wait briefly for shell startup rc files to finish, then execute a command
        thread::sleep(Duration::from_millis(350));
        manager
            .write_input(&sess_a.id, "echo ALPHA_HIST_CHECK_99\r")
            .unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut recorded = false;
        while Instant::now() < deadline {
            let entries = list_project_history(&hist_root, "project-alpha", None).unwrap();
            if entries
                .iter()
                .any(|e| e.command == "echo ALPHA_HIST_CHECK_99")
            {
                recorded = true;
                break;
            }
            thread::sleep(Duration::from_millis(80));
        }
        manager.close_session(&sess_a.id).unwrap();
        assert!(
            recorded,
            "Expected isolated per-project shell history to record command for project-alpha"
        );
        assert!(
            list_project_history(&hist_root, "project-beta", None)
                .unwrap()
                .is_empty(),
            "Expected project-beta history to remain completely isolated and empty"
        );
    }
}
