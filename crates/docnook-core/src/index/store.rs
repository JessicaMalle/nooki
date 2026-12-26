use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};

use crate::index::ast::IndexedSymbol;
use crate::index::IndexedFile;

const SCHEMA_VERSION: i64 = 1;

pub struct IndexStore {
    conn: Connection,
}

pub fn repo_cache_dir(repo_root: &Path) -> Result<PathBuf, String> {
    let canon = fs::canonicalize(repo_root).unwrap_or_else(|_| repo_root.to_path_buf());
    let mut hasher = Sha256::new();
    hasher.update(canon.to_string_lossy().as_bytes());
    let digest = format!("{:x}", hasher.finalize());
    let base = dirs::cache_dir()
        .or_else(dirs::config_dir)
        .ok_or_else(|| "Dossier cache introuvable".to_string())?;
    let dir = base.join("docnook").join("repos").join(&digest[..16]);
    fs::create_dir_all(&dir).map_err(|e| format!("Impossible de créer le cache index: {e}"))?;
    Ok(dir)
}

impl IndexStore {
    pub fn open(repo_root: &Path) -> Result<Self, String> {
        let dir = repo_cache_dir(repo_root)?;
        Self::open_at(&dir.join("state.db"))
    }

    pub fn open_at(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Impossible de créer le dossier SQLite: {e}"))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Impossible d'ouvrir la base SQLite d'index: {e}"))?;
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS meta (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS indexed_files (
                rel_path TEXT PRIMARY KEY,
                language TEXT NOT NULL,
                size_bytes INTEGER NOT NULL,
                mtime_secs INTEGER NOT NULL,
                content_hash TEXT NOT NULL,
                line_count INTEGER NOT NULL,
                is_entrypoint INTEGER NOT NULL,
                symbols_json TEXT NOT NULL,
                imports_json TEXT NOT NULL
            );",
        )
        .map_err(|e| format!("Initialisation schéma SQLite impossible: {e}"))?;

        let existing_version: Option<i64> = conn
            .query_row(
                "SELECT value FROM meta WHERE key = 'schema_version'",
                [],
                |row| row.get::<_, String>(0),
            )
            .ok()
            .and_then(|s| s.parse::<i64>().ok());

        if existing_version != Some(SCHEMA_VERSION) {
            let _ = conn.execute("DELETE FROM indexed_files", []);
            let _ = conn.execute(
                "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?1)",
                params![SCHEMA_VERSION.to_string()],
            );
        }

        Ok(Self { conn })
    }

    pub fn load_all(&self) -> Result<HashMap<String, IndexedFile>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT rel_path, language, size_bytes, mtime_secs, content_hash,
                        line_count, is_entrypoint, symbols_json, imports_json
                 FROM indexed_files",
            )
            .map_err(|e| format!("Lecture cache SQLite impossible: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                let rel_path: String = row.get(0)?;
                let language: String = row.get(1)?;
                let size_bytes: i64 = row.get(2)?;
                let mtime_secs: i64 = row.get(3)?;
                let content_hash: String = row.get(4)?;
                let line_count: i64 = row.get(5)?;
                let is_entrypoint: i64 = row.get(6)?;
                let symbols_json: String = row.get(7)?;
                let imports_json: String = row.get(8)?;
                Ok((
                    rel_path,
                    language,
                    size_bytes,
                    mtime_secs,
                    content_hash,
                    line_count,
                    is_entrypoint,
                    symbols_json,
                    imports_json,
                ))
            })
            .map_err(|e| format!("Itération cache SQLite impossible: {e}"))?;

        let mut map = HashMap::new();
        for row in rows.flatten() {
            let symbols: Vec<IndexedSymbol> = serde_json::from_str(&row.7).unwrap_or_default();
            let imports: Vec<String> = serde_json::from_str(&row.8).unwrap_or_default();
            map.insert(
                row.0.clone(),
                IndexedFile {
                    rel_path: row.0,
                    language: row.1,
                    size_bytes: row.2.max(0) as u64,
                    mtime_secs: row.3,
                    content_hash: row.4,
                    line_count: row.5.max(0) as usize,
                    is_entrypoint: row.6 != 0,
                    symbols,
                    imports,
                },
            );
        }

        Ok(map)
    }

    pub fn save_batch(
        &mut self,
        upserts: &[IndexedFile],
        current_paths: &HashSet<String>,
        existing_paths: &HashSet<String>,
    ) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("Transaction SQLite impossible: {e}"))?;

        {
            let mut stmt = tx
                .prepare(
                    "INSERT OR REPLACE INTO indexed_files
                     (rel_path, language, size_bytes, mtime_secs, content_hash,
                      line_count, is_entrypoint, symbols_json, imports_json)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                )
                .map_err(|e| format!("Préparation upsert SQLite impossible: {e}"))?;

            for file in upserts {
                let symbols_json =
                    serde_json::to_string(&file.symbols).unwrap_or_else(|_| "[]".to_string());
                let imports_json =
                    serde_json::to_string(&file.imports).unwrap_or_else(|_| "[]".to_string());
                stmt.execute(params![
                    file.rel_path,
                    file.language,
                    file.size_bytes as i64,
                    file.mtime_secs,
                    file.content_hash,
                    file.line_count as i64,
                    if file.is_entrypoint { 1_i64 } else { 0_i64 },
                    symbols_json,
                    imports_json,
                ])
                .map_err(|e| format!("Écriture index SQLite impossible: {e}"))?;
            }
        }

        {
            let mut del = tx
                .prepare("DELETE FROM indexed_files WHERE rel_path = ?1")
                .map_err(|e| format!("Préparation delete SQLite impossible: {e}"))?;
            for old_path in existing_paths {
                if !current_paths.contains(old_path) {
                    let _ = del.execute(params![old_path]);
                }
            }
        }

        tx.commit()
            .map_err(|e| format!("Commit SQLite impossible: {e}"))?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn persists_and_prunes_indexed_files() {
        let dir = tempdir().unwrap();
        let db = dir.path().join("state.db");
        let mut store = IndexStore::open_at(&db).unwrap();

        let f1 = IndexedFile {
            rel_path: "src/lib.rs".to_string(),
            language: "rust".to_string(),
            size_bytes: 120,
            mtime_secs: 1000,
            content_hash: "abc".to_string(),
            line_count: 10,
            is_entrypoint: true,
            symbols: vec![],
            imports: vec!["crate::docs".to_string()],
        };
        let f2 = IndexedFile {
            rel_path: "src/old.rs".to_string(),
            language: "rust".to_string(),
            size_bytes: 40,
            mtime_secs: 1000,
            content_hash: "def".to_string(),
            line_count: 5,
            is_entrypoint: false,
            symbols: vec![],
            imports: vec![],
        };

        let all: HashSet<String> = ["src/lib.rs", "src/old.rs"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        store
            .save_batch(&[f1.clone(), f2], &all, &HashSet::new())
            .unwrap();
        let loaded = store.load_all().unwrap();
        assert_eq!(loaded.len(), 2);

        // Prune src/old.rs
        let keep: HashSet<String> = ["src/lib.rs".to_string()].into_iter().collect();
        store.save_batch(&[], &keep, &all).unwrap();
        let loaded2 = store.load_all().unwrap();
        assert_eq!(loaded2.len(), 1);
        assert!(loaded2.contains_key("src/lib.rs"));
    }
}
