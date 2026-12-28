use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use serde_json::Value;
use uuid::Uuid;

use crate::fsutil::{ensure_private_dir, write_atomic};
use crate::icons::{pick_space_color, validate_icon_filename};
use crate::models::{
    AiProvider, MigrationSummary, NookiConfig, SpaceEntry, SpaceKind, TicketStorageMode,
};

#[derive(Debug, Clone, Default)]
pub struct LegacySources {
    pub gitnook_desktop_config: Option<PathBuf>,
    pub gitnook_desktop_icons_dir: Option<PathBuf>,
    pub docnook_config: Option<PathBuf>,
    pub notenook_config: Option<PathBuf>,
}

impl LegacySources {
    pub fn discover_default() -> Self {
        let home = dirs::home_dir();
        let cfg_dir = dirs::config_dir();

        let gitnook_desktop_dir = home
            .as_ref()
            .map(|h| h.join(".config").join("gitnook-desktop"));
        let gitnook_desktop_config = gitnook_desktop_dir
            .as_ref()
            .map(|d| d.join("config.json"))
            .filter(|p| p.is_file());
        let gitnook_desktop_icons_dir = gitnook_desktop_dir
            .map(|d| d.join("icons"))
            .filter(|p| p.is_dir());

        let docnook_config = cfg_dir
            .as_ref()
            .map(|c| c.join("docnook").join("config.json"))
            .filter(|p| p.is_file());

        let notenook_config = cfg_dir
            .as_ref()
            .map(|c| c.join("com.notenook.app").join("config.json"))
            .filter(|p| p.is_file())
            .or_else(|| {
                home.as_ref()
                    .map(|h| {
                        h.join(".config")
                            .join("com.notenook.app")
                            .join("config.json")
                    })
                    .filter(|p| p.is_file())
            });

        Self {
            gitnook_desktop_config,
            gitnook_desktop_icons_dir,
            docnook_config,
            notenook_config,
        }
    }
}

fn canonical_key(path: &str) -> String {
    let trimmed = path.trim();
    let p = Path::new(trimmed);
    fs::canonicalize(p)
        .unwrap_or_else(|_| p.to_path_buf())
        .to_string_lossy()
        .to_string()
}

fn parse_ai_provider(raw: &str) -> Option<AiProvider> {
    match raw {
        "agy" => Some(AiProvider::Agy),
        "claude" => Some(AiProvider::Claude),
        "vibe" => Some(AiProvider::Vibe),
        "gemini_api" => Some(AiProvider::GeminiApi),
        "anthropic_api" => Some(AiProvider::AnthropicApi),
        "open_ai_api" => Some(AiProvider::OpenAiApi),
        "mistral_api" => Some(AiProvider::MistralApi),
        "local_open_ai" => Some(AiProvider::LocalOpenAi),
        _ => None,
    }
}

fn copy_legacy_icon(
    src_icons_dir: &Path,
    dest_icons_dir: &Path,
    icon_name: &str,
) -> Option<String> {
    let clean = validate_icon_filename(icon_name).ok()?;
    let src = src_icons_dir.join(clean);
    if !src.is_file() {
        return None;
    }
    let bytes = fs::read(&src).ok()?;
    if ensure_private_dir(dest_icons_dir).is_err() {
        return None;
    }
    let dest = dest_icons_dir.join(clean);
    if !dest.exists() {
        write_atomic(&dest, &bytes, Some(0o600)).ok()?;
    }
    Some(clean.to_string())
}

/// Non-destructively imports settings, spaces, icons, and credentials from legacy
/// GitNook Desktop, DocNook, and NoteNook configuration files.
/// Never modifies or deletes any legacy file.
pub fn migrate_from_legacy_sources(
    sources: &LegacySources,
    target_icons_dir: &Path,
) -> (NookiConfig, bool) {
    let mut cfg = NookiConfig::default();
    let mut summary = MigrationSummary::default();
    let mut by_canon_path: HashMap<String, usize> = HashMap::new();
    let mut any_found = false;

    // 1. GitNook Desktop (rich project visuals, GitNook & GitHub credentials, AI commit prefs)
    if let Some(ref gn_path) = sources.gitnook_desktop_config {
        if let Ok(raw) = fs::read_to_string(gn_path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                any_found = true;
                summary.from_gitnook_desktop = true;

                if let Some(theme) = val.get("theme").and_then(Value::as_str) {
                    if !theme.trim().is_empty() {
                        cfg.theme = theme.to_string();
                    }
                }
                if let Some(mode) = val.get("initials_mode").and_then(Value::as_str) {
                    if !mode.trim().is_empty() {
                        cfg.initials_mode = mode.to_string();
                    }
                }
                if let Some(dir) = val.get("default_clone_dir").and_then(Value::as_str) {
                    if !dir.trim().is_empty() {
                        cfg.default_clone_dir = dir.to_string();
                    }
                }
                if let Some(lang) = val.get("commit_language").and_then(Value::as_str) {
                    if !lang.trim().is_empty() {
                        cfg.ai.commit_language = lang.to_string();
                    }
                }
                if let Some(prev) = val.get("preview_before_commit").and_then(Value::as_bool) {
                    cfg.ai.preview_before_commit = prev;
                }
                if let Some(prov) = val
                    .get("ai_provider")
                    .and_then(Value::as_str)
                    .and_then(parse_ai_provider)
                {
                    cfg.ai.provider = prov;
                }
                if let Some(m) = val.get("ai_model").and_then(Value::as_str) {
                    if !m.trim().is_empty() {
                        cfg.ai.fast_model = m.to_string();
                    }
                }
                if let Some(key) = val.get("api_key").and_then(Value::as_str) {
                    if !key.trim().is_empty() {
                        cfg.ai.api_key = key.to_string();
                    }
                }

                if let Some(gn) = val.get("gitnook") {
                    cfg.gitnook.url = gn
                        .get("url")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    cfg.gitnook.username = gn
                        .get("username")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    cfg.gitnook.token = gn
                        .get("token")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    cfg.gitnook.ssh_host = gn
                        .get("ssh_host")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if let Some(port) = gn.get("ssh_port").and_then(Value::as_u64) {
                        cfg.gitnook.ssh_port = port as u16;
                    }
                }

                if let Some(gh) = val.get("github") {
                    cfg.github.username = gh
                        .get("username")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    cfg.github.token = gh
                        .get("token")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                }

                let active_legacy_id = val
                    .get("active_project_id")
                    .and_then(Value::as_str)
                    .map(String::from);

                if let Some(projects) = val.get("projects").and_then(Value::as_array) {
                    for (idx, p) in projects.iter().enumerate() {
                        let Some(path) = p.get("path").and_then(Value::as_str) else {
                            continue;
                        };
                        let canon = canonical_key(path);
                        if by_canon_path.contains_key(&canon) {
                            continue;
                        }
                        let id = p
                            .get("id")
                            .and_then(Value::as_str)
                            .filter(|s| !s.trim().is_empty())
                            .map(String::from)
                            .unwrap_or_else(|| Uuid::new_v4().to_string());
                        let name = p
                            .get("name")
                            .and_then(Value::as_str)
                            .filter(|s| !s.trim().is_empty())
                            .map(String::from)
                            .unwrap_or_else(|| {
                                Path::new(&canon)
                                    .file_name()
                                    .and_then(|n| n.to_str())
                                    .unwrap_or("Projet")
                                    .to_string()
                            });
                        let color = p
                            .get("color")
                            .and_then(Value::as_str)
                            .map(String::from)
                            .or_else(|| Some(pick_space_color(idx)));
                        let push_target = p
                            .get("push_target")
                            .and_then(Value::as_str)
                            .filter(|s| !s.trim().is_empty())
                            .unwrap_or("__all__")
                            .to_string();
                        let icon_file = p.get("icon").and_then(Value::as_str).and_then(|fname| {
                            sources
                                .gitnook_desktop_icons_dir
                                .as_deref()
                                .and_then(|dir| copy_legacy_icon(dir, target_icons_dir, fname))
                        });
                        let lucide_icon = p
                            .get("lucide_icon")
                            .and_then(Value::as_str)
                            .map(String::from);

                        if active_legacy_id.as_deref() == Some(id.as_str()) {
                            cfg.active_space_id = Some(id.clone());
                        }

                        let entry_idx = cfg.spaces.len();
                        cfg.spaces.push(SpaceEntry {
                            id,
                            kind: SpaceKind::Project,
                            name,
                            path: canon.clone(),
                            color,
                            emoji: Some("📚".to_string()),
                            icon_file,
                            lucide_icon,
                            push_target,
                            pinned: false,
                            group_id: None,
                            sort_order: entry_idx as i32,
                            pinned_paths: Vec::new(),
                            auto_sync_enabled: false,
                            auto_sync_interval_secs: 300,
                            linked_grimoire_id: None,
                            tickets_storage: TicketStorageMode::default(),
                            last_opened_at: None,
                        });
                        by_canon_path.insert(canon, entry_idx);
                        summary.imported_projects += 1;
                    }
                }
            }
        }
    }

    // 2. DocNook (repos, AI Harness config, locale, gitnook fallback)
    if let Some(ref dn_path) = sources.docnook_config {
        if let Ok(raw) = fs::read_to_string(dn_path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                any_found = true;
                summary.from_docnook = true;

                if let Some(locale) = val.get("locale").and_then(Value::as_str) {
                    if !locale.trim().is_empty() {
                        cfg.locale = locale.to_string();
                    }
                }
                if cfg.default_clone_dir.trim().is_empty() {
                    if let Some(dir) = val.get("default_clone_dir").and_then(Value::as_str) {
                        if !dir.trim().is_empty() {
                            cfg.default_clone_dir = dir.to_string();
                        }
                    }
                }
                if cfg.gitnook.url.trim().is_empty() {
                    if let Some(gn) = val.get("gitnook") {
                        let url = gn.get("url").and_then(Value::as_str).unwrap_or("").trim();
                        if !url.is_empty() {
                            cfg.gitnook.url = url.to_string();
                            cfg.gitnook.token = gn
                                .get("token")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            cfg.gitnook.username = gn
                                .get("username")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            cfg.gitnook.ssh_host = gn
                                .get("ssh_host")
                                .and_then(Value::as_str)
                                .unwrap_or("")
                                .trim()
                                .to_string();
                            if let Some(port) = gn.get("ssh_port").and_then(Value::as_u64) {
                                cfg.gitnook.ssh_port = port as u16;
                            }
                        }
                    }
                }

                // Prefer DocNook's richer AI Harness config (fast/reasoning/local_open_ai/timeouts)
                if let Some(ai) = val.get("ai") {
                    if let Some(prov) = ai
                        .get("provider")
                        .and_then(Value::as_str)
                        .and_then(parse_ai_provider)
                    {
                        cfg.ai.provider = prov;
                    }
                    if let Some(s) = ai.get("model").and_then(Value::as_str) {
                        if !s.trim().is_empty() {
                            cfg.ai.model = s.to_string();
                        }
                    }
                    if let Some(s) = ai.get("fast_model").and_then(Value::as_str) {
                        if !s.trim().is_empty() {
                            cfg.ai.fast_model = s.to_string();
                        }
                    }
                    if let Some(s) = ai.get("reasoning_model").and_then(Value::as_str) {
                        if !s.trim().is_empty() {
                            cfg.ai.reasoning_model = s.to_string();
                        }
                    }
                    if let Some(s) = ai.get("api_key").and_then(Value::as_str) {
                        if !s.trim().is_empty() {
                            cfg.ai.api_key = s.to_string();
                        }
                    }
                    if let Some(s) = ai.get("base_url").and_then(Value::as_str) {
                        if !s.trim().is_empty() {
                            cfg.ai.base_url = s.to_string();
                        }
                    }
                    if let Some(n) = ai.get("idle_timeout_secs").and_then(Value::as_u64) {
                        cfg.ai.idle_timeout_secs = n;
                    }
                    if let Some(n) = ai.get("hard_timeout_secs").and_then(Value::as_u64) {
                        cfg.ai.hard_timeout_secs = n;
                    }
                    if let Some(n) = ai.get("max_turns").and_then(Value::as_u64) {
                        cfg.ai.max_turns = n as u32;
                    }
                    if let Some(n) = ai.get("concurrency").and_then(Value::as_u64) {
                        cfg.ai.concurrency = n as usize;
                    }
                }

                if let Some(repos) = val.get("repos").and_then(Value::as_array) {
                    for r in repos {
                        let Some(path) = r.get("path").and_then(Value::as_str) else {
                            continue;
                        };
                        let canon = canonical_key(path);
                        let emoji = r.get("icon").and_then(Value::as_str).map(String::from);
                        let pinned = r.get("pinned").and_then(Value::as_bool).unwrap_or(false);
                        let last_opened_at = r.get("last_opened_at").and_then(Value::as_i64);

                        if let Some(&existing_idx) = by_canon_path.get(&canon) {
                            let existing = &mut cfg.spaces[existing_idx];
                            if emoji.is_some() {
                                existing.emoji = emoji;
                            }
                            existing.pinned = existing.pinned || pinned;
                            if last_opened_at.is_some() {
                                existing.last_opened_at = last_opened_at;
                            }
                        } else {
                            let id = r
                                .get("id")
                                .and_then(Value::as_str)
                                .filter(|s| !s.trim().is_empty())
                                .map(String::from)
                                .unwrap_or_else(|| Uuid::new_v4().to_string());
                            let name = r
                                .get("name")
                                .and_then(Value::as_str)
                                .filter(|s| !s.trim().is_empty())
                                .map(String::from)
                                .unwrap_or_else(|| {
                                    Path::new(&canon)
                                        .file_name()
                                        .and_then(|n| n.to_str())
                                        .unwrap_or("Projet")
                                        .to_string()
                                });
                            let entry_idx = cfg.spaces.len();
                            cfg.spaces.push(SpaceEntry {
                                id,
                                kind: SpaceKind::Project,
                                name,
                                path: canon.clone(),
                                color: Some(pick_space_color(entry_idx)),
                                emoji: emoji.or_else(|| Some("📚".to_string())),
                                icon_file: None,
                                lucide_icon: None,
                                push_target: "__all__".to_string(),
                                pinned,
                                group_id: None,
                                sort_order: entry_idx as i32,
                                pinned_paths: Vec::new(),
                                auto_sync_enabled: false,
                                auto_sync_interval_secs: 300,
                                linked_grimoire_id: None,
                                tickets_storage: TicketStorageMode::default(),
                                last_opened_at,
                            });
                            by_canon_path.insert(canon, entry_idx);
                            summary.imported_projects += 1;
                        }
                    }
                }
            }
        }
    }

    // 3. NoteNook (Grimoires + Mental Dump Sanctuary)
    if let Some(ref nn_path) = sources.notenook_config {
        if let Ok(raw) = fs::read_to_string(nn_path) {
            if let Ok(val) = serde_json::from_str::<Value>(&raw) {
                any_found = true;
                summary.from_notenook = true;

                let dump_id = val
                    .get("dumpGrimoireId")
                    .and_then(Value::as_str)
                    .map(String::from);

                if let Some(grimoires) = val.get("grimoires").and_then(Value::as_array) {
                    for g in grimoires {
                        let Some(path) = g.get("path").and_then(Value::as_str) else {
                            continue;
                        };
                        let canon = canonical_key(path);
                        let id = g
                            .get("id")
                            .and_then(Value::as_str)
                            .filter(|s| !s.trim().is_empty())
                            .map(String::from)
                            .unwrap_or_else(|| Uuid::new_v4().to_string());
                        let is_sanctuary = dump_id.as_deref() == Some(id.as_str());
                        let auto_sync_enabled = g
                            .get("autoSyncEnabled")
                            .and_then(Value::as_bool)
                            .unwrap_or(false);
                        let auto_sync_interval_secs = g
                            .get("autoSyncIntervalSecs")
                            .and_then(Value::as_u64)
                            .unwrap_or(300)
                            .max(30);
                        let pinned_paths: Vec<String> = g
                            .get("pinnedPaths")
                            .and_then(Value::as_array)
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(Value::as_str)
                                    .map(String::from)
                                    .collect()
                            })
                            .unwrap_or_default();

                        if by_canon_path.contains_key(&canon) {
                            continue;
                        }

                        let folder_name = Path::new(&canon)
                            .file_name()
                            .and_then(|n| n.to_str())
                            .unwrap_or("Grimoire")
                            .to_string();

                        // Read optional display name / emoji from .notenook.json if present
                        let (meta_name, meta_emoji) =
                            read_notenook_meta_name_emoji(Path::new(&canon));

                        let entry_idx = cfg.spaces.len();
                        let kind = if is_sanctuary {
                            SpaceKind::Sanctuary
                        } else {
                            SpaceKind::Grimoire
                        };
                        if is_sanctuary {
                            cfg.sanctuary_space_id = Some(id.clone());
                            summary.imported_sanctuary = true;
                        } else {
                            summary.imported_grimoires += 1;
                        }

                        cfg.spaces.push(SpaceEntry {
                            id,
                            kind,
                            name: meta_name.unwrap_or(folder_name),
                            path: canon.clone(),
                            color: Some(pick_space_color(entry_idx)),
                            emoji: meta_emoji.or_else(|| {
                                Some(if is_sanctuary { "🔮" } else { "📓" }.to_string())
                            }),
                            icon_file: None,
                            lucide_icon: None,
                            push_target: "__all__".to_string(),
                            pinned: false,
                            group_id: None,
                            sort_order: entry_idx as i32,
                            pinned_paths,
                            auto_sync_enabled,
                            auto_sync_interval_secs,
                            linked_grimoire_id: None,
                            tickets_storage: TicketStorageMode::default(),
                            last_opened_at: None,
                        });
                        by_canon_path.insert(canon, entry_idx);
                    }
                }
            }
        }
    }

    if any_found {
        summary.migrated_at = Some(Utc::now().timestamp());
        cfg.migration = Some(summary);
        if cfg.active_space_id.is_none() {
            cfg.active_space_id = cfg
                .spaces
                .iter()
                .find(|s| s.kind == SpaceKind::Project)
                .or_else(|| cfg.spaces.first())
                .map(|s| s.id.clone());
        }
    }

    (cfg, any_found)
}

fn read_notenook_meta_name_emoji(repo_path: &Path) -> (Option<String>, Option<String>) {
    let meta = repo_path.join(".notenook.json");
    let Ok(raw) = fs::read_to_string(meta) else {
        return (None, None);
    };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else {
        return (None, None);
    };
    let name = val
        .get("name")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(String::from);
    let emoji = val
        .get("emoji")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .map(String::from);
    (name, emoji)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn merges_and_deduplicates_legacy_configs_without_modifying_originals() {
        let dir = tempdir().unwrap();
        let shared_repo = dir.path().join("starlight-bakery");
        let doc_only_repo = dir.path().join("doc-only");
        let grimoire_dir = dir.path().join("my-grimoire");
        let dump_dir = dir.path().join("sas-de-decharge");
        fs::create_dir_all(&shared_repo).unwrap();
        fs::create_dir_all(&doc_only_repo).unwrap();
        fs::create_dir_all(&grimoire_dir).unwrap();
        fs::create_dir_all(&dump_dir).unwrap();

        fs::write(
            grimoire_dir.join(".notenook.json"),
            r#"{"name":"Journal RPG","emoji":"🧙"}"#,
        )
        .unwrap();

        let gn_icons = dir.path().join("gn-icons");
        fs::create_dir_all(&gn_icons).unwrap();
        fs::write(gn_icons.join("p1.png"), b"fakepng").unwrap();

        let gn_cfg = dir.path().join("gitnook-desktop.json");
        let gn_json = serde_json::json!({
            "projects": [{
                "id": "p1",
                "name": "starlight-bakery",
                "path": shared_repo.to_string_lossy(),
                "color": "#db2777",
                "icon": "p1.png",
                "push_target": "gitnook"
            }],
            "active_project_id": "p1",
            "gitnook": {
                "url": "https://gitnook.kijewoku.com",
                "username": "jessica",
                "token": "gnp_secret_test",
                "ssh_host": "gitnook.kijewoku.com",
                "ssh_port": 2222
            },
            "github": { "username": "JessicaMalle", "token": "ghp_test" }
        });
        fs::write(&gn_cfg, serde_json::to_string_pretty(&gn_json).unwrap()).unwrap();

        let dn_cfg = dir.path().join("docnook.json");
        let dn_json = serde_json::json!({
            "repos": [
                {
                    "id": "r1",
                    "name": "starlight-bakery",
                    "path": shared_repo.to_string_lossy(),
                    "icon": "🥐",
                    "pinned": true,
                    "last_opened_at": 1735000000
                },
                {
                    "id": "r2",
                    "name": "doc-only",
                    "path": doc_only_repo.to_string_lossy(),
                    "icon": "📖"
                }
            ],
            "locale": "fr",
            "ai": {
                "provider": "local_open_ai",
                "fast_model": "docnook-3b",
                "base_url": "http://127.0.0.1:8080/v1"
            }
        });
        fs::write(&dn_cfg, serde_json::to_string_pretty(&dn_json).unwrap()).unwrap();

        let nn_cfg = dir.path().join("notenook.json");
        let nn_json = serde_json::json!({
            "dumpGrimoireId": "g-dump",
            "grimoires": [
                {
                    "id": "g-dump",
                    "path": dump_dir.to_string_lossy(),
                    "autoSyncEnabled": false,
                    "autoSyncIntervalSecs": 300,
                    "pinnedPaths": []
                },
                {
                    "id": "g-1",
                    "path": grimoire_dir.to_string_lossy(),
                    "autoSyncEnabled": true,
                    "autoSyncIntervalSecs": 120,
                    "pinnedPaths": ["index.md"]
                }
            ]
        });
        fs::write(&nn_cfg, serde_json::to_string_pretty(&nn_json).unwrap()).unwrap();

        let target_icons = dir.path().join("nooki-icons");
        let sources = LegacySources {
            gitnook_desktop_config: Some(gn_cfg.clone()),
            gitnook_desktop_icons_dir: Some(gn_icons),
            docnook_config: Some(dn_cfg.clone()),
            notenook_config: Some(nn_cfg.clone()),
        };

        let (migrated, found) = migrate_from_legacy_sources(&sources, &target_icons);
        assert!(found);
        // 2 unique projects (shared_repo deduplicated!) + 1 grimoire + 1 sanctuary = 4 spaces
        assert_eq!(migrated.spaces.len(), 4);
        assert_eq!(migrated.sanctuary_space_id.as_deref(), Some("g-dump"));
        assert_eq!(migrated.gitnook.token, "gnp_secret_test");
        assert_eq!(migrated.github.username, "JessicaMalle");
        assert_eq!(migrated.ai.provider, AiProvider::LocalOpenAi);
        assert_eq!(migrated.ai.fast_model, "docnook-3b");

        let shared = migrated.spaces.iter().find(|s| s.id == "p1").unwrap();
        assert_eq!(shared.color.as_deref(), Some("#db2777"));
        assert_eq!(shared.emoji.as_deref(), Some("🥐"));
        assert_eq!(shared.icon_file.as_deref(), Some("p1.png"));
        assert!(shared.pinned);
        assert_eq!(shared.last_opened_at, Some(1735000000));
        assert!(target_icons.join("p1.png").is_file());

        let grim = migrated.spaces.iter().find(|s| s.id == "g-1").unwrap();
        assert_eq!(grim.kind, SpaceKind::Grimoire);
        assert_eq!(grim.name, "Journal RPG");
        assert_eq!(grim.emoji.as_deref(), Some("🧙"));
        assert!(grim.can_auto_sync());
        assert!(!shared.can_auto_sync());

        // Legacy files untouched
        assert!(gn_cfg.is_file() && dn_cfg.is_file() && nn_cfg.is_file());
    }
}
