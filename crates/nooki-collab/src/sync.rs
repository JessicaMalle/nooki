//! One Desktop sync cycle. Credentials stay with the caller.
use crate::{client::Client, err, replica::Store, Outcome, Page, Result};
use serde_json::{json, Value};
use std::collections::BTreeSet;

pub async fn synchronize(mut db: Store, key: [&str; 3], token: &str, force: bool) -> Result<Value> {
    let [origin, account, project] = key;
    let client = Client::connect(origin).await?;
    let who = match client.request(token, json!({"action":"list"})).await {
        Err(e) if e == "Session expirée" => {
            db.update(key, |r| {
                r.restrict(&BTreeSet::new());
                Ok(())
            })?;
            return Err(e);
        }
        other => other?,
    };
    if who["user"] != account
        || !who["projects"]
            .as_array()
            .is_some_and(|list| list.iter().any(|p| p["id"] == project))
    {
        db.update(key, |r| {
            r.restrict(&BTreeSet::new());
            Ok(())
        })?;
        return Err("Accès retiré".into());
    }
    let mut rights = Value::Null;
    let mut repositories = json!([]);
    let mut archived = false;
    for pass in 0..2 {
        for _ in 0..32 {
            let cursor = db.update(key, |r| Ok(r.cursor.clone()))?;
            let resp = client
                .request(
                    token,
                    json!({"action":"changes","project":project,"cursor":cursor}),
                )
                .await?;
            let page: Page = serde_json::from_value(resp["page"].clone()).map_err(err)?;
            rights = resp["rights"].clone();
            repositories = resp["repositories"].clone();
            archived = resp["archived"] == true;
            db.update(key, |r| {
                r.receive(project, page)?;
                for p in &mut r.pending {
                    let edit = &p.change.edit;
                    let (kind, level) = if matches!(edit.kind.as_str(), "column" | "sprint") {
                        ("ticket", 4)
                    } else if edit.kind == "comment" {
                        (
                            edit.fields
                                .get("module")
                                .and_then(Value::as_str)
                                .unwrap_or_default(),
                            2,
                        )
                    } else {
                        (edit.kind.as_str(), if edit.kind == "chat" { 2 } else { 3 })
                    };
                    let hidden_repo = kind == "git"
                        && (rights["ticket"].as_u64().unwrap_or_default() == 0
                            || !repositories.as_array().is_some_and(|list| {
                                list.iter()
                                    .any(|repo| Some(&repo["id"]) == edit.fields.get("repo"))
                            }));
                    if archived || hidden_repo || rights[kind].as_u64().unwrap_or_default() < level
                    {
                        p.blocked = Some(Outcome::Rejected(
                            "Droits modifiés ou projet archivé".into(),
                        ));
                    }
                }
                Ok(())
            })?;
            if resp["more"] != true {
                break;
            }
        }
        if pass == 1 {
            break;
        }
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(err)?
            .as_secs();
        let batch = db.update(key, |r| Ok(r.dispatch(now, force)))?;
        if batch.is_empty() {
            break;
        }
        for change in batch {
            let result = client
                .request(
                    token,
                    json!({"project":project,"action":"apply","change":change}),
                )
                .await;
            let outcome = match result {
                Ok(v) => serde_json::from_value(v).map_err(err)?,
                Err(e)
                    if matches!(
                        e.as_str(),
                        "Serveur indisponible" | "Session expirée" | "Réponse incompatible"
                    ) =>
                {
                    return Err(e)
                }
                Err(e) => Outcome::Rejected(e),
            };
            db.update(key, |r| r.finish(&change.key, outcome))?;
        }
    }
    db.update(key, |r| {
        Ok(json!({"replica":r,"rights":rights,"archived":archived,"repositories":repositories}))
    })
}
