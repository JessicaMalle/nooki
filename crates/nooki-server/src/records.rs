use crate::{
    access::{Access, DENIED},
    blobs, journal,
};
use nooki_collab::{err, Change, Page, Record, Result, PROTOCOL};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};
use std::path::Path;

pub fn max_file_encoded_bytes() -> i64 {
    std::env::var("NOOKI_MAX_FILE_BYTES")
        .ok()
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|n| (1_000_000..=256_000_000).contains(n))
        .unwrap_or(12_000_000)
}

pub fn project_quota_bytes() -> i64 {
    std::env::var("NOOKI_PROJECT_QUOTA_BYTES")
        .ok()
        .and_then(|s| s.parse::<i64>().ok())
        .filter(|n| (10_000_000..=10_000_000_000).contains(n))
        .unwrap_or(128_000_000)
}

fn module(r: &Record) -> &str {
    match r.kind.as_str() {
        "column" | "sprint" => "ticket",
        "comment" => r
            .fields
            .get("module")
            .and_then(Value::as_str)
            .unwrap_or_default(),
        other => other,
    }
}

fn visible(access: &Access, r: &Record, user: &str) -> bool {
    if module(r) == "git"
        && (access.level("ticket") == 0
            || !access.repositories.as_array().is_some_and(|repos| {
                repos
                    .iter()
                    .any(|repo| Some(&repo["id"]) == r.fields.get("repo"))
            }))
    {
        return false;
    }
    if r.kind == "chat"
        && r.fields
            .get("recipients")
            .and_then(Value::as_str)
            .is_some_and(|s| !s.is_empty() && !s.split(',').any(|person| person == user))
    {
        return false;
    }
    access.level(module(r)) > 0 && (access.owner || r.fields.get("internal").is_none())
}

fn validate(
    tx: &Transaction<'_>,
    data_dir: &Path,
    project: &str,
    user: &str,
    access: &Access,
    r: &mut Record,
    old: Option<&Record>,
) -> Result<()> {
    if !r.fields.values().all(Value::is_string)
        || r.fields.len() > 32
        || !matches!(
            r.kind.as_str(),
            "ticket"
                | "task"
                | "comment"
                | "page"
                | "note"
                | "file"
                | "chat"
                | "portal"
                | "git"
                | "column"
                | "sprint"
        )
    {
        return Err("Objet invalide".into());
    }
    if r.fields
        .get("title")
        .and_then(Value::as_str)
        .is_none_or(|s| {
            s.trim().is_empty() || s.chars().count() > if r.kind == "comment" { 32000 } else { 500 }
        })
    {
        return Err("Titre invalide".into());
    }
    if old.is_some_and(|o| o.fields.get("internal") != r.fields.get("internal")) {
        return Err(DENIED.into());
    }
    if let Some(base) = old {
        for field in ["author", "number", "parent", "module", "repo", "request"] {
            if r.fields.get(field) != base.fields.get(field) {
                return Err(DENIED.into());
            }
        }
    } else {
        r.fields.remove("number");
        r.fields.insert("author".into(), user.into());
    }
    if r.kind == "git" {
        let ticket = r
            .fields
            .get("ticket")
            .and_then(Value::as_str)
            .ok_or(DENIED)?;
        let linked = journal::read(tx, project, ticket, None)?.ok_or(DENIED)?;
        let hash = r
            .fields
            .get("commit")
            .and_then(Value::as_str)
            .ok_or(DENIED)?;
        if old.is_some()
            || !matches!(hash.len(), 40 | 64)
            || !hash.bytes().all(|b| b.is_ascii_hexdigit())
            || linked.kind != "ticket"
            || linked.deleted
            || !visible(access, &linked, user)
            || linked.fields.contains_key("internal")
        {
            return Err(DENIED.into());
        }
    }
    if r.kind == "portal" {
        if old.is_none() {
            r.fields
                .retain(|k, _| matches!(k.as_str(), "title" | "description" | "type" | "author"));
            if !matches!(
                r.fields.get("type").and_then(Value::as_str),
                Some("delivery" | "request")
            ) {
                return Err(DENIED.into());
            }
        }
        if let Some(previous) = old {
            if access.owner {
                if r.fields.get("type") != previous.fields.get("type") {
                    return Err(DENIED.into());
                }
                r.fields.remove("decision");
                r.fields.remove("reviewer");
                r.fields.remove("reviewedAt");
                r.fields.remove("reviewedRevision");
                r.fields.remove("feedback");
            } else {
                if r.deleted
                    || previous.fields.get("type").and_then(Value::as_str) != Some("delivery")
                    || previous.fields.contains_key("decision")
                    || !matches!(
                        r.fields.get("decision").and_then(Value::as_str),
                        Some("accepted" | "changes")
                    )
                    || previous
                        .fields
                        .iter()
                        .any(|(k, v)| r.fields.get(k) != Some(v))
                    || r.fields.keys().any(|k| {
                        !previous.fields.contains_key(k)
                            && !matches!(k.as_str(), "decision" | "feedback")
                    })
                {
                    return Err(DENIED.into());
                }
                r.fields.insert("reviewer".into(), user.into());
                let at: String = tx
                    .query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |row| {
                        row.get(0)
                    })
                    .map_err(err)?;
                r.fields.insert("reviewedAt".into(), at.into());
                r.fields.insert(
                    "reviewedRevision".into(),
                    previous.revision.to_string().into(),
                );
            }
        } else if r.fields.get("type").and_then(Value::as_str) == Some("request") {
            if access.level("portal") < 2 {
                return Err(DENIED.into());
            }
            let mut fields = r.fields.clone();
            fields.retain(|k, _| matches!(k.as_str(), "title" | "description"));
            fields.insert("status".into(), "backlog".into());
            fields.insert("request".into(), r.id.clone().into());
            let ticket = Record {
                id: nooki_collab::id(),
                kind: "ticket".into(),
                fields,
                revision: 0,
                deleted: false,
            };
            let op = Change {
                key: nooki_collab::id(),
                base: None,
                edit: ticket,
                dependencies: vec![],
            };
            journal::append(tx, project, user, &op, |t, old| {
                validate(tx, data_dir, project, user, access, t, old)
            })?;
        } else if !access.owner {
            return Err(DENIED.into());
        }
    }
    if r.kind == "chat" {
        if let Some(file) = r.fields.get("attachment").and_then(Value::as_str) {
            let linked = journal::read(tx, project, file, None)?.ok_or(DENIED)?;
            if access.level("chat") < 3
                || linked.deleted
                || linked.kind != "file"
                || !visible(access, &linked, user)
                || linked.fields.contains_key("internal")
            {
                return Err(DENIED.into());
            }
        }
        if old.is_some() {
            return Err("Un message publié est immuable".into());
        }
        if let Some(people) = r
            .fields
            .get("recipients")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            if people.len() > 4096 || !people.split(',').any(|v| v == user) {
                return Err(DENIED.into());
            }
            let contacts = crate::chat::directory(tx, project, user)?;
            for person in people.split(',') {
                if !contacts
                    .as_array()
                    .is_some_and(|list| list.iter().any(|entry| entry["id"] == person))
                {
                    return Err(DENIED.into());
                }
            }
        } else {
            let room = r
                .fields
                .get("channel")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty() && s.len() <= 128)
                .ok_or("Salon invalide")?
                .to_owned();
            if room != "général" && access.level("chat") < 4 {
                let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM events WHERE project=? AND json_extract(body,'$.kind')='chat' AND json_extract(body,'$.fields.channel')=? AND coalesce(json_extract(body,'$.fields.recipients'),'')='')",params![project,room],|row|row.get(0)).map_err(err)?;
                if !exists {
                    return Err("Création du salon réservée aux gestionnaires".into());
                }
            }
            r.fields.insert("channel".into(), room.into());
        }
        r.fields.insert(
            "sent".into(),
            tx.query_row("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now')", [], |row| {
                row.get::<_, String>(0)
            })
            .map_err(err)?
            .into(),
        );
    }
    if r.kind == "file" {
        if old.is_some() {
            return Err("Fichier incomplet ou déjà publié".into());
        }
        let (size, received, raw_size, finalized): (i64, i64, i64, i64) = tx
            .query_row(
                "SELECT size, received, raw_size, finalized FROM blobs WHERE project=? AND id=? AND owner=?",
                params![project, r.id, user],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|_| "Fichier incomplet")?;
        if finalized == 1 {
            if raw_size <= 0 || !blobs::blob_path(data_dir, project, &r.id)?.is_file() {
                return Err("Fichier incomplet".into());
            }
            r.fields.insert("hash".into(), r.id.clone().into());
            r.fields.insert("size".into(), raw_size.to_string().into());
        } else {
            if received != size {
                return Err("Fichier incomplet".into());
            }
            let (hash, raw_len) = blobs::finalize_staging_to_blob(data_dir, project, &r.id, size)?;
            tx.execute(
                "UPDATE blobs SET data='', raw_size=?, finalized=1, updated=unixepoch() WHERE project=? AND id=?",
                params![raw_len as i64, project, r.id],
            )
            .map_err(err)?;
            r.fields.insert("hash".into(), hash.into());
            r.fields.insert("size".into(), raw_len.to_string().into());
        }
    }
    if r.kind == "task" {
        if let Some(ticket) = r
            .fields
            .get("ticket")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        {
            if old.and_then(|prev| prev.fields.get("ticket")) != r.fields.get("ticket") {
                let linked = journal::read(tx, project, ticket, None)?.ok_or(DENIED)?;
                if linked.kind != "ticket"
                    || linked.deleted
                    || linked.fields.contains_key("internal")
                    || !visible(access, &linked, user)
                {
                    return Err(DENIED.into());
                }
            }
        }
    }
    if r.kind == "comment" {
        let parent = r
            .fields
            .get("parent")
            .and_then(Value::as_str)
            .ok_or(DENIED)?;
        let linked = journal::read(tx, project, parent, None)?.ok_or(DENIED)?;
        if matches!(linked.kind.as_str(), "comment" | "chat")
            || linked.kind != module(r)
            || (linked.kind == "git" && linked.fields.get("repo") != r.fields.get("repo"))
            || linked.deleted
            || !visible(access, &linked, user)
            || linked.fields.get("internal") != r.fields.get("internal")
        {
            return Err(DENIED.into());
        }
        if old.is_some_and(|o| o.fields["author"] != user) {
            return Err(DENIED.into());
        }
    }
    if matches!(r.kind.as_str(), "column" | "sprint") {
        crate::planning::validate(tx, project, r, old)?;
    }
    if r.kind == "ticket" {
        crate::planning::ticket(tx, project, r, old)?;
        if old.is_none() {
            let number:i64=tx.query_row("SELECT count(*)+1 FROM events WHERE project=? AND revision=1 AND json_extract(body,'$.kind')='ticket'",[project],|row|row.get(0)).map_err(err)?;
            r.fields
                .insert("number".into(), format!("#{number}").into());
        }
    }
    Ok(())
}

pub fn mutate(
    tx: &Transaction<'_>,
    data_dir: &Path,
    project: &str,
    user: &str,
    access: &Access,
    input: &Value,
) -> Result<Value> {
    let change: Change = serde_json::from_value(input["change"].clone()).map_err(err)?;
    let edit = &change.edit;
    if edit.id.is_empty()
        || edit.id.len() > 128
        || change.key.len() > 128
        || change.key.is_empty()
        || !change.dependencies.is_empty()
    {
        return Err("Identifiants ou dépendances invalides".into());
    }
    if (edit.id.starts_with("column:") && edit.kind != "column")
        || (edit.id.starts_with("sprint:") && edit.kind != "sprint")
    {
        return Err(DENIED.into());
    }
    let level = if matches!(edit.kind.as_str(), "column" | "sprint") {
        4
    } else if matches!(edit.kind.as_str(), "comment" | "chat" | "portal") {
        2
    } else {
        3
    };
    if access.archived || !visible(access, edit, user) || access.level(module(edit)) < level {
        return Err(DENIED.into());
    }
    if let Some(existing) = journal::read(tx, project, &edit.id, None)? {
        if !visible(access, &existing, user)
            || existing.kind != edit.kind
            || module(&existing) != module(edit)
        {
            return Err(DENIED.into());
        }
    }
    let outcome = journal::append(tx, project, user, &change, |r, old| {
        if edit.kind == "portal" && old.is_some_and(|o| o.revision != edit.revision) {
            return Err("Nouvelle version disponible. Actualise avant de valider.".into());
        }
        validate(tx, data_dir, project, user, access, r, old)
    })?;
    serde_json::to_value(outcome).map_err(err)
}

pub fn read_authorized_file_bytes(
    tx: &Transaction<'_>,
    data_dir: &Path,
    project: &str,
    user: &str,
    access: &Access,
    id: &str,
) -> Result<(String, Vec<u8>)> {
    let item = journal::read(tx, project, id, None)?
        .filter(|r| !r.deleted && r.kind == "file" && visible(access, r, user))
        .ok_or(DENIED)?;
    let finalized: i64 = tx
        .query_row(
            "SELECT finalized FROM blobs WHERE project=? AND id=?",
            params![project, id],
            |r| r.get(0),
        )
        .map_err(|_| DENIED)?;
    if finalized != 1 {
        return Err(DENIED.into());
    }
    let title = item
        .fields
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("attachment.bin")
        .to_owned();
    let bytes = blobs::read_blob_bytes(data_dir, project, id)?;
    Ok((title, bytes))
}

pub fn content(
    tx: &Transaction<'_>,
    data_dir: &Path,
    project: &str,
    user: &str,
    access: &Access,
    input: &Value,
) -> Result<Value> {
    let id = crate::access::field(input, "id")?;
    let existing = journal::read(tx, project, id, None)?;
    if input["action"] == "upload" {
        if access.archived || access.level("file") < 3 || existing.is_some() {
            return Err(DENIED.into());
        }
        blobs::safe_segment(project)?;
        blobs::safe_segment(id)?;
        let max_file = max_file_encoded_bytes();
        let size = input["size"]
            .as_i64()
            .filter(|n| (1..=max_file).contains(n))
            .ok_or("Fichier trop volumineux")?;
        let chunk = input["chunk"]
            .as_str()
            .filter(|s| {
                s.len() <= 131072
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b))
            })
            .ok_or("Fragment invalide")?;
        tx.execute(
            "DELETE FROM blobs WHERE project=? AND finalized=0 AND updated<unixepoch()-86400 AND NOT EXISTS(SELECT 1 FROM events e WHERE e.project=blobs.project AND e.entity=blobs.id)",
            [project],
        )
        .map_err(err)?;
        let inserted = tx
            .execute(
                "INSERT OR IGNORE INTO blobs(project,id,owner,data,size,received,raw_size,finalized,updated) VALUES(?,?,?,'',?,0,0,0,unixepoch())",
                params![project, id, user, size],
            )
            .map_err(err)?;
        if inserted == 1 {
            blobs::reset_staging(data_dir, project, id)?;
        }
        let quota: i64 = tx
            .query_row(
                "SELECT COALESCE(sum(size),0) FROM blobs WHERE project=?",
                [project],
                |r| r.get(0),
            )
            .map_err(err)?;
        if quota > project_quota_bytes() {
            if inserted == 1 {
                let _ = blobs::reset_staging(data_dir, project, id);
            }
            return Err("Quota du projet atteint".into());
        }
        let (db_offset, finalized): (i64, i64) = tx
            .query_row(
                "SELECT received, finalized FROM blobs WHERE project=? AND id=? AND owner=? AND size=?",
                params![project, id, user, size],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(|_| DENIED)?;
        if finalized != 0 {
            return Err(DENIED.into());
        }
        let disk_offset = blobs::staging_len(data_dir, project, id)?;
        let offset = if disk_offset == db_offset {
            db_offset
        } else {
            // Crash between disk append and SQLite commit: truncate staging back to committed db_offset
            let stage_path = blobs::staging_path(data_dir, project, id)?;
            if let Ok(f) = std::fs::OpenOptions::new().write(true).open(&stage_path) {
                let _ = f.set_len(db_offset.max(0) as u64);
            }
            db_offset.min(disk_offset)
        };
        if input["offset"] != offset {
            return Ok(json!({"offset":offset}));
        }
        let end = offset + chunk.len() as i64;
        if end > size {
            return Err("Taille dépassée".into());
        }
        let written_end = blobs::append_staging_chunk(data_dir, project, id, offset, chunk)?;
        tx.execute(
            "UPDATE blobs SET received=?, updated=unixepoch() WHERE project=? AND id=?",
            params![written_end, project, id],
        )
        .map_err(err)?;
        return Ok(json!({"offset":written_end}));
    }
    let item = existing
        .filter(|r| !r.deleted && visible(access, r, user))
        .ok_or(DENIED)?;
    if input["action"] == "download" && item.kind == "file" {
        let finalized: i64 = tx
            .query_row(
                "SELECT finalized FROM blobs WHERE project=? AND id=?",
                [project, id],
                |row| row.get(0),
            )
            .map_err(|_| DENIED)?;
        if finalized != 1 {
            return Err(DENIED.into());
        }
        let data = blobs::read_blob_base64(data_dir, project, id)?;
        return Ok(json!({"data":data}));
    }
    if input["action"] == "history" && matches!(item.kind.as_str(), "page" | "note" | "portal") {
        return crate::access::query(
            tx,
            "SELECT body FROM events WHERE project=? AND entity=? ORDER BY revision DESC LIMIT 20",
            [project, id],
        );
    }
    Err(DENIED.into())
}

pub fn inbox(
    tx: &Transaction<'_>,
    project: &str,
    user: &str,
    access: &Access,
    input: &Value,
) -> Result<Value> {
    if let Some(room) = input.get("room") {
        if access.level("chat") == 0 || !room.is_string() {
            return Err(DENIED.into());
        }
        let room = crate::access::field(input, "room")?;
        let sql = if input["mute"] == true {
            "INSERT OR IGNORE INTO quiet_rooms VALUES(?,?,?)"
        } else {
            "DELETE FROM quiet_rooms WHERE project=? AND account=? AND room=?"
        };
        tx.execute(sql, params![project, user, room]).map_err(err)?;
    } else if let Some(mute) = input["mute"].as_bool() {
        let sql = if mute {
            "INSERT OR IGNORE INTO muted VALUES(?,?)"
        } else {
            "DELETE FROM muted WHERE project=? AND account=?"
        };
        tx.execute(sql, params![project, user]).map_err(err)?;
    }
    let muted: bool = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM muted WHERE project=? AND account=?)",
            params![project, user],
            |r| r.get(0),
        )
        .map_err(err)?;
    let rooms = if access.level("chat") > 0 {
        crate::access::query(
            tx,
            "SELECT json_quote(room) FROM quiet_rooms WHERE project=? AND account=?",
            params![project, user],
        )?
    } else {
        json!([])
    };
    if muted {
        return Ok(json!({"muted":true,"ids":[],"rooms":rooms}));
    }
    let name: String = tx
        .query_row("SELECT name FROM accounts WHERE id=?", [user], |r| r.get(0))
        .map_err(err)?;
    let mention = format!("@{name}");
    let mut ids = Vec::new();
    let mut stmt=tx.prepare("SELECT body FROM events e WHERE project=?1 AND author<>?2
        AND revision=(SELECT max(revision) FROM events WHERE project=?1 AND entity=e.entity)
        AND NOT EXISTS(SELECT 1 FROM notice_read WHERE project=?1 AND account=?2 AND entity=e.entity)
        AND (instr(json_extract(body,'$.fields.title'),?3)>0 OR json_extract(body,'$.fields.recipients')<>'')
        ORDER BY seq DESC").map_err(err)?;
    let mut rows = stmt.query(params![project, user, mention]).map_err(err)?;
    while let Some(row) = rows.next().map_err(err)? {
        let item: Record =
            serde_json::from_str(&row.get::<_, String>(0).map_err(err)?).map_err(err)?;
        if item.deleted || !visible(access, &item, user) {
            continue;
        }
        let private = item.kind == "chat"
            && item
                .fields
                .get("recipients")
                .and_then(Value::as_str)
                .is_some_and(|s| !s.is_empty());
        if !private
            && item.kind == "chat"
            && rooms.as_array().is_some_and(|list| {
                list.iter()
                    .any(|room| Some(room) == item.fields.get("channel"))
            })
        {
            continue;
        }
        if !private
            && !item.fields["title"]
                .as_str()
                .is_some_and(|s| s.contains(&mention))
        {
            continue;
        }
        if input["read"]
            .as_array()
            .is_some_and(|list| list.iter().any(|id| id == &item.id))
        {
            tx.execute(
                "INSERT OR IGNORE INTO notice_read VALUES(?,?,?)",
                params![project, user, item.id],
            )
            .map_err(err)?;
        } else {
            ids.push(item.id);
            if ids.len() == 100 {
                break;
            }
        }
    }
    Ok(json!({"muted":false,"ids":ids,"rooms":rooms}))
}

pub fn changes(
    tx: &Transaction<'_>,
    project: &str,
    user: &str,
    access: &Access,
    input: &Value,
) -> Result<Value> {
    let generation: String = tx
        .query_row("SELECT v||coalesce((SELECT '/'||epoch FROM memberships WHERE project=? AND account=?),'') FROM meta WHERE k='generation'", params![project,user], |r| r.get(0))
        .map_err(err)?;
    let from = input["cursor"].as_str().unwrap_or_default();
    let prefix = format!("{}:{}:", generation, access.version);
    let at = from
        .strip_prefix(&prefix)
        .and_then(|v| v.parse::<i64>().ok());
    let mut stmt=tx.prepare("SELECT seq,body FROM events e WHERE project=?1 AND seq>?2 AND revision=(SELECT max(revision) FROM events WHERE project=?1 AND entity=e.entity) ORDER BY seq LIMIT 101").map_err(err)?;
    let mut rows = stmt.query(params![project, at.unwrap_or(0)]).map_err(err)?;
    let mut records = vec![];
    let mut cursor = at.unwrap_or(0);
    let mut more = false;
    let mut bytes = 0;
    let mut scanned = 0;
    while let Some(row) = rows.next().map_err(err)? {
        if scanned >= 100 || bytes >= 1024 * 1024 {
            more = true;
            break;
        }
        scanned += 1;
        cursor = row.get(0).map_err(err)?;
        let raw: String = row.get(1).map_err(err)?;
        let mut r: Record = serde_json::from_str(&raw).map_err(err)?;
        if visible(access, &r, user) {
            if r.kind == "chat" && access.level("file") == 0 {
                r.fields.remove("attachment");
            }
            bytes += raw.len();
            records.push(r);
        }
        if records.len() == 100 {
            more = true;
            break;
        }
    }
    let page = Page {
        protocol: PROTOCOL,
        scope: project.into(),
        from: from.into(),
        next: format!("{prefix}{cursor}"),
        reset: at.is_none(),
        records,
    };
    Ok(
        json!({"page":page,"more":more,"rights":access.rights,"archived":access.archived,"repositories":access.repositories}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Database;
    use nooki_collab::{id, Outcome};
    #[test]
    fn client_request_creates_one_internal_ticket_and_validates_exact_revision() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let admin = db.owner_session().unwrap();
        let p=db.action(&admin,json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4,"portal":4}})).unwrap()["project"].clone();
        let invite = db
            .action(
                &admin,
                json!({"action":"invite","project":p,"rights":{"portal":2}}),
            )
            .unwrap();
        let guest = db
            .action(
                "",
                json!({"action":"accept","name":"Client","invite":invite["invite"]}),
            )
            .unwrap()["token"]
            .as_str()
            .unwrap()
            .to_string();
        let new = |ty: &str| json!({"action":"apply","project":p,"change":{"key":id(),"edit":{"id":id(),"revision":0,"kind":"portal","fields":{"type":ty,"title":"Test"}}}});
        let request = new("request");
        for _ in 0..2 {
            db.action(&guest, request.clone()).unwrap();
        }
        let snapshot = json!({"action":"changes","project":p});
        assert_eq!(
            db.action(&guest, snapshot.clone()).unwrap()["page"]["records"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        let all = db.action(&admin, snapshot).unwrap();
        let rows = all["page"]["records"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        let base = rows.iter().find(|r| r["kind"] == "ticket").unwrap();
        let mut edit = base.clone();
        edit["fields"].as_object_mut().unwrap().remove("request");
        assert!(db
            .action(
                &admin,
                json!({"action":"apply","project":p,"change":{"key":id(),"base":base,"edit":edit}})
            )
            .is_err());
        let version = db.action(&admin, new("delivery")).unwrap()["value"].clone();
        let mut decision = version.clone();
        decision["fields"]["decision"] = "accepted".into();
        let review = json!({"action":"apply","project":p,"change":{"key":id(),"base":version,"edit":decision}});
        db.action(&guest, review.clone()).unwrap();
        db.action(&guest, review.clone()).unwrap();
        let mut stale = review;
        stale["change"]["key"] = id().into();
        assert!(db.action(&guest, stale).is_err());
    }
    #[test]
    fn unfinished_upload_quota_is_released_on_revocation_and_departure() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let project = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":{"file":4}}),
            )
            .unwrap()["project"]
            .clone();
        let invite = db
            .action(
                &owner,
                json!({"action":"invite","project":project,"rights":{"file":3}}),
            )
            .unwrap();
        let session = db
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Alex"}),
            )
            .unwrap();
        let guest = session["token"].as_str().unwrap();
        let account = db.action(guest, json!({"action":"list"})).unwrap()["user"].clone();
        let chunk = |i| json!({"action":"upload","project":project,"id":format!("item-{i}"),"size":12000000,"offset":0,"chunk":"YQ"});
        for i in 0..10 {
            db.action(guest, chunk(i)).unwrap();
        }
        assert!(db.action(guest, chunk(10)).is_err());
        let info = json!({"action":"diagnostics","project":project});
        assert_eq!(
            db.action(&owner, info.clone()).unwrap()["reserved"],
            120000000
        );
        for level in [1, 3] {
            let version = db.action(&owner, info.clone()).unwrap()["version"].clone();
            db.action(&owner,json!({"action":"policy_update","project":project,"op":"grant","version":version,"account":account,"rights":{"file":level}})).unwrap();
            assert_eq!(db.action(&owner, info.clone()).unwrap()["reserved"], 0);
            assert_eq!(db.action(guest, chunk(0)).is_ok(), level == 3);
        }
        db.action(guest, json!({"action":"leave","project":project}))
            .unwrap();
        assert_eq!(db.action(&owner, info).unwrap()["reserved"], 0);
    }
    #[test]
    fn mentions_are_unique_across_sessions_and_diagnostics_are_restricted() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let admin = db.owner_session().unwrap();
        let p = db
            .action(
                &admin,
                json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4}}),
            )
            .unwrap()["project"]
            .clone();
        let invite = db
            .action(
                &admin,
                json!({"action":"invite","project":p,"rights":{"ticket":1}}),
            )
            .unwrap();
        let login = db
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Alex"}),
            )
            .unwrap();
        let guest = login["token"].as_str().unwrap();
        let op = json!({"action":"apply","project":p,"change":{"key":"o","edit":{"kind":"ticket","id":"a","revision":0,"fields":{"title":"Hi @Alex"}}}});
        for _ in 0..2 {
            db.action(&admin, op.clone()).unwrap();
        }
        let inbox = json!({"action":"inbox","project":p});
        assert_eq!(
            db.action(guest, inbox.clone()).unwrap()["ids"],
            json!(["a"])
        );
        assert_eq!(
            db.action(guest, json!({"action":"inbox","project":p,"mute":true}))
                .unwrap()["ids"],
            json!([])
        );
        db.action(
            guest,
            json!({"action":"inbox","project":p,"mute":false,"read":["a"]}),
        )
        .unwrap();
        let code = db.action(guest, json!({"action":"pair_code"})).unwrap();
        let device = db
            .action("", json!({"action":"pair","code":code["code"]}))
            .unwrap();
        assert_eq!(
            db.action(device["token"].as_str().unwrap(), inbox).unwrap()["ids"],
            json!([])
        );
        let diagnostic = json!({"action":"diagnostics","project":p});
        assert!(db.action(guest, diagnostic.clone()).is_err());
        assert!(!db
            .action(&admin, diagnostic)
            .unwrap()
            .to_string()
            .contains("Alex"));
    }
    #[test]
    fn private_audience_is_checked_even_for_owner() {
        let access = Access {
            repositories: json!([]),
            owner: true,
            rights: [("chat".to_string(), 4)].into(),
            version: 1,
            archived: false,
        };
        let record = Record {
            id: id(),
            kind: "chat".into(),
            revision: 1,
            deleted: false,
            fields: [("recipients".to_string(), "a,b".into())]
                .into_iter()
                .collect(),
        };
        assert!(visible(&access, &record, "b"));
        assert!(!visible(&access, &record, "owner"));
        assert!(!visible(&access, &record, "ab"));
    }
    #[test]
    fn interrupted_upload_is_invisible_and_retries_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let admin = db.owner_session().unwrap();
        let project = db
            .action(
                &admin,
                json!({"action":"create","team":"T","name":"Board","rights":{"file":4,"chat":4}}),
            )
            .unwrap()["project"]
            .clone();
        let hash = "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb";
        let mut part =
            json!({"action":"upload","id":hash,"project":project,"chunk":"YQ","offset":0,"size":4});
        for _ in 0..2 {
            assert_eq!(db.action(&admin, part.clone()).unwrap()["offset"], 2);
        }
        let publish = json!({"action":"apply","project":project,"change":{"key":"o","edit":{"kind":"file","revision":0,"id":hash,"fields":{"title":"a"}}}});
        assert!(db.action(&admin, publish.clone()).is_err());
        part["offset"] = 2.into();
        part["chunk"] = "==".into();
        db.action(&admin, part).unwrap();
        db.action(&admin, publish).unwrap();
        let version = db
            .action(&admin, json!({"action":"policy","project":project}))
            .unwrap()["version"]
            .clone();
        db.action(
            &admin,
            json!({"action":"policy_update","project":project,"version":version,"op":"chat"}),
        )
        .unwrap();
        let invite = db
            .action(
                &admin,
                json!({"action":"invite","project":project,"rights":{"chat":3}}),
            )
            .unwrap();
        let login = db
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Alex"}),
            )
            .unwrap();
        let guest = login["token"].as_str().unwrap();
        let message = json!({"action":"apply","project":project,"change":{"key":"new","edit":{"kind":"chat","id":"msg","revision":0,"fields":{"title":"Hi","channel":"général","attachment":hash}}}});
        assert!(db.action(guest, message.clone()).is_err());
        db.action(&admin, message).unwrap();
        let changes = db
            .action(guest, json!({"action":"changes","project":project}))
            .unwrap();
        assert_eq!(changes["page"]["records"][0]["fields"]["title"], "Hi");
        assert!(!changes.to_string().contains(hash));
        assert_eq!(
            db.action(
                &admin,
                json!({"action":"download","id":hash,"project":project})
            )
            .unwrap()["data"],
            "YQ=="
        );
    }
    #[test]
    fn two_clients_reconnect_merge_and_arbitrate() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let admin = db.owner_session().unwrap();
        let project = db
            .action(
                &admin,
                json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4}}),
            )
            .unwrap()["project"]
            .clone();
        let invite = db
            .action(
                &admin,
                json!({"action":"invite","project":project,"rights":{"ticket":3}}),
            )
            .unwrap();
        let guest = db
            .action(
                "",
                json!({"action":"accept","name":"B","invite":invite["invite"]}),
            )
            .unwrap()["token"]
            .as_str()
            .unwrap()
            .to_string();
        let create = json!({"action":"apply","project":project,"change":{"key":id(),"edit":{"id":id(),"kind":"ticket","revision":0,"fields":{"title":"First"}}}});
        let a = db.action(&admin, create.clone()).unwrap();
        assert_eq!(a, db.action(&admin, create).unwrap());
        let ticket = a["value"].clone();
        let edit = |key: &str, val: &str| {
            let mut r = ticket.clone();
            r["fields"][key] = val.into();
            json!({"action":"apply","project":project,"change":{"key":id(),"base":ticket,"edit":r}})
        };
        db.action(&admin, edit("title", "Updated")).unwrap();
        let b = db.action(&guest, edit("status", "doing")).unwrap();
        assert_eq!(b["value"]["fields"]["title"], "Updated");
        let c = db.action(&guest, edit("title", "Other")).unwrap();
        assert!(matches!(
            serde_json::from_value::<Outcome>(c).unwrap(),
            Outcome::Conflict(_)
        ));
        let snapshot = db
            .action(&guest, json!({"action":"changes","project":project}))
            .unwrap();
        assert_eq!(snapshot["page"]["records"], json!([b["value"]]));
    }
}
