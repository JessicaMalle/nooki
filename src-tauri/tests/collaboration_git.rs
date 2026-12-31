//! The preview reads the commit, even if both the index and working tree have changed.
use docnook_core::git::get_file_at_commit;
use nooki_server::Database;
use serde_json::{json, Value};
use std::{fs, path::Path, process::Command};

fn git(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .current_dir(root)
        .env("HOME", root)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("XDG_CONFIG_HOME", root)
        .env_remove("GIT_INDEX_FILE")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .args([
            "-c",
            "user.name=Nooki",
            "-c",
            "user.email=test@example.invalid",
            "-c",
            "core.autocrlf=false",
        ])
        .args(args)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

#[test]
fn two_commits_one_ticket_and_only_one_visible_repository() {
    let temp = tempfile::tempdir().unwrap();
    let mut db = Database::open(temp.path()).unwrap();
    let owner = db.owner_session().unwrap();
    let p = db
        .action(
            &owner,
            json!({"action":"create","team":"T","name":"Board","rights":{"git":4,"ticket":4}}),
        )
        .unwrap()["project"]
        .clone();
    let invite = db
        .action(
            &owner,
            json!({"action":"invite","project":p,"rights":{"ticket":1,"git":1}}),
        )
        .unwrap();
    let login = db
        .action(
            "",
            json!({"action":"accept","invite":invite["invite"],"name":"Guest"}),
        )
        .unwrap();
    let guest = login["token"].as_str().unwrap();
    let account = db.action(guest, json!({"action":"list"})).unwrap()["user"].clone();
    let policy = json!({"action":"policy","project":p});
    let publish = |id: &str, kind: &str, fields: Value| json!({"action":"apply","project":p,"change":{"key":id,"edit":{"id":id,"kind":kind,"revision":0,"fields":fields}}});
    db.action(&owner, publish("t", "ticket", json!({"title":"Release"})))
        .unwrap();
    let mut hashes = vec![];
    for name in ["alpha", "beta"] {
        let dir = temp.path().join(name);
        fs::create_dir_all(dir.join("docs")).unwrap();
        let file = dir.join("docs/release.md");
        git(&dir, &["init"]);
        fs::write(&file, name).unwrap();
        git(&dir, &["add", "docs/release.md"]);
        git(&dir, &["commit", "-m", "release"]);
        let commit = git(&dir, &["rev-parse", "HEAD"]);
        hashes.push(commit.clone());
        fs::write(&file, "staged").unwrap();
        git(&dir, &["add", "docs/release.md"]);
        fs::write(&file, "private draft").unwrap();
        let index = fs::read(dir.join(".git/index")).unwrap();
        let body = get_file_at_commit(&dir, &commit, "docs/release.md").unwrap();
        assert_eq!(body, name);
        let version = db.action(&owner, policy.clone()).unwrap()["version"].clone();
        db.action(&owner,json!({"action":"policy_update","op":"repository","project":p,"version":version,"name":name,"url":format!("https://{name}.example.invalid/code")})).unwrap();
        let view = db.action(&owner, policy.clone()).unwrap();
        let repo = &view["repositories"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == name)
            .unwrap()["id"];
        if name == "alpha" {
            db.action(&owner,json!({"action":"policy_update","op":"repository_access","project":p,"version":view["version"],"repo":repo,"account":account,"allow":true})).unwrap();
        }
        let copy = publish(
            name,
            "git",
            json!({"title":name,"ticket":"t","repo":repo,"body":body,"path":"docs/release.md","commit":commit}),
        );
        let base = db.action(&owner, copy).unwrap()["value"].clone();
        let mut edit = base.clone();
        edit["fields"]["body"] = "edited".into();
        assert!(db.action(&owner,json!({"action":"apply","project":p,"change":{"key":format!("edit-{name}"),"edit":edit,"base":base}})).is_err());
        assert_eq!(fs::read(dir.join(".git/index")).unwrap(), index);
        assert_eq!(git(&dir, &["show", ":docs/release.md"]), "staged");
        assert_eq!(fs::read_to_string(file).unwrap(), "private draft");
    }
    let read = json!({"action":"changes","project":p});
    let all = db.action(&owner, read.clone()).unwrap();
    let limited = db.action(guest, read).unwrap();
    assert_eq!(all["page"]["records"].as_array().unwrap().len(), 3);
    assert_eq!(limited["page"]["records"].as_array().unwrap().len(), 2);
    assert!(limited.to_string().contains(&hashes[0]));
    assert!(!limited.to_string().contains(&hashes[1]));
    assert!(!limited.to_string().contains("beta"));
    assert!(!all.to_string().contains("private draft"));
}
