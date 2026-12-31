//! A single invalidation per subscription. The cursor and HTTP route remain authoritative.
use crate::{Database, Service};
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::json;
use std::{
    sync::{Arc, Mutex, Weak},
    time::Duration,
};
use tokio::time::timeout;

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
pub(super) async fn open(
    State(s): State<Service>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    if headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) != Some(s.origin.as_str()) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(token) = cookie(
        &headers,
        if s.origin.starts_with("https://") {
            "__Host-nooki"
        } else {
            "nooki_local"
        },
    ) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    let db = Arc::downgrade(&s.db);
    let token = token.to_owned();
    ws.max_message_size(1024)
        .max_frame_size(1024)
        .on_upgrade(move |socket| listen(socket, db, token))
}
async fn listen(mut socket: WebSocket, db: Weak<Mutex<Database>>, token: String) {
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
            result=events.changed()=>if result.is_err(){return},
            _=socket.recv()=>return,
            _=tokio::time::sleep(Duration::from_secs(60))=>return,
        }
    }
}
