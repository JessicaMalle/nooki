pub mod clipboard;
pub mod collab;
pub mod docs;
pub mod forge;
pub mod git;
pub mod notes;
pub mod setup;
pub mod spaces;
pub mod ssh;
pub mod terminal;
pub mod tickets;

use std::fs;
use std::path::Path;

use docnook_core::docs::{
    count_docs, effective_assets_dir, effective_docs_dir, effective_root_files, load_manifest,
};
use docnook_core::git::quick_git_summary;
use docnook_core::models::{
    AiConfig as DocAiConfig, AiProvider as DocAiProvider, GitNookConfig as DocGitNookConfig,
    RepoEntry, RepoSummary,
};
use nooki_core::models::{AiProvider, NookiConfig, SpaceEntry, SpaceKind};
use nooki_core::search::{SearchDocument, UniversalSearchIndex};
use tauri::{AppHandle, Manager};

pub fn to_docnook_ai_config(cfg: &NookiConfig) -> DocAiConfig {
    let provider = match cfg.ai.provider {
        AiProvider::Agy => DocAiProvider::Agy,
        AiProvider::Claude => DocAiProvider::Claude,
        AiProvider::Vibe => DocAiProvider::Vibe,
        AiProvider::GeminiApi => DocAiProvider::GeminiApi,
        AiProvider::AnthropicApi => DocAiProvider::AnthropicApi,
        AiProvider::OpenAiApi => DocAiProvider::OpenAiApi,
        AiProvider::MistralApi => DocAiProvider::MistralApi,
        AiProvider::LocalOpenAi => DocAiProvider::LocalOpenAi,
    };
    DocAiConfig {
        provider,
        model: cfg.ai.model.clone(),
        fast_model: cfg.ai.fast_model.clone(),
        reasoning_model: cfg.ai.reasoning_model.clone(),
        api_key: cfg.ai.api_key.clone(),
        base_url: cfg.ai.base_url.clone(),
        idle_timeout_secs: cfg.ai.idle_timeout_secs,
        hard_timeout_secs: cfg.ai.hard_timeout_secs,
        max_turns: cfg.ai.max_turns,
        concurrency: cfg.ai.concurrency,
    }
}

pub fn to_docnook_gitnook_config(cfg: &NookiConfig) -> DocGitNookConfig {
    DocGitNookConfig {
        url: cfg.gitnook.url.clone(),
        token: cfg.gitnook.token.clone(),
        username: cfg.gitnook.username.clone(),
        ssh_host: cfg.gitnook.ssh_host.clone(),
        ssh_port: cfg.gitnook.ssh_port,
    }
}

pub fn to_docnook_repo_entry(space: &SpaceEntry) -> RepoEntry {
    RepoEntry {
        id: space.id.clone(),
        name: space.name.clone(),
        path: space.path.clone(),
        icon: space.emoji.clone().unwrap_or_else(|| "📚".to_string()),
        pinned: space.pinned,
        last_opened_at: space.last_opened_at,
    }
}

fn checked_asset(root: &Path, path: &Path) -> Result<std::path::PathBuf, String> {
    let real = path.canonicalize().map_err(|e| e.to_string())?;
    if real == root || !real.starts_with(root) || real != path {
        return Err("Ressource hors périmètre ou lien symbolique.".into());
    }
    Ok(real)
}

pub fn allow_space_assets(app: &AppHandle, space: &SpaceEntry) -> Result<(), String> {
    let root = Path::new(&space.path);
    if !root.is_dir() {
        return Ok(());
    }
    let root = &root.canonicalize().map_err(|e| e.to_string())?;
    match space.kind {
        SpaceKind::Project => {
            let manifest = load_manifest(root);
            let docs_dir = root.join(effective_docs_dir(manifest.as_ref()));
            let assets_dir = root.join(effective_assets_dir(manifest.as_ref()));
            let mut dirs = vec![docs_dir.clone()];
            if assets_dir != docs_dir {
                dirs.push(assets_dir);
            }
            for d in dirs {
                if d.is_dir() {
                    app.asset_protocol_scope()
                        .allow_directory(checked_asset(root, &d)?, true)
                        .map_err(|e| format!("Impossible d'autoriser les assets du projet: {e}"))?;
                }
            }
            for root_file in effective_root_files(manifest.as_ref()) {
                let p = root.join(root_file);
                if p.is_file() {
                    app.asset_protocol_scope()
                        .allow_file(checked_asset(root, &p)?)
                        .map_err(|e| format!("Impossible d'autoriser un fichier racine: {e}"))?;
                }
            }
        }
        SpaceKind::Grimoire | SpaceKind::Sanctuary => {
            app.asset_protocol_scope()
                .allow_directory(root, true)
                .map_err(|e| format!("Impossible d'autoriser les assets du grimoire: {e}"))?;
        }
    }
    Ok(())
}

pub fn build_project_summary(space: &SpaceEntry) -> RepoSummary {
    let root = Path::new(&space.path);
    let manifest = load_manifest(root);
    let initialized = manifest.is_some();
    let name = manifest
        .as_ref()
        .map(|m| m.name.clone())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| space.name.clone());
    let icon = manifest
        .as_ref()
        .map(|m| m.icon.clone())
        .filter(|s| !s.is_empty())
        .or_else(|| space.emoji.clone())
        .unwrap_or_else(|| "📚".to_string());
    let description = manifest
        .as_ref()
        .map(|m| m.description.clone())
        .unwrap_or_default();
    let doc_count = if root.is_dir() {
        count_docs(root, manifest.as_ref())
    } else {
        0
    };
    let git_sum = if root.is_dir() {
        quick_git_summary(root)
    } else {
        Default::default()
    };

    RepoSummary {
        id: space.id.clone(),
        name,
        path: space.path.clone(),
        icon,
        description,
        initialized,
        doc_count,
        is_git_repo: git_sum.is_git_repo,
        branch: git_sum.branch,
        doc_dirty_count: git_sum.doc_dirty_count,
        code_dirty_count: git_sum.code_dirty_count,
        code_commits_since_doc: git_sum.code_commits_since_doc,
        recent_code_files: git_sum.recent_code_files,
        ahead: git_sum.ahead,
        behind: git_sum.behind,
        has_remote: git_sum.has_remote,
        remotes: git_sum.remotes,
        last_commit_message: git_sum.last_commit_message,
        last_commit_timestamp: git_sum.last_commit_timestamp,
        last_opened_at: space.last_opened_at,
    }
}

pub fn rebuild_universal_search_index(cfg: &NookiConfig) -> Result<usize, String> {
    let mut docs = Vec::new();
    for space in &cfg.spaces {
        let root = Path::new(&space.path);
        let space_icon = space.emoji.clone().unwrap_or_else(|| match space.kind {
            SpaceKind::Project => "📚".to_string(),
            SpaceKind::Grimoire => "📓".to_string(),
            SpaceKind::Sanctuary => "🔮".to_string(),
        });

        docs.push(SearchDocument {
            kind: "space".to_string(),
            space_id: space.id.clone(),
            space_name: space.name.clone(),
            space_kind: space.kind,
            rel_path: None,
            title: space.name.clone(),
            body: space.path.clone(),
            icon: space_icon.clone(),
        });

        if !root.is_dir() {
            continue;
        }

        match space.kind {
            SpaceKind::Project if cfg.modules.docs || cfg.modules.git || cfg.modules.tickets => {
                if cfg.modules.docs || cfg.modules.git {
                    let manifest = load_manifest(root);
                    for rf in effective_root_files(manifest.as_ref()) {
                        let abs = root.join(&rf);
                        if let Ok(body) = fs::read_to_string(&abs) {
                            docs.push(SearchDocument {
                                kind: "doc".to_string(),
                                space_id: space.id.clone(),
                                space_name: space.name.clone(),
                                space_kind: SpaceKind::Project,
                                rel_path: Some(rf.clone()),
                                title: rf,
                                body: body.chars().take(12_000).collect(),
                                icon: "📄".to_string(),
                            });
                        }
                    }
                    let docs_dir = root.join(effective_docs_dir(manifest.as_ref()));
                    if docs_dir.is_dir() {
                        if let Ok(notes) = nooki_notes::index_grimoire(&docs_dir, "assets") {
                            for n in notes {
                                let rel = format!(
                                    "{}/{}",
                                    effective_docs_dir(manifest.as_ref()).trim_end_matches('/'),
                                    n.path
                                );
                                let body = fs::read_to_string(root.join(&rel)).unwrap_or_default();
                                docs.push(SearchDocument {
                                    kind: "doc".to_string(),
                                    space_id: space.id.clone(),
                                    space_name: space.name.clone(),
                                    space_kind: SpaceKind::Project,
                                    rel_path: Some(rel),
                                    title: n.title,
                                    body: body.chars().take(12_000).collect(),
                                    icon: "📘".to_string(),
                                });
                            }
                        }
                    }
                }
                if cfg.modules.tickets {
                    if let Ok(board_dir) = nooki_tickets::resolve_board_dir(
                        root,
                        Some(&space.id),
                        space.tickets_storage,
                    ) {
                        if let Ok(snap) = nooki_tickets::load_board_snapshot(
                            &board_dir,
                            space.tickets_storage,
                            &space.name,
                            None,
                        ) {
                            for ticket in snap.tickets {
                                let body = format!(
                                    "{} {} {}",
                                    ticket.description,
                                    ticket.labels.join(" "),
                                    ticket
                                        .acceptance_criteria
                                        .iter()
                                        .map(|c| c.text.as_str())
                                        .collect::<Vec<_>>()
                                        .join(" ")
                                );
                                docs.push(SearchDocument {
                                    kind: "ticket".to_string(),
                                    space_id: space.id.clone(),
                                    space_name: space.name.clone(),
                                    space_kind: SpaceKind::Project,
                                    rel_path: Some(ticket.id.clone()),
                                    title: format!("[{}] {}", ticket.id, ticket.title),
                                    body: body.chars().take(12_000).collect(),
                                    icon: "🎫".to_string(),
                                });
                            }
                        }
                    }
                }
            }
            SpaceKind::Grimoire if cfg.modules.grimoires => {
                let meta = nooki_notes::read_grimoire_meta(root);
                let assets = meta.assets_dir.as_deref().unwrap_or("assets");
                if let Ok(notes) = nooki_notes::index_grimoire(root, assets) {
                    for n in notes {
                        let body = fs::read_to_string(root.join(&n.path)).unwrap_or_default();
                        docs.push(SearchDocument {
                            kind: "note".to_string(),
                            space_id: space.id.clone(),
                            space_name: space.name.clone(),
                            space_kind: SpaceKind::Grimoire,
                            rel_path: Some(n.path),
                            title: n.title,
                            body: body.chars().take(12_000).collect(),
                            icon: "📝".to_string(),
                        });
                    }
                }
            }
            SpaceKind::Sanctuary if cfg.modules.sanctuary => {
                if let Ok(entries) = nooki_notes::list_dump_entries(root) {
                    for e in entries {
                        let title: String = e
                            .content
                            .lines()
                            .next()
                            .unwrap_or("Pensée")
                            .chars()
                            .take(64)
                            .collect();
                        docs.push(SearchDocument {
                            kind: "dump".to_string(),
                            space_id: space.id.clone(),
                            space_name: space.name.clone(),
                            space_kind: SpaceKind::Sanctuary,
                            rel_path: Some(e.file_path),
                            title,
                            body: e.content,
                            icon: "🔮".to_string(),
                        });
                    }
                }
            }
            _ => {}
        }
    }

    let count = docs.len();
    let mut idx = UniversalSearchIndex::open_default()?;
    idx.replace_all(&docs)?;
    Ok(count)
}

#[test]
fn assets_must_be_contained_without_aliases() {
    let root = std::env::temp_dir()
        .canonicalize()
        .unwrap()
        .join(uuid::Uuid::new_v4().to_string());
    let docs = root.join("docs");
    fs::create_dir_all(&docs).unwrap();
    assert!(checked_asset(&root, &docs).is_ok());
    assert!(checked_asset(&root, &root).is_err());
    assert!(checked_asset(&root, &root.join("..")).is_err());
    #[cfg(unix)]
    {
        let link = root.join("assets");
        std::os::unix::fs::symlink(&docs, &link).unwrap();
        assert!(checked_asset(&root, &link).is_err());
    }
    fs::remove_dir_all(&root).unwrap();
}
