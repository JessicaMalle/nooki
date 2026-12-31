use nooki_collab::{
    replica::{Replica, Store},
    Record, Result,
};
use nooki_core::secrets::{OsKeyringSecretStore, SecretStore};
use serde::Deserialize;
use serde_json::{json, Value};

fn endpoint(origin: &str) -> Result<reqwest::Url> {
    let url = reqwest::Url::parse(origin).map_err(nooki_collab::err)?;
    if url.origin().ascii_serialization() != origin
        || !(url.scheme() == "https"
            || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1")))
    {
        return Err(
            "Indique une origine HTTPS sans chemin, ou http://127.0.0.1:7490 en local.".into(),
        );
    }
    Ok(url)
}

async fn request(origin: &str, token: &str, mut body: Value) -> Result<Value> {
    let base = endpoint(origin)?;
    if !body.is_object() {
        return Err("Requête invalide".into());
    }
    body["protocol"] = json!(nooki_collab::PROTOCOL);
    let http = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(nooki_collab::err)?;
    let url = base.join("/api/v1/actions").map_err(nooki_collab::err)?;
    let response = http
        .post(url)
        .bearer_auth(token)
        .json(&body)
        .send()
        .await
        .map_err(|_| "Serveur indisponible")?;
    let ok = response.status().is_success();
    let reply: Value = response.json().await.map_err(|_| "Réponse incompatible")?;
    if !ok {
        return Err(reply["error"].as_str().unwrap_or("Requête refusée").into());
    }
    Ok(reply)
}

fn credential(origin: &str, device: &str) -> Result<String> {
    uuid::Uuid::parse_str(device).map_err(nooki_collab::err)?;
    endpoint(origin)?;
    Ok(format!("collaboration:{origin}:{device}"))
}

#[tauri::command]
pub async fn collaboration_request(
    origin: String,
    device: Option<String>,
    token: Option<String>,
    body: Value,
) -> Result<Value> {
    let store = OsKeyringSecretStore::new();
    let key = credential(&origin, &device.clone().unwrap_or_else(nooki_collab::id))?;
    if body["action"] == "forget" && device.is_some() {
        store.delete_secret(&key)?;
        return Ok(json!({}));
    }
    let auth = match &device {
        Some(_) => store.get_secret(&key)?.ok_or("Session introuvable")?,
        None => token.unwrap_or_default(),
    };
    if body["action"] == "connect" || body["action"] == "accept" || body["action"] == "pair" {
        let session = if body["action"] != "connect" {
            let reply = request(&origin, &auth, body).await?;
            reply["token"]
                .as_str()
                .ok_or("Invitation invalide")?
                .to_owned()
        } else {
            auth
        };
        let mut reply = request(&origin, &session, json!({"action":"list"})).await?;
        let id = nooki_collab::id();
        store.set_secret(&credential(&origin, &id)?, &session)?;
        reply["device"] = json!(id);
        return Ok(reply);
    }
    let logout = body["action"] == "logout";
    let result = request(&origin, &auth, body).await?;
    if logout {
        store.delete_secret(&key)?;
    }
    Ok(result)
}

#[derive(Default)]
pub struct Host(pub tokio::sync::Mutex<Option<nooki_server::Running>>);

#[tauri::command]
pub async fn collaboration_host(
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
            *guard = Some(nooki_server::start(&dir, address, origin).await?);
        }
        "stop" => {
            if let Some(running) = guard.take() {
                running.shutdown().await?;
            }
        }
        "backup" => {
            let running = guard.as_ref().ok_or("Serveur arrêté")?;
            let path = dir.join(format!("backup-{}.sqlite", nooki_collab::id()));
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
pub async fn collaboration_sync(scope: [String; 3], device: String, force: bool) -> Result<Value> {
    use nooki_collab::{err, Outcome, Page};
    use std::collections::BTreeSet;
    let [origin, account, project] = scope.each_ref().map(String::as_str);
    let key = [origin, account, project];
    let mut db = store()?;
    let Some(token) = OsKeyringSecretStore::new().get_secret(&credential(origin, &device)?)? else {
        db.update(key, |r| {
            r.restrict(&BTreeSet::new());
            Ok(())
        })?;
        return Err("Session introuvable".into());
    };
    let who = match request(origin, &token, json!({"action":"list"})).await {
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
            let resp = request(
                origin,
                &token,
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
            let result = request(
                origin,
                &token,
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
                LocalAction::Resolve { key, record,revision } => {
                    if !r.pending.iter().any(|p|p.change.key==key && matches!(&p.blocked,Some(nooki_collab::Outcome::Conflict(remote)) if remote.revision==revision)){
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
