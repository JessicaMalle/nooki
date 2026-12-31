use nooki_collab::{
    replica::{Replica, Store},
    Record, Result,
};
use serde::Deserialize;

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
