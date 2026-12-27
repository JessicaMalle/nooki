pub mod ast;
pub mod repomap;
pub mod scanner;
pub mod store;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::Instant;

use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::git::quick_git_summary;
use crate::index::ast::{extract_file_ast, IndexedSymbol};
use crate::index::repomap::{build_dependency_graph, compute_pagerank, render_repo_map};
use crate::index::scanner::scan_repo_files;
use crate::index::store::IndexStore;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct IndexedFile {
    pub rel_path: String,
    pub language: String,
    pub size_bytes: u64,
    pub mtime_secs: i64,
    pub content_hash: String,
    pub line_count: usize,
    pub is_entrypoint: bool,
    pub symbols: Vec<IndexedSymbol>,
    pub imports: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct IndexStats {
    pub total_files: usize,
    pub parsed_files: usize,
    pub cached_files: usize,
    pub total_symbols: usize,
    pub total_edges: usize,
    pub elapsed_ms: u64,
    pub languages: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoIndexSummary {
    pub stats: IndexStats,
    pub top_files: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct RepoIndex {
    pub indexed_at: i64,
    pub files: Vec<IndexedFile>,
    pub edges: Vec<(String, String)>,
    pub ranks: HashMap<String, f64>,
    pub stats: IndexStats,
}

impl RepoIndex {
    pub fn render_map(&self, focus_paths: &[String], max_chars: usize) -> String {
        render_repo_map(&self.files, &self.ranks, focus_paths, max_chars)
    }

    pub fn file_by_path(&self, rel_path: &str) -> Option<&IndexedFile> {
        self.files.iter().find(|f| f.rel_path == rel_path)
    }

    pub fn summary(&self) -> RepoIndexSummary {
        let mut ranked: Vec<(&str, f64)> = self
            .files
            .iter()
            .filter(|f| f.language != "markdown")
            .map(|f| {
                (
                    f.rel_path.as_str(),
                    self.ranks.get(&f.rel_path).copied().unwrap_or(0.0),
                )
            })
            .collect();
        ranked.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        let top_files = ranked
            .into_iter()
            .take(12)
            .map(|(p, _)| p.to_string())
            .collect();
        RepoIndexSummary {
            stats: self.stats.clone(),
            top_files,
        }
    }
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;

    let mut hasher = Sha256::new();
    hasher.update(bytes);
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(digest.len() * 2);
    for byte in digest {
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

pub fn index_repository_with_store(
    repo_root: &Path,
    extra_ignore_globs: &[String],
    mut store: Option<IndexStore>,
) -> Result<RepoIndex, String> {
    if !repo_root.is_dir() {
        return Err("Dossier du dépôt introuvable".to_string());
    }
    let started = Instant::now();
    let scanned = scan_repo_files(repo_root, extra_ignore_globs);

    let cached_map = store
        .as_ref()
        .and_then(|s| s.load_all().ok())
        .unwrap_or_default();
    let existing_paths: HashSet<String> = cached_map.keys().cloned().collect();
    let mut current_paths: HashSet<String> = HashSet::with_capacity(scanned.len());

    let mut files = Vec::with_capacity(scanned.len());
    let mut upserts = Vec::new();
    let mut parsed_files = 0usize;
    let mut cached_files = 0usize;
    let mut total_symbols = 0usize;
    let mut languages: HashMap<String, usize> = HashMap::new();

    for sf in scanned {
        current_paths.insert(sf.rel_path.clone());
        *languages.entry(sf.language.clone()).or_insert(0) += 1;

        if let Some(prev) = cached_map.get(&sf.rel_path) {
            if prev.mtime_secs == sf.mtime_secs
                && prev.size_bytes == sf.size_bytes
                && prev.language == sf.language
            {
                cached_files += 1;
                total_symbols += prev.symbols.len();
                files.push(prev.clone());
                continue;
            }
        }

        let Ok(raw_bytes) = fs::read(&sf.abs_path) else {
            continue;
        };
        let Ok(content) = String::from_utf8(raw_bytes) else {
            continue;
        };

        let content_hash = sha256_hex(content.as_bytes());
        let extracted = extract_file_ast(&content, &sf.language);
        parsed_files += 1;
        total_symbols += extracted.symbols.len();

        let indexed = IndexedFile {
            rel_path: sf.rel_path,
            language: sf.language,
            size_bytes: sf.size_bytes,
            mtime_secs: sf.mtime_secs,
            content_hash,
            line_count: extracted.line_count,
            is_entrypoint: sf.is_entrypoint,
            symbols: extracted.symbols,
            imports: extracted.imports,
        };
        upserts.push(indexed.clone());
        files.push(indexed);
    }

    if let Some(ref mut s) = store {
        if !upserts.is_empty() || existing_paths.len() != current_paths.len() {
            let _ = s.save_batch(&upserts, &current_paths, &existing_paths);
        }
    }

    let git_sum = quick_git_summary(repo_root);
    let edges = build_dependency_graph(&files);
    let ranks = compute_pagerank(&files, &edges, &git_sum.recent_code_files);
    let elapsed_ms = started.elapsed().as_millis() as u64;

    let stats = IndexStats {
        total_files: files.len(),
        parsed_files,
        cached_files,
        total_symbols,
        total_edges: edges.len(),
        elapsed_ms,
        languages,
    };

    Ok(RepoIndex {
        indexed_at: Utc::now().timestamp(),
        files,
        edges,
        ranks,
        stats,
    })
}

pub fn index_repository(repo_root: &Path) -> Result<RepoIndex, String> {
    let store = IndexStore::open(repo_root).ok();
    index_repository_with_store(repo_root, &[], store)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn incremental_index_reuses_sqlite_cache_on_second_pass() {
        let dir = tempdir().unwrap();
        let cache_dir = tempdir().unwrap();
        let db_path = cache_dir.path().join("state.db");

        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(
            dir.path().join("src/lib.rs"),
            "pub mod engine;\npub fn boot() {}\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("src/engine.rs"),
            "pub struct Engine;\npub fn run() {}\n",
        )
        .unwrap();

        let store1 = IndexStore::open_at(&db_path).unwrap();
        let first = index_repository_with_store(dir.path(), &[], Some(store1)).unwrap();
        assert_eq!(first.stats.total_files, 2);
        assert_eq!(first.stats.parsed_files, 2);
        assert_eq!(first.stats.cached_files, 0);
        assert!(first.stats.total_symbols >= 4);
        assert_eq!(first.edges.len(), 1);

        let store2 = IndexStore::open_at(&db_path).unwrap();
        let second = index_repository_with_store(dir.path(), &[], Some(store2)).unwrap();
        assert_eq!(second.stats.total_files, 2);
        assert_eq!(second.stats.parsed_files, 0);
        assert_eq!(second.stats.cached_files, 2);
    }

    #[test]
    fn dogfoods_docnook_repository_fast_and_extracts_symbols() {
        // Locate workspace root relative to crates/docnook-core
        let repo_root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .and_then(Path::parent)
            .unwrap();
        let cache_dir = tempdir().unwrap();
        let store = IndexStore::open_at(&cache_dir.path().join("dogfood.db")).unwrap();

        let idx = index_repository_with_store(repo_root, &[], Some(store)).unwrap();
        assert!(idx.stats.total_files >= 25);
        assert!(idx.stats.total_symbols >= 80);
        assert!(idx.stats.total_edges >= 10);

        let tauri_cmds: Vec<&str> = idx
            .files
            .iter()
            .flat_map(|f| f.symbols.iter())
            .filter(|s| s.kind == "tauri_command")
            .map(|s| s.name.as_str())
            .collect();
        assert!(tauri_cmds.contains(&"start_ai_edit_job"));
        assert!(tauri_cmds.contains(&"refresh_repo_tree"));

        let map = idx.render_map(&[], 8_000);
        assert!(map.contains("src-tauri/src/lib.rs") || map.contains("crates/docnook-core"));
    }
}
