use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use nooki_collab::{
    client::{endpoint, Client},
    replica::{Replica, Store},
    Record, Result,
};
use nooki_core::secrets::{OsKeyringSecretStore, SecretStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

fn credential(origin: &str, device: &str) -> Result<String> {
    uuid::Uuid::parse_str(device).map_err(nooki_collab::err)?;
    endpoint(origin)?;
    Ok(format!("collaboration:{origin}:{device}"))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostStatusInfo {
    pub running: bool,
    pub origin: Option<String>,
    pub active_subscribers: usize,
    pub read_only: bool,
    pub data_dir: String,
}

type WatcherEntry = (
    tokio::sync::watch::Sender<String>,
    tokio::task::JoinHandle<()>,
);

#[derive(Default)]
pub struct CollabWatchers {
    tasks: Mutex<HashMap<String, WatcherEntry>>,
}

impl CollabWatchers {
    pub fn ensure_watching(
        &self,
        app: &AppHandle,
        origin: &str,
        device: &str,
        project: &str,
        cursor: &str,
    ) {
        if cursor.is_empty() {
            return;
        }
        let key = format!("{origin}\0{device}\0{project}");
        let Ok(mut map) = self.tasks.lock() else {
            return;
        };
        if let Some((tx, handle)) = map.get(&key) {
            if !handle.is_finished() {
                let _ = tx.send(cursor.to_owned());
                return;
            }
        }
        let (tx, mut rx) = tokio::sync::watch::channel(cursor.to_owned());
        let app_handle = app.clone();
        let origin_s = origin.to_owned();
        let device_s = device.to_owned();
        let project_s = project.to_owned();

        let task = tokio::spawn(async move {
            let mut backoff_secs = 1u64;
            loop {
                let current_cursor = rx.borrow().clone();
                let Ok(cred_key) = credential(&origin_s, &device_s) else {
                    break;
                };
                let Ok(Some(token)) = OsKeyringSecretStore::new().get_secret(&cred_key) else {
                    break;
                };
                let client = match Client::connect(&origin_s).await {
                    Ok(c) => c,
                    Err(_) => {
                        tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                        backoff_secs = (backoff_secs * 2).min(30);
                        continue;
                    }
                };
                let wait_fut = client.wait_for_change(&token, &project_s, &current_cursor);
                tokio::select! {
                    res = wait_fut => {
                        match res {
                            Ok(sig) if sig == "changed" || sig == "check" => {
                                backoff_secs = 1;
                                let _ = app_handle.emit(
                                    "nooki:collab-changed",
                                    json!({
                                        "origin": origin_s,
                                        "project": project_s,
                                        "signal": sig,
                                    }),
                                );
                                // Wait for next sync to advance cursor (or 2s fallback) so we never tight-loop
                                let _ = tokio::time::timeout(Duration::from_secs(2), rx.changed()).await;
                            }
                            Ok(_) => {
                                backoff_secs = 1;
                            }
                            Err(e) if e == "Session expirée" => {
                                let _ = app_handle.emit(
                                    "nooki:collab-changed",
                                    json!({
                                        "origin": origin_s,
                                        "project": project_s,
                                        "signal": "check",
                                    }),
                                );
                                break;
                            }
                            Err(_) => {
                                tokio::time::sleep(Duration::from_secs(backoff_secs)).await;
                                backoff_secs = (backoff_secs * 2).min(30);
                            }
                        }
                    }
                    changed = rx.changed() => {
                        if changed.is_err() {
                            break;
                        }
                    }
                }
            }
        });
        map.insert(key, (tx, task));
    }

    pub fn stop_device(&self, origin: &str, device: &str) {
        let prefix = format!("{origin}\0{device}\0");
        if let Ok(mut map) = self.tasks.lock() {
            let keys: Vec<String> = map
                .keys()
                .filter(|k| k.starts_with(&prefix))
                .cloned()
                .collect();
            for k in keys {
                if let Some((_, handle)) = map.remove(&k) {
                    handle.abort();
                }
            }
        }
    }

    pub fn stop_all(&self) {
        if let Ok(mut map) = self.tasks.lock() {
            for (_, (_, handle)) in map.drain() {
                handle.abort();
            }
        }
    }
}

#[tauri::command]
pub async fn collaboration_request(
    watchers: tauri::State<'_, Arc<CollabWatchers>>,
    origin: String,
    device: Option<String>,
    token: Option<String>,
    body: Value,
) -> Result<Value> {
    let store = OsKeyringSecretStore::new();
    let key = credential(&origin, &device.clone().unwrap_or_else(nooki_collab::id))?;
    if body["action"] == "forget" && device.is_some() {
        if let Some(dev) = &device {
            watchers.stop_device(&origin, dev);
        }
        store.delete_secret(&key)?;
        return Ok(json!({}));
    }
    let auth = match &device {
        Some(_) => store.get_secret(&key)?.ok_or("Session introuvable")?,
        None => token.unwrap_or_default(),
    };
    let client = Client::connect(&origin).await?;
    if body["action"] == "connect" || body["action"] == "accept" || body["action"] == "pair" {
        let session = if body["action"] != "connect" {
            let reply = client.request(&auth, body).await?;
            reply["token"]
                .as_str()
                .ok_or("Invitation invalide")?
                .to_owned()
        } else {
            auth
        };
        let mut reply = client.request(&session, json!({"action":"list"})).await?;
        let id = nooki_collab::id();
        store.set_secret(&credential(&origin, &id)?, &session)?;
        reply["device"] = json!(id);
        return Ok(reply);
    }
    let logout = body["action"] == "logout";
    let result = client.request(&auth, body).await?;
    if logout {
        if let Some(dev) = &device {
            watchers.stop_device(&origin, dev);
        }
        store.delete_secret(&key)?;
    }
    Ok(result)
}

#[derive(Default)]
pub struct Host(pub tokio::sync::Mutex<Option<nooki_server::Running>>);

#[tauri::command]
pub async fn collaboration_host_info(host: tauri::State<'_, Host>) -> Result<HostStatusInfo> {
    let guard = host.0.lock().await;
    let dir = nooki_core::config::nooki_config_dir()?.join("server");
    let data_dir = dir.to_string_lossy().into_owned();
    if let Some(running) = guard.as_ref() {
        let read_only = running
            .db
            .lock()
            .map_err(nooki_collab::err)?
            .is_read_only()
            .unwrap_or(false);
        Ok(HostStatusInfo {
            running: true,
            origin: Some(running.origin.clone()),
            active_subscribers: running.active_subscribers(),
            read_only,
            data_dir,
        })
    } else {
        Ok(HostStatusInfo {
            running: false,
            origin: None,
            active_subscribers: 0,
            read_only: false,
            data_dir,
        })
    }
}

#[tauri::command]
pub async fn collaboration_host(
    app: AppHandle,
    host: tauri::State<'_, Host>,
    action: String,
    port: Option<u16>,
    origin: Option<String>,
) -> Result<Option<String>> {
    let mut guard = host.0.lock().await;
    let dir = nooki_core::config::nooki_config_dir()?.join("server");
    match action.as_str() {
        "status" => {}
        "owner" => {
            let running = guard.as_ref().ok_or("Serveur arrêté")?;
            let token = running
                .db
                .lock()
                .map_err(nooki_collab::err)?
                .owner_session()?;
            return Ok(Some(token));
        }
        "start" if guard.is_none() => {
            let address = std::net::SocketAddr::from(([127, 0, 0, 1], port.unwrap_or(7490)));
            let started = nooki_server::start(&dir, address, origin).await?;
            crate::tray::set_tray_host_status(&app, Some(&started.origin));
            *guard = Some(started);
        }
        "stop" => {
            if let Some(running) = guard.take() {
                running.shutdown().await?;
                crate::tray::set_tray_host_status(&app, None);
            }
        }
        "freeze" | "thaw" => {
            let running = guard.as_ref().ok_or("Serveur arrêté")?;
            running
                .db
                .lock()
                .map_err(nooki_collab::err)?
                .set_read_only(action == "freeze")?;
        }
        "backup" => {
            let running = guard.as_ref().ok_or("Serveur arrêté")?;
            let path = dir.join(format!("backup-{}.tar", nooki_collab::id()));
            running
                .db
                .lock()
                .map_err(nooki_collab::err)?
                .backup(&path)?;
            return Ok(Some(path.to_string_lossy().into_owned()));
        }
        _ => return Err("Opération indisponible".into()),
    }
    Ok(guard.as_ref().map(|h| h.origin.clone()))
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum LocalAction {
    Read,
    Import {
        records: Vec<Record>,
    },
    Retry {
        key: String,
    },
    Discard {
        key: String,
    },
    Edit {
        record: Record,
        #[serde(default)]
        dependencies: Vec<String>,
    },
    Resolve {
        key: String,
        record: Record,
        revision: u64,
    },
}

fn store() -> Result<Store> {
    Store::open(&nooki_core::config::nooki_config_dir()?.join("replicas.sqlite"))
}

#[tauri::command]
pub async fn collaboration_sync(
    app: AppHandle,
    watchers: tauri::State<'_, Arc<CollabWatchers>>,
    scope: [String; 3],
    device: String,
    force: bool,
) -> Result<Value> {
    use std::collections::BTreeSet;
    let key = scope.each_ref().map(String::as_str);
    let origin = key[0];
    let project = key[2];
    let mut db = store()?;
    let Some(token) = OsKeyringSecretStore::new().get_secret(&credential(origin, &device)?)? else {
        watchers.stop_device(origin, &device);
        db.update(key, |r| {
            r.restrict(&BTreeSet::new());
            Ok(())
        })?;
        return Err("Session introuvable".into());
    };
    let result = nooki_collab::sync::synchronize(db, key, &token, force).await;
    match &result {
        Ok(val) => {
            if let Some(cursor) = val["replica"]["cursor"].as_str() {
                watchers.ensure_watching(&app, origin, &device, project, cursor);
            }
        }
        Err(e) if matches!(e.as_str(), "Session expirée" | "Accès retiré") => {
            watchers.stop_device(origin, &device);
        }
        _ => {}
    }
    result
}

#[tauri::command]
pub async fn collaboration_local(scope: [String; 3], action: LocalAction) -> Result<Replica> {
    tokio::task::spawn_blocking(move || {
        store()?.update(scope.each_ref().map(String::as_str), |r| {
            match action {
                LocalAction::Read => {}
                LocalAction::Import { records } => r.import(records)?,
                LocalAction::Retry { key } => r.retry(&key)?,
                LocalAction::Discard { key } => r.discard(&key)?,
                LocalAction::Edit {
                    record,
                    dependencies,
                } => {
                    r.edit(record, dependencies)?;
                }
                LocalAction::Resolve {
                    key,
                    record,
                    revision,
                } => {
                    if !r.pending.iter().any(|p| {
                        p.change.key == key
                            && matches!(
                                &p.blocked,
                                Some(nooki_collab::Outcome::Conflict(remote))
                                    if remote.revision == revision
                            )
                    }) {
                        return Err("La version distante a changé. Vérifie la comparaison.".into());
                    }
                    r.resolve(&key, record)?;
                }
            }
            Ok(r.clone())
        })
    })
    .await
    .map_err(nooki_collab::err)?
}
