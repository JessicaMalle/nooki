use nooki_collab::{err, merge, Change, Outcome, Record, Result};
use rusqlite::{params, OptionalExtension, Transaction};

pub fn read(
    tx: &Transaction<'_>,
    project: &str,
    id: &str,
    revision: Option<u64>,
) -> Result<Option<Record>> {
    let revision = revision.map(i64::try_from).transpose().map_err(err)?;
    let raw:Option<String>=tx.query_row("SELECT body FROM events WHERE project=? AND entity=? AND (?3 IS NULL OR revision=?3) ORDER BY revision DESC LIMIT 1",params![project,id,revision],|r|r.get(0)).optional().map_err(err)?;
    raw.map(|s| serde_json::from_str(&s).map_err(err))
        .transpose()
}

/// Must be called after authorizing access to the project and entity.
pub fn append(
    tx: &Transaction<'_>,
    project: &str,
    actor: &str,
    change: &Change,
    validate: impl FnOnce(&mut Record, Option<&Record>) -> Result<()>,
) -> Result<Outcome> {
    let body = serde_json::to_string(change).map_err(err)?;
    let receipt: Option<(String, String)> = tx
        .query_row(
            "SELECT body,result FROM receipts WHERE actor=? AND project=? AND k=?",
            params![actor, project, change.key],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?;
    if let Some((sent, result)) = receipt {
        if sent != body {
            return Err("Identifiant déjà utilisé".into());
        }
        return serde_json::from_str(&result).map_err(err);
    }
    let edit = &change.edit;
    let current = read(tx, project, &edit.id, None)?;
    let mut record = match (&change.base, current.as_ref()) {
        (None, None) if edit.revision == 0 && !edit.deleted => edit.clone(),
        (Some(base), Some(latest)) => {
            if base.revision != edit.revision
                || read(tx, project, &edit.id, Some(base.revision))?.as_ref() != Some(base)
            {
                return Err("Base obsolète ou invalide".into());
            }
            match merge(base, edit, latest) {
                Ok(record) => record,
                Err(_) => return Ok(Outcome::Conflict(latest.clone())),
            }
        }
        (_, Some(remote)) => return Ok(Outcome::Conflict(remote.clone())),
        _ => return Err("Objet introuvable".into()),
    };
    validate(&mut record, current.as_ref())?;
    if current.as_ref() != Some(&record) {
        record.revision = current.as_ref().map_or(1, |r| r.revision + 1);
        tx.execute(
            "INSERT INTO events(project,entity,revision,body,author) VALUES(?,?,?,?,?)",
            params![
                project,
                record.id,
                i64::try_from(record.revision).map_err(err)?,
                serde_json::to_string(&record).map_err(err)?,
                actor
            ],
        )
        .map_err(err)?;
    }
    let result = Outcome::Accepted(record);
    tx.execute("DELETE FROM receipts WHERE at < unixepoch() - 7776000", [])
        .map_err(err)?;
    tx.execute(
        "INSERT INTO receipts(actor,project,k,body,result,at) VALUES(?,?,?,?,?,unixepoch())",
        params![
            actor,
            project,
            change.key,
            body,
            serde_json::to_string(&result).map_err(err)?
        ],
    )
    .map_err(err)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Database;
    use nooki_collab::id;
    #[test]
    fn lost_response_restart_and_mismatched_retry() {
        let dir = tempfile::tempdir().unwrap();
        let mut op = Change {
            key: id(),
            edit: Record {
                id: id(),
                kind: "ticket".into(),
                revision: 0,
                fields: Default::default(),
                deleted: false,
            },
            base: None,
            dependencies: vec![],
        };
        for _ in 0..2 {
            let mut db = Database::open(dir.path()).unwrap();
            let tx = db.conn.transaction().unwrap();
            assert!(matches!(
                append(&tx, "p", "a", &op, |_, _| Ok(())).unwrap(),
                Outcome::Accepted(_)
            ));
            tx.commit().unwrap();
        }
        let mut db = Database::open(dir.path()).unwrap();
        let tx = db.conn.transaction().unwrap();
        op.edit.id = id();
        assert!(append(&tx, "p", "a", &op, |_, _| Ok(())).is_err());
        assert_eq!(
            tx.query_row("SELECT count(*) FROM events", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }
}
