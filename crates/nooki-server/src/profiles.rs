use crate::access::{field, levels, DENIED};
use nooki_collab::{err, Result};
use rusqlite::{params, Transaction};
use serde_json::Value;

// Grants are materialized in the same transaction so that uploads, presence,
// repository access and the journal always evaluate the same policy.
pub fn update(tx: &Transaction<'_>, project: &str, input: &Value) -> Result<()> {
    let name = field(input, "profile")?;
    match field(input, "op")? {
        "profile" => {
            tx.execute(
                "INSERT OR REPLACE INTO profiles VALUES(?,?,?)",
                params![project, name, levels(&input["rights"])?],
            )
            .map_err(err)?;
        }
        "assign_profile" => {
            let accounts = input["accounts"]
                .as_array()
                .filter(|a| !a.is_empty() && a.len() <= 100)
                .ok_or(DENIED)?;
            let overrides = levels(&input["overrides"])?;
            for account in accounts {
                let account = account.as_str().ok_or(DENIED)?;
                let n=tx.execute("INSERT OR REPLACE INTO assignments SELECT g.project,g.account,p.name,? FROM grants g JOIN profiles p ON p.project=g.project AND p.name=? WHERE g.project=? AND g.account=?",params![overrides,name,project,account]).map_err(err)?;
                if n != 1 {
                    return Err(DENIED.into());
                }
            }
        }
        "delete_profile" => {
            let n=tx.execute("DELETE FROM profiles WHERE project=?1 AND name=?2 AND NOT EXISTS(SELECT 1 FROM assignments WHERE project=?1 AND profile=?2)",params![project,name]).map_err(err)?;
            if n == 0 {
                return Err("Retire les affectations du profil avant de le supprimer.".into());
            }
            return Ok(());
        }
        _ => return Err(DENIED.into()),
    }
    tx.execute("UPDATE grants AS g SET rights=json_patch(p.rights,s.overrides) FROM assignments s JOIN profiles p ON p.project=s.project AND p.name=s.profile WHERE g.project=s.project AND g.account=s.account AND s.project=? AND s.profile=?",params![project,name]).map_err(err)?;
    tx.execute("DELETE FROM mandates WHERE project=?1 AND issuer IN (SELECT account FROM assignments WHERE project=?1 AND profile=?2)",params![project,name]).map_err(err)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::Database;
    use serde_json::json;
    #[test]
    fn overrides_include_explicit_denial_and_updates_are_atomic() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let project = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4,"task":4}}),
            )
            .unwrap()["project"]
            .clone();
        let invite = db
            .action(
                &owner,
                json!({"action":"invite","project":project,"rights":{"ticket":1}}),
            )
            .unwrap();
        let login = db
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Alex"}),
            )
            .unwrap();
        let guest = login["token"].as_str().unwrap();
        let policy = json!({"action":"policy","project":project});
        let view = db.action(&owner, policy.clone()).unwrap();
        let account = &view["members"][0]["id"];
        let version = view["version"].as_i64().unwrap();
        let mut update = json!({"action":"policy_update","op":"profile","profile":"Studio","project":project,"version":version,"rights":{"task":3,"ticket":3}});
        assert!(db.action(guest, update.clone()).is_err());
        db.action(&owner, update.clone()).unwrap();
        let mut grant = json!({"action":"policy_update","op":"assign_profile","profile":"Studio","project":project,"version":version+1,"accounts":[account,"absent"],"overrides":{"ticket":0}});
        assert!(db.action(&owner, grant.clone()).is_err());
        assert_eq!(
            db.action(guest, policy.clone()).unwrap()["rights"]["ticket"],
            1
        );
        grant["accounts"] = json!([account]);
        db.action(&owner, grant).unwrap();
        assert!(db.action(&owner, update.clone()).is_err());
        update["version"] = json!(version + 2);
        update["rights"]["task"] = json!(2);
        db.action(&owner, update).unwrap();
        let rights = db.action(guest, policy).unwrap();
        assert_eq!(rights["rights"]["ticket"], 0);
        assert_eq!(rights["rights"]["task"], 2);
        assert!(rights.get("profiles").is_none());
    }
}
