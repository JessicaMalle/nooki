use crate::{access, journal, records, Database};
use nooki_collab::{err, id, Record, Result};
use rusqlite::params;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    fs::File,
    io::Read,
    path::Path,
};

#[derive(Deserialize)]
struct Archive {
    manifest: Value,
    records: Vec<Record>,
    files: Vec<Attachment>,
}
#[derive(Deserialize)]
struct Attachment {
    id: String,
    data: String,
}

impl Database {
    /// Operator-only. Imports never grant access to existing users or modify another project.
    pub fn import_archive(&mut self, path: &Path, name: &str) -> Result<Value> {
        const MAX: u64 = 256_000_000;
        let mut bytes = Vec::new();
        File::open(path)
            .map_err(err)?
            .take(MAX + 1)
            .read_to_end(&mut bytes)
            .map_err(err)?;
        if bytes.len() as u64 > MAX {
            return Err("Archive trop volumineuse".into());
        }
        let Archive {
            manifest,
            mut records,
            files,
        } = serde_json::from_slice(&bytes).map_err(err)?;
        if manifest["format"] != "nooki-project"
            || manifest["version"] != 1
            || manifest["encoding"] != "base64"
        {
            return Err("Format d’archive incompatible".into());
        }
        let mut attachments = HashMap::new();
        let mut size = 0;
        for file in files {
            size += file.data.len();
            if size > 128_000_000
                || !(1..=12_000_000).contains(&file.data.len())
                || attachments.insert(file.id, file.data).is_some()
            {
                return Err("Fichier dupliqué ou quota dépassé".into());
            }
        }
        let name = access::field(&json!({"name":name}), "name")?.to_owned();
        let tx = self.conn.transaction().map_err(err)?;
        let frozen: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM meta WHERE k='read_only' AND v='1')",
                [],
                |row| row.get(0),
            )
            .map_err(err)?;
        if frozen {
            return Err("Serveur en lecture seule".into());
        }
        let team = id();
        let project = id();
        let modules = json!({"ticket":4,"page":4,"note":4,"file":4,"task":4});
        tx.execute(
            "INSERT INTO teams(id,name,owner) VALUES(?,'Import','owner')",
            [&team],
        )
        .map_err(err)?;
        tx.execute(
            "INSERT INTO projects(id,name,team,rights) VALUES(?,?,?,?)",
            params![project, name, team, modules.to_string()],
        )
        .map_err(err)?;
        let access = access::access(&tx, "owner", &project)?;
        let publish = |edit: &Record, base: Option<&Record>| -> Result<()> {
            let reply = records::mutate(
                &tx,
                &self.dir,
                &project,
                "owner",
                &access,
                &json!({"change":{"key":id(),"edit":edit,"base":base}}),
            )?;
            if reply["status"] != "accepted" {
                return Err("Collision dans l’archive".into());
            }
            Ok(())
        };
        records.sort_by_key(|r| match r.kind.as_str() {
            "column" | "sprint" => 0,
            "ticket" => 1,
            "comment" => 3,
            _ => 2,
        });
        let mut closed = vec![];
        let mut ids = HashSet::new();
        let mut total = 0;
        let mut skipped = 0;
        for mut item in records {
            if item.deleted || item.fields.contains_key("internal") || !ids.insert(item.id.clone())
            {
                return Err("Élément privé, supprimé ou dupliqué".into());
            }
            match item.kind.as_str() {
                "git" => {
                    skipped += 1;
                    continue;
                }
                "comment" if item.fields.get("module") == Some(&json!("git")) => {
                    skipped += 1;
                    continue;
                }
                "column" | "ticket" | "task" | "note" | "page" | "comment" => {}
                "sprint" => {
                    // Close after linking the historical tickets. New links to closed sprints are forbidden.
                    if item.fields.get("state") == Some(&json!("closed")) {
                        closed.push(item.id.clone());
                        item.fields.insert("state".into(), "planned".into());
                    }
                }
                "file" => {
                    let data = attachments.remove(&item.id).ok_or("Fichier manquant")?;
                    let raw_len = crate::blobs::write_finalized_blob_from_b64(
                        &self.dir, &project, &item.id, &data,
                    )?;
                    tx.execute(
                        "INSERT INTO blobs(project,id,owner,data,size,received,raw_size,finalized,updated) VALUES(?,?,'owner','',?,?,?,1,unixepoch())",
                        params![project, item.id, data.len() as i64, data.len() as i64, raw_len as i64],
                    )
                    .map_err(err)?;
                }
                _ => return Err("Type non importable".into()),
            }
            item.revision = 0;
            for key in ["author", "number", "request", "assignee", "agent"] {
                item.fields.remove(key);
            }
            publish(&item, None)?;
            total += 1;
        }
        if !attachments.is_empty() {
            return Err("Fichier sans référence".into());
        }
        for key in closed {
            let base = journal::read(&tx, &project, &key, None)?.ok_or("Sprint absent")?;
            let mut edit = base.clone();
            edit.fields.insert("state".into(), "closed".into());
            publish(&edit, Some(&base))?;
        }
        tx.commit().map_err(err)?;
        Ok(json!({"project":project,"imported":total,"skippedGit":skipped}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fresh_instance_preserves_links_and_rejects_bad_archive_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("archive.json");
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let hash = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb";
        let mut archive = json!({"manifest":{"format":"nooki-project","version":1,"encoding":"base64"},"records":[
 {"kind":"comment","id":"c","revision":2,"fields":{"title":"Hi","parent":"t","module":"ticket"}},
 {"kind":"task","id":"a","revision":4,"fields":{"title":"Task","ticket":"t"}},
 {"kind":"ticket","id":"t","revision":3,"fields":{"title":"Old","sprint":"sprint:s"}},
 {"kind":"sprint","id":"sprint:s","revision":2,"fields":{"title":"Finished","state":"closed"}},
 {"kind":"file","id":hash,"revision":1,"fields":{"title":"File"}}],
 "files":[{"id":hash,"data":"Yg=="}]});
        let write = |v: &Value| std::fs::write(&path, v.to_string()).unwrap();
        write(&archive);
        assert!(db.import_archive(&path, "Test").is_err());
        assert_eq!(
            db.action(&owner, json!({"action":"list"})).unwrap()["projects"],
            json!([])
        );
        archive["files"][0]["data"] = "YQ==".into();
        write(&archive);
        let result = db.import_archive(&path, "Test").unwrap();
        assert_eq!(result["imported"], 5);
        let p = &result["project"];
        let data = db
            .action(&owner, json!({"action":"changes","project":p}))
            .unwrap();
        let fields = |id: &str| {
            data["page"]["records"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| r["id"] == id)
                .unwrap()["fields"]
                .clone()
        };
        assert_eq!(fields("a")["ticket"], "t");
        assert_eq!(fields("c")["parent"], "t");
        assert_eq!(fields("t")["sprint"], "sprint:s");
        assert_eq!(fields("sprint:s")["state"], "closed");
        assert_eq!(
            db.action(&owner, json!({"action":"download","project":p,"id":hash}))
                .unwrap()["data"],
            "YQ=="
        );
        db.set_read_only(true).unwrap();
        assert!(db.import_archive(&path, "Test").is_err());
    }
}
