use crate::{access::DENIED, journal};
use nooki_collab::{err, Record, Result};
use rusqlite::{params, Transaction};
use serde_json::Value;

fn get<'a>(item: &'a Record, key: &str) -> &'a str {
    item.fields
        .get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
}
fn limit(item: &Record) -> Result<u32> {
    get(item, "limit")
        .parse::<u32>()
        .ok()
        .filter(|n| *n <= 10000)
        .ok_or_else(|| "Limite invalide".into())
}
fn occupancy(tx: &Transaction<'_>, project: &str, status: &str) -> Result<u32> {
    tx.query_row("SELECT count(*) FROM events e WHERE project=?1 AND revision=(SELECT max(revision) FROM events WHERE project=?1 AND entity=e.entity) AND json_extract(body,'$.kind')='ticket' AND json_extract(body,'$.deleted')=0 AND coalesce(json_extract(body,'$.fields.status'),'backlog')=?2",params![project,status],|row|row.get(0)).map_err(err)
}
pub fn validate(
    tx: &Transaction<'_>,
    project: &str,
    r: &Record,
    old: Option<&Record>,
) -> Result<()> {
    if r.fields.contains_key("internal") {
        return Err(DENIED.into());
    }
    if r.kind == "column" {
        let key = r
            .id
            .strip_prefix("column:")
            .filter(|s| !s.is_empty() && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-'))
            .ok_or(DENIED)?;
        let max = limit(r)?;
        let count = occupancy(tx, project, key)?;
        if (key == "backlog" && max > 0) || (max > 0 && max < count) {
            return Err("Limite inférieure au nombre de tickets ou backlog limité".into());
        }
        if r.deleted && (count > 0 || matches!(key, "backlog" | "todo" | "doing" | "done")) {
            return Err("Déplace les tickets avant de retirer une colonne personnalisée.".into());
        }
    } else {
        let state = get(r, "state");
        if r.deleted
            || !r.id.starts_with("sprint:")
            || !matches!(state, "planned" | "active" | "closed")
            || old.is_some_and(|o| {
                get(o, "state") == "closed" || (get(o, "state") == "active" && state == "planned")
            })
        {
            return Err("Transition de sprint interdite".into());
        }
        if state == "active" {
            let busy:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM events e WHERE project=?1 AND entity<>?2 AND revision=(SELECT max(revision) FROM events WHERE project=?1 AND entity=e.entity) AND json_extract(body,'$.kind')='sprint' AND json_extract(body,'$.fields.state')='active')",params![project,r.id],|r|r.get(0)).map_err(err)?;
            if busy {
                return Err("Clôture le sprint actif avant d’en démarrer un autre.".into());
            }
        }
    }
    Ok(())
}
pub fn ticket(tx: &Transaction<'_>, project: &str, r: &Record, old: Option<&Record>) -> Result<()> {
    if r.deleted {
        return Ok(());
    }
    let status = r
        .fields
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("backlog");
    let max = match journal::read(tx, project, &format!("column:{status}"), None)? {
        Some(c) if c.kind == "column" && !c.deleted => limit(&c)?,
        None if matches!(status, "backlog" | "todo" | "done") => 0,
        None if status == "doing" => 3,
        _ => return Err("Colonne inconnue".into()),
    };
    if max > 0
        && old.is_none_or(|o| o.deleted || get(o, "status") != status)
        && occupancy(tx, project, status)? >= max
    {
        return Err("Colonne pleine. Choisis une autre colonne.".into());
    }
    let sprint = get(r, "sprint");
    if !sprint.is_empty() && old.is_none_or(|o| get(o, "sprint") != sprint) {
        let s = journal::read(tx, project, sprint, None)?.ok_or("Sprint inconnu")?;
        if s.kind != "sprint" || s.deleted || get(&s, "state") == "closed" {
            return Err("Sprint fermé ou indisponible".into());
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use crate::Database;
    use serde_json::{json, Value};
    #[test]
    fn one_free_slot_and_one_active_sprint() {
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
        let add = |id: &str, kind: &str, fields: Value| json!({"action":"apply","project":project,"change":{"key":id,"edit":{"kind":kind,"id":id,"revision":0,"fields":fields}}});
        db.action(
            &admin,
            add(
                "column:review",
                "column",
                json!({"title":"Review","limit":"1"}),
            ),
        )
        .unwrap();
        db.action(
            &admin,
            add("sprint:a", "sprint", json!({"title":"A","state":"active"})),
        )
        .unwrap();
        assert!(db
            .action(
                &admin,
                add("sprint:b", "sprint", json!({"title":"B","state":"active"}))
            )
            .is_err());
        let ticket = json!({"title":"Review","sprint":"sprint:a","status":"review"});
        db.action(&admin, add("a", "ticket", ticket.clone()))
            .unwrap();
        assert!(db.action(&admin, add("b", "ticket", ticket)).is_err());
        db.action(
            &admin,
            add("b", "ticket", json!({"title":"B","status":"todo"})),
        )
        .unwrap();
    }
}
