use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, MutexGuard};

use crate::fsutil::write_atomic;
use crate::models::{AppConfig, GitNookConfig, RepoEntry};

static CONFIG_LOCK: Mutex<()> = Mutex::new(());

pub fn config_guard() -> Result<MutexGuard<'static, ()>, String> {
    CONFIG_LOCK
        .lock()
        .map_err(|_| "Verrou de configuration corrompu".to_string())
}

pub fn config_file_path() -> Result<PathBuf, String> {
    let base =
        dirs::config_dir().ok_or_else(|| "Répertoire de configuration introuvable".to_string())?;
    let dir = base.join("docnook");
    if !dir.exists() {
        fs::create_dir_all(&dir)
            .map_err(|e| format!("Impossible de créer le dossier config: {e}"))?;
    }
    Ok(dir.join("config.json"))
}

/// Seamless Nook Suite integration: if DocNook's own GitNook server credentials are empty,
/// reuse the server URL & HTTP token already configured in GitNook Desktop (`~/.config/gitnook-desktop/config.json`).
fn read_gitnook_desktop_server_config() -> Option<GitNookConfig> {
    let home = dirs::home_dir()?;
    let path = home
        .join(".config")
        .join("gitnook-desktop")
        .join("config.json");
    if !path.is_file() {
        return None;
    }
    let raw = fs::read_to_string(&path).ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let gn = val.get("gitnook")?;
    let url = gn.get("url")?.as_str()?.trim().to_string();
    let token = gn.get("token")?.as_str()?.trim().to_string();
    if url.is_empty() || token.is_empty() {
        return None;
    }
    let username = gn
        .get("username")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let ssh_host = gn
        .get("ssh_host")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let ssh_port = gn.get("ssh_port").and_then(|v| v.as_u64()).unwrap_or(2222) as u16;
    Some(GitNookConfig {
        url,
        token,
        username,
        ssh_host,
        ssh_port,
    })
}

pub fn load_config() -> Result<AppConfig, String> {
    let path = config_file_path()?;
    let mut cfg = if !path.exists() {
        AppConfig::default()
    } else {
        let raw =
            fs::read_to_string(&path).map_err(|e| format!("Impossible de lire la config: {e}"))?;
        serde_json::from_str::<AppConfig>(&raw).map_err(|e| format!("Config invalide: {e}"))?
    };

    if cfg.gitnook.url.trim().is_empty() || cfg.gitnook.token.trim().is_empty() {
        if let Some(shared) = read_gitnook_desktop_server_config() {
            cfg.gitnook = shared;
        }
    }

    Ok(cfg)
}

/// The caller must hold `config_guard` for read-modify-write transactions.
pub fn save_config(cfg: &AppConfig) -> Result<(), String> {
    let path = config_file_path()?;
    let json = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Sérialisation config impossible: {e}"))?;
    write_atomic(&path, json.as_bytes(), Some(0o600))
        .map_err(|e| format!("Impossible d'écrire la config: {e}"))
}

pub fn find_repo_by_id<'a>(cfg: &'a AppConfig, repo_id: &str) -> Result<&'a RepoEntry, String> {
    cfg.repos
        .iter()
        .find(|r| r.id == repo_id)
        .ok_or_else(|| format!("Dépôt introuvable dans la bibliothèque: {repo_id}"))
}
