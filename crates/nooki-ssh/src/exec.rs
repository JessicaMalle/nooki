use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use russh::client::Handle;
use russh::ChannelMsg;
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::host_config::{quote_path_arg, shell_quote, validate_remote_path};
use crate::models::{
    DiskUsageEntry, DiskUsageReport, DockerContainerInfo, ListeningPortInfo, RemoteDiskMetric,
    RemoteSearchHit, RemoteSearchMode, RemoteSecurityAudit, RemoteSystemMetrics, SshLogChunkEvent,
    SshLogClosedEvent, SshLogSourceKind, SshSnippetResult, SystemdUnitInfo,
};
use crate::session::NookiSshHandler;

const EXEC_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_EXEC_OUTPUT_BYTES: usize = 2 * 1024 * 1024;
const MAX_SEARCH_RESULTS: usize = 120;

pub type LogChunkCallback = Arc<dyn Fn(SshLogChunkEvent) + Send + Sync>;
pub type LogClosedCallback = Arc<dyn Fn(SshLogClosedEvent) + Send + Sync>;

/// Strict allowlist for systemd unit names to eliminate any shell injection risk.
pub fn validate_systemd_unit(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 200 {
        return Err("Nom d'unité systemd invalide.".to_string());
    }
    // A leading '-' would be parsed as an option (e.g. `-H host` = act on another machine).
    if trimmed.starts_with('-')
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '@' | ':'))
    {
        return Err("Caractères interdits dans le nom d'unité systemd.".to_string());
    }
    Ok(trimmed.to_string())
}

/// Strict allowlist for Docker container IDs or names.
pub fn validate_docker_target(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err("Identifiant de conteneur Docker invalide.".to_string());
    }
    if trimmed.starts_with('-')
        || trimmed.starts_with('.')
        || !trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
    {
        return Err("Caractères interdits dans le nom de conteneur Docker.".to_string());
    }
    Ok(trimmed.to_string())
}

/// Wraps a POSIX script in a brace group that `/bin/sh` reads ENTIRELY before executing it,
/// with stdin redirected to /dev/null so no child process can consume the rest of the script.
pub fn wrap_posix_script(script: &str) -> String {
    format!("{{\n{script}\n}} </dev/null\n")
}

/// Starts `script` on a fresh channel through `/bin/sh -s`.
///
/// SECURITY: the remote *login* shell only ever parses the constant string `/bin/sh -s`
/// (safe in bash/zsh/fish/csh/tcsh). The actual script — which embeds POSIX-quoted,
/// attacker-influenced values such as remote file names — is fed on stdin and parsed by a
/// POSIX `sh`, so `shell_quote` is always interpreted with POSIX semantics.
async fn spawn_posix_script(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    script: &str,
) -> Result<russh::Channel<russh::client::Msg>, String> {
    let channel = {
        let guard = handle.lock().await;
        guard
            .channel_open_session()
            .await
            .map_err(|e| format!("Impossible d'ouvrir le canal SSH exec : {e}"))?
    };
    channel
        .exec(true, "/bin/sh -s")
        .await
        .map_err(|e| format!("Exécution SSH refusée : {e}"))?;
    let wrapped = wrap_posix_script(script);
    channel
        .data(wrapped.as_bytes())
        .await
        .map_err(|e| format!("Envoi du script SSH impossible : {e}"))?;
    channel
        .eof()
        .await
        .map_err(|e| format!("Envoi du script SSH impossible : {e}"))?;
    Ok(channel)
}

async fn collect_channel_output(
    mut channel: russh::Channel<russh::client::Msg>,
) -> Result<(i32, String), String> {
    let mut out: Vec<u8> = Vec::new();
    let mut err_out: Vec<u8> = Vec::new();
    let mut exit_code = None;

    let res = tokio::time::timeout(EXEC_TIMEOUT, async {
        while let Some(msg) = channel.wait().await {
            match msg {
                ChannelMsg::Data { ref data } => {
                    if out.len() < MAX_EXEC_OUTPUT_BYTES {
                        let room = MAX_EXEC_OUTPUT_BYTES - out.len();
                        out.extend_from_slice(&data[..data.len().min(room)]);
                    }
                }
                ChannelMsg::ExtendedData { ref data, ext: 1 } => {
                    if err_out.len() < 64 * 1024 {
                        let room = 64 * 1024 - err_out.len();
                        err_out.extend_from_slice(&data[..data.len().min(room)]);
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    exit_code = Some(exit_status as i32);
                }
                ChannelMsg::Close => break,
                _ => {}
            }
        }
    })
    .await;

    if res.is_err() {
        let _ = channel.close().await;
        return Err("Délai d'exécution dépassé sur le serveur distant.".to_string());
    }

    let exit_code = exit_code.ok_or("Commande interrompue sans statut de sortie.")?;
    let stdout = String::from_utf8_lossy(&out).into_owned();
    let stderr = String::from_utf8_lossy(&err_out).into_owned();
    if stdout.is_empty() && !stderr.is_empty() && exit_code != 0 {
        Ok((exit_code, stderr))
    } else {
        Ok((exit_code, stdout))
    }
}

/// Runs a short read-only or validated control script through a POSIX `/bin/sh`
/// (never through the user's login shell), with bounded output and a timeout.
pub async fn run_exec_capture(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    script: &str,
) -> Result<(i32, String), String> {
    let channel = spawn_posix_script(handle, script).await?;
    collect_channel_output(channel).await
}

/// Runs a user-authored command through the remote LOGIN shell. Used only for snippets,
/// which are explicitly written and confirmed by the user and may rely on bash/zsh/fish syntax.
pub async fn run_login_shell_capture(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    command: &str,
) -> Result<(i32, String), String> {
    let channel = {
        let guard = handle.lock().await;
        guard
            .channel_open_session()
            .await
            .map_err(|e| format!("Impossible d'ouvrir le canal SSH exec : {e}"))?
    };
    channel
        .exec(true, command)
        .await
        .map_err(|e| format!("Exécution SSH refusée : {e}"))?;
    collect_channel_output(channel).await
}

// ── Remote Search ────────────────────────────────────────────────────

pub fn build_search_command(base_path: &str, query: &str, mode: RemoteSearchMode) -> String {
    let q_base = quote_path_arg(base_path);
    match mode {
        RemoteSearchMode::Filename => {
            let pattern = format!("*{query}*");
            let q_pat = shell_quote(&pattern);
            format!(
                "find {q_base} -maxdepth 6 -iname {q_pat} 2>/dev/null | head -n {MAX_SEARCH_RESULTS}"
            )
        }
        RemoteSearchMode::Content => {
            let q_query = shell_quote(query);
            format!(
                "if command -v rg >/dev/null 2>&1; then \
                   rg --no-heading --line-number --color=never --fixed-strings --max-count=3 -- {q_query} {q_base} 2>/dev/null | head -n {MAX_SEARCH_RESULTS}; \
                 else \
                   grep -rnIF -- {q_query} {q_base} 2>/dev/null | head -n {MAX_SEARCH_RESULTS}; \
                 fi"
            )
        }
    }
}

pub fn parse_search_output(raw: &str, mode: RemoteSearchMode) -> Vec<RemoteSearchHit> {
    let mut hits = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        match mode {
            RemoteSearchMode::Filename => {
                hits.push(RemoteSearchHit {
                    path: trimmed.to_string(),
                    line_number: None,
                    snippet: None,
                });
            }
            RemoteSearchMode::Content => {
                // Format: /path/to/file:42:matched text
                let mut parts = trimmed.splitn(3, ':');
                let Some(path) = parts.next() else {
                    continue;
                };
                let line_num = parts.next().and_then(|n| n.parse::<u32>().ok());
                let snippet = parts
                    .next()
                    .map(|s| s.trim().chars().take(240).collect::<String>());
                hits.push(RemoteSearchHit {
                    path: path.to_string(),
                    line_number: line_num,
                    snippet,
                });
            }
        }
        if hits.len() >= MAX_SEARCH_RESULTS {
            break;
        }
    }
    hits
}

pub async fn remote_search(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_base_path: &str,
    query: &str,
    mode: RemoteSearchMode,
) -> Result<Vec<RemoteSearchHit>, String> {
    let clean_query = query.trim();
    if clean_query.is_empty() {
        return Ok(Vec::new());
    }
    if clean_query.contains('\0') || clean_query.contains('\n') || clean_query.contains('\r') {
        return Err("Requête de recherche invalide.".to_string());
    }
    let base_path = validate_remote_path(raw_base_path)?;
    let cmd = build_search_command(&base_path, clean_query, mode);
    let (_code, output) = run_exec_capture(handle, &cmd).await?;
    Ok(parse_search_output(&output, mode))
}

// ── Lightweight System Metrics ───────────────────────────────────────

pub const METRICS_COMMAND: &str = r#"
echo "===HOST==="
uname -srmn 2>/dev/null || hostname
echo "===UPTIME==="
cat /proc/uptime 2>/dev/null || true
echo "===LOAD==="
cat /proc/loadavg 2>/dev/null || true
echo "===NPROC==="
nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 1
echo "===MEM==="
cat /proc/meminfo 2>/dev/null || true
echo "===DF==="
df -kP 2>/dev/null || true
echo "===CAPS==="
command -v systemctl >/dev/null 2>&1 && echo "systemctl=1" || echo "systemctl=0"
command -v docker >/dev/null 2>&1 && echo "docker=1" || echo "docker=0"
command -v rg >/dev/null 2>&1 && echo "rg=1" || echo "rg=0"
"#;

pub fn parse_metrics_output(raw: &str) -> RemoteSystemMetrics {
    let mut section = "";
    let mut hostname = String::new();
    let mut kernel = String::new();
    let mut uptime_secs = None;
    let mut load_1 = None;
    let mut load_5 = None;
    let mut load_15 = None;
    let mut cpu_cores = 1u32;
    let mut mem_total_kb = 0u64;
    let mut mem_avail_kb = 0u64;
    let mut mem_free_kb = 0u64;
    let mut swap_total_kb = 0u64;
    let mut swap_free_kb = 0u64;
    let mut disks = Vec::new();
    let mut has_systemctl = false;
    let mut has_docker = false;
    let mut has_rg = false;

    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(tag) = trimmed
            .strip_prefix("===")
            .and_then(|s| s.strip_suffix("==="))
        {
            section = tag;
            continue;
        }
        if trimmed.is_empty() {
            continue;
        }
        match section {
            "HOST" => {
                let parts: Vec<&str> = trimmed.split_whitespace().collect();
                if parts.len() >= 4 {
                    hostname = parts[1].to_string();
                    kernel = format!("{} {} ({})", parts[0], parts[2], parts[3]);
                } else {
                    hostname = trimmed.to_string();
                }
            }
            "UPTIME" => {
                if let Some(first) = trimmed.split_whitespace().next() {
                    uptime_secs = first.parse::<f64>().ok().map(|v| v as u64);
                }
            }
            "LOAD" => {
                let parts: Vec<&str> = trimmed.split_whitespace().collect();
                if parts.len() >= 3 {
                    load_1 = parts[0].parse::<f64>().ok();
                    load_5 = parts[1].parse::<f64>().ok();
                    load_15 = parts[2].parse::<f64>().ok();
                }
            }
            "NPROC" => {
                cpu_cores = trimmed.parse::<u32>().unwrap_or(1).max(1);
            }
            "MEM" => {
                let mut parts = trimmed.split_whitespace();
                let key = parts.next().unwrap_or("");
                let val = parts
                    .next()
                    .and_then(|v| v.parse::<u64>().ok())
                    .unwrap_or(0);
                match key {
                    "MemTotal:" => mem_total_kb = val,
                    "MemAvailable:" => mem_avail_kb = val,
                    "MemFree:" => mem_free_kb = val,
                    "SwapTotal:" => swap_total_kb = val,
                    "SwapFree:" => swap_free_kb = val,
                    _ => {}
                }
            }
            "DF" => {
                if trimmed.starts_with("Filesystem") {
                    continue;
                }
                let parts: Vec<&str> = trimmed.split_whitespace().collect();
                if parts.len() < 6 {
                    continue;
                }
                let fs_name = parts[0];
                let mount = parts[5];
                if matches!(
                    fs_name,
                    "tmpfs" | "devtmpfs" | "udev" | "overlay" | "shm" | "cgmfs"
                ) || mount.starts_with("/snap/")
                    || mount.starts_with("/dev")
                    || mount.starts_with("/run")
                    || mount.starts_with("/sys")
                    || mount.starts_with("/proc")
                {
                    continue;
                }
                let total_kb = parts[1].parse::<u64>().unwrap_or(0);
                let used_kb = parts[2].parse::<u64>().unwrap_or(0);
                let avail_kb = parts[3].parse::<u64>().unwrap_or(0);
                if total_kb == 0 {
                    continue;
                }
                disks.push(RemoteDiskMetric {
                    filesystem: fs_name.to_string(),
                    mount: mount.to_string(),
                    total_bytes: total_kb * 1024,
                    used_bytes: used_kb * 1024,
                    avail_bytes: avail_kb * 1024,
                });
            }
            "CAPS" => match trimmed {
                "systemctl=1" => has_systemctl = true,
                "docker=1" => has_docker = true,
                "rg=1" => has_rg = true,
                _ => {}
            },
            _ => {}
        }
    }

    let eff_avail_kb = if mem_avail_kb > 0 {
        mem_avail_kb
    } else {
        mem_free_kb
    };
    let mem_used_kb = mem_total_kb.saturating_sub(eff_avail_kb);
    let swap_used_kb = swap_total_kb.saturating_sub(swap_free_kb);

    RemoteSystemMetrics {
        hostname,
        kernel,
        uptime_secs,
        cpu_cores,
        load_1,
        load_5,
        load_15,
        mem_total_bytes: mem_total_kb * 1024,
        mem_used_bytes: mem_used_kb * 1024,
        swap_total_bytes: swap_total_kb * 1024,
        swap_used_bytes: swap_used_kb * 1024,
        disks,
        has_systemctl,
        has_docker,
        has_rg,
        collected_at: chrono::Utc::now().timestamp(),
    }
}

pub async fn fetch_system_metrics(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
) -> Result<RemoteSystemMetrics, String> {
    let (_code, raw) = run_exec_capture(handle, METRICS_COMMAND).await?;
    Ok(parse_metrics_output(&raw))
}

// ── Systemd Services ─────────────────────────────────────────────────

pub fn parse_systemd_units(raw: &str) -> Vec<SystemdUnitInfo> {
    let mut units = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(unit) = parts.next() else { continue };
        let Some(load_state) = parts.next() else {
            continue;
        };
        let Some(active_state) = parts.next() else {
            continue;
        };
        let Some(sub_state) = parts.next() else {
            continue;
        };
        let description = parts.collect::<Vec<&str>>().join(" ");
        units.push(SystemdUnitInfo {
            unit: unit.to_string(),
            load_state: load_state.to_string(),
            active_state: active_state.to_string(),
            sub_state: sub_state.to_string(),
            description,
        });
    }
    units.sort_by(|a, b| a.unit.cmp(&b.unit));
    units
}

pub async fn list_systemd_units(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
) -> Result<Vec<SystemdUnitInfo>, String> {
    let cmd = "if ! command -v systemctl >/dev/null 2>&1; then echo '__NO_SYSTEMCTL__'; else systemctl list-units --type=service --all --no-pager --no-legend --plain 2>/dev/null; fi";
    let (_code, raw) = run_exec_capture(handle, cmd).await?;
    if raw.contains("__NO_SYSTEMCTL__") {
        return Err("systemd (systemctl) n'est pas disponible sur ce serveur.".to_string());
    }
    Ok(parse_systemd_units(&raw))
}

pub async fn control_systemd_unit(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    unit: &str,
    action: &str,
) -> Result<String, String> {
    let safe_unit = validate_systemd_unit(unit)?;
    let safe_action = match action {
        "start" | "stop" | "restart" | "reload" => action,
        _ => return Err("Action systemd non autorisée.".to_string()),
    };
    let cmd = format!(
        "systemctl {safe_action} {} 2>&1 || sudo -n systemctl {safe_action} {} 2>&1",
        shell_quote(&safe_unit),
        shell_quote(&safe_unit)
    );
    let (code, output) = run_exec_capture(handle, &cmd).await?;
    if code != 0 {
        return Err(if output.trim().is_empty() {
            format!("Échec de systemctl {safe_action} {safe_unit} (code {code}).")
        } else {
            output.trim().to_string()
        });
    }
    Ok(output)
}

// ── Docker Containers ────────────────────────────────────────────────

pub fn parse_docker_ps_json_lines(raw: &str) -> Vec<DockerContainerInfo> {
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || !trimmed.starts_with('{') {
            continue;
        }
        let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
            continue;
        };
        let get = |k: &str| {
            val.get(k)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        out.push(DockerContainerInfo {
            id: get("ID"),
            name: get("Names"),
            image: get("Image"),
            state: get("State"),
            status: get("Status"),
            ports: get("Ports"),
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

pub async fn list_docker_containers(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
) -> Result<Vec<DockerContainerInfo>, String> {
    let cmd = "if ! command -v docker >/dev/null 2>&1; then echo '__NO_DOCKER__'; else docker ps -a --format '{{json .}}' 2>&1; fi";
    let (code, raw) = run_exec_capture(handle, cmd).await?;
    if raw.contains("__NO_DOCKER__") {
        return Err("Docker n'est pas installé sur ce serveur.".to_string());
    }
    if code != 0 && !raw.trim_start().starts_with('{') {
        return Err(format!("Impossible de lister Docker : {}", raw.trim()));
    }
    Ok(parse_docker_ps_json_lines(&raw))
}

pub async fn control_docker_container(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    target: &str,
    action: &str,
) -> Result<String, String> {
    let safe_target = validate_docker_target(target)?;
    let safe_action = match action {
        "start" | "stop" | "restart" => action,
        _ => return Err("Action Docker non autorisée.".to_string()),
    };
    let cmd = format!("docker {safe_action} {} 2>&1", shell_quote(&safe_target));
    let (code, output) = run_exec_capture(handle, &cmd).await?;
    if code != 0 {
        return Err(if output.trim().is_empty() {
            format!("Échec de docker {safe_action} {safe_target} (code {code}).")
        } else {
            output.trim().to_string()
        });
    }
    Ok(output)
}

// ── Live Log Streaming ───────────────────────────────────────────────

pub fn build_log_stream_command(
    source_kind: SshLogSourceKind,
    target: &str,
    tail_lines: u32,
) -> Result<String, String> {
    let lines = tail_lines.clamp(10, 1000);
    match source_kind {
        SshLogSourceKind::File => {
            let safe_path = validate_remote_path(target)?;
            Ok(format!(
                "tail -n {lines} -f {} 2>&1",
                quote_path_arg(&safe_path)
            ))
        }
        SshLogSourceKind::Systemd => {
            let safe_unit = validate_systemd_unit(target)?;
            Ok(format!(
                "journalctl -u {} -n {lines} -f --no-pager 2>&1",
                shell_quote(&safe_unit)
            ))
        }
        SshLogSourceKind::Docker => {
            let safe_target = validate_docker_target(target)?;
            Ok(format!(
                "docker logs --tail {lines} -f {} 2>&1",
                shell_quote(&safe_target)
            ))
        }
    }
}

#[derive(Default)]
pub struct SshLogStreamManager {
    tokens: Arc<Mutex<HashMap<String, (String, CancellationToken)>>>,
    on_chunk: Mutex<Option<LogChunkCallback>>,
    on_closed: Mutex<Option<LogClosedCallback>>,
}

impl SshLogStreamManager {
    pub fn set_callbacks(
        &self,
        on_chunk: Option<LogChunkCallback>,
        on_closed: Option<LogClosedCallback>,
    ) {
        *self.on_chunk.lock().unwrap_or_else(|e| e.into_inner()) = on_chunk;
        *self.on_closed.lock().unwrap_or_else(|e| e.into_inner()) = on_closed;
    }

    pub async fn start_stream(
        &self,
        host_id: &str,
        handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
        source_kind: SshLogSourceKind,
        target: &str,
        tail_lines: u32,
    ) -> Result<String, String> {
        let cmd = build_log_stream_command(source_kind, target, tail_lines)?;
        // Runs through POSIX /bin/sh (never the login shell): see `spawn_posix_script`.
        let mut channel = spawn_posix_script(handle, &cmd).await?;

        let stream_id = Uuid::new_v4().to_string();
        let token = CancellationToken::new();
        self.tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(stream_id.clone(), (host_id.to_string(), token.clone()));

        let tokens_ref = Arc::clone(&self.tokens);
        let on_chunk = self
            .on_chunk
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let on_closed = self
            .on_closed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        let sid = stream_id.clone();
        let hid = host_id.to_string();

        tokio::spawn(async move {
            let mut reason = None;
            loop {
                tokio::select! {
                    _ = token.cancelled() => {
                        let _ = channel.close().await;
                        reason = Some("Arrêté".to_string());
                        break;
                    }
                    msg = channel.wait() => {
                        match msg {
                            Some(ChannelMsg::Data { ref data })
                            | Some(ChannelMsg::ExtendedData { ref data, .. }) => {
                                let text = String::from_utf8_lossy(data).into_owned();
                                if let Some(ref cb) = on_chunk {
                                    cb(SshLogChunkEvent {
                                        stream_id: sid.clone(),
                                        host_id: hid.clone(),
                                        data: text,
                                    });
                                }
                            }
                            Some(ChannelMsg::Close) | Some(ChannelMsg::Eof) | None => break,
                            _ => {}
                        }
                    }
                }
            }
            tokens_ref
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&sid);
            if let Some(ref cb) = on_closed {
                cb(SshLogClosedEvent {
                    stream_id: sid,
                    host_id: hid,
                    reason,
                });
            }
        });

        Ok(stream_id)
    }

    pub fn stop_stream(&self, stream_id: &str) -> bool {
        if let Some((_, tok)) = self
            .tokens
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(stream_id)
        {
            tok.cancel();
            return true;
        }
        false
    }

    pub fn stop_host_streams(&self, host_id: &str) {
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        let ids: Vec<String> = map
            .iter()
            .filter(|(_, (h, _))| h == host_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            if let Some((_, tok)) = map.remove(&id) {
                tok.cancel();
            }
        }
    }

    pub fn stop_all(&self) {
        let mut map = self.tokens.lock().unwrap_or_else(|e| e.into_inner());
        for (_, (_, tok)) in map.drain() {
            tok.cancel();
        }
    }
}

// ── Phase 5: Disk Usage Analyzer, Security Audit & Snippets ──────────

pub fn parse_disk_usage_output(raw: &str, base_path: &str) -> DiskUsageReport {
    let norm_base = base_path.trim_end_matches('/');
    let compare_base = if norm_base.is_empty() { "/" } else { norm_base };
    let mut parsed: Vec<(String, u64)> = Vec::new();
    let mut root_total: Option<u64> = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Some((kb_str, path_str)) = trimmed.split_once('\t') else {
            continue;
        };
        let Ok(kb) = kb_str.trim().parse::<u64>() else {
            continue;
        };
        let bytes = kb * 1024;
        let path_clean = path_str.trim().trim_end_matches('/');
        let path_key = if path_clean.is_empty() {
            "/"
        } else {
            path_clean
        };
        if path_key == compare_base {
            root_total = Some(bytes);
        } else {
            parsed.push((path_key.to_string(), bytes));
        }
    }

    parsed.sort_by_key(|a| std::cmp::Reverse(a.1));
    parsed.truncate(40);
    let sum_children: u64 = parsed.iter().map(|(_, b)| *b).sum();
    let total_bytes = root_total.unwrap_or(sum_children).max(sum_children).max(1);

    let entries = parsed
        .into_iter()
        .map(|(path, size_bytes)| {
            let name = path.rsplit('/').next().unwrap_or(&path).to_string();
            let percent = ((size_bytes as f64 / total_bytes as f64) * 100.0).min(100.0);
            DiskUsageEntry {
                path,
                name,
                size_bytes,
                percent,
            }
        })
        .collect();

    DiskUsageReport {
        base_path: compare_base.to_string(),
        total_bytes: if sum_children == 0 && root_total.is_none() {
            0
        } else {
            total_bytes
        },
        entries,
    }
}

pub async fn analyze_disk_usage(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    raw_base_path: &str,
) -> Result<DiskUsageReport, String> {
    let base_path = validate_remote_path(raw_base_path)?;
    let q_base = quote_path_arg(&base_path);
    let cmd =
        format!("du -x -k --max-depth=1 {q_base} 2>/dev/null || du -k -d 1 {q_base} 2>/dev/null");
    let (_code, raw) = run_exec_capture(handle, &cmd).await?;
    Ok(parse_disk_usage_output(&raw, &base_path))
}

pub const SECURITY_AUDIT_COMMAND: &str = r#"
echo "===PORTS==="
if command -v ss >/dev/null 2>&1; then
  ss -tulpnH 2>/dev/null || ss -tulpn 2>/dev/null || true
elif command -v netstat >/dev/null 2>&1; then
  netstat -tuln 2>/dev/null || true
fi
echo "===SSHFAIL==="
if command -v journalctl >/dev/null 2>&1; then
  journalctl -u ssh -u sshd -n 120 --no-pager 2>/dev/null | grep -iE 'failed|invalid user' | tail -n 12 || true
elif [ -r /var/log/auth.log ]; then
  grep -iE 'failed|invalid user' /var/log/auth.log 2>/dev/null | tail -n 12 || true
fi
echo "===UPDATES==="
if command -v apt >/dev/null 2>&1; then
  echo "pkg=apt"
  apt list --upgradable 2>/dev/null | tail -n +2 | wc -l | tr -d ' '
elif command -v dnf >/dev/null 2>&1; then
  echo "pkg=dnf"
  dnf check-update -q 2>/dev/null | grep -cE '^[[:alnum:]]' || true
elif command -v apk >/dev/null 2>&1; then
  echo "pkg=apk"
  apk version -l '<' 2>/dev/null | wc -l | tr -d ' '
fi
"#;

pub fn parse_security_audit_output(raw: &str) -> RemoteSecurityAudit {
    let mut section = "";
    let mut listening_ports = Vec::new();
    let mut recent_ssh_failures = Vec::new();
    let mut package_manager = None;
    let mut pending_updates_count = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if let Some(tag) = trimmed
            .strip_prefix("===")
            .and_then(|s| s.strip_suffix("==="))
        {
            section = tag;
            continue;
        }
        if trimmed.is_empty() {
            continue;
        }
        match section {
            "PORTS" => {
                if trimmed.starts_with("Netid") || trimmed.starts_with("Proto") {
                    continue;
                }
                let parts: Vec<&str> = trimmed.split_whitespace().collect();
                if parts.len() >= 5 {
                    let proto = parts[0].to_string();
                    let local_addr = parts[4].to_string();
                    let process = parts.get(6).map(|s| (*s).to_string()).unwrap_or_default();
                    listening_ports.push(ListeningPortInfo {
                        proto,
                        local_addr,
                        process,
                    });
                }
            }
            "SSHFAIL" => {
                recent_ssh_failures.push(trimmed.chars().take(220).collect());
            }
            "UPDATES" => {
                if let Some(pm) = trimmed.strip_prefix("pkg=") {
                    package_manager = Some(pm.to_string());
                } else if let Ok(count) = trimmed.parse::<u32>() {
                    pending_updates_count = Some(count);
                }
            }
            _ => {}
        }
    }

    RemoteSecurityAudit {
        listening_ports,
        recent_ssh_failures,
        pending_updates_count,
        package_manager,
        collected_at: chrono::Utc::now().timestamp(),
    }
}

pub async fn fetch_security_audit(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
) -> Result<RemoteSecurityAudit, String> {
    let (_code, raw) = run_exec_capture(handle, SECURITY_AUDIT_COMMAND).await?;
    Ok(parse_security_audit_output(&raw))
}

pub async fn run_snippet(
    handle: &Arc<AsyncMutex<Handle<NookiSshHandler>>>,
    command: &str,
) -> Result<SshSnippetResult, String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("La commande du snippet est vide.".to_string());
    }
    let started = std::time::Instant::now();
    let (exit_code, output) = run_login_shell_capture(handle, trimmed).await?;
    Ok(SshSnippetResult {
        exit_code,
        output,
        duration_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_systemd_units_and_docker_targets() {
        assert!(validate_systemd_unit("nginx.service").is_ok());
        assert!(validate_systemd_unit("postgresql@16-main.service").is_ok());
        assert!(validate_systemd_unit("nginx; rm -rf /").is_err());
        assert!(validate_docker_target("nooki-postgres_1").is_ok());
        assert!(validate_docker_target("api$(whoami)").is_err());
    }

    #[test]
    fn parses_search_outputs_cleanly() {
        let files = parse_search_output(
            "/etc/nginx/nginx.conf\n/etc/hosts\n",
            RemoteSearchMode::Filename,
        );
        assert_eq!(files.len(), 2);
        assert_eq!(files[0].path, "/etc/nginx/nginx.conf");

        let content = parse_search_output(
            "/etc/nginx/nginx.conf:12:listen 443 ssl;\n",
            RemoteSearchMode::Content,
        );
        assert_eq!(content.len(), 1);
        assert_eq!(content[0].line_number, Some(12));
        assert_eq!(content[0].snippet.as_deref(), Some("listen 443 ssl;"));
    }

    #[test]
    fn parses_metrics_systemd_and_docker_outputs() {
        let sample = r#"
===HOST===
Linux prod-01 6.8.0-generic x86_64
===UPTIME===
86400.50 172000.00
===LOAD===
0.42 0.31 0.18 1/245 999
===NPROC===
4
===MEM===
MemTotal:       8000000 kB
MemAvailable:   6000000 kB
SwapTotal:      2000000 kB
SwapFree:       1500000 kB
===DF===
Filesystem 1024-blocks Used Available Capacity Mounted on
/dev/sda1 100000000 40000000 60000000 40% /
tmpfs 4000000 100 3999900 1% /dev/shm
===CAPS===
systemctl=1
docker=1
rg=0
"#;
        let m = parse_metrics_output(sample);
        assert_eq!(m.hostname, "prod-01");
        assert_eq!(m.cpu_cores, 4);
        assert_eq!(m.uptime_secs, Some(86400));
        assert_eq!(m.mem_used_bytes, 2_000_000 * 1024);
        assert_eq!(m.swap_used_bytes, 500_000 * 1024);
        assert_eq!(m.disks.len(), 1);
        assert!(m.has_systemctl);
        assert!(m.has_docker);
        assert!(!m.has_rg);

        let units = parse_systemd_units(
            "nginx.service loaded active running A high performance web server\n",
        );
        assert_eq!(units.len(), 1);
        assert_eq!(units[0].unit, "nginx.service");
        assert_eq!(units[0].sub_state, "running");

        let containers = parse_docker_ps_json_lines(
            r#"{"ID":"abc123","Names":"web","Image":"nginx:alpine","State":"running","Status":"Up 2 days","Ports":"0.0.0.0:80->80/tcp"}"#,
        );
        assert_eq!(containers.len(), 1);
        assert_eq!(containers[0].name, "web");
        assert_eq!(containers[0].state, "running");
    }

    #[test]
    fn builds_safe_log_stream_commands() {
        assert_eq!(
            build_log_stream_command(SshLogSourceKind::File, "/var/log/app log.txt", 100).unwrap(),
            "tail -n 100 -f '/var/log/app log.txt' 2>&1"
        );
        assert!(build_log_stream_command(SshLogSourceKind::Systemd, "bad;unit", 50).is_err());
        assert!(build_log_stream_command(SshLogSourceKind::Docker, "bad|name", 50).is_err());
    }

    #[test]
    fn parses_disk_usage_and_security_audit_outputs() {
        let du_sample = "100\t/var/log\n900\t/var/www\n1000\t/var\n";
        let report = parse_disk_usage_output(du_sample, "/var");
        assert_eq!(report.total_bytes, 1000 * 1024);
        assert_eq!(report.entries.len(), 2);
        assert_eq!(report.entries[0].name, "www");
        assert!((report.entries[0].percent - 90.0).abs() < 0.01);

        let audit_sample = r#"
===PORTS===
tcp LISTEN 0 511 0.0.0.0:443 0.0.0.0:* users:(("nginx",pid=123,fd=6))
===SSHFAIL===
Failed password for invalid user admin from 203.0.113.10 port 54321 ssh2
===UPDATES===
pkg=apt
7
"#;
        let audit = parse_security_audit_output(audit_sample);
        assert_eq!(audit.listening_ports.len(), 1);
        assert_eq!(audit.listening_ports[0].local_addr, "0.0.0.0:443");
        assert_eq!(audit.recent_ssh_failures.len(), 1);
        assert_eq!(audit.package_manager.as_deref(), Some("apt"));
        assert_eq!(audit.pending_updates_count, Some(7));
    }
}
