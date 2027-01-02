use crate::{
    access::{access, digest, field, secret, DENIED},
    journal, records,
};
use nooki_collab::{err, id, Result};
use rusqlite::{params, Transaction};
use serde_json::{json, Value};

pub fn mandate(tx: &Transaction<'_>, project: &str, issuer: &str, input: &Value) -> Result<Value> {
    let policy = access(tx, issuer, project)?;
    if policy.archived || policy.level("agent") < 3 || policy.level("ticket") < 3 {
        return Err(DENIED.into());
    }
    let ticket = field(input, "ticket")?;
    let item = journal::read(tx, project, ticket, None)?.ok_or(DENIED)?;
    if item.kind != "ticket" || item.deleted || item.fields.contains_key("internal") {
        return Err(DENIED.into());
    }
    if input["action"] == "cancel_mandate" {
        tx.execute(
            "DELETE FROM mandates WHERE project=? AND ticket=? AND (issuer=? OR ?)",
            params![project, ticket, issuer, policy.owner],
        )
        .map_err(err)?;
        return Ok(json!({}));
    }
    let token = secret();
    tx.execute(
        "INSERT INTO mandates VALUES(?,?,?,?,?,unixepoch()+3600,0)",
        params![
            digest(&token),
            project,
            ticket,
            issuer,
            field(input, "name")?
        ],
    )
    .map_err(err)?;
    Ok(json!({"token":token}))
}

/// An agent bearer has no other API rights. The server chooses project and
/// ticket from its mandate and checks the issuer's current rights on every call.
pub fn run(
    tx: &Transaction<'_>,
    data_dir: &std::path::Path,
    token: &str,
    input: &Value,
) -> Result<Value> {
    let proof = digest(token);
    let (project,ticket,issuer,name,claimed):(String,String,String,String,bool)=tx.query_row(
        "SELECT project,ticket,issuer,name,claimed FROM mandates WHERE fingerprint=? AND expires>unixepoch()",
        [&proof],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).map_err(|_|DENIED)?;
    let policy = access(tx, &issuer, &project)?;
    let item = journal::read(tx, &project, &ticket, None)?.ok_or(DENIED)?;
    if policy.archived
        || policy.level("agent") < 3
        || policy.level("ticket") < 3
        || item.deleted
        || item.fields.contains_key("internal")
    {
        return Err(DENIED.into());
    }
    match field(input, "op")? {
        "claim" => {
            let changed=tx.execute("UPDATE mandates SET claimed=1 WHERE fingerprint=?1 AND NOT EXISTS(SELECT 1 FROM mandates WHERE project=?2 AND ticket=?3 AND expires>unixepoch() AND claimed=1 AND fingerprint<>?1)",params![proof,project,ticket]).map_err(err)?;
            if changed == 0 {
                return Err("Ticket déjà pris en charge".into());
            }
            Ok(
                json!({"ticket":ticket,"project":project,"title":item.fields["title"],"description":item.fields.get("description")}),
            )
        }
        "report" if claimed => {
            let body = format!("Agent {name} · {}", field(input, "text")?);
            let result = records::mutate(
                tx,
                data_dir,
                &project,
                &issuer,
                &policy,
                &json!({"change":{"key":id(),"edit":{"id":id(),"revision":0,"kind":"comment","fields":{"title":body,"module":"ticket","parent":ticket}}}}),
            )?;
            tx.execute("DELETE FROM mandates WHERE fingerprint=?", [proof])
                .map_err(err)?;
            Ok(result)
        }
        _ => Err(DENIED.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Database;
    #[test]
    fn only_one_agent_and_no_report_after_revocation() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let p=db.action(&owner,json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4,"agent":4}})).unwrap()["project"].clone();
        db.action(&owner,json!({"action":"apply","project":p,"change":{"key":id(),"edit":{"id":"t","kind":"ticket","revision":0,"fields":{"title":"First"}}}})).unwrap();
        let grant = json!({"action":"mandate","project":p,"ticket":"t","name":"A"});
        let one = db.action(&owner, grant.clone()).unwrap()["token"]
            .as_str()
            .unwrap()
            .to_string();
        let two = db.action(&owner, grant).unwrap()["token"]
            .as_str()
            .unwrap()
            .to_string();
        let take = json!({"action":"agent","op":"claim"});
        db.action(&one, take.clone()).unwrap();
        assert!(db.action(&two, take).is_err());
        assert!(db.action(&one, json!({"action":"list"})).is_err());
        db.action(
            &owner,
            json!({"action":"cancel_mandate","project":p,"ticket":"t"}),
        )
        .unwrap();
        assert!(db
            .action(&one, json!({"action":"agent","op":"report","text":"done"}))
            .is_err());
    }
}
