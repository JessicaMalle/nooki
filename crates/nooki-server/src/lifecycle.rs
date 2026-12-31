use crate::Database;
use nooki_collab::{replica::Replica, Outcome, Record};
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
    fn sync(&mut self, token: &str, r: &mut Replica) {
        loop {
            let result = self
                .db
                .action(
                    token,
                    json!({"action":"changes","project":self.p,"cursor":r.cursor}),
                )
                .unwrap();
            r.receive(
                &self.p,
                serde_json::from_value(result["page"].clone()).unwrap(),
            )
            .unwrap();
            if result["more"] != true {
                break;
            }
        }
    }
    fn flush(&mut self, token: &str, r: &mut Replica) {
        while !r.pending.is_empty() {
            let batch = r.dispatch(0, true);
            assert!(!batch.is_empty());
            for change in batch {
                let op = json!({"action":"apply","project":self.p,"change":change});
                let ack = self.db.action(token, op.clone()).unwrap();
                assert_eq!(ack["status"], "accepted");
                assert_eq!(ack, self.db.action(token, op).unwrap());
                r.finish(&change.key, serde_json::from_value(ack).unwrap())
                    .unwrap();
            }
        }
    }
}

fn record(kind: &str, id: &str, fields: Value) -> Record {
    serde_json::from_value(json!({"id":id,"kind":kind,"revision":0,"fields":fields})).unwrap()
}

#[test]
fn offline_tickets_keep_separate_threads_and_assigned_task_converges() {
    let mut t = Project::new();
    let owner = t.owner.clone();
    let guest = t.guest();
    let account = t.policy()["members"][0]["id"].clone();
    t.update(json!({"op":"modules","rights":{"ticket":4,"task":4}}));
    t.update(json!({"op":"grant","account":account,"rights":{"ticket":3,"task":3}}));
    let mut a = Replica::default();
    let mut b = Replica::default();
    for (r, id) in [(&mut a, "a"), (&mut b, "b")] {
        r.import(vec![
            record("ticket", id, json!({"title":"Same title"})),
            record(
                "comment",
                &format!("{id}-reply"),
                json!({"module":"ticket","parent":id,"title":id}),
            ),
        ])
        .unwrap();
    }
    t.flush(&guest, &mut b);
    t.flush(&owner, &mut a);
    t.sync(&owner, &mut a);
    t.sync(&guest, &mut b);
    assert_eq!(a.confirmed, b.confirmed);
    assert_eq!(a.confirmed.len(), 4);
    assert_ne!(
        a.confirmed["a"].fields["number"],
        a.confirmed["b"].fields["number"]
    );
    for id in ["a", "b"] {
        assert_eq!(a.confirmed[&format!("{id}-reply")].fields["parent"], id);
    }
    let mut task = record(
        "task",
        "task",
        json!({"title":"Review","ticket":"b","assignee":"Guest","done":"no"}),
    );
    a.edit(task.clone(), vec![]).unwrap();
    t.flush(&owner, &mut a);
    t.sync(&guest, &mut b);
    task = b.confirmed["task"].clone();
    task.fields.insert("done".into(), "yes".into());
    b.edit(task, vec![]).unwrap();
    t.flush(&guest, &mut b);
    t.sync(&owner, &mut a);
    assert_eq!(a.confirmed, b.confirmed);
    assert_eq!(a.confirmed["task"].fields["ticket"], "b");
    assert_eq!(a.confirmed["task"].fields["done"], "yes");
}

#[test]
fn resume_after_pagination_gap_and_reset_preserves_unsent_ticket() {
    let mut t = Project::new();
    let owner = t.owner.clone();
    let mut writer = Replica::default();
    for i in 0..103 {
        writer
            .edit(
                record(
                    "ticket",
                    &i.to_string(),
                    json!({"title":format!("item {i}")}),
                ),
                vec![],
            )
            .unwrap();
    }
    t.flush(&owner, &mut writer);
    let mut reader = Replica::default();
    let first =
        t.db.action(&owner, json!({"action":"changes","project":t.p}))
            .unwrap();
    assert_eq!(first["more"], true);
    reader
        .receive(&t.p, serde_json::from_value(first["page"].clone()).unwrap())
        .unwrap();
    assert_eq!(reader.confirmed.len(), 100);
    for id in ["0", "102"] {
        let mut edit = writer.confirmed[id].clone();
        edit.fields.insert("title".into(), "updated".into());
        writer.edit(edit, vec![]).unwrap();
    }
    t.flush(&owner, &mut writer);
    t.sync(&owner, &mut reader);
    assert_eq!(reader.confirmed, writer.confirmed);
    let key = reader
        .edit(record("ticket", "new", json!({"title":"Unsent"})), vec![])
        .unwrap();
    t.update(json!({"op":"archive"}));
    t.sync(&owner, &mut reader);
    assert_eq!(reader.confirmed, writer.confirmed);
    let change = reader.dispatch(0, false).remove(0);
    let apply = json!({"action":"apply","project":t.p,"change":change});
    assert!(t.db.action(&owner, apply.clone()).is_err());
    t.update(json!({"op":"archive"}));
    t.sync(&owner, &mut reader);
    assert_eq!(reader.pending[0].change.key, key);
    t.flush(&owner, &mut reader);
    assert_eq!(reader.confirmed.len(), 104);
}

#[test]
fn page_restore_appends_history_after_merge_and_rejects_stale_conflicting_edit() {
    let mut t = Project::new();
    let owner = t.owner.clone();
    t.update(json!({"op":"modules","rights":{"page":4}}));
    let mut a = Replica::default();
    a.edit(
        record("page", "doc", json!({"title":"Doc","body":"A\n\nB"})),
        vec![],
    )
    .unwrap();
    t.flush(&owner, &mut a);
    let base = a.confirmed["doc"].clone();
    let change = |base: &Record, body: &str| {
        let mut edit = base.clone();
        edit.fields.insert("body".into(), body.into());
        json!({"action":"apply","project":t.p,"change":{"key":nooki_collab::id(),"base":base,"edit":edit}})
    };
    t.db.action(&owner, change(&base, "AA\n\nB")).unwrap();
    let merged = t.db.action(&owner, change(&base, "A\n\nBB")).unwrap();
    assert_eq!(merged["value"]["fields"]["body"], "AA\n\nBB");
    assert_eq!(
        t.db.action(&owner, change(&base, "C\n\nB")).unwrap()["status"],
        "conflict"
    );
    let current = serde_json::from_value(merged["value"].clone()).unwrap();
    t.db.action(&owner, change(&current, "A\n\nB")).unwrap();
    let history =
        t.db.action(&owner, json!({"action":"history","project":t.p,"id":"doc"}))
            .unwrap();
    assert_eq!(history.as_array().unwrap().len(), 4);
    assert_eq!(history[0]["revision"], 4);
    assert_eq!(history[0]["fields"], history[3]["fields"]);
    assert_eq!(history[1], merged["value"]);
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
