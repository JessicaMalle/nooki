use std::sync::Arc;

use nooki_core::config::{config_guard, load_nooki_config, save_nooki_config};
use nooki_core::models::{SshConfig, SshHostProfile, SshSnippet, SshTunnelPreset};
use nooki_ssh::{
    discover_local_ssh_keys, parse_ssh_config_default, validate_host_profile, validate_tunnel_spec,
    DiscoveredSshHost, DiskUsageReport, DockerContainerInfo, LocalSshKeyInfo, RemoteDirEntry,
    RemoteFilePreview, RemoteFileStat, RemoteGitStatus, RemoteSearchHit, RemoteSearchMode,
    RemoteSecurityAudit, RemoteSystemMetrics, SshActiveTunnel, SshConnectionInfo, SshLogSourceKind,
    SshManager, SshPtyAttachPayload, SshPtySessionInfo, SshSnippetResult, SystemdUnitInfo,
    TransferItem,
};
use tauri::{AppHandle, State};
use uuid::Uuid;

use crate::windows::broadcast_sync;

fn ensure_ssh_enabled() -> Result<nooki_core::models::NookiConfig, String> {
    let cfg = load_nooki_config()?;
    if !cfg.modules.ssh {
        return Err(
            "Le module Serveurs & SSH est désactivé. Active-le dans Paramètres → Modules."
                .to_string(),
        );
    }
    Ok(cfg)
}

fn find_host_profile(
    cfg: &nooki_core::models::NookiConfig,
    host_id: &str,
) -> Result<SshHostProfile, String> {
    cfg.ssh
        .hosts
        .iter()
        .find(|h| h.id == host_id)
        .cloned()
        .ok_or_else(|| format!("Serveur SSH introuvable : {host_id}"))
}

// ── Host Profiles & Discovery ────────────────────────────────────────

#[tauri::command]
pub fn ssh_list_hosts() -> Result<Vec<SshHostProfile>, String> {
    let cfg = ensure_ssh_enabled()?;
    Ok(cfg.ssh.hosts)
}

#[tauri::command]
pub fn ssh_discover_ssh_config() -> Result<Vec<DiscoveredSshHost>, String> {
    ensure_ssh_enabled()?;
    Ok(parse_ssh_config_default())
}

#[tauri::command]
pub fn ssh_list_local_keys() -> Result<Vec<LocalSshKeyInfo>, String> {
    ensure_ssh_enabled()?;
    Ok(discover_local_ssh_keys())
}

#[tauri::command]
pub fn ssh_save_host(
    app: AppHandle,
    manager: State<'_, Arc<SshManager>>,
    mut profile: SshHostProfile,
) -> Result<SshHostProfile, String> {
    validate_host_profile(&profile)?;
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if !cfg.modules.ssh {
        return Err("Le module Serveurs & SSH est désactivé.".to_string());
    }
    if profile.name.trim().is_empty() {
        profile.name = profile.host.trim().to_owned();
    }
    if profile.id.trim().is_empty() {
        profile.id = Uuid::new_v4().to_string();
        cfg.ssh.hosts.push(profile.clone());
    } else {
        let old = find_host_profile(&cfg, &profile.id)?;
        if nooki_ssh::secrets::identity(&old) != nooki_ssh::secrets::identity(&profile) {
            if manager.busy(&old.id) {
                return Err("Déconnecte le serveur avant de changer son identité.".into());
            }
            if cfg.ssh.project_links.values().any(|x| x.host_id == old.id)
                || cfg.ssh.saved_tunnels.iter().any(|x| x.host_id == old.id)
                || cfg
                    .ssh
                    .snippets
                    .iter()
                    .any(|x| x.host_id.as_deref() == Some(&old.id))
            {
                return Err("Ce profil a des projets, tunnels ou commandes associés. Crée un nouveau profil pour cette destination.".into());
            }
            manager.delete_host_secret(&old, "password")?;
            manager.delete_host_secret(&old, "passphrase")?;
            profile.id = Uuid::new_v4().to_string();
            profile.pinned_paths.clear();
            profile.last_connected_at = None;
        }
        let existing = cfg
            .ssh
            .hosts
            .iter_mut()
            .find(|h| h.id == old.id)
            .ok_or("Profil introuvable")?;
        *existing = profile.clone();
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(profile)
}

#[tauri::command]
pub async fn ssh_delete_host(
    app: AppHandle,
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<(), String> {
    manager.disconnect(&host_id).await;

    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if manager.busy(&host_id) {
        return Err("Nouvelle connexion en cours.".into());
    }
    let profile = find_host_profile(&cfg, &host_id)?;
    manager.delete_host_secret(&profile, "password")?;
    manager.delete_host_secret(&profile, "passphrase")?;
    cfg.ssh.hosts.retain(|h| h.id != host_id);
    cfg.ssh
        .project_links
        .retain(|_, link| link.host_id != host_id);
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(())
}

#[tauri::command]
pub fn ssh_update_prefs(app: AppHandle, prefs: SshConfig) -> Result<SshConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.ssh.default_view = prefs.default_view;
    cfg.ssh.show_hidden_files = prefs.show_hidden_files;
    cfg.ssh.sync_terminal_cwd = prefs.sync_terminal_cwd;
    cfg.ssh.confirm_delete = prefs.confirm_delete;
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg.ssh)
}

#[tauri::command]
pub fn ssh_toggle_pinned_path(
    app: AppHandle,
    host_id: String,
    remote_path: String,
) -> Result<Vec<String>, String> {
    let clean = nooki_ssh::validate_remote_path(&remote_path)?;
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let host = cfg
        .ssh
        .hosts
        .iter_mut()
        .find(|h| h.id == host_id)
        .ok_or_else(|| "Serveur SSH introuvable.".to_string())?;
    if let Some(pos) = host.pinned_paths.iter().position(|p| p == &clean) {
        host.pinned_paths.remove(pos);
    } else {
        host.pinned_paths.push(clean);
    }
    let updated = host.pinned_paths.clone();
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(updated)
}

// ── Secrets (OS Keyring only — never written to config.json) ─────────

#[tauri::command]
pub fn ssh_set_host_secret(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    kind: String,
    value: String,
) -> Result<(), String> {
    let _guard = config_guard()?;
    manager.set_host_secret(
        &find_host_profile(&ensure_ssh_enabled()?, &host_id)?,
        &kind,
        &value,
    )
}

#[tauri::command]
pub fn ssh_delete_host_secret(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    kind: String,
) -> Result<(), String> {
    manager.delete_host_secret(&find_host_profile(&ensure_ssh_enabled()?, &host_id)?, &kind)
}

#[tauri::command]
pub fn ssh_has_host_secret(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    kind: String,
) -> Result<bool, String> {
    manager.has_host_secret(&find_host_profile(&ensure_ssh_enabled()?, &host_id)?, &kind)
}

// ── Connection Lifecycle & Challenges ────────────────────────────────

#[tauri::command]
pub async fn ssh_connect(
    app: AppHandle,
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<SshConnectionInfo, String> {
    let cfg = ensure_ssh_enabled()?;
    let profile = find_host_profile(&cfg, &host_id)?;
    let info = manager
        .connect(&profile, || {
            let current = find_host_profile(&ensure_ssh_enabled()?, &host_id)?;
            if nooki_ssh::secrets::identity(&current) != nooki_ssh::secrets::identity(&profile) {
                return Err("Profil SSH modifié.".into());
            }
            Ok(())
        })
        .await?;

    if let Ok(_guard) = config_guard() {
        if let Ok(mut fresh) = load_nooki_config() {
            if let Some(h) = fresh.ssh.hosts.iter_mut().find(|h| h.id == host_id) {
                h.last_connected_at = Some(chrono::Utc::now().timestamp());
                let _ = save_nooki_config(&fresh);
                broadcast_sync(&app, "nooki:config-updated", &fresh);
            }
        }
    }
    Ok(info)
}

#[tauri::command]
pub async fn ssh_disconnect(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<(), String> {
    manager.disconnect(&host_id).await;
    Ok(())
}

#[tauri::command]
pub fn ssh_list_connections(manager: State<'_, Arc<SshManager>>) -> Vec<SshConnectionInfo> {
    manager.list_connections()
}

#[tauri::command]
pub fn ssh_resolve_host_key_challenge(
    manager: State<'_, Arc<SshManager>>,
    challenge_id: String,
    approved: bool,
) -> bool {
    manager.resolve_host_key_challenge(&challenge_id, approved)
}

#[tauri::command]
pub fn ssh_submit_auth_prompt(
    manager: State<'_, Arc<SshManager>>,
    prompt_id: String,
    secret: Option<String>,
) -> bool {
    manager.submit_auth_prompt(&prompt_id, secret)
}

// ── SFTP Operations ──────────────────────────────────────────────────

#[derive(serde::Serialize)]
pub struct SshListDirResponse {
    pub path: String,
    pub entries: Vec<RemoteDirEntry>,
}

#[tauri::command]
pub async fn ssh_list_dir(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
    show_hidden: bool,
) -> Result<SshListDirResponse, String> {
    ensure_ssh_enabled()?;
    let (canonical, entries) = manager.list_dir(&host_id, &path, show_hidden).await?;
    Ok(SshListDirResponse {
        path: canonical,
        entries,
    })
}

#[tauri::command]
pub async fn ssh_stat(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
) -> Result<RemoteFileStat, String> {
    ensure_ssh_enabled()?;
    manager.stat(&host_id, &path).await
}

#[tauri::command]
pub async fn ssh_read_preview(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
    max_bytes: Option<usize>,
) -> Result<RemoteFilePreview, String> {
    ensure_ssh_enabled()?;
    manager.read_preview(&host_id, &path, max_bytes).await
}

#[tauri::command]
pub async fn ssh_write_file(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
    content: String,
    expected_modified_at: Option<i64>,
    original: String,
) -> Result<Option<i64>, String> {
    ensure_ssh_enabled()?;
    manager
        .write_file(&host_id, &path, &content, expected_modified_at, &original)
        .await
}

#[tauri::command]
pub async fn ssh_mkdir(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
) -> Result<(), String> {
    ensure_ssh_enabled()?;
    manager.mkdir(&host_id, &path).await
}

#[tauri::command]
pub async fn ssh_create_file(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
) -> Result<(), String> {
    ensure_ssh_enabled()?;
    manager.create_file(&host_id, &path).await
}

#[tauri::command]
pub async fn ssh_rename(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    ensure_ssh_enabled()?;
    manager.rename(&host_id, &old_path, &new_path).await
}

#[tauri::command]
pub async fn ssh_delete(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
    recursive: bool,
) -> Result<(), String> {
    ensure_ssh_enabled()?;
    manager.delete(&host_id, &path, recursive).await
}

#[tauri::command]
pub async fn ssh_chmod(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
    mode: u32,
) -> Result<(), String> {
    ensure_ssh_enabled()?;
    manager.chmod(&host_id, &path, mode).await
}

// ── Transfer Queue ───────────────────────────────────────────────────

#[tauri::command]
pub async fn ssh_upload_files(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    local_paths: Vec<String>,
    remote_dir: String,
) -> Result<Vec<TransferItem>, String> {
    ensure_ssh_enabled()?;
    let mut queued = Vec::new();
    for lp in local_paths {
        queued.extend(manager.enqueue_upload(&host_id, lp, &remote_dir).await?);
    }
    Ok(queued)
}

#[tauri::command]
pub async fn ssh_download_files(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    remote_paths: Vec<String>,
    local_dir: String,
) -> Result<Vec<TransferItem>, String> {
    ensure_ssh_enabled()?;
    let mut queued = Vec::new();
    for rp in remote_paths {
        queued.extend(manager.enqueue_download(&host_id, rp, &local_dir).await?);
    }
    Ok(queued)
}

#[tauri::command]
pub async fn ssh_resume_transfer(
    manager: State<'_, Arc<SshManager>>,
    transfer_id: String,
) -> Result<TransferItem, String> {
    ensure_ssh_enabled()?;
    manager.resume_transfer(&transfer_id).await
}

// ── Local Dual-Pane Directory Browser & Project Links ────────────────

#[derive(serde::Serialize)]
pub struct LocalDirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_at: Option<i64>,
    pub is_hidden: bool,
}

#[derive(serde::Serialize)]
pub struct LocalListDirResponse {
    pub path: String,
    pub entries: Vec<LocalDirEntry>,
}

#[tauri::command]
pub fn ssh_list_local_dir(
    path: Option<String>,
    show_hidden: bool,
) -> Result<LocalListDirResponse, String> {
    let target = match path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(p) => std::path::PathBuf::from(p),
        None => {
            let def = nooki_core::config::resolve_default_clone_dir("");
            if def.is_empty() {
                return Err("Impossible de localiser le dossier personnel.".to_string());
            }
            std::path::PathBuf::from(def)
        }
    };
    let canonical = target
        .canonicalize()
        .map_err(|e| format!("Dossier local introuvable : {e}"))?;
    let read_dir = std::fs::read_dir(&canonical)
        .map_err(|e| format!("Impossible de lire le dossier local : {e}"))?;

    let mut entries = Vec::new();
    for item in read_dir.flatten() {
        let p = item.path();
        let Some(name) = p.file_name().and_then(|n| n.to_str()).map(String::from) else {
            continue;
        };
        let is_hidden = name.starts_with('.');
        if !show_hidden && is_hidden {
            continue;
        }
        let Ok(meta) = item.metadata() else {
            continue;
        };
        let modified_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64);
        entries.push(LocalDirEntry {
            name,
            path: p.to_string_lossy().to_string(),
            is_dir: meta.is_dir(),
            size: meta.len(),
            modified_at,
            is_hidden,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    Ok(LocalListDirResponse {
        path: canonical.to_string_lossy().to_string(),
        entries,
    })
}

#[tauri::command]
pub fn ssh_set_project_link(
    app: AppHandle,
    project_id: String,
    host_id: Option<String>,
    remote_path: Option<String>,
) -> Result<nooki_core::models::NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    match host_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(hid) => {
            if !cfg.ssh.hosts.iter().any(|h| h.id == hid) {
                return Err("Serveur SSH introuvable.".to_string());
            }
            let clean_path = remote_path
                .as_deref()
                .map(nooki_ssh::validate_remote_path)
                .transpose()?
                .filter(|s| !s.is_empty());
            cfg.ssh.project_links.insert(
                project_id,
                nooki_core::models::SshProjectLink {
                    host_id: hid.to_string(),
                    remote_path: clean_path,
                },
            );
        }
        None => {
            cfg.ssh.project_links.remove(&project_id);
        }
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn ssh_list_transfers(manager: State<'_, Arc<SshManager>>) -> Vec<TransferItem> {
    manager.list_transfers()
}

#[tauri::command]
pub fn ssh_cancel_transfer(manager: State<'_, Arc<SshManager>>, transfer_id: String) -> bool {
    manager.cancel_transfer(&transfer_id)
}

#[tauri::command]
pub fn ssh_clear_finished_transfers(manager: State<'_, Arc<SshManager>>) -> usize {
    manager.clear_finished_transfers()
}

// ── Remote SSH PTY Terminal ──────────────────────────────────────────

#[tauri::command]
pub fn ssh_terminal_list_sessions(
    manager: State<'_, Arc<SshManager>>,
    host_id: Option<String>,
) -> Vec<SshPtySessionInfo> {
    manager.list_pty_sessions(host_id.as_deref())
}

#[tauri::command]
pub async fn ssh_terminal_create_session(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    initial_cwd: Option<String>,
    title: Option<String>,
    cols: Option<u16>,
    rows: Option<u16>,
) -> Result<SshPtySessionInfo, String> {
    ensure_ssh_enabled()?;
    manager
        .create_pty_session(
            &host_id,
            initial_cwd.as_deref(),
            title.as_deref(),
            cols.unwrap_or(100),
            rows.unwrap_or(20),
        )
        .await
}

#[tauri::command]
pub fn ssh_terminal_attach_session(
    manager: State<'_, Arc<SshManager>>,
    session_id: String,
) -> Result<SshPtyAttachPayload, String> {
    manager.attach_pty_session(&session_id)
}

#[tauri::command]
pub fn ssh_terminal_write(
    manager: State<'_, Arc<SshManager>>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    manager.write_pty(&session_id, &data)
}

#[tauri::command]
pub fn ssh_terminal_resize(
    manager: State<'_, Arc<SshManager>>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    manager.resize_pty(&session_id, cols, rows)
}

#[tauri::command]
pub fn ssh_terminal_cd(
    manager: State<'_, Arc<SshManager>>,
    session_id: String,
    remote_dir: String,
) -> Result<(), String> {
    manager.cd_pty(&session_id, &remote_dir)
}

#[tauri::command]
pub fn ssh_terminal_clear_scrollback(
    manager: State<'_, Arc<SshManager>>,
    session_id: String,
) -> Result<(), String> {
    manager.clear_pty_scrollback(&session_id)
}

#[tauri::command]
pub fn ssh_terminal_close_session(
    manager: State<'_, Arc<SshManager>>,
    session_id: String,
) -> Result<(), String> {
    manager.close_pty_session(&session_id)
}

// ── Phase 3: Remote Search, Metrics, Systemd, Docker & Live Logs ─────

#[tauri::command]
pub async fn ssh_search_remote(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    base_path: String,
    query: String,
    mode: RemoteSearchMode,
) -> Result<Vec<RemoteSearchHit>, String> {
    ensure_ssh_enabled()?;
    manager
        .search_remote(&host_id, &base_path, &query, mode)
        .await
}

#[tauri::command]
pub async fn ssh_fetch_metrics(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<RemoteSystemMetrics, String> {
    ensure_ssh_enabled()?;
    manager.fetch_metrics(&host_id).await
}

#[tauri::command]
pub async fn ssh_list_systemd_units(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<Vec<SystemdUnitInfo>, String> {
    ensure_ssh_enabled()?;
    manager.list_systemd_units(&host_id).await
}

#[tauri::command]
pub async fn ssh_control_systemd_unit(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    unit: String,
    action: String,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager.control_systemd_unit(&host_id, &unit, &action).await
}

#[tauri::command]
pub async fn ssh_list_docker_containers(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<Vec<DockerContainerInfo>, String> {
    ensure_ssh_enabled()?;
    manager.list_docker_containers(&host_id).await
}

#[tauri::command]
pub async fn ssh_control_docker_container(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    target: String,
    action: String,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .control_docker_container(&host_id, &target, &action)
        .await
}

#[tauri::command]
pub async fn ssh_start_log_stream(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    source_kind: SshLogSourceKind,
    target: String,
    tail_lines: Option<u32>,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .start_log_stream(&host_id, source_kind, &target, tail_lines.unwrap_or(100))
        .await
}

#[tauri::command]
pub fn ssh_stop_log_stream(manager: State<'_, Arc<SshManager>>, stream_id: String) -> bool {
    manager.stop_log_stream(&stream_id)
}

// ── Phase 5: Tunnels, Snippets, Disk Usage & Security Audit ──────────

#[tauri::command]
pub fn ssh_list_active_tunnels(
    manager: State<'_, Arc<SshManager>>,
    host_id: Option<String>,
) -> Vec<SshActiveTunnel> {
    manager.list_active_tunnels(host_id.as_deref())
}

#[tauri::command]
pub async fn ssh_start_tunnel(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    name: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
) -> Result<SshActiveTunnel, String> {
    ensure_ssh_enabled()?;
    manager
        .start_tunnel(&host_id, &name, local_port, &remote_host, remote_port)
        .await
}

#[tauri::command]
pub fn ssh_stop_tunnel(manager: State<'_, Arc<SshManager>>, tunnel_id: String) -> bool {
    manager.stop_tunnel(&tunnel_id)
}

#[tauri::command]
pub fn ssh_save_tunnel_preset(
    app: AppHandle,
    mut preset: SshTunnelPreset,
) -> Result<SshTunnelPreset, String> {
    let clean_remote =
        validate_tunnel_spec(preset.local_port, &preset.remote_host, preset.remote_port)?;
    preset.remote_host = clean_remote;
    preset.name = preset.name.trim().to_string();
    if preset.name.is_empty() {
        preset.name = format!(
            "{} → {}:{}",
            preset.local_port, preset.remote_host, preset.remote_port
        );
    }
    if preset.id.trim().is_empty() {
        preset.id = Uuid::new_v4().to_string();
    }
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(existing) = cfg.ssh.saved_tunnels.iter_mut().find(|t| t.id == preset.id) {
        *existing = preset.clone();
    } else {
        cfg.ssh.saved_tunnels.push(preset.clone());
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(preset)
}

#[tauri::command]
pub fn ssh_delete_tunnel_preset(app: AppHandle, preset_id: String) -> Result<(), String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.ssh.saved_tunnels.retain(|t| t.id != preset_id);
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(())
}

#[tauri::command]
pub fn ssh_save_snippet(app: AppHandle, mut snippet: SshSnippet) -> Result<SshSnippet, String> {
    snippet.name = snippet.name.trim().to_string();
    snippet.command = snippet.command.trim().to_string();
    if snippet.name.is_empty() || snippet.command.is_empty() {
        return Err("Le nom et la commande du snippet sont obligatoires.".to_string());
    }
    if snippet.id.trim().is_empty() {
        snippet.id = Uuid::new_v4().to_string();
    }
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    if let Some(existing) = cfg.ssh.snippets.iter_mut().find(|s| s.id == snippet.id) {
        *existing = snippet.clone();
    } else {
        cfg.ssh.snippets.push(snippet.clone());
    }
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(snippet)
}

#[tauri::command]
pub fn ssh_delete_snippet(app: AppHandle, snippet_id: String) -> Result<(), String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.ssh.snippets.retain(|s| s.id != snippet_id);
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(())
}

#[tauri::command]
pub async fn ssh_run_snippet(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    command: String,
) -> Result<SshSnippetResult, String> {
    ensure_ssh_enabled()?;
    manager.run_snippet(&host_id, &command).await
}

#[tauri::command]
pub async fn ssh_analyze_disk_usage(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    base_path: String,
) -> Result<DiskUsageReport, String> {
    ensure_ssh_enabled()?;
    manager.analyze_disk_usage(&host_id, &base_path).await
}

#[tauri::command]
pub async fn ssh_fetch_security_audit(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
) -> Result<RemoteSecurityAudit, String> {
    ensure_ssh_enabled()?;
    manager.fetch_security_audit(&host_id).await
}

// ── Phase 6: Simplified Remote Git Management ────────────────────────

#[tauri::command]
pub async fn ssh_git_discover_repos(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    search_root: String,
) -> Result<Vec<String>, String> {
    ensure_ssh_enabled()?;
    manager.git_discover_repos(&host_id, &search_root).await
}

#[tauri::command]
pub async fn ssh_git_status(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    path: String,
) -> Result<RemoteGitStatus, String> {
    ensure_ssh_enabled()?;
    manager.git_status(&host_id, &path).await
}

#[tauri::command]
pub async fn ssh_git_diff(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
    file_path: Option<String>,
    staged: Option<bool>,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .git_diff(
            &host_id,
            &repo_path,
            file_path.as_deref(),
            staged.unwrap_or(false),
        )
        .await
}

#[tauri::command]
pub async fn ssh_git_fetch(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager.git_fetch(&host_id, &repo_path).await
}

#[tauri::command]
pub async fn ssh_git_pull(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager.git_pull(&host_id, &repo_path).await
}

#[tauri::command]
pub async fn ssh_git_push(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager.git_push(&host_id, &repo_path).await
}

#[tauri::command]
pub async fn ssh_git_checkout(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
    branch: String,
    create_new: bool,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .git_checkout(&host_id, &repo_path, &branch, create_new)
        .await
}

#[tauri::command]
pub async fn ssh_git_stage(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
    file_path: Option<String>,
    unstage: bool,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .git_stage(&host_id, &repo_path, file_path.as_deref(), unstage)
        .await
}

#[tauri::command]
pub async fn ssh_git_commit(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
    message: String,
    stage_all: bool,
    push_after: bool,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .git_commit(&host_id, &repo_path, &message, stage_all, push_after)
        .await
}

#[tauri::command]
pub async fn ssh_git_stash(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
    action: String,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager.git_stash(&host_id, &repo_path, &action).await
}

#[tauri::command]
pub async fn ssh_git_discard_file(
    manager: State<'_, Arc<SshManager>>,
    host_id: String,
    repo_path: String,
    file_path: String,
    is_untracked: bool,
) -> Result<String, String> {
    ensure_ssh_enabled()?;
    manager
        .git_discard_file(&host_id, &repo_path, &file_path, is_untracked)
        .await
}
