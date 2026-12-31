use crate::Database;
use nooki_collab::{replica::Replica, Outcome};
use serde_json::{json, Value};

struct Project {
    db: Database,
    owner: String,
    p: String,
    _dir: tempfile::TempDir,
}
impl Project {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let mut db = Database::open(dir.path()).unwrap();
        let owner = db.owner_session().unwrap();
        let p = db
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4,"chat":4}}),
            )
            .unwrap()["project"]
            .as_str()
            .unwrap()
            .to_owned();
        Self {
            db,
            owner,
            p,
            _dir: dir,
        }
    }
    fn invite(&mut self) -> Value {
        self.db
            .action(
                &self.owner,
                json!({"action":"invite","project":self.p,"rights":{"ticket":3,"chat":2}}),
            )
            .unwrap()["invite"]
            .clone()
    }
    fn guest(&mut self) -> String {
        let code = self.invite();
        self.db
            .action("", json!({"action":"accept","invite":code,"name":"Guest"}))
            .unwrap()["token"]
            .as_str()
            .unwrap()
            .into()
    }
    fn policy(&mut self) -> Value {
        self.db
            .action(&self.owner, json!({"action":"policy","project":self.p}))
            .unwrap()
    }
    fn update(&mut self, mut input: Value) {
        input["action"] = "policy_update".into();
        input["project"] = self.p.clone().into();
        input["version"] = self.policy()["version"].clone();
        self.db.action(&self.owner, input).unwrap();
    }
}

#[test]
fn offline_device_misses_removal_and_readmission() {
    let mut t = Project::new();
    let token = t.guest();
    let account = t.policy()["members"][0]["id"].clone();
    let project = t.p.clone();
    let read = |cursor: &str| json!({"action":"changes","project":project,"cursor":cursor});
    let mut local = Replica::default();
    let receive = |local: &mut Replica, t: &mut Project| {
        let response = t.db.action(&token, read(&local.cursor)).unwrap();
        local
            .receive(
                &project,
                serde_json::from_value(response["page"].clone()).unwrap(),
            )
            .unwrap();
    };
    receive(&mut local, &mut t);
    let key=local.edit(serde_json::from_value(json!({"id":"draft","kind":"ticket","revision":0,"fields":{"title":"Private draft"}})).unwrap(),vec![]).unwrap();
    t.update(json!({"op":"remove","account":account}));
    assert!(t.db.action(&token, read(&local.cursor)).is_err());
    let code = t.invite();
    t.db.action(&token, json!({"action":"join","invite":code}))
        .unwrap();
    receive(&mut local, &mut t);
    assert!(local.dispatch(0, true).is_empty());
    assert!(
        matches!(&local.pending[0].blocked,Some(Outcome::Rejected(reason)) if reason.contains("adhésion"))
    );
    assert_eq!(
        local.pending[0].change.edit.fields["title"],
        "Private draft"
    );
    local.retry(&key).unwrap();
    assert_eq!(local.dispatch(0, false)[0].key, key);
}

#[test]
fn expired_and_cancelled_invitations_leave_no_membership() {
    let mut t = Project::new();
    let cancelled = t.invite();
    let reference = t.policy()["invites"][0]["id"].clone();
    t.update(json!({"op":"cancel","reference":reference}));
    let expired = t.invite();
    t.db.conn
        .execute("UPDATE invites SET expires=unixepoch()-1", [])
        .unwrap();
    for code in [expired, cancelled] {
        for action in ["preview_invite", "accept"] {
            assert!(t
                .db
                .action("", json!({"action":action,"invite":code,"name":"Guest"}))
                .is_err());
        }
    }
    assert_eq!(t.policy()["members"], json!([]));
}

#[test]
fn presence_expires_and_cannot_reappear_after_module_shutdown() {
    let mut t = Project::new();
    t.update(json!({"op":"chat"}));
    let guest = t.guest();
    let directory = json!({"action":"directory","project":t.p});
    let status = |t: &mut Project| {
        let list = t.db.action(&t.owner, directory.clone()).unwrap();
        list.as_array()
            .unwrap()
            .iter()
            .find(|p| p["name"] == "Guest")
            .unwrap()["status"]
            .clone()
    };
    let presence = |t: &mut Project, s: &str| {
        t.db.action(
            &guest,
            json!({"action":"presence","project":t.p,"status":s}),
        )
    };
    presence(&mut t, "available").unwrap();
    assert_eq!(status(&mut t), "available");
    t.db.conn
        .execute("UPDATE presence SET seen=unixepoch()-46", [])
        .unwrap();
    assert_eq!(status(&mut t), "offline");
    presence(&mut t, "invisible").unwrap();
    assert_eq!(status(&mut t), "offline");
    presence(&mut t, "busy").unwrap();
    t.update(json!({"op":"chat"}));
    assert!(presence(&mut t, "busy").is_err());
    assert!(t.db.action(&guest, directory.clone()).is_err());
    t.update(json!({"op":"chat"}));
    assert_eq!(status(&mut t), "offline");
    presence(&mut t, "away").unwrap();
    let account = t.policy()["members"][0]["id"].clone();
    for level in [0, 2] {
        t.update(json!({"op":"grant","account":account,"rights":{"chat":level}}));
    }
    assert_eq!(status(&mut t), "offline");
}
