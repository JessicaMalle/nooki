use nooki_collab::Result;
use rusqlite::{params, Transaction};
use serde_json::Value;

pub(crate) fn directory(tx: &Transaction<'_>, project: &str, user: &str) -> Result<Value> {
    crate::access::query(tx,"SELECT json_object('id',a.id,'name',a.name,'status',CASE WHEN pr.seen>unixepoch()-45 AND pr.status!='invisible' THEN pr.status ELSE 'offline' END)
    FROM accounts a JOIN projects p ON p.id=?1 JOIN teams t ON t.id=p.team
    LEFT JOIN presence pr ON pr.project=p.id AND pr.account=a.id
    WHERE a.id=t.owner OR (EXISTS(SELECT 1 FROM grants g WHERE g.project=p.id AND g.account=a.id AND json_extract(g.rights,'$.chat')>0)
    AND (a.id=?2 OR ?2=t.owner OR (EXISTS(SELECT 1 FROM directory WHERE project=p.id AND account=?2)
    AND EXISTS(SELECT 1 FROM directory WHERE project=p.id AND account=a.id))))",params![project,user])
}

#[cfg(test)]
mod tests {
    use crate::Database;
    use serde_json::json;
    #[test]
    fn mutual_directory_and_room_preferences() {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let p = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":{"chat":4}}),
            )
            .unwrap()["project"]
            .clone();
        let policy = json!({"action":"policy","project":p});
        let v = db.action(&owner, policy.clone()).unwrap()["version"].clone();
        db.action(
            &owner,
            json!({"action":"policy_update","project":p,"op":"chat","version":v}),
        )
        .unwrap();
        let mut guests = vec![];
        for name in ["Alex", "Kim"] {
            let invite = db
                .action(
                    &owner,
                    json!({"action":"invite","project":p,"rights":{"chat":2}}),
                )
                .unwrap();
            let session = db
                .action(
                    "",
                    json!({"action":"accept","invite":invite["invite"],"name":name}),
                )
                .unwrap();
            let token = session["token"].as_str().unwrap().to_string();
            let account = db.action(&token, json!({"action":"list"})).unwrap()["user"]
                .as_str()
                .unwrap()
                .to_string();
            guests.push((token, account));
        }
        let alex = &guests[0].0;
        let directory = json!({"action":"directory","project":p});
        let message = |room: &str, recipients: &str| json!({"action":"apply","project":p,"change":{"key":nooki_collab::id(),"edit":{"kind":"chat","id":nooki_collab::id(),"revision":0,"fields":{"title":"Hi @Alex","channel":room,"recipients":recipients}}}});
        let audience = format!("{},{}", guests[0].1, guests[1].1);
        for (_, account) in &guests {
            assert_eq!(
                db.action(alex, directory.clone())
                    .unwrap()
                    .as_array()
                    .unwrap()
                    .len(),
                2
            );
            assert!(db.action(alex, message("", &audience)).is_err());
            let version = db.action(&owner, policy.clone()).unwrap()["version"].clone();
            db.action(&owner,json!({"action":"policy_update","op":"directory","project":p,"account":account,"version":version,"allow":true})).unwrap();
        }
        assert_eq!(
            db.action(alex, directory)
                .unwrap()
                .as_array()
                .unwrap()
                .len(),
            3
        );
        db.action(alex, message("", &audience)).unwrap();
        assert!(db.action(alex, message("updates", "")).is_err());
        db.action(&owner, message("updates", "")).unwrap();
        let inbox = json!({"action":"inbox","project":p});
        assert_eq!(
            db.action(alex, inbox.clone()).unwrap()["ids"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        db.action(
            alex,
            json!({"action":"inbox","project":p,"room":"updates","mute":true}),
        )
        .unwrap();
        let notices = db.action(alex, inbox).unwrap();
        assert_eq!(notices["rooms"], json!(["updates"]));
        assert_eq!(notices["ids"], json!([]));
    }
}
