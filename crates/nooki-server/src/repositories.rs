use crate::access::{field, DENIED};
use nooki_collab::{err, id, Result};
use rusqlite::{params, Transaction};
use serde_json::Value;

pub fn update(tx: &Transaction<'_>, project: &str, input: &Value) -> Result<()> {
    if input["op"] == "repository" {
        let name = field(input, "name")?;
        let raw = field(input, "url")?;
        let url = url::Url::parse(raw).map_err(|_| "URL invalide")?;
        if url.scheme() != "https"
            || url.host_str().is_none()
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || url.path() == "/"
        {
            return Err("Indique une URL HTTPS sans identifiants, paramètres ou fragment".into());
        }
        tx.execute(
            "INSERT INTO repositories VALUES(?,?,?,?)",
            params![project, id(), name, url.as_str()],
        )
        .map_err(err)?;
    } else {
        let repo = field(input, "repo")?;
        let account = field(input, "account")?;
        if input["allow"] == true {
            let added=tx.execute("INSERT INTO repo_access SELECT r.project,r.id,g.account FROM repositories r JOIN grants g ON r.project=g.project WHERE r.project=? AND r.id=? AND g.account=?",params![project,repo,account]).map_err(err)?;
            if added == 0 {
                return Err(DENIED.into());
            }
        } else {
            tx.execute(
                "DELETE FROM repo_access WHERE project=? AND repo=? AND account=?",
                params![project, repo, account],
            )
            .map_err(err)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Database;
    use serde_json::json;
    #[test]
    fn private_refs_and_reviews_are_filtered_even_on_replay() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let rights = json!({"git":4,"ticket":4});
        let p = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":rights}),
            )
            .unwrap()["project"]
            .clone();
        let invite = db
            .action(
                &owner,
                json!({"action":"invite","project":p,"rights":rights}),
            )
            .unwrap();
        let guest = db
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Jo"}),
            )
            .unwrap();
        let token = guest["token"].as_str().unwrap();
        let account = db.action(token, json!({"action":"list"})).unwrap()["user"].clone();
        let policy = json!({"action":"policy","project":p});
        let version = db.action(&owner, policy.clone()).unwrap()["version"]
            .as_i64()
            .unwrap();
        let mut create = json!({"action":"policy_update","version":version,"op":"repository","project":p,"name":"Private","url":"https://token@example.org/code"});
        assert!(db.action(&owner, create.clone()).is_err());
        create["url"] = "https://example.org/code".into();
        db.action(&owner, create).unwrap();
        let repo = db.action(&owner, policy.clone()).unwrap()["repositories"][0]["id"].clone();
        assert_eq!(db.action(token, policy).unwrap()["repositories"], json!([]));
        let apply = |id: &str, kind: &str, fields: Value| json!({"action":"apply","project":p,"change":{"key":id,"edit":{"id":id,"kind":kind,"revision":0,"fields":fields}}});
        db.action(&owner, apply("t", "ticket", json!({"title":"public"})))
            .unwrap();
        let publish = apply(
            "g",
            "git",
            json!({"title":"private","ticket":"t","repo":repo,"commit":"a".repeat(40)}),
        );
        assert!(db.action(token, publish.clone()).is_err());
        db.action(&owner, publish).unwrap();
        let change = |v, allow: bool| json!({"action":"policy_update","project":p,"op":"repository_access","repo":repo,"account":account,"version":v,"allow":allow});
        db.action(&owner, change(version + 1, true)).unwrap();
        let comment = apply(
            "r",
            "comment",
            json!({"title":"review","module":"git","parent":"g","repo":repo}),
        );
        db.action(token, comment.clone()).unwrap();
        let mut read = json!({"action":"changes","project":p});
        let page = db.action(token, read.clone()).unwrap();
        assert_eq!(page["page"]["records"].as_array().unwrap().len(), 3);
        read["cursor"] = page["page"]["next"].clone();
        db.action(&owner, change(version + 2, false)).unwrap();
        assert!(db.action(token, comment).is_err());
        let next = db.action(token, read).unwrap();
        assert_eq!(next["page"]["reset"], true);
        assert_eq!(next["page"]["records"].as_array().unwrap().len(), 1);
    }
}
