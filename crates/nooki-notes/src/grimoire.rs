use std::fs;
use std::path::{Path, PathBuf};

use nooki_core::fsutil::write_atomic;
use nooki_core::icons::pick_space_color;
use nooki_core::models::{NookiConfig, SpaceEntry, SpaceKind};
use nooki_git::{get_vault_repo_summary, init_vault_repo, parse_remote_slug};
use uuid::Uuid;

use crate::models::{GrimoireCard, GrimoireMeta};

const META_FILENAME: &str = ".notenook.json";

pub fn read_grimoire_meta(repo_path: &Path) -> GrimoireMeta {
    let meta_path = repo_path.join(META_FILENAME);
    if !meta_path.exists() {
        return GrimoireMeta::default();
    }
    match fs::read_to_string(&meta_path) {
        Ok(raw) => serde_json::from_str::<GrimoireMeta>(&raw).unwrap_or_default(),
        Err(_) => GrimoireMeta::default(),
    }
}

pub fn write_grimoire_meta(repo_path: &Path, meta: &GrimoireMeta) -> Result<(), String> {
    let meta_path = repo_path.join(META_FILENAME);
    let json = serde_json::to_string_pretty(meta)
        .map_err(|e| format!("Erreur de sérialisation .notenook.json : {e}"))?;
    write_atomic(&meta_path, format!("{json}\n").as_bytes(), None)
}

/// Ensures a Mental Dump Sanctuary space exists in `cfg`, preferring an existing NoteNook
/// sanctuary folder (`~/Documents/NoteNook/sas-de-decharge`) before creating a fresh one.
pub fn ensure_default_sanctuary(cfg: &mut NookiConfig) -> Result<String, String> {
    if let Some(ref sid) = cfg.sanctuary_space_id {
        if cfg.spaces.iter().any(|s| &s.id == sid) {
            return Ok(sid.clone());
        }
    }
    if let Some(existing) = cfg.spaces.iter().find(|s| s.kind == SpaceKind::Sanctuary) {
        let id = existing.id.clone();
        cfg.sanctuary_space_id = Some(id.clone());
        return Ok(id);
    }

    let base_docs = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or_else(|| "Impossible de localiser le dossier Documents".to_string())?;
    let legacy_dump = base_docs.join("NoteNook").join("sas-de-decharge");
    let dump_dir = if legacy_dump.is_dir() {
        legacy_dump
    } else {
        base_docs.join("Nooki").join("sas-de-decharge")
    };

    fs::create_dir_all(dump_dir.join("thoughts"))
        .map_err(|e| format!("Impossible de créer le dossier du sas de décharge : {e}"))?;

    if !dump_dir.join(".git").exists() {
        init_vault_repo(&dump_dir, None)?;
    }

    let meta_path = dump_dir.join(META_FILENAME);
    if !meta_path.exists() {
        let meta = GrimoireMeta {
            name: Some("Sas de décharge".to_string()),
            slug: Some("nooki/sas-de-decharge".to_string()),
            description: Some("Sas de décharge mentale & idées tardives".to_string()),
            emoji: Some("🔮".to_string()),
            visibility: Some("local".to_string()),
            assets_dir: Some("assets".to_string()),
            capture_mode: Some("inbox".to_string()),
            journal_dir: Some("journal".to_string()),
            inbox_file: Some("inbox.md".to_string()),
        };
        write_grimoire_meta(&dump_dir, &meta)?;
    }

    let canon_path = fs::canonicalize(&dump_dir)
        .unwrap_or(dump_dir)
        .to_string_lossy()
        .to_string();

    let id = if let Some(existing) = cfg.spaces.iter().find(|s| s.path == canon_path) {
        existing.id.clone()
    } else {
        let new_id = Uuid::new_v4().to_string();
        let color = pick_space_color(cfg.spaces.len());
        cfg.spaces.push(SpaceEntry {
            id: new_id.clone(),
            kind: SpaceKind::Sanctuary,
            name: "Sas de décharge".to_string(),
            path: canon_path,
            color: Some(color),
            emoji: Some("🔮".to_string()),
            icon_file: None,
            lucide_icon: None,
            push_target: "__all__".to_string(),
            pinned: false,
            group_id: None,
            sort_order: 0,
            pinned_paths: Vec::new(),
            auto_sync_enabled: false,
            auto_sync_interval_secs: 300,
            linked_grimoire_id: None,
            tickets_storage: nooki_core::models::TicketStorageMode::default(),
            last_opened_at: None,
        });
        new_id
    };

    cfg.sanctuary_space_id = Some(id.clone());
    Ok(id)
}

pub fn build_grimoire_card(entry: &SpaceEntry, sanctuary_id: Option<&str>) -> GrimoireCard {
    let repo_path = PathBuf::from(&entry.path);
    let missing_on_disk = !repo_path.exists();
    let is_dump_vault =
        entry.kind == SpaceKind::Sanctuary || sanctuary_id == Some(entry.id.as_str());

    let folder_name = repo_path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("grimoire")
        .to_string();

    if missing_on_disk {
        return GrimoireCard {
            id: entry.id.clone(),
            path: entry.path.clone(),
            slug: folder_name.clone(),
            display_name: entry.name.clone(),
            description: "Dossier introuvable sur le disque".to_string(),
            emoji: "⚠️".to_string(),
            visibility: "local".to_string(),
            last_commit_message: None,
            last_commit_timestamp: None,
            branch: None,
            dirty_count: 0,
            ahead: 0,
            behind: 0,
            has_remote: false,
            remote_url: None,
            is_git_repo: false,
            is_dump_vault,
            missing_on_disk: true,
            auto_sync_enabled: entry.auto_sync_enabled,
            auto_sync_interval_secs: entry.auto_sync_interval_secs,
            pinned_paths: entry.pinned_paths.clone(),
            assets_dir: "assets".to_string(),
            capture_mode: "daily".to_string(),
            journal_dir: "journal".to_string(),
            inbox_file: "inbox.md".to_string(),
        };
    }

    let meta = read_grimoire_meta(&repo_path);
    let summary = get_vault_repo_summary(&repo_path);

    let default_slug = summary
        .remote_url
        .as_deref()
        .and_then(parse_remote_slug)
        .unwrap_or_else(|| folder_name.clone());

    let slug = meta
        .slug
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(default_slug);

    let display_name = meta
        .name
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if entry.name.trim().is_empty() {
                folder_name.clone()
            } else {
                entry.name.clone()
            }
        });

    let visibility = meta.visibility.clone().unwrap_or_else(|| {
        if summary.has_remote {
            "private".to_string()
        } else {
            "local".to_string()
        }
    });

    let description = meta
        .description
        .clone()
        .unwrap_or_else(|| "Grimoire de notes Markdown".to_string());
    let emoji = meta
        .emoji
        .clone()
        .or_else(|| entry.emoji.clone())
        .unwrap_or_else(|| if is_dump_vault { "🔮" } else { "📓" }.to_string());

    GrimoireCard {
        id: entry.id.clone(),
        path: entry.path.clone(),
        slug,
        display_name,
        description,
        emoji,
        visibility,
        last_commit_message: summary.last_commit_message,
        last_commit_timestamp: summary.last_commit_timestamp,
        branch: summary.branch,
        dirty_count: summary.dirty_count,
        ahead: summary.ahead,
        behind: summary.behind,
        has_remote: summary.has_remote,
        remote_url: summary.remote_url,
        is_git_repo: summary.is_git_repo,
        is_dump_vault,
        missing_on_disk: false,
        auto_sync_enabled: entry.auto_sync_enabled,
        auto_sync_interval_secs: entry.auto_sync_interval_secs,
        pinned_paths: entry.pinned_paths.clone(),
        assets_dir: meta.assets_dir.unwrap_or_else(|| "assets".to_string()),
        capture_mode: meta.capture_mode.unwrap_or_else(|| "daily".to_string()),
        journal_dir: meta.journal_dir.unwrap_or_else(|| "journal".to_string()),
        inbox_file: meta.inbox_file.unwrap_or_else(|| "inbox.md".to_string()),
    }
}
