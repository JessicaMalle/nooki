//! Single-invalidation push channel (WebSocket + HTTP long-poll). The cursor and HTTP route remain authoritative.
use crate::{Database, Service};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use nooki_collab::PROTOCOL;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex, Weak,
    },
    time::Duration,
};
use tokio::time::timeout;

struct SubscriberGuard(Arc<AtomicUsize>);

impl SubscriberGuard {
    fn new(counter: Arc<AtomicUsize>) -> Self {
        counter.fetch_add(1, Ordering::Relaxed);
        Self(counter)
    }
}

impl Drop for SubscriberGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::Relaxed);
    }
}

pub(super) fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get(header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .filter_map(|s| s.trim().split_once('='))
        .find(|(k, _)| *k == name)
        .map(|(_, v)| v)
}

#[derive(Deserialize, Clone)]
struct Subscription {
    project: String,
    cursor: String,
}

fn extract_watch_token(s: &Service, headers: &HeaderMap) -> Result<String, StatusCode> {
    if let Some(orig) = headers.get(header::ORIGIN) {
        if orig.to_str().ok() != Some(s.origin.as_str()) {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    if let Some(bearer) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .filter(|v| !v.is_empty())
    {
        return Ok(bearer.to_owned());
    }
    if headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) == Some(s.origin.as_str()) {
        if let Some(tok) = cookie(
            headers,
            if s.origin.starts_with("https://") {
                "__Host-nooki"
            } else {
                "nooki_local"
            },
        )
        .filter(|v| !v.is_empty())
        {
            return Ok(tok.to_owned());
        }
    }
    Err(StatusCode::UNAUTHORIZED)
}

async fn wait_for_signal(
    db: Weak<Mutex<Database>>,
    token: String,
    mut sub: Subscription,
    max_wait: Duration,
) -> &'static str {
    if sub.cursor.is_empty() {
        return "check";
    }
    let weak = db.clone();
    let Ok(Some(mut events)) =
        tokio::task::spawn_blocking(move || Some(weak.upgrade()?.lock().ok()?.updates.subscribe()))
            .await
    else {
        return "check";
    };
    let deadline = tokio::time::Instant::now() + max_wait;
    loop {
        let weak = db.clone();
        let request = json!({"action":"changes","project":sub.project,"cursor":sub.cursor});
        let auth = token.clone();
        let result = tokio::task::spawn_blocking(move || {
            weak.upgrade()?.lock().ok()?.action(&auth, request).ok()
        })
        .await;
        let Ok(Some(reply)) = result else {
            return "check";
        };
        let page = &reply["page"];
        if page["reset"] == true || page["records"].as_array().is_some_and(|r| !r.is_empty()) {
            return if page["reset"] == true {
                "check"
            } else {
                "changed"
            };
        }
        let Some(next) = page["next"].as_str() else {
            return "check";
        };
        sub.cursor = next.to_owned();
        if reply["more"] == true {
            continue;
        }
        let now = tokio::time::Instant::now();
        if now >= deadline {
            return "idle";
        }
        tokio::select! {
            result = events.changed() => if result.is_err() { return "check"; },
            _ = tokio::time::sleep_until(deadline) => return "idle",
        }
    }
}

pub(super) async fn open(
    State(s): State<Service>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let token = match extract_watch_token(&s, &headers) {
        Ok(t) => t,
        Err(code) => return code.into_response(),
    };
    let db = Arc::downgrade(&s.db);
    let subscribers = Arc::clone(&s.subscribers);
    ws.max_message_size(1024)
        .max_frame_size(1024)
        .on_upgrade(move |socket| listen(socket, db, token, subscribers))
}

pub(super) async fn wait_http(
    State(s): State<Service>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    if body["protocol"] != PROTOCOL {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Protocole incompatible"})),
        )
            .into_response();
    }
    let token = match extract_watch_token(&s, &headers) {
        Ok(t) => t,
        Err(code) => {
            return (code, Json(json!({"error":"Session requise"}))).into_response();
        }
    };
    let project = body["project"].as_str().unwrap_or_default().to_owned();
    let cursor = body["cursor"].as_str().unwrap_or_default().to_owned();
    if project.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({"error":"Projet requis"})),
        )
            .into_response();
    }
    let _guard = SubscriberGuard::new(Arc::clone(&s.subscribers));
    let signal = wait_for_signal(
        Arc::downgrade(&s.db),
        token,
        Subscription { project, cursor },
        Duration::from_secs(45),
    )
    .await;
    (StatusCode::OK, Json(json!({"signal": signal}))).into_response()
}

async fn listen(
    mut socket: WebSocket,
    db: Weak<Mutex<Database>>,
    token: String,
    subscribers: Arc<AtomicUsize>,
) {
    let _guard = SubscriberGuard::new(subscribers);
    let Ok(Some(Ok(Message::Text(data)))) = timeout(Duration::from_secs(5), socket.recv()).await
    else {
        return;
    };
    let Ok(mut sub) = serde_json::from_str::<Subscription>(&data) else {
        return;
    };
    if sub.cursor.is_empty() {
        return;
    }
    let weak = db.clone();
    let Ok(Some(mut events)) =
        tokio::task::spawn_blocking(move || Some(weak.upgrade()?.lock().ok()?.updates.subscribe()))
            .await
    else {
        return;
    };
    loop {
        let weak = db.clone();
        let request = json!({"action":"changes","project":sub.project,"cursor":sub.cursor});
        let auth = token.clone();
        let result = tokio::task::spawn_blocking(move || {
            weak.upgrade()?.lock().ok()?.action(&auth, request).ok()
        })
        .await;
        let Ok(Some(reply)) = result else {
            let _ = socket.send(Message::Text("check".into())).await;
            return;
        };
        let page = &reply["page"];
        if page["reset"] == true || page["records"].as_array().is_some_and(|r| !r.is_empty()) {
            let flag = if page["reset"] == true {
                "check"
            } else {
                "changed"
            };
            let _ = socket.send(Message::Text(flag.into())).await;
            return;
        }
        let Some(next) = page["next"].as_str() else {
            return;
        };
        sub.cursor = next.to_owned();
        if reply["more"] == true {
            continue;
        }
        tokio::select! {
            result = events.changed() => if result.is_err() { return; },
            _ = socket.recv() => return,
            _ = tokio::time::sleep(Duration::from_secs(60)) => return,
        }
    }
}
