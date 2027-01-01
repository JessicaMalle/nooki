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

// Serve only the Git discovery files and loose objects of a disposable repo.
// Git's static HTTP transport needs neither a forge account nor a system service.
async fn serve_repo(root: &Path) -> (String, tokio::task::JoinHandle<()>) {
    use axum::{
        http::{StatusCode, Uri},
        Router,
    };
    let store = root.join(".git");
    let app = Router::new().fallback(move |uri: Uri| {
        let path = uri.path().strip_prefix("/demo.git/").unwrap_or("");
        let object = path
            .strip_prefix("objects/")
            .and_then(|s| s.split_once('/'))
            .is_some_and(|(dir, name)| {
                dir.len() == 2
                    && matches!(name.len(), 38 | 62)
                    && dir
                        .bytes()
                        .chain(name.bytes())
                        .all(|b| b.is_ascii_hexdigit())
            });
        let file = (matches!(path, "info/refs" | "HEAD") || object).then(|| store.join(path));
        async move {
            file.and_then(|path| fs::read(path).ok())
                .ok_or(StatusCode::NOT_FOUND)
        }
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/demo.git", listener.local_addr().unwrap());
    let task = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, task)
}

fn publish(root: &Path, text: &str) -> String {
    fs::write(root.join("draft.md"), text).unwrap();
    git(root, &["add", "draft.md"]);
    git(root, &["commit", "-m", text]);
    git(root, &["update-server-info"]);
    git(root, &["rev-parse", "HEAD"])
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn fetch_from_two_http_origins_isolates_a_network_failure_and_preserves_local_work() {
    use nooki_git::{add_remote, clone_repo, git_fetch_all};
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path();
    for name in ["first", "second"] {
        git(root, &["init", "--initial-branch=main", name]);
    }
    let first = root.join("first");
    let second = root.join("second");
    let base = publish(&first, "initial");
    let initial_mirror = publish(&second, "mirror");
    let (origin, server) = serve_repo(&first).await;
    let (mirror, other) = serve_repo(&second).await;
    let config = Default::default();
    let github = Default::default();
    let path = clone_repo(
        &origin,
        root.to_str().unwrap(),
        "work",
        &config,
        &github,
        None,
    )
    .unwrap();
    let work = Path::new(&path);
    add_remote(&path, "mirror", &mirror).unwrap();
    git_fetch_all(&path, &config, &github).unwrap();
    assert_eq!(git(work, &["rev-parse", "mirror/main"]), initial_mirror);
    fs::write(work.join("draft.md"), "staged").unwrap();
    git(work, &["add", "draft.md"]);
    fs::write(work.join("draft.md"), "unpublished").unwrap();
    let index = fs::read(work.join(".git/index")).unwrap();
    let latest = publish(&first, "upstream");
    other.abort();
    let _ = other.await;
    let failure = git_fetch_all(&path, &config, &github).unwrap_err();
    assert!(failure.contains("mirror"), "{failure}");
    assert_eq!(git(work, &["rev-parse", "origin/main"]), latest);
    assert_eq!(git(work, &["rev-parse", "mirror/main"]), initial_mirror);

    let restored = publish(&second, "recovered");
    let (new_url, replacement) = serve_repo(&second).await;
    git(work, &["remote", "set-url", "mirror", &new_url]);
    git_fetch_all(&path, &config, &github).unwrap();
    assert_eq!(git(work, &["rev-parse", "mirror/main"]), restored);
    assert_eq!(git(work, &["rev-parse", "HEAD"]), base);
    assert_eq!(fs::read(work.join(".git/index")).unwrap(), index);
    assert_eq!(git(work, &["show", ":draft.md"]), "staged");
    assert_eq!(
        fs::read_to_string(work.join("draft.md")).unwrap(),
        "unpublished"
    );
    server.abort();
    replacement.abort();
}
