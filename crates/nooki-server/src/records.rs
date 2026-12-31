use crate::{
    access::{Access, DENIED},
    journal,
};
use nooki_collab::{err, Change, Page, Record, Result, PROTOCOL};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};

fn module(r: &Record) -> &str {
    match r.kind.as_str() {
        "comment" => r
            .fields
            .get("module")
            .and_then(Value::as_str)
            .unwrap_or_default(),
        other => other,
    }
}

fn visible(access: &Access, r: &Record, user: &str) -> bool {
    let _ = user;
    access.level(module(r)) > 0 && (access.owner || r.fields.get("internal").is_none())
}

fn validate(
    tx: &Transaction<'_>,
    project: &str,
    user: &str,
    access: &Access,
    r: &mut Record,
    old: Option<&Record>,
) -> Result<()> {
    if !r.fields.values().all(Value::is_string)
        || r.fields.len() > 32
        || !matches!(r.kind.as_str(), "ticket" | "task" | "comment")
    {
        return Err("Objet invalide".into());
    }
    if r.fields
        .get("title")
        .and_then(Value::as_str)
        .is_none_or(|s| s.trim().is_empty() || s.len() > 500)
    {
        return Err("Titre invalide".into());
    }
    if old.is_some_and(|o| o.fields.get("internal") != r.fields.get("internal")) {
        return Err(DENIED.into());
    }
    if let Some(base) = old {
        for field in ["author", "number", "parent", "module"] {
            if r.fields.get(field) != base.fields.get(field) {
                return Err(DENIED.into());
            }
        }
    } else {
        r.fields.remove("number");
        r.fields.insert("author".into(), user.into());
    }
    if r.kind == "comment" {
        let parent = r
            .fields
            .get("parent")
            .and_then(Value::as_str)
            .ok_or(DENIED)?;
        let linked = journal::read(tx, project, parent, None)?.ok_or(DENIED)?;
        if linked.kind == "comment"
            || linked.kind != module(r)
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
    if r.kind == "ticket" {
        let status = r
            .fields
            .get("status")
            .and_then(Value::as_str)
            .unwrap_or("backlog");
        if !matches!(status, "backlog" | "todo" | "doing" | "done") {
            return Err("Colonne inconnue".into());
        }
        if !r.deleted && status == "doing" {
            let count:i64=tx.query_row("SELECT count(*) FROM events e WHERE project=?1 AND entity<>?2 AND revision=(SELECT max(revision) FROM events WHERE project=?1 AND entity=e.entity) AND json_extract(body,'$.kind')='ticket' AND json_extract(body,'$.deleted')=0 AND json_extract(body,'$.fields.status')='doing'",params![project,r.id],|row|row.get(0)).map_err(err)?;
            if count >= 3 {
                return Err("La colonne En cours est pleine".into());
            }
        }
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
    let level = if edit.kind == "comment" { 2 } else { 3 };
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
        validate(tx, project, user, access, r, old)
    })?;
    serde_json::to_value(outcome).map_err(err)
}

pub fn changes(
    tx: &Transaction<'_>,
    project: &str,
    user: &str,
    access: &Access,
    input: &Value,
) -> Result<Value> {
    let generation: String = tx
        .query_row("SELECT v FROM meta WHERE k='generation'", [], |r| r.get(0))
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
        let r: Record = serde_json::from_str(&raw).map_err(err)?;
        if visible(access, &r, user) {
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
    Ok(json!({"page":page,"more":more,"rights":access.rights,"archived":access.archived}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Database;
    use nooki_collab::{id, Outcome};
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
