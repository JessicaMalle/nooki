//! Shared self-hosted service. Only a loopback listener is opened by default.
mod access;
mod agents;
mod archive;
pub(crate) mod blobs;
mod chat;
pub mod journal;
#[cfg(test)]
mod lifecycle;
mod planning;
mod profiles;
mod records;
mod repositories;
mod watch;
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Path as AxumPath, State},
    http::{header, HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use nooki_collab::{err, id, Result, PROTOCOL};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, VecDeque},
    fs,
    io::Read,
    net::{IpAddr, SocketAddr},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{net::TcpListener, sync::oneshot};

#[derive(Debug, Serialize, Deserialize)]
struct BackupBlobEntry {
    project: String,
    id: String,
    raw_size: u64,
    sha256: String,
}

#[derive(Debug, Serialize, Deserialize)]
struct BackupManifest {
    format: String,
    version: u32,
    instance: String,
    generation: String,
    blobs: Vec<BackupBlobEntry>,
}

pub struct Database {
    updates: tokio::sync::watch::Sender<()>,
    conn: Connection,
    pub(crate) dir: PathBuf,
    _lock: fs::File,
    instance: String,
    generation: String,
}

fn ensure_column(conn: &Connection, table: &str, col_name: &str, col_def: &str) -> Result<()> {
    let mut stmt = conn
        .prepare(&format!("PRAGMA table_info({table})"))
        .map_err(err)?;
    let cols = stmt
        .query_map([], |r| r.get::<_, String>(1))
        .map_err(err)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(err)?;
    if !cols.iter().any(|c| c == col_name) {
        conn.execute(
            &format!("ALTER TABLE {table} ADD COLUMN {col_name} {col_def}"),
            [],
        )
        .map_err(err)?;
    }
    Ok(())
}

fn migrate_v1_to_v2(conn: &mut Connection, dir: &Path) -> Result<()> {
    let bak = dir.join("server.v1.bak.sqlite");
    if !bak.exists() {
        conn.backup("main", &bak, None::<fn(rusqlite::backup::Progress)>)
            .map_err(err)?;
    }
    ensure_column(conn, "receipts", "at", "INTEGER DEFAULT 0")?;
    ensure_column(conn, "blobs", "received", "INTEGER DEFAULT 0")?;
    ensure_column(conn, "blobs", "raw_size", "INTEGER DEFAULT 0")?;
    ensure_column(conn, "blobs", "finalized", "INTEGER DEFAULT 0")?;

    let rows: Vec<(String, String, String, i64, bool)> = {
        let mut stmt = conn
            .prepare(
                "SELECT b.project, b.id, b.data, b.size,
                        EXISTS(SELECT 1 FROM events e WHERE e.project=b.project AND e.entity=b.id AND json_extract(e.body,'$.kind')='file')
                 FROM blobs b WHERE length(b.data) > 0",
            )
            .map_err(err)?;
        let mapped = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, bool>(4)?,
                ))
            })
            .map_err(err)?;
        mapped
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(err)?
    };

    let tx = conn.transaction().map_err(err)?;
    for (project, blob_id, data, size, is_published) in rows {
        if is_published && data.len() as i64 == size {
            let raw_len = blobs::write_finalized_blob_from_b64(dir, &project, &blob_id, &data)?;
            tx.execute(
                "UPDATE blobs SET data='', received=?, raw_size=?, finalized=1 WHERE project=? AND id=?",
                params![size, raw_len as i64, project, blob_id],
            )
            .map_err(err)?;
        } else {
            blobs::reset_staging(dir, &project, &blob_id)?;
            let written = blobs::append_staging_chunk(dir, &project, &blob_id, 0, &data)?;
            tx.execute(
                "UPDATE blobs SET data='', received=?, raw_size=0, finalized=0 WHERE project=? AND id=?",
                params![written, project, blob_id],
            )
            .map_err(err)?;
        }
    }
    tx.execute_batch("PRAGMA user_version=2;").map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(())
}

fn validate_sqlite_snapshot(src: &Connection) -> Result<(String, i64)> {
    let ok: String = src
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .map_err(err)?;
    let instance: Option<String> = src
        .query_row("SELECT v FROM meta WHERE k='instance'", [], |r| r.get(0))
        .optional()
        .map_err(err)?;
    let version: i64 = src
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(err)?;
    let generation: bool = src
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM meta WHERE k='generation' AND length(v)>0)",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    if ok != "ok"
        || instance.as_ref().is_none_or(|v| v.is_empty())
        || !generation
        || !(1..=2).contains(&version)
    {
        return Err("Sauvegarde invalide".into());
    }
    for table in [
        "events",
        "receipts",
        "accounts",
        "teams",
        "grants",
        "projects",
        "blobs",
        "repositories",
        "repo_access",
        "notice_read",
        "muted",
        "audit",
    ] {
        if !src.table_exists(None, table).map_err(err)? {
            return Err(format!("Sauvegarde incomplète · {table}"));
        }
    }
    Ok((instance.unwrap_or_default(), version))
}

fn required_published_files(
    src: &Connection,
    version: i64,
) -> Result<Vec<(String, String, i64, String)>> {
    let mut stmt = if version == 1 {
        src.prepare(
            "SELECT e.project, e.entity, COALESCE(b.size, -1), COALESCE(b.data, '')
             FROM events e
             LEFT JOIN blobs b ON b.project=e.project AND b.id=e.entity
             WHERE json_extract(e.body,'$.kind')='file'
             GROUP BY e.project, e.entity",
        )
        .map_err(err)?
    } else {
        src.prepare(
            "SELECT e.project, e.entity, CASE WHEN b.finalized=1 THEN b.raw_size ELSE -1 END, COALESCE(b.data, '')
             FROM events e
             LEFT JOIN blobs b ON b.project=e.project AND b.id=e.entity
             WHERE json_extract(e.body,'$.kind')='file'
             GROUP BY e.project, e.entity",
        )
        .map_err(err)?
    };
    let rows = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, i64>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(err)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(err)?;
    Ok(rows)
}

fn sanitize_restored_sqlite(sqlite_path: &Path) -> Result<()> {
    let temp = Connection::open(sqlite_path).map_err(err)?;
    temp.execute("UPDATE meta SET v=? WHERE k='generation'", [id()])
        .map_err(err)?;
    for table in [
        "sessions",
        "invites",
        "mandates",
        "presence",
        "pairing",
        "handovers",
    ] {
        if temp.table_exists(None, table).map_err(err)? {
            temp.execute(&format!("DELETE FROM {table}"), [])
                .map_err(err)?;
        }
    }
    // Discard unfinished staging uploads from the restored snapshot
    let _ = temp.execute(
        "DELETE FROM blobs WHERE NOT EXISTS(SELECT 1 FROM events e WHERE e.project=blobs.project AND e.entity=blobs.id AND json_extract(e.body,'$.kind')='file')",
        [],
    );
    Ok(())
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
        let mut conn = Connection::open(dir.join("server.sqlite")).map_err(err)?;
        let version: i64 = conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .map_err(err)?;
        if version > 2 {
            return Err("Schéma plus récent que le serveur".into());
        }
        conn.execute_batch(
            "PRAGMA synchronous=FULL;
            CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS receipts(actor TEXT,project TEXT,k TEXT,body TEXT,result TEXT,at INTEGER DEFAULT(unixepoch()),PRIMARY KEY(actor,project,k));
            CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,entity TEXT,revision INTEGER,body TEXT,author TEXT,UNIQUE(project,entity,revision));
            CREATE INDEX IF NOT EXISTS changes ON events(project,seq);",
        )
        .map_err(err)?;
        access::init(&conn)?;
        if version == 1 {
            migrate_v1_to_v2(&mut conn, dir)?;
        } else if version == 0 {
            conn.execute_batch("PRAGMA user_version=2;").map_err(err)?;
        }
        let identity = |c: &Connection, key: &str| -> Result<String> {
            c.execute("INSERT OR IGNORE INTO meta VALUES(?,?)", params![key, id()])
                .map_err(err)?;
            c.query_row("SELECT v FROM meta WHERE k=?", [key], |r| r.get(0))
                .map_err(err)
        };
        Ok(Self {
            updates: tokio::sync::watch::channel(()).0,
            instance: identity(&conn, "instance")?,
            generation: identity(&conn, "generation")?,
            conn,
            dir: dir.to_path_buf(),
            _lock: lock,
        })
    }

    fn collect_finalized_blobs(&self) -> Result<Vec<BackupBlobEntry>> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT b.project, b.id, b.raw_size
                 FROM blobs b
                 WHERE b.finalized = 1
                   AND EXISTS(SELECT 1 FROM events e WHERE e.project=b.project AND e.entity=b.id AND json_extract(e.body,'$.kind')='file')
                 ORDER BY b.project, b.id",
            )
            .map_err(err)?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            })
            .map_err(err)?;
        let mut out = Vec::new();
        for row in rows {
            let (project, blob_id, raw_size) = row.map_err(err)?;
            let bytes = blobs::read_blob_bytes(&self.dir, &project, &blob_id)
                .map_err(|_| "Fichier référencé manquant sur le disque")?;
            let hash = blobs::sha256_hex(&bytes);
            if hash != blob_id || bytes.len() as i64 != raw_size {
                return Err("Intégrité d’un fichier disque invalide".into());
            }
            out.push(BackupBlobEntry {
                project,
                id: blob_id,
                raw_size: bytes.len() as u64,
                sha256: hash,
            });
        }
        Ok(out)
    }

    pub fn backup(&self, dest: &Path) -> Result<()> {
        if dest.exists() {
            return Err("Destination déjà utilisée".into());
        }
        let entries = self.collect_finalized_blobs()?;
        if dest.extension().and_then(|e| e.to_str()) == Some("tar") {
            if let Some(parent) = dest.parent() {
                fs::create_dir_all(parent).map_err(err)?;
            }
            let tmp_sqlite = self.dir.join(format!("backup-db-{}.tmp", id()));
            let tmp_tar = dest.with_extension(format!("tar.tmp-{}", id()));
            let res = (|| -> Result<()> {
                self.conn
                    .backup("main", &tmp_sqlite, None::<fn(rusqlite::backup::Progress)>)
                    .map_err(err)?;
                let manifest = BackupManifest {
                    format: "nooki-server-backup".into(),
                    version: 2,
                    instance: self.instance.clone(),
                    generation: self.generation.clone(),
                    blobs: entries,
                };
                let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(err)?;
                let tar_file = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&tmp_tar)
                    .map_err(err)?;
                let mut builder = tar::Builder::new(tar_file);

                let mut m_header = tar::Header::new_gnu();
                m_header.set_size(manifest_bytes.len() as u64);
                m_header.set_mode(0o600);
                m_header.set_cksum();
                builder
                    .append_data(&mut m_header, "manifest.json", manifest_bytes.as_slice())
                    .map_err(err)?;

                builder
                    .append_path_with_name(&tmp_sqlite, "server.sqlite")
                    .map_err(err)?;

                for item in &manifest.blobs {
                    let src_blob = blobs::blob_path(&self.dir, &item.project, &item.id)?;
                    let rel = format!("blobs/{}/{}.bin", item.project, item.id);
                    builder
                        .append_path_with_name(&src_blob, &rel)
                        .map_err(err)?;
                }
                let finished = builder.into_inner().map_err(err)?;
                finished.sync_data().map_err(err)?;
                drop(finished);
                fs::rename(&tmp_tar, dest).map_err(err)?;
                Ok(())
            })();
            let _ = fs::remove_file(&tmp_sqlite);
            if res.is_err() {
                let _ = fs::remove_file(&tmp_tar);
            }
            return res;
        }

        // Plain SQLite backup path (with optional `<dest>.blobs/` sidecar for disk blobs)
        self.conn
            .backup("main", dest, None::<fn(rusqlite::backup::Progress)>)
            .map_err(err)?;
        if !entries.is_empty() {
            let sidecar = PathBuf::from(format!("{}.blobs", dest.display()));
            for item in &entries {
                let bytes = blobs::read_blob_bytes(&self.dir, &item.project, &item.id)?;
                let target = sidecar.join(&item.project).join(format!("{}.bin", item.id));
                blobs::write_atomic_bytes(&target, &bytes)?;
            }
        }
        Ok(())
    }

    pub fn restore(source: &Path, dir: &Path) -> Result<()> {
        if !source.is_file() || dir.join("server.sqlite").exists() {
            return Err("Copie absente ou cible occupée".into());
        }
        let mut magic = [0u8; 16];
        let is_sqlite = fs::File::open(source)
            .and_then(|mut f| f.read_exact(&mut magic))
            .is_ok()
            && &magic == b"SQLite format 3\0";

        if is_sqlite {
            let src =
                Connection::open_with_flags(source, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(err)?;
            let (_, version) = validate_sqlite_snapshot(&src)?;
            let required = required_published_files(&src, version)?;
            let sidecar = PathBuf::from(format!("{}.blobs", source.display()));
            let mut verified_blobs: Vec<(String, String, Vec<u8>)> = Vec::new();
            for (proj, bid, expected_size, inline_data) in required {
                if expected_size <= 0 {
                    return Err("Sauvegarde incomplète · fichiers".into());
                }
                if version == 1 {
                    if inline_data.len() as i64 != expected_size {
                        return Err("Sauvegarde incomplète · fichiers".into());
                    }
                } else {
                    let candidate = sidecar
                        .join(blobs::safe_segment(&proj)?)
                        .join(format!("{}.bin", blobs::safe_segment(&bid)?));
                    let bytes =
                        fs::read(&candidate).map_err(|_| "Sauvegarde incomplète · fichiers")?;
                    if bytes.len() as i64 != expected_size || blobs::sha256_hex(&bytes) != bid {
                        return Err("Sauvegarde incomplète · fichiers".into());
                    }
                    verified_blobs.push((proj, bid, bytes));
                }
            }
            fs::create_dir_all(dir).map_err(err)?;
            let lock = fs::OpenOptions::new()
                .create(true)
                .truncate(false)
                .write(true)
                .open(dir.join("server.lock"))
                .map_err(err)?;
            lock.try_lock().map_err(|_| "Répertoire déjà ouvert")?;
            let stage = dir.join(format!("{}.tmp", id()));
            src.backup("main", &stage, None::<fn(rusqlite::backup::Progress)>)
                .map_err(err)?;
            sanitize_restored_sqlite(&stage)?;
            for (proj, bid, bytes) in verified_blobs {
                let target = blobs::blob_path(dir, &proj, &bid)?;
                blobs::write_atomic_bytes(&target, &bytes)?;
            }
            fs::hard_link(&stage, dir.join("server.sqlite")).map_err(err)?;
            fs::remove_file(stage).map_err(err)?;
            return Ok(());
        }

        // Tar bundle restore with isolated staging and strict SHA-256 verification
        fs::create_dir_all(dir).map_err(err)?;
        let lock = fs::OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(dir.join("server.lock"))
            .map_err(err)?;
        lock.try_lock().map_err(|_| "Répertoire déjà ouvert")?;
        let unpack_dir = dir.join(format!(".restore-stage-{}", id()));
        fs::create_dir_all(&unpack_dir).map_err(err)?;

        let result = (|| -> Result<()> {
            let tar_file = fs::File::open(source).map_err(err)?;
            let mut archive = tar::Archive::new(tar_file);
            for entry in archive.entries().map_err(err)? {
                let mut entry = entry.map_err(err)?;
                if !entry.header().entry_type().is_file() {
                    return Err("Entrée d’archive non autorisée".into());
                }
                let rel = entry.path().map_err(err)?.into_owned();
                if rel.is_absolute()
                    || rel
                        .components()
                        .any(|c| !matches!(c, std::path::Component::Normal(_)))
                {
                    return Err("Chemin d’archive invalide".into());
                }
                let target = unpack_dir.join(&rel);
                if let Some(p) = target.parent() {
                    fs::create_dir_all(p).map_err(err)?;
                }
                entry.unpack(&target).map_err(err)?;
            }

            let manifest_raw = fs::read(unpack_dir.join("manifest.json"))
                .map_err(|_| "Sauvegarde invalide · manifeste manquant")?;
            let manifest: BackupManifest =
                serde_json::from_slice(&manifest_raw).map_err(|_| "Manifeste invalide")?;
            if manifest.format != "nooki-server-backup" || manifest.version != 2 {
                return Err("Version de sauvegarde non prise en charge".into());
            }

            let stage_db = unpack_dir.join("server.sqlite");
            if !stage_db.is_file() {
                return Err("Sauvegarde incomplète · base absente".into());
            }
            let src =
                Connection::open_with_flags(&stage_db, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
                    .map_err(err)?;
            let (db_instance, version) = validate_sqlite_snapshot(&src)?;
            if db_instance != manifest.instance || version != 2 {
                return Err("Sauvegarde incohérente".into());
            }

            let required = required_published_files(&src, version)?;
            for (proj, bid, expected_size, _) in &required {
                if *expected_size <= 0 {
                    return Err("Sauvegarde incomplète · fichiers".into());
                }
                let m_entry = manifest
                    .blobs
                    .iter()
                    .find(|b| b.project == *proj && b.id == *bid)
                    .ok_or("Sauvegarde incomplète · manifeste fichiers")?;
                let unpacked_blob = blobs::blob_path(&unpack_dir, proj, bid)?;
                let bytes =
                    fs::read(&unpacked_blob).map_err(|_| "Sauvegarde incomplète · fichiers")?;
                if bytes.len() as u64 != m_entry.raw_size
                    || bytes.len() as i64 != *expected_size
                    || blobs::sha256_hex(&bytes) != *bid
                    || m_entry.sha256 != *bid
                {
                    return Err("Empreinte d’un fichier restauré invalide".into());
                }
            }
            drop(src);

            sanitize_restored_sqlite(&stage_db)?;
            for item in &manifest.blobs {
                let bytes = blobs::read_blob_bytes(&unpack_dir, &item.project, &item.id)?;
                let dest_blob = blobs::blob_path(dir, &item.project, &item.id)?;
                blobs::write_atomic_bytes(&dest_blob, &bytes)?;
            }
            fs::hard_link(&stage_db, dir.join("server.sqlite")).map_err(err)?;
            Ok(())
        })();

        let _ = fs::remove_dir_all(&unpack_dir);
        if result.is_err() {
            let _ = fs::remove_dir_all(dir.join("blobs"));
            let _ = fs::remove_file(dir.join("server.lock"));
        }
        result
    }
}

const AUTH_RATE_WINDOW: Duration = Duration::from_secs(60);
const AUTH_RATE_MAX_FAILURES: usize = 20;
const AUTH_RATE_MAX_BUCKETS: usize = 4096;

#[derive(Default)]
struct AuthRateLimiter {
    buckets: Mutex<HashMap<IpAddr, VecDeque<Instant>>>,
}

impl AuthRateLimiter {
    fn prune_queue(q: &mut VecDeque<Instant>, now: Instant) {
        while q
            .front()
            .is_some_and(|t| now.saturating_duration_since(*t) > AUTH_RATE_WINDOW)
        {
            q.pop_front();
        }
    }

    fn is_blocked(&self, ip: IpAddr) -> bool {
        let now = Instant::now();
        let Ok(mut map) = self.buckets.lock() else {
            return false;
        };
        let Some(q) = map.get_mut(&ip) else {
            return false;
        };
        Self::prune_queue(q, now);
        let blocked = q.len() >= AUTH_RATE_MAX_FAILURES;
        if q.is_empty() {
            map.remove(&ip);
        }
        blocked
    }

    fn record_failure(&self, ip: IpAddr) -> bool {
        let now = Instant::now();
        let Ok(mut map) = self.buckets.lock() else {
            return false;
        };
        if !map.contains_key(&ip) && map.len() >= AUTH_RATE_MAX_BUCKETS {
            map.retain(|_, q| {
                Self::prune_queue(q, now);
                !q.is_empty()
            });
            if map.len() >= AUTH_RATE_MAX_BUCKETS {
                if let Some(first_key) = map.keys().next().copied() {
                    map.remove(&first_key);
                }
            }
        }
        let q = map.entry(ip).or_default();
        Self::prune_queue(q, now);
        q.push_back(now);
        q.len() >= AUTH_RATE_MAX_FAILURES
    }
}

fn client_ip(peer: SocketAddr, headers: &HeaderMap) -> IpAddr {
    let ip = peer.ip();
    let trusted_proxy = ip.is_loopback()
        || match ip {
            IpAddr::V4(v4) => v4.is_private(),
            IpAddr::V6(v6) => (v6.segments()[0] & 0xfe00) == 0xfc00,
        };
    if trusted_proxy {
        if let Some(forwarded) = headers
            .get("x-forwarded-for")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.split(',').next())
            .map(str::trim)
            .and_then(|s| s.parse::<IpAddr>().ok())
        {
            return forwarded;
        }
    }
    ip
}

#[derive(Clone)]
struct Service {
    origin: String,
    db: Arc<Mutex<Database>>,
    capabilities: Value,
    subscribers: Arc<AtomicUsize>,
    limiter: Arc<AuthRateLimiter>,
}

async fn action(
    State(s): State<Service>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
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
        )
            .into_response();
    }
    let caller_ip = client_ip(peer, &headers);
    let action_name = body["action"].as_str().unwrap_or_default().to_owned();
    let is_code_exchange = matches!(
        action_name.as_str(),
        "accept" | "pair" | "preview_invite" | "join"
    );
    if is_code_exchange && s.limiter.is_blocked(caller_ip) {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({"error":"Trop de tentatives. Réessayez dans une minute."})),
        )
            .into_response();
    }
    let browser = headers.contains_key(header::ORIGIN);
    let secure = s.origin.starts_with("https://");
    let cookie_name = if secure {
        "__Host-nooki"
    } else {
        "nooki_local"
    };
    let cookie = watch::cookie(&headers, cookie_name);
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .or(if browser { cookie } else { None })
        .unwrap_or_default()
        .to_owned();
    let had_credentials = !token.is_empty();
    let set_session = browser && matches!(action_name.as_str(), "accept" | "pair" | "list");
    let logout = browser && action_name == "logout";
    let login = token.clone();
    let limiter = Arc::clone(&s.limiter);
    let result =
        tokio::task::spawn_blocking(move || s.db.lock().map_err(err)?.action(&token, body)).await;
    let mut extra = HeaderMap::new();
    extra.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    let response = match result {
        Ok(Ok(mut reply)) => {
            if set_session || logout {
                let secret = if logout {
                    ""
                } else {
                    reply["token"].as_str().unwrap_or(&login)
                };
                let flags = if secure { "; Secure" } else { "" };
                let ttl = if logout { 0 } else { 2592000 };
                if let Ok(value)=format!("{cookie_name}={secret}; HttpOnly; SameSite=Strict; Path=/; Max-Age={ttl}{flags}").parse(){
                    extra.insert(header::SET_COOKIE,value);
                }
                if let Some(fields) = reply.as_object_mut() {
                    fields.remove("token");
                }
            }
            (StatusCode::OK, Json(reply))
        }
        Ok(Err(message)) => {
            let auth_failed = is_code_exchange || (had_credentials && message == "Session expirée");
            if auth_failed && limiter.record_failure(caller_ip) {
                (
                    StatusCode::TOO_MANY_REQUESTS,
                    Json(json!({"error":"Trop de tentatives. Réessayez dans une minute."})),
                )
            } else {
                (StatusCode::BAD_REQUEST, Json(json!({"error":message})))
            }
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(json!({"error":"Service indisponible"})),
        ),
    };
    (extra, response).into_response()
}

async fn download_file(
    State(s): State<Service>,
    headers: HeaderMap,
    AxumPath((project, file_id)): AxumPath<(String, String)>,
) -> impl IntoResponse {
    if headers
        .get(header::ORIGIN)
        .is_some_and(|o| o != s.origin.as_str())
    {
        return (StatusCode::FORBIDDEN, "Origine refusée").into_response();
    }
    let secure = s.origin.starts_with("https://");
    let cookie_name = if secure {
        "__Host-nooki"
    } else {
        "nooki_local"
    };
    let cookie_tok = watch::cookie(&headers, cookie_name);
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .or(cookie_tok)
        .unwrap_or_default()
        .to_owned();
    if token.is_empty() {
        return (StatusCode::UNAUTHORIZED, "Session requise").into_response();
    }
    let db = Arc::clone(&s.db);
    let result = tokio::task::spawn_blocking(move || {
        db.lock()
            .map_err(err)?
            .download_file_bytes(&token, &project, &file_id)
    })
    .await;
    match result {
        Ok(Ok((title, bytes))) => {
            let ascii_name: String = title
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                        c
                    } else {
                        '_'
                    }
                })
                .take(96)
                .collect();
            let safe_name = if ascii_name.is_empty() {
                "attachment.bin".to_string()
            } else {
                ascii_name
            };
            let mut resp_headers = HeaderMap::new();
            resp_headers.insert(
                header::CONTENT_TYPE,
                header::HeaderValue::from_static("application/octet-stream"),
            );
            resp_headers.insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-store"),
            );
            resp_headers.insert(
                header::X_CONTENT_TYPE_OPTIONS,
                header::HeaderValue::from_static("nosniff"),
            );
            resp_headers.insert(
                header::CONTENT_SECURITY_POLICY,
                header::HeaderValue::from_static("sandbox; default-src 'none'"),
            );
            if let Ok(cd) =
                header::HeaderValue::from_str(&format!("attachment; filename=\"{safe_name}\""))
            {
                resp_headers.insert(header::CONTENT_DISPOSITION, cd);
            }
            (StatusCode::OK, resp_headers, bytes).into_response()
        }
        Ok(Err(_)) => (StatusCode::FORBIDDEN, "Accès refusé").into_response(),
        Err(_) => (StatusCode::INTERNAL_SERVER_ERROR, "Service indisponible").into_response(),
    }
}

pub struct Running {
    pub address: SocketAddr,
    pub origin: String,
    pub db: Arc<Mutex<Database>>,
    subscribers: Arc<AtomicUsize>,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<std::io::Result<()>>,
}
impl Running {
    pub fn active_subscribers(&self) -> usize {
        self.subscribers.load(Ordering::Relaxed)
    }
    pub async fn shutdown(self) -> Result<()> {
        let _ = self.stop.send(());
        self.task.await.map_err(err)?.map_err(err)
    }
}
pub async fn start(dir: &Path, bind: SocketAddr, external: Option<String>) -> Result<Running> {
    let listener = TcpListener::bind(bind)
        .await
        .map_err(|error| match error.kind() {
            std::io::ErrorKind::AddrInUse => {
                format!("Port {} déjà occupé. Choisis un autre port.", bind.port())
            }
            _ => format!("Impossible d’écouter sur {bind} : {error}"),
        })?;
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
    let subscribers = Arc::new(AtomicUsize::new(0));
    let state = Service {
        origin: origin.clone(),
        db: db.clone(),
        capabilities,
        subscribers: Arc::clone(&subscribers),
        limiter: Arc::new(AuthRateLimiter::default()),
    };
    let router = Router::new()
        .route("/",get(||async{(
            [(header::CONTENT_SECURITY_POLICY,"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'"),
            (header::REFERRER_POLICY,"no-referrer")],axum::response::Html(include_str!("web/index.html")))
        }))
        .route("/client.js",get(||async{([(header::CONTENT_TYPE,"text/javascript; charset=utf-8")],include_str!("web/client.js"))}))
        .route("/style.css",get(||async{([(header::CONTENT_TYPE,"text/css; charset=utf-8")],include_str!("web/style.css"))}))
        .route(
            "/api/v1/capabilities",
            get(|State(s): State<Service>| async move { Json(s.capabilities) }),
        )
        .route("/api/v1/actions", post(action))
        .route("/api/v1/files/{project}/{id}", get(download_file))
        .route("/api/v1/watch", get(watch::open))
        .route("/api/v1/wait", post(watch::wait_http))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .with_state(state);
    let (stop, rx) = oneshot::channel();
    let task = tokio::spawn(async move {
        axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async {
            let _ = rx.await;
        })
        .await
    });
    Ok(Running {
        address,
        origin,
        db,
        subscribers,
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
        let page = client.get(&server.origin).send().await.unwrap();
        assert!(page.headers().contains_key(header::CONTENT_SECURITY_POLICY));
        assert!(page.text().await.unwrap().contains("/client.js"));
        let secret = server.db.lock().unwrap().owner_session().unwrap();
        let web = client
            .post(format!("{}/api/v1/actions", server.origin))
            .header("origin", &server.origin)
            .bearer_auth(secret)
            .json(&json!({"protocol":1,"action":"list"}))
            .send()
            .await
            .unwrap();
        let cookie = web
            .headers()
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap();
        assert!(cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict"));
        let next = client
            .post(format!("{}/api/v1/actions", server.origin))
            .header("origin", &server.origin)
            .header(header::COOKIE, cookie.split(';').next().unwrap())
            .json(&json!({"protocol":1,"action":"list"}))
            .send()
            .await
            .unwrap();
        assert!(next.status().is_success());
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
    fn transfer_is_read_only_until_cutover_and_preserves_guest_identity() {
        let dir = tempfile::tempdir().unwrap();
        let mut source = Database::open(dir.path()).unwrap();
        let owner = source.owner_session().unwrap();
        let project = source
            .action(
                &owner,
                json!({"action":"create","team":"T","name":"Board","rights":{"ticket":4}}),
            )
            .unwrap()["project"]
            .clone();
        let invite = source
            .action(
                &owner,
                json!({"action":"invite","project":project,"rights":{"ticket":3}}),
            )
            .unwrap();
        let login = source
            .action(
                "",
                json!({"action":"accept","invite":invite["invite"],"name":"Alex"}),
            )
            .unwrap();
        let token = login["token"].as_str().unwrap();
        let list = json!({"action":"list"});
        let original = source.action(token, list.clone()).unwrap();
        source.set_read_only(true).unwrap();
        assert_eq!(
            source
                .action(token, json!({"action":"changes","project":project}))
                .unwrap()["archived"],
            true
        );
        assert!(source
            .action(
                &owner,
                json!({"action":"invite","project":project,"rights":{}})
            )
            .is_err());
        let snapshot = dir.path().join("copy");
        source.backup(&snapshot).unwrap();
        let dst = dir.path().join("target");
        Database::restore(&snapshot, &dst).unwrap();
        let mut target = Database::open(&dst).unwrap();
        assert!(target.action(token, list.clone()).is_err());
        let code = target
            .recovery_code(original["user"].as_str().unwrap())
            .unwrap();
        let pair = json!({"action":"pair","code":code});
        assert!(target.action("", pair.clone()).is_err());
        target.set_read_only(false).unwrap();
        let fresh = target.action("", pair.clone()).unwrap();
        assert!(target.action("", pair).is_err());
        assert_eq!(
            target
                .action(fresh["token"].as_str().unwrap(), list)
                .unwrap(),
            original
        );
        Connection::open(&snapshot)
            .unwrap()
            .execute("DROP TABLE events", [])
            .unwrap();
        let broken = dir.path().join("broken");
        assert!(Database::restore(&snapshot, &broken).is_err());
        assert!(!broken.join("server.sqlite").exists());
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

    #[test]
    fn v2_stores_zero_base64_in_sqlite_and_tar_bundle_verifies_sha256() {
        use base64::Engine;
        let root = tempfile::tempdir().unwrap();
        let src_dir = root.path().join("src");
        let mut db = Database::open(&src_dir).unwrap();
        let owner = db.owner_session().unwrap();
        let project = db
            .action(
                &owner,
                json!({"action":"create","team":"Studio","name":"Files","rights":{"file":4}}),
            )
            .unwrap()["project"]
            .as_str()
            .unwrap()
            .to_owned();
        let raw_bytes = b"Nooki binary payload outside SQLite!\0\x01\x02\xff";
        let hash = blobs::sha256_hex(raw_bytes);
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw_bytes);
        db.action(
            &owner,
            json!({"action":"upload","project":project,"id":hash,"size":b64.len(),"offset":0,"chunk":b64}),
        )
        .unwrap();
        db.action(
            &owner,
            json!({"action":"apply","project":project,"change":{"key":"f1","edit":{"id":hash,"kind":"file","revision":0,"fields":{"title":"payload.bin"}}}}),
        )
        .unwrap();

        // Confirm zero Base64 payload inside server.sqlite
        let inline_bytes: i64 = db
            .conn
            .query_row("SELECT COALESCE(sum(length(data)),0) FROM blobs", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(inline_bytes, 0);
        assert!(blobs::blob_path(&src_dir, &project, &hash)
            .unwrap()
            .is_file());

        // Create .tar bundle backup and restore into a clean directory
        let tar_path = root.path().join("bundle.tar");
        db.backup(&tar_path).unwrap();
        let restored_dir = root.path().join("restored");
        Database::restore(&tar_path, &restored_dir).unwrap();
        let mut restored = Database::open(&restored_dir).unwrap();
        let new_owner = restored.owner_session().unwrap();
        let dl = restored
            .action(
                &new_owner,
                json!({"action":"download","project":project,"id":hash}),
            )
            .unwrap();
        assert_eq!(dl["data"], b64);
    }

    #[test]
    fn v1_database_with_inline_blobs_migrates_automatically_to_v2() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let raw = b"Legacy v1 attachment";
        let hash = blobs::sha256_hex(raw);
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw);
        {
            let conn = Connection::open(dir.path().join("server.sqlite")).unwrap();
            conn.execute_batch(
                "CREATE TABLE meta(k TEXT PRIMARY KEY, v TEXT NOT NULL);
                 INSERT INTO meta VALUES('instance','inst-1'),('generation','gen-1');
                 CREATE TABLE receipts(actor TEXT,project TEXT,k TEXT,body TEXT,result TEXT,PRIMARY KEY(actor,project,k));
                 CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT,project TEXT,entity TEXT,revision INTEGER,body TEXT,author TEXT,UNIQUE(project,entity,revision));
                 CREATE TABLE blobs(project TEXT,id TEXT,owner TEXT,data TEXT,size INTEGER,updated INTEGER,PRIMARY KEY(project,id));
                 CREATE TABLE accounts(id TEXT PRIMARY KEY,name TEXT);
                 INSERT INTO accounts VALUES('owner','Propriétaire');
                 CREATE TABLE teams(id TEXT PRIMARY KEY,name TEXT,owner TEXT,chat INTEGER DEFAULT 0);
                 INSERT INTO teams VALUES('t1','Team','owner',0);
                 CREATE TABLE projects(id TEXT PRIMARY KEY,team TEXT,name TEXT,rights TEXT,version INTEGER DEFAULT 1,archived INTEGER DEFAULT 0);
                 INSERT INTO projects VALUES('p1','t1','Proj','{\"file\":4}',1,0);
                 PRAGMA user_version=1;",
            )
            .unwrap();
            let ev_body = json!({"id":hash,"kind":"file","revision":1,"deleted":false,"fields":{"title":"legacy.txt","hash":hash}}).to_string();
            conn.execute(
                "INSERT INTO events(project,entity,revision,body,author) VALUES('p1',?,1,?,'owner')",
                params![hash, ev_body],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO blobs VALUES('p1',?,'owner',?,?,1000)",
                params![hash, b64, b64.len() as i64],
            )
            .unwrap();
        }

        let mut migrated = Database::open(dir.path()).unwrap();
        let ver: i64 = migrated
            .conn
            .query_row("PRAGMA user_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(ver, 2);
        assert!(dir.path().join("server.v1.bak.sqlite").is_file());
        let inline: i64 = migrated
            .conn
            .query_row("SELECT COALESCE(sum(length(data)),0) FROM blobs", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(inline, 0);
        let owner = migrated.owner_session().unwrap();
        assert_eq!(
            migrated
                .action(
                    &owner,
                    json!({"action":"download","project":"p1","id":hash})
                )
                .unwrap()["data"],
            b64
        );
    }

    #[tokio::test]
    async fn streaming_binary_download_sets_nosniff_and_blocks_unauthorized() {
        use base64::Engine;
        let dir = tempfile::tempdir().unwrap();
        let server = start(dir.path(), "127.0.0.1:0".parse().unwrap(), None)
            .await
            .unwrap();
        let owner = server.db.lock().unwrap().owner_session().unwrap();
        let raw = b"<script>alert(1)</script>";
        let hash = blobs::sha256_hex(raw);
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw);
        let project = {
            let mut db = server.db.lock().unwrap();
            let p = db
                .action(
                    &owner,
                    json!({"action":"create","team":"T","name":"Sec","rights":{"file":4}}),
                )
                .unwrap()["project"]
                .as_str()
                .unwrap()
                .to_owned();
            db.action(
                &owner,
                json!({"action":"upload","project":p,"id":hash,"size":b64.len(),"offset":0,"chunk":b64}),
            )
            .unwrap();
            db.action(
                &owner,
                json!({"action":"apply","project":p,"change":{"key":"f1","edit":{"id":hash,"kind":"file","revision":0,"fields":{"title":"xss.html"}}}}),
            )
            .unwrap();
            p
        };

        let client = reqwest::Client::new();
        let unauth = client
            .get(format!("{}/api/v1/files/{project}/{hash}", server.origin))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        let ok = client
            .get(format!("{}/api/v1/files/{project}/{hash}", server.origin))
            .bearer_auth(&owner)
            .send()
            .await
            .unwrap();
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(
            ok.headers().get(header::X_CONTENT_TYPE_OPTIONS).unwrap(),
            "nosniff"
        );
        assert!(ok
            .headers()
            .get(header::CONTENT_DISPOSITION)
            .unwrap()
            .to_str()
            .unwrap()
            .starts_with("attachment;"));
        assert_eq!(ok.bytes().await.unwrap().as_ref(), raw);
        server.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn rate_limits_repeated_failed_invitations_without_blocking_valid_owner() {
        let dir = tempfile::tempdir().unwrap();
        let server = start(dir.path(), "127.0.0.1:0".parse().unwrap(), None)
            .await
            .unwrap();
        let owner = server.db.lock().unwrap().owner_session().unwrap();
        let client = reqwest::Client::new();

        for i in 0..AUTH_RATE_MAX_FAILURES {
            let res = client
                .post(format!("{}/api/v1/actions", server.origin))
                .json(&json!({"protocol":1,"action":"accept","invite":format!("invalid-{i}"),"name":"Bot"}))
                .send()
                .await
                .unwrap();
            let expected = if i + 1 == AUTH_RATE_MAX_FAILURES {
                StatusCode::TOO_MANY_REQUESTS
            } else {
                StatusCode::BAD_REQUEST
            };
            assert_eq!(res.status(), expected);
        }

        // Subsequent unauthenticated code-guessing requests are throttled immediately with 429
        let blocked = client
            .post(format!("{}/api/v1/actions", server.origin))
            .json(&json!({"protocol":1,"action":"preview_invite","invite":"another-guess"}))
            .send()
            .await
            .unwrap();
        assert_eq!(blocked.status(), StatusCode::TOO_MANY_REQUESTS);

        // Valid authenticated owner on the exact same IP continues working normally
        let owner_res = client
            .post(format!("{}/api/v1/actions", server.origin))
            .bearer_auth(&owner)
            .json(&json!({"protocol":1,"action":"list"}))
            .send()
            .await
            .unwrap();
        assert_eq!(owner_res.status(), StatusCode::OK);

        server.shutdown().await.unwrap();
    }
}
