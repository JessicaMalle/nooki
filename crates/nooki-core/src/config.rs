use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use crate::fsutil::{ensure_private_dir, write_atomic};
use crate::migrate::{migrate_from_legacy_sources, LegacySources};
use crate::models::{NookiConfig, SpaceEntry, SpaceKind, SshConfig, CURRENT_CONFIG_VERSION};

static CONFIG_LOCK: Mutex<()> = Mutex::new(());

fn sanitize_appearance_config(cfg: &mut NookiConfig) {
    cfg.theme = match cfg.theme.trim() {
        "light" => "light",
        "dark" => "dark",
        _ => "system",
    }
    .to_string();

    cfg.app_icon = match cfg.app_icon.trim() {
        "bright" | "twilight" | "leaf" | "glass" | "spookie" | "dynamic" => cfg.app_icon.trim(),
        _ => "dynamic",
    }
    .to_string();

    cfg.theme_preset = match cfg.theme_preset.trim() {
        "nooki" | "sanctuary" | "twilight" | "ocean" | "paper" | "sakura" | "graphite" | "soda"
        | "unicorn" | "matcha" | "sunset" | "bubblegum" | "cyber" | "catppuccin" | "nord"
        | "dracula" | "tokyo" | "everforest" | "gruvbox" | "rosepine" | "aurora" | "yuzu"
        | "nebula" | "berry" => cfg.theme_preset.trim(),
        _ => "nooki",
    }
    .to_string();

    cfg.reading_font = match cfg.reading_font.trim() {
        "sans" | "serif" | "mono" => cfg.reading_font.trim(),
        _ => "sans",
    }
    .to_string();

    cfg.reading_font_size = cfg.reading_font_size.clamp(13, 20);
}

fn sanitize_ssh_config(ssh: &mut SshConfig) {
    for h in &mut ssh.hosts {
        h.name = h.name.trim().to_string();
        h.host = h.host.trim().to_string();
        h.user = h.user.trim().to_string();
        if h.port == 0 {
            h.port = 22;
        }
        h.key_path = h
            .key_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        h.proxy_jump = h
            .proxy_jump
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
        h.default_path = h
            .default_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(String::from);
    }
}

pub fn config_guard() -> Result<MutexGuard<'static, ()>, String> {
    CONFIG_LOCK
        .lock()
        .map_err(|_| "Verrou de configuration Nooki corrompu".to_string())
}

pub fn nooki_config_dir() -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("NOOKI_CONFIG_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            let dir = PathBuf::from(trimmed);
            ensure_private_dir(&dir)?;
            return Ok(dir);
        }
    }
    let home = dirs::home_dir()
        .ok_or_else(|| "Impossible de localiser le répertoire personnel".to_string())?;
    let dir = home.join(".config").join("nooki");
    ensure_private_dir(&dir)?;
    Ok(dir)
}

pub fn config_file_path() -> Result<PathBuf, String> {
    Ok(nooki_config_dir()?.join("config.json"))
}

pub fn load_nooki_config() -> Result<NookiConfig, String> {
    let path = config_file_path()?;
    if !path.exists() {
        let icons_dir = nooki_config_dir()?.join("icons");
        let sources = LegacySources::discover_default();
        let (mut cfg, migrated) = migrate_from_legacy_sources(&sources, &icons_dir);
        if migrated {
            crate::credentials::prepare(
                &mut cfg,
                None,
                &crate::secrets::OsKeyringSecretStore::new(),
            )?;
            save_nooki_config(&cfg)?;
        }
        return Ok(cfg);
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }

    let raw = fs::read_to_string(&path)
        .map_err(|e| format!("Impossible de lire la config Nooki: {e}"))?;
    let mut cfg: NookiConfig = serde_json::from_str(&raw)
        .map_err(|e| format!("Configuration Nooki JSON invalide: {e}"))?;

    if cfg.config_version > CURRENT_CONFIG_VERSION {
        return Err(
            "Configuration créée avec une version plus récente de Nooki. Mise à jour requise."
                .into(),
        );
    }
    let contained_secrets = crate::credentials::contains_plaintext(&cfg);
    if contained_secrets {
        crate::credentials::prepare(&mut cfg, None, &crate::secrets::OsKeyringSecretStore::new())?;
        if cfg.config_version == CURRENT_CONFIG_VERSION {
            save_nooki_config(&cfg)?;
        }
    }

    // Automatic backup before bumping config schema version across app updates
    if cfg.config_version < CURRENT_CONFIG_VERSION {
        if let Some(dir) = path.parent() {
            let backup = dir.join(format!("config.v{}.bak.json", cfg.config_version));
            let report = dir.join(format!("projects.v{}.inventory.json", cfg.config_version));
            if !report.exists() {
                write_atomic(
                    &report,
                    &serde_json::to_vec_pretty(&crate::projects::inventory(&cfg))
                        .map_err(|e| e.to_string())?,
                    Some(0o600),
                )?;
            }
            if !backup.exists() {
                // Preserve unrecognized settings and original formatting when
                // possible, but never copy an old plaintext credential.
                let bytes = if contained_secrets {
                    serde_json::to_vec_pretty(&cfg).map_err(|e| e.to_string())?
                } else {
                    raw.into_bytes()
                };
                write_atomic(&backup, &bytes, Some(0o600))?;
            } else if !backup.is_file() {
                return Err("Destination de sauvegarde occupée".into());
            }
        }
        cfg.config_version = CURRENT_CONFIG_VERSION;
        save_nooki_config(&cfg)?;
    }

    // Enforce safety invariant: code projects can never enable background auto-sync.
    for space in &mut cfg.spaces {
        if space.kind == SpaceKind::Project {
            space.auto_sync_enabled = false;
        }
    }
    cfg.terminal.font_size = cfg.terminal.font_size.clamp(10, 24);
    sanitize_appearance_config(&mut cfg);
    sanitize_ssh_config(&mut cfg.ssh);
    Ok(cfg)
}

/// Caller should hold `config_guard()` for read-modify-write transactions.
pub fn save_nooki_config(cfg: &NookiConfig) -> Result<(), String> {
    let mut sanitized = cfg.clone();
    for space in &mut sanitized.spaces {
        if space.kind == SpaceKind::Project {
            space.auto_sync_enabled = false;
        }
    }
    sanitized.terminal.font_size = sanitized.terminal.font_size.clamp(10, 24);
    sanitized.terminal.shell = sanitized.terminal.shell.trim().to_string();
    sanitize_appearance_config(&mut sanitized);
    sanitize_ssh_config(&mut sanitized.ssh);
    let path = config_file_path()?;
    let json = serde_json::to_string_pretty(&sanitized)
        .map_err(|e| format!("Sérialisation config Nooki impossible: {e}"))?;
    write_atomic(&path, json.as_bytes(), Some(0o600))
}

pub fn find_space_by_id<'a>(
    cfg: &'a NookiConfig,
    space_id: &str,
) -> Result<&'a SpaceEntry, String> {
    cfg.spaces
        .iter()
        .find(|s| s.id == space_id)
        .ok_or_else(|| format!("Espace introuvable dans Nooki: {space_id}"))
}

pub fn resolve_default_clone_dir(configured: &str) -> String {
    let trimmed = configured.trim();
    if !trimmed.is_empty() && Path::new(trimmed).is_dir() {
        return trimmed.to_string();
    }
    if let Some(home) = dirs::home_dir() {
        let projects = home.join("Projects");
        if projects.is_dir() {
            return projects.to_string_lossy().to_string();
        }
        return home.to_string_lossy().to_string();
    }
    String::new()
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn creates_automatic_backup_before_bumping_config_schema_version() {
        let _guard = config_guard().unwrap();
        let tmp = TempDir::new().unwrap();
        let cfg_file = tmp.path().join("config.json");
        fs::write(&cfg_file, r#"{"spaces":[],"theme":"dark","locale":"fr"}"#).unwrap();

        let prev = std::env::var_os("NOOKI_CONFIG_DIR");
        // SAFETY: guarded by global CONFIG_LOCK mutex during this test.
        unsafe {
            std::env::set_var("NOOKI_CONFIG_DIR", tmp.path());
        }

        let loaded = load_nooki_config().unwrap();
        assert_eq!(loaded.config_version, CURRENT_CONFIG_VERSION);
        assert!(tmp.path().join("config.v0.bak.json").is_file());
        assert!(tmp.path().join("projects.v0.inventory.json").is_file());
        let migrated = fs::read(&cfg_file).unwrap();
        load_nooki_config().unwrap();
        assert_eq!(migrated, fs::read(&cfg_file).unwrap());

        let legacy = r#"{"config_version":1,"unknown_setting":"keep","spaces":[{"kind":"project","id":"p","name":"Board","path":"missing","group_id":"g","linked_grimoire_id":"notes"}]}"#;
        fs::write(&cfg_file, legacy).unwrap();
        let backup = tmp.path().join("config.v1.bak.json");
        fs::create_dir(&backup).unwrap();
        assert!(load_nooki_config().is_err());
        assert_eq!(fs::read_to_string(&cfg_file).unwrap(), legacy);
        fs::remove_dir(&backup).unwrap();
        for _ in 0..2 {
            let config = load_nooki_config().unwrap();
            assert_eq!(config.spaces.len(), 1);
            assert_eq!(config.spaces[0].id, "p");
            assert_eq!(
                config.spaces[0].linked_grimoire_id.as_deref(),
                Some("notes")
            );
            assert_eq!(fs::read_to_string(&backup).unwrap(), legacy);
        }
        let future = r#"{"config_version":9999}"#;
        fs::write(&cfg_file, future).unwrap();
        assert!(load_nooki_config().is_err());
        assert_eq!(fs::read_to_string(&cfg_file).unwrap(), future);

        unsafe {
            match prev {
                Some(v) => std::env::set_var("NOOKI_CONFIG_DIR", v),
                None => std::env::remove_var("NOOKI_CONFIG_DIR"),
            }
        }
    }

    #[test]
    fn appearance_fields_default_and_sanitize_on_load_and_save() {
        let _guard = config_guard().unwrap();
        let tmp = TempDir::new().unwrap();
        let cfg_file = tmp.path().join("config.json");
        fs::write(&cfg_file, r#"{"spaces":[],"theme":"dark","locale":"fr"}"#).unwrap();

        let prev = std::env::var_os("NOOKI_CONFIG_DIR");
        // SAFETY: guarded by global CONFIG_LOCK mutex during this test.
        unsafe {
            std::env::set_var("NOOKI_CONFIG_DIR", tmp.path());
        }

        let loaded = load_nooki_config().unwrap();
        assert_eq!(loaded.theme, "dark");
        assert_eq!(loaded.app_icon, "dynamic");
        assert_eq!(loaded.theme_preset, "nooki");
        assert_eq!(loaded.reading_font, "sans");
        assert_eq!(loaded.reading_font_size, 15);

        let mut invalid = loaded.clone();
        invalid.theme = "neon".to_string();
        invalid.app_icon = "not-an-icon".to_string();
        invalid.theme_preset = "unknown-palette".to_string();
        invalid.reading_font = "comic-sans".to_string();
        invalid.reading_font_size = 99;
        save_nooki_config(&invalid).unwrap();

        let reloaded = load_nooki_config().unwrap();
        assert_eq!(reloaded.theme, "system");
        assert_eq!(reloaded.app_icon, "dynamic");
        assert_eq!(reloaded.theme_preset, "nooki");
        assert_eq!(reloaded.reading_font, "sans");
        assert_eq!(reloaded.reading_font_size, 20);

        let mut too_small = reloaded;
        too_small.app_icon = "spookie".to_string();
        too_small.theme_preset = "sanctuary".to_string();
        too_small.reading_font = "serif".to_string();
        too_small.reading_font_size = 4;
        save_nooki_config(&too_small).unwrap();

        let reloaded_small = load_nooki_config().unwrap();
        assert_eq!(reloaded_small.app_icon, "spookie");
        assert_eq!(reloaded_small.theme_preset, "sanctuary");
        assert_eq!(reloaded_small.reading_font, "serif");
        assert_eq!(reloaded_small.reading_font_size, 13);

        let mut fun = reloaded_small;
        fun.theme_preset = "unicorn".to_string();
        save_nooki_config(&fun).unwrap();
        let reloaded_fun = load_nooki_config().unwrap();
        assert_eq!(reloaded_fun.theme_preset, "unicorn");

        let mut dev = reloaded_fun;
        dev.theme_preset = "catppuccin".to_string();
        save_nooki_config(&dev).unwrap();
        let reloaded_dev = load_nooki_config().unwrap();
        assert_eq!(reloaded_dev.theme_preset, "catppuccin");

        unsafe {
            match prev {
                Some(v) => std::env::set_var("NOOKI_CONFIG_DIR", v),
                None => std::env::remove_var("NOOKI_CONFIG_DIR"),
            }
        }
    }
}
