use std::fs;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};

use crate::models::{SpaceKind, UniversalSearchHit};

pub struct SearchDocument {
    pub kind: String,
    pub space_id: String,
    pub space_name: String,
    pub space_kind: SpaceKind,
    pub rel_path: Option<String>,
    pub title: String,
    pub body: String,
    pub icon: String,
}

pub struct UniversalSearchIndex {
    conn: Connection,
}

fn default_search_db_path() -> Result<PathBuf, String> {
    let base = dirs::cache_dir()
        .or_else(dirs::config_dir)
        .ok_or_else(|| "Dossier cache introuvable".to_string())?;
    let dir = base.join("nooki");
    fs::create_dir_all(&dir).map_err(|e| format!("Impossible de créer le cache recherche: {e}"))?;
    Ok(dir.join("search.db"))
}

fn kind_to_str(kind: SpaceKind) -> &'static str {
    match kind {
        SpaceKind::Project => "project",
        SpaceKind::Grimoire => "grimoire",
        SpaceKind::Sanctuary => "sanctuary",
    }
}

fn str_to_kind(raw: &str) -> SpaceKind {
    match raw {
        "grimoire" => SpaceKind::Grimoire,
        "sanctuary" => SpaceKind::Sanctuary,
        _ => SpaceKind::Project,
    }
}

fn sanitize_fts_query(raw: &str) -> String {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .map(|tok| {
            tok.chars()
                .filter(|c| c.is_alphanumeric() || *c == '_' || *c == '-')
                .collect::<String>()
        })
        .filter(|tok| !tok.is_empty())
        .map(|tok| format!("\"{tok}\"*"))
        .collect();
    tokens.join(" ")
}

impl UniversalSearchIndex {
    pub fn open_default() -> Result<Self, String> {
        Self::open_at(&default_search_db_path()?)
    }

    pub fn open_at(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Impossible de créer le dossier SQLite: {e}"))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Impossible d'ouvrir l'index FTS5: {e}"))?;
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");

        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
                kind UNINDEXED,
                space_id UNINDEXED,
                space_name,
                space_kind UNINDEXED,
                rel_path UNINDEXED,
                title,
                body,
                icon UNINDEXED,
                tokenize = 'unicode61 remove_diacritics 2'
            );",
        )
        .map_err(|e| format!("Initialisation table FTS5 impossible: {e}"))?;

        Ok(Self { conn })
    }

    pub fn replace_all(&mut self, docs: &[SearchDocument]) -> Result<(), String> {
        let tx = self
            .conn
            .transaction()
            .map_err(|e| format!("Transaction FTS5 impossible: {e}"))?;
        tx.execute("DELETE FROM search_fts", [])
            .map_err(|e| format!("Nettoyage FTS5 impossible: {e}"))?;
        {
            let mut stmt = tx
                .prepare(
                    "INSERT INTO search_fts
                     (kind, space_id, space_name, space_kind, rel_path, title, body, icon)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                )
                .map_err(|e| format!("Préparation insertion FTS5 impossible: {e}"))?;
            for d in docs {
                stmt.execute(params![
                    d.kind,
                    d.space_id,
                    d.space_name,
                    kind_to_str(d.space_kind),
                    d.rel_path.as_deref().unwrap_or(""),
                    d.title,
                    d.body,
                    d.icon,
                ])
                .map_err(|e| format!("Insertion FTS5 impossible: {e}"))?;
            }
        }
        tx.commit()
            .map_err(|e| format!("Commit FTS5 impossible: {e}"))?;
        Ok(())
    }

    pub fn query(&self, raw_query: &str, limit: usize) -> Result<Vec<UniversalSearchHit>, String> {
        let fts_q = sanitize_fts_query(raw_query);
        if fts_q.is_empty() {
            return Ok(Vec::new());
        }

        let mut stmt = self
            .conn
            .prepare(
                "SELECT kind, space_id, space_name, space_kind, rel_path, title,
                        snippet(search_fts, 6, '', '', '…', 18) AS snip,
                        icon, bm25(search_fts, 0.0, 0.0, 2.0, 0.0, 0.0, 5.0, 1.0, 0.0) AS rank
                 FROM search_fts
                 WHERE search_fts MATCH ?1
                 ORDER BY rank ASC
                 LIMIT ?2",
            )
            .map_err(|e| format!("Requête FTS5 impossible: {e}"))?;

        let rows = stmt
            .query_map(params![fts_q, limit.clamp(1, 100) as i64], |row| {
                let rel: String = row.get(4)?;
                Ok(UniversalSearchHit {
                    kind: row.get(0)?,
                    space_id: row.get(1)?,
                    space_name: row.get(2)?,
                    space_kind: str_to_kind(&row.get::<_, String>(3)?),
                    rel_path: if rel.is_empty() { None } else { Some(rel) },
                    title: row.get(5)?,
                    snippet: row.get(6)?,
                    icon: row.get(7)?,
                    score: -row.get::<_, f64>(8).unwrap_or(0.0),
                })
            })
            .map_err(|e| format!("Lecture résultats FTS5 impossible: {e}"))?;

        Ok(rows.flatten().collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn indexes_and_searches_across_spaces_with_diacritics() {
        let dir = tempdir().unwrap();
        let mut idx = UniversalSearchIndex::open_at(&dir.path().join("search.db")).unwrap();
        idx.replace_all(&[
            SearchDocument {
                kind: "doc".to_string(),
                space_id: "p1".to_string(),
                space_name: "Starlight Bakery".to_string(),
                space_kind: SpaceKind::Project,
                rel_path: Some("docs/02-architecture/index.md".to_string()),
                title: "Architecture technique".to_string(),
                body: "Le moteur utilise Tree-sitter et une mémoire partagée.".to_string(),
                icon: "🏗️".to_string(),
            },
            SearchDocument {
                kind: "dump".to_string(),
                space_id: "s1".to_string(),
                space_name: "Sas de décharge".to_string(),
                space_kind: SpaceKind::Sanctuary,
                rel_path: Some("thoughts/001.md".to_string()),
                title: "Idée inventaire".to_string(),
                body: "Refaire le système d'inventaire du jeu Godot.".to_string(),
                icon: "🔮".to_string(),
            },
        ])
        .unwrap();

        let hits = idx.query("memoire", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].title, "Architecture technique");

        let hits2 = idx.query("Godot", 10).unwrap();
        assert_eq!(hits2.len(), 1);
        assert_eq!(hits2[0].kind, "dump");
    }
}
