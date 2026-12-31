use nooki_collab::{
    replica::{Replica, Store},
    Record, Result,
};
use serde::Deserialize;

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
    Edit {
        record: Record,
        #[serde(default)]
        dependencies: Vec<String>,
    },
    Resolve {
        key: String,
        record: Record,
    },
}

fn store() -> Result<Store> {
    Store::open(&nooki_core::config::nooki_config_dir()?.join("replicas.sqlite"))
}

#[tauri::command]
pub async fn collaboration_local(scope: [String; 3], action: LocalAction) -> Result<Replica> {
    tokio::task::spawn_blocking(move || {
        store()?.update(scope.each_ref().map(String::as_str), |r| {
            match action {
                LocalAction::Read => {}
                LocalAction::Edit {
                    record,
                    dependencies,
                } => {
                    r.edit(record, dependencies)?;
                }
                LocalAction::Resolve { key, record } => {
                    r.resolve(&key, record)?;
                }
            }
            Ok(r.clone())
        })
    })
    .await
    .map_err(nooki_collab::err)?
}
