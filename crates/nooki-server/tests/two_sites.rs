//! Two Desktop sync engines with separate identities, SQLite files and HTTP links.
//! Only the OS credential lookup and the UI scheduler are outside this harness.
use axum::{
    body::Bytes,
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Router,
};
use nooki_collab::{
    client::Client,
    replica::{Replica, Store},
    sync::synchronize,
    Record, Result,
};
use nooki_server::{start, Running};
use serde_json::{json, Value};
use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{net::TcpListener, time::sleep};

#[derive(Default)]
struct Link {
    offline: bool,
    lose_next_ack: bool,
    sent: Vec<String>,
}

#[derive(Clone)]
struct Proxy {
    target: String,
    http: reqwest::Client,
    link: Arc<Mutex<Link>>,
    delay: Duration,
}

async fn forward(
    State(proxy): State<Proxy>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if proxy.link.lock().unwrap().offline {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    let mut request = proxy
        .http
        .request(method, format!("{}{}", proxy.target, uri.path()));
    if let Some(auth) = headers.get(header::AUTHORIZATION) {
        request = request.header(header::AUTHORIZATION, auth);
    }
    let mut apply = false;
    if !body.is_empty() {
        let input: Value = serde_json::from_slice(&body).unwrap();
        if input["action"] == "apply" {
            apply = true;
            proxy
                .link
                .lock()
                .unwrap()
                .sent
                .push(input["change"]["key"].as_str().unwrap().to_owned());
        }
        request = request.json(&input);
    }
    sleep(proxy.delay).await;
    let Ok(reply) = request.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let status = reply.status();
    let data = reply.bytes().await.unwrap();
    sleep(proxy.delay).await;
    // Lose the response only after the actual server committed this operation.
    if apply
        && status.is_success()
        && serde_json::from_slice::<Value>(&data).unwrap()["status"] == "accepted"
        && std::mem::take(&mut proxy.link.lock().unwrap().lose_next_ack)
    {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    (status, data).into_response()
}

struct Site {
    file: PathBuf,
    origin: String,
    account: String,
    project: String,
    token: String,
    link: Arc<Mutex<Link>>,
    proxy: tokio::task::JoinHandle<()>,
}

impl Drop for Site {
    fn drop(&mut self) {
        self.proxy.abort();
    }
}

impl Site {
    async fn new(file: PathBuf, target: &str, project: &str, token: String, delay_ms: u64) -> Self {
        let link = Arc::new(Mutex::new(Link::default()));
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let app = Router::new().fallback(forward).with_state(Proxy {
            http: reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(5))
                .build()
                .unwrap(),
            target: target.into(),
            link: link.clone(),
            delay: Duration::from_millis(delay_ms),
        });
        let proxy = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let who = Client::connect(&origin)
            .await
            .unwrap()
            .request(&token, json!({"action":"list"}))
            .await
            .unwrap();
        Self {
            file,
            origin,
            account: who["user"].as_str().unwrap().into(),
            project: project.into(),
            token,
            link,
            proxy,
        }
    }

    fn key(&self) -> [&str; 3] {
        [&self.origin, &self.account, &self.project]
    }

    // Reopen the store just as Desktop does on every native invocation.
    fn local<T>(&self, f: impl FnOnce(&mut Replica) -> Result<T>) -> T {
        Store::open(&self.file)
            .unwrap()
            .update(self.key(), f)
            .unwrap()
    }

    fn state(&self) -> Replica {
        self.local(|r| Ok(r.clone()))
    }

    fn edit(&self, id: &str, field: &str, value: &str) -> String {
        self.local(|r| {
            let mut item = r.confirmed[id].clone();
            item.fields.insert(field.into(), json!(value));
            r.edit(item, vec![])
        })
    }

    async fn sync(&self, force: bool) -> Result<Replica> {
        let view = synchronize(Store::open(&self.file)?, self.key(), &self.token, force).await?;
        Ok(serde_json::from_value(view["replica"].clone()).unwrap())
    }

    fn offline(&self, offline: bool) {
        self.link.lock().unwrap().offline = offline;
    }
}

fn action(host: &Running, token: &str, body: Value) -> Value {
    host.db.lock().unwrap().action(token, body).unwrap()
}

async fn setup(dir: &Path) -> (Running, Site, Site) {
    let host = start(&dir.join("host"), "127.0.0.1:0".parse().unwrap(), None)
        .await
        .unwrap();
    let owner = host.db.lock().unwrap().owner_session().unwrap();
    let created = action(
        &host,
        &owner,
        json!({"action":"create","team":"Studio","name":"Aetherloom","rights":{"ticket":4}}),
    );
    let project = created["project"].as_str().unwrap();
    let invite = action(
        &host,
        &owner,
        json!({"action":"invite","project":project,"rights":{"ticket":3}}),
    );
    let accepted = action(
        &host,
        "",
        json!({"action":"accept","name":"Thomas","invite":invite["invite"]}),
    );
    let guest = accepted["token"].as_str().unwrap().to_owned();
    let a = Site::new(dir.join("a.sqlite"), &host.origin, project, owner, 4).await;
    let b = Site::new(dir.join("b.sqlite"), &host.origin, project, guest, 35).await;
    assert_ne!(a.account, b.account);
    a.local(|r| r.import(vec![ticket("AET-142"), ticket("witness")]));
    assert!(a.sync(false).await.unwrap().pending.is_empty());
    assert_eq!(b.sync(false).await.unwrap().confirmed, a.state().confirmed);
    (host, a, b)
}

fn ticket(id: &str) -> Record {
    serde_json::from_value(json!({"id":id,"kind":"ticket","revision":0,"fields":{"title":id,"status":"doing","priority":"normal"}})).unwrap()
}

async fn converged(host: &Running, a: &Site, b: &Site) -> Replica {
    let left = a.sync(false).await.unwrap();
    let right = b.sync(false).await.unwrap();
    assert!(left.pending.is_empty() && right.pending.is_empty());
    assert_eq!(left.confirmed, right.confirmed);
    let response = action(
        host,
        &a.token,
        json!({"action":"changes","project":a.project}),
    );
    assert_eq!(response["more"], false);
    let rows: Vec<Record> = serde_json::from_value(response["page"]["records"].clone()).unwrap();
    assert_eq!(rows.len(), left.confirmed.len());
    for row in rows {
        assert_eq!(left.confirmed[&row.id], row);
    }
    left
}

async fn replay(b_first: bool) {
    let dir = tempfile::tempdir().unwrap();
    let (host, a, b) = setup(dir.path()).await;
    for revision in 2..=8 {
        a.edit("AET-142", "description", &format!("Draft {revision}"));
        assert_eq!(
            a.sync(false).await.unwrap().confirmed["AET-142"].revision,
            revision
        );
    }
    assert_eq!(
        b.sync(false).await.unwrap().confirmed["AET-142"].revision,
        8
    );
    let bind = host.address;
    host.shutdown().await.unwrap();

    a.edit("AET-142", "title", "Release");
    let lost = b.edit("AET-142", "priority", "high");
    for (site, id) in [(&a, "comment-a"), (&b, "comment-b")] {
        site.local(|r| {
            r.edit(
                serde_json::from_value(json!({
                    "kind":"comment","id":id,"revision":0,
                    "fields":{"module":"ticket","parent":"AET-142","title":id}
                }))
                .unwrap(),
                vec![],
            )
        });
        assert!(site.sync(false).await.is_err());
        assert_eq!(site.state().pending.len(), 2);
    }
    let host = start(&dir.path().join("host"), bind, None).await.unwrap();
    let last = if b_first { &a } else { &b };
    last.offline(true);
    assert!(last.sync(false).await.is_err());
    if !b_first {
        a.sync(false).await.unwrap();
        b.offline(false);
    }
    b.link.lock().unwrap().lose_next_ack = true;
    assert!(b.sync(false).await.is_err());
    let pending = b.state().pending;
    assert_eq!(pending.len(), 2);
    assert_eq!(pending[0].change.key, lost);
    assert_eq!(pending[0].attempts, 1);
    a.offline(false);
    let observer = a.sync(false).await.unwrap();
    assert_eq!(observer.confirmed["AET-142"].fields["priority"], "high");
    assert!(!observer.confirmed.contains_key("comment-b"));
    b.sync(true).await.unwrap();
    assert_eq!(
        b.link
            .lock()
            .unwrap()
            .sent
            .iter()
            .filter(|key| **key == lost)
            .count(),
        2
    );
    let result = converged(&host, &a, &b).await;
    assert_eq!(result.confirmed.len(), 4);
    let ticket = &result.confirmed["AET-142"];
    assert_eq!(ticket.revision, 10);
    assert_eq!(ticket.fields["title"], "Release");
    assert_eq!(ticket.fields["priority"], "high");
    for (site, id) in [(&a, "comment-a"), (&b, "comment-b")] {
        let comment = &result.confirmed[id];
        assert_eq!(comment.revision, 1);
        assert_eq!(comment.fields["title"], id);
        assert_eq!(comment.fields["author"], site.account);
        assert_eq!(comment.fields["parent"], ticket.id);
    }
    host.shutdown().await.unwrap();
}

#[tokio::test]
async fn host_restart_then_a_before_b_with_lost_ack() {
    replay(false).await;
}

#[tokio::test]
async fn host_restart_then_b_before_a_with_lost_ack() {
    replay(true).await;
}
