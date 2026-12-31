//! Shared self-hosted service. Only a loopback listener is opened by default.
pub mod journal;
use axum::{
    extract::{DefaultBodyLimit, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use nooki_collab::{err, id, Result, PROTOCOL};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::{
    fs,
    net::SocketAddr,
    path::Path,
    sync::{Arc, Mutex},
};
use tokio::{net::TcpListener, sync::oneshot};

pub struct Database {
    conn: Connection,
    _lock: fs::File,
    instance: String,
    generation: String,
}

impl Database {
    pub fn open(dir: &Path) -> Result<Self> {
        fs::create_dir_all(dir).map_err(err)?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(dir.join("server.lock"))
            .map_err(err)?;
        lock.try_lock()
            .map_err(|_| "Une instance utilise déjà ce dossier".to_string())?;
        let conn = Connection::open(dir.join("server.sqlite")).map_err(err)?;
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(err)?;
        if version > 1 {
            return Err("Schéma plus récent que le serveur".into());
        }
        conn.execute_batch("PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS receipts(actor TEXT,project TEXT,k TEXT,body TEXT,result TEXT,PRIMARY KEY(actor,project,k));
            CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,entity TEXT,revision INTEGER,body TEXT,author TEXT,UNIQUE(project,entity,revision));
            CREATE INDEX IF NOT EXISTS changes ON events(project,seq);
            PRAGMA user_version=1;").map_err(err)?;
        let identity = |key: &str| -> Result<String> {
            conn.execute("INSERT OR IGNORE INTO meta VALUES(?,?)", params![key, id()])
                .map_err(err)?;
            conn.query_row("SELECT v FROM meta WHERE k=?", [key], |r| r.get(0))
                .map_err(err)
        };
        Ok(Self {
            instance: identity("instance")?,
            generation: identity("generation")?,
            conn,
            _lock: lock,
        })
    }
    pub fn backup(&self, dest: &Path) -> Result<()> {
        if dest.exists() {
            return Err("Destination déjà utilisée".into());
        }
        self.conn
            .backup("main", dest, None::<fn(rusqlite::backup::Progress)>)
            .map_err(err)
    }
    pub fn restore(source: &Path, dir: &Path) -> Result<()> {
        if !source.is_file() || dir.join("server.sqlite").exists() {
            return Err("Copie absente ou cible occupée".into());
        }
        let src = Connection::open_with_flags(source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(err)?;
        let ok: String = src
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .map_err(err)?;
        let instance: Option<String> = src
            .query_row("SELECT v FROM meta WHERE k='instance'", [], |r| r.get(0))
            .optional()
            .map_err(err)?;
        if ok != "ok" || instance.is_none() {
            return Err("Sauvegarde invalide".into());
        }
        fs::create_dir_all(dir).map_err(err)?;
        let stage = dir.join(format!("{}.tmp", id()));
        src.backup("main", &stage, None::<fn(rusqlite::backup::Progress)>)
            .map_err(err)?;
        let temp = Connection::open(&stage).map_err(err)?;
        temp.execute("UPDATE meta SET v=? WHERE k='generation'", [id()])
            .map_err(err)?;
        for table in ["sessions", "invites"] {
            if temp.table_exists(None, table).map_err(err)? {
                temp.execute(&format!("DELETE FROM {table}"), [])
                    .map_err(err)?;
            }
        }
        drop(temp);
        fs::hard_link(&stage, dir.join("server.sqlite")).map_err(err)?;
        fs::remove_file(stage).map_err(err)?;
        Ok(())
    }
    fn action(&mut self, _token: &str, _request: Value) -> Result<Value> {
        Err("Connexion requise".into())
    }
}

#[derive(Clone)]
struct Service {
    origin: String,
    db: Arc<Mutex<Database>>,
    capabilities: Value,
}

async fn action(
    State(s): State<Service>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> impl IntoResponse {
    if headers
        .get(header::ORIGIN)
        .is_some_and(|o| o != s.origin.as_str())
        || body["protocol"] != PROTOCOL
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"Origine ou protocole incompatible"})),
        );
    }
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .unwrap_or_default()
        .to_owned();
    let result =
        tokio::task::spawn_blocking(move || s.db.lock().map_err(err)?.action(&token, body)).await;
    match result {
        Ok(Ok(reply)) => (StatusCode::OK, Json(reply)),
        Ok(Err(message)) => (StatusCode::BAD_REQUEST, Json(json!({"error":message}))),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error":"Service indisponible"})),
        ),
    }
}

pub struct Running {
    pub address: SocketAddr,
    pub origin: String,
    pub db: Arc<Mutex<Database>>,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<std::io::Result<()>>,
}
impl Running {
    pub async fn shutdown(self) -> Result<()> {
        let _ = self.stop.send(());
        self.task.await.map_err(err)?.map_err(err)
    }
}
pub async fn start(dir: &Path, bind: SocketAddr, external: Option<String>) -> Result<Running> {
    let listener = TcpListener::bind(bind).await.map_err(err)?;
    let address = listener.local_addr().map_err(err)?;
    let origin = match external {
        Some(s) => {
            let u = url::Url::parse(&s).map_err(err)?;
            if u.scheme() != "https" || u.origin().ascii_serialization() != s {
                return Err("Origine HTTPS requise, sans chemin".into());
            }
            s
        }
        None if address.ip().is_loopback() => format!("http://{address}"),
        None => return Err("Configure une origine HTTPS derrière un proxy inverse.".into()),
    };
    let database = Database::open(dir)?;
    let capabilities =
        json!({"protocol":PROTOCOL,"instance":database.instance,"generation":database.generation});
    let db = Arc::new(Mutex::new(database));
    let state = Service {
        origin: origin.clone(),
        db: db.clone(),
        capabilities,
    };
    let router = Router::new()
        .route(
            "/api/v1/capabilities",
            get(|State(s): State<Service>| async move { Json(s.capabilities) }),
        )
        .route("/api/v1/actions", post(action))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .with_state(state);
    let (stop, rx) = oneshot::channel();
    let task = tokio::spawn(async move {
        axum::serve(listener, router)
            .with_graceful_shutdown(async {
                let _ = rx.await;
            })
            .await
    });
    Ok(Running {
        address,
        origin,
        db,
        stop,
        task,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn single_writer_origin_and_restart() {
        let dir = tempfile::tempdir().unwrap();
        let server = start(dir.path(), "127.0.0.1:0".parse().unwrap(), None)
            .await
            .unwrap();
        assert!(Database::open(dir.path()).is_err());
        let client = reqwest::Client::new();
        let response: Value = client
            .get(format!("{}/api/v1/capabilities", server.origin))
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert_eq!(response["protocol"], 1);
        let wrong = client
            .post(format!("{}/api/v1/actions", server.origin))
            .header("origin", "http://other")
            .json(&json!({"protocol":1}))
            .send()
            .await
            .unwrap();
        assert_eq!(wrong.status(), 403);
        server.shutdown().await.unwrap();
        assert_eq!(
            Database::open(dir.path()).unwrap().instance,
            response["instance"]
        );
    }
    #[test]
    fn backup_to_new_directory_only() {
        let root = tempfile::tempdir().unwrap();
        let db = Database::open(root.path()).unwrap();
        let copy = root.path().join("copy");
        db.backup(&copy).unwrap();
        assert!(Database::restore(&copy, root.path()).is_err());
        let dest = root.path().join("other");
        Database::restore(&copy, &dest).unwrap();
        let restored = Database::open(&dest).unwrap();
        assert_eq!(db.instance, restored.instance);
        assert_ne!(db.generation, restored.generation);
    }
}
