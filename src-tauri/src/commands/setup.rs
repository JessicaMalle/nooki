use crate::windows::broadcast_sync;
use nooki_core::{
    config::{config_guard, load_nooki_config, save_nooki_config},
    credentials::{self, authenticated, Purpose},
    migrate::LegacySources,
    models::{NookiConfig, SpaceKind},
    secrets::{OsKeyringSecretStore, SecretStore},
};
use nooki_forge::{
    device::{self, Challenge, Grant, Renewal},
    github, test_connection, RemoteRepoItem,
};
use serde_json::{json, Value};
use tauri::AppHandle;

type Pending = (String, std::sync::Arc<tokio::sync::Mutex<Challenge>>);
static PENDING: tokio::sync::Mutex<Option<Pending>> = tokio::sync::Mutex::const_new(None);
static REFRESH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn legacy(provider: &str) -> Option<(String, String, String)> {
    let files = LegacySources::discover_default();
    for path in [files.gitnook_desktop_config, files.docnook_config]
        .into_iter()
        .flatten()
    {
        let Some(v) = std::fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        else {
            continue;
        };
        let item = &v[provider];
        let url = item["url"].as_str().unwrap_or("").trim_end_matches('/');
        let user = item["username"].as_str().unwrap_or_default();
        if let Some(token) = item["token"].as_str().filter(|s| !s.trim().is_empty()) {
            if provider == "github" || credentials::https_origin(url).is_ok() {
                return Some((url.into(), user.into(), token.into()));
            }
        }
    }
    None
}

#[tauri::command]
pub async fn setup_sources(provider: String) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || {
        let old = legacy(&provider).map(|(url, user, _)| json!({"url":url,"user":user}));
        let gh =
            (provider == "github").then(|| github::detect_github_local_config(&Default::default()));
        json!({"legacy":old,"gh":gh,"browser":provider != "github" || device::github_available()})
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn start_device(server: Option<String>) -> Result<Value, String> {
    let request = Challenge::start(server).await?;
    let id = uuid::Uuid::new_v4().to_string();
    let url = request
        .server
        .as_ref()
        .map(|s| format!("{s}/#device"))
        .unwrap_or_else(|| "https://github.com/login/device".into());
    let info = json!({"id":id,"url":url,"code":request.code,"interval":request.interval});
    *PENDING.lock().await = Some((id, std::sync::Arc::new(tokio::sync::Mutex::new(request))));
    Ok(info)
}

#[tauri::command]
pub async fn cancel_device(id: String) {
    let mut slot = PENDING.lock().await;
    if slot.as_ref().is_some_and(|(key, _)| key == &id) {
        *slot = None
    }
}

#[tauri::command]
pub async fn poll_device(app: AppHandle, id: String) -> Result<Value, String> {
    // Never block cancellation while the provider is responding.
    let pending = PENDING
        .lock()
        .await
        .as_ref()
        .filter(|(key, _)| key == &id)
        .map(|(_, request)| request.clone())
        .ok_or("Connexion annulée.")?;
    let mut req = pending.lock().await;
    let Some(grant) = req.poll().await? else {
        return Ok(json!({"interval":req.interval}));
    };
    let server = req.server.clone();
    let cfg = verify_and_save(&app, server, grant, Some(&id)).await?;
    Ok(json!({"config":cfg}))
}

#[tauri::command]
pub async fn connect_source(
    app: AppHandle,
    provider: String,
    source: String,
    server: String,
    token: String,
) -> Result<NookiConfig, String> {
    let server = match provider.as_str() {
        "github" => None,
        "gitnook" => Some(server.trim().trim_end_matches('/').to_owned()),
        _ => return Err("Service inconnu.".into()),
    };
    let token = match source.as_str() {
        "manual" => token.trim().to_owned(),
        "legacy" => {
            let (origin, _, value) = legacy(&provider).ok_or("Connexion introuvable.")?;
            if server.as_ref().is_some_and(|s| s != &origin) {
                return Err("L’instance a changé. Vérifie le serveur.".into());
            }
            value
        }
        _ if server.is_none() => tokio::task::spawn_blocking(move || github::local_token(&source))
            .await
            .map_err(|e| e.to_string())?
            .ok_or("Aucune session disponible. Connecte-toi dans le navigateur ou avec gh auth login, puis réessaie.")?,
        _ => return Err("Source inconnue.".into()),
    };
    verify_and_save(
        &app,
        server,
        Grant {
            token,
            renewal: None,
        },
        None,
    )
    .await
}

async fn verify_and_save(
    app: &AppHandle,
    server: Option<String>,
    grant: Grant,
    device: Option<&str>,
) -> Result<NookiConfig, String> {
    let info = if let Some(base) = &server {
        if credentials::https_origin(base)? == "https://github.com" {
            return Err("Choisis GitHub pour ce serveur.".into());
        }
        Some(test_connection(base, &grant.token).await?)
    } else {
        None
    };
    let username = if info.is_none() {
        github::fetch_github_username(&grant.token).await?
    } else {
        String::new()
    };
    if let Some(id) = device {
        let mut slot = PENDING.lock().await;
        if !slot.as_ref().is_some_and(|(key, _)| key == id) {
            return Err("Connexion annulée.".into());
        }
        *slot = None;
    }
    let _guard = config_guard()?;
    let previous = load_nooki_config()?;
    let mut cfg = previous.clone();
    let store = OsKeyringSecretStore::new();
    let session = uuid::Uuid::new_v4().to_string();
    let kind = if let Some(meta) = info {
        cfg.gitnook.url = server.unwrap_or_default();
        cfg.gitnook.username = meta.username;
        cfg.gitnook.ssh_host = meta.ssh_host;
        cfg.gitnook.ssh_port = meta.ssh_port;
        cfg.gitnook.token = grant.token;
        cfg.gitnook_session = session;
        "gitnook"
    } else {
        cfg.github.username = username;
        cfg.github.token = grant.token;
        cfg.github_session = if device.is_some() {
            format!("app-{session}")
        } else {
            session
        };
        if let Some(data) = grant.renewal {
            save_renewal(&cfg, &data)?
        }
        "github"
    };
    credentials::prepare(&mut cfg, Some(&previous), &store)?;
    save_nooki_config(&cfg)?;
    let mut old = previous;
    if (kind == "github" && old.stored_secrets.github)
        || (kind == "gitnook" && old.stored_secrets.gitnook)
    {
        let _ = credentials::forget(&mut old, kind);
    }
    broadcast_sync(app, "nooki:config-updated", &cfg);
    Ok(cfg)
}
fn save_renewal(cfg: &NookiConfig, data: &Renewal) -> Result<(), String> {
    OsKeyringSecretStore::new().set_secret(
        &format!("refresh:{}", cfg.github_session),
        &serde_json::to_string(data).map_err(|e| e.to_string())?,
    )
}
pub async fn github_config() -> Result<NookiConfig, String> {
    let _serial = REFRESH.lock().await;
    let mut cfg = authenticated(Purpose::GitHub)?;
    if cfg.github_session.starts_with("app-") && cfg.stored_secrets.github {
        let store = OsKeyringSecretStore::new();
        if let Some(raw) = store.get_secret(&format!("refresh:{}", cfg.github_session))? {
            let renewal: Renewal =
                serde_json::from_str(&raw).map_err(|_| "Reconnecte ton compte GitHub.")?;
            if renewal.expires <= device::now() + 120 {
                let grant = device::refresh(&renewal.refresh).await?;
                let _guard = config_guard()?;
                let current = load_nooki_config()?;
                if !current.stored_secrets.github || current.github_session != cfg.github_session {
                    return Err("Compte modifié. Actualise les dépôts.".into());
                }
                cfg.github.token = grant.token;
                if let Some(data) = grant.renewal {
                    save_renewal(&cfg, &data)?
                }
                credentials::prepare(&mut cfg, Some(&current), &store)?;
                return authenticated(Purpose::GitHub);
            }
        }
    }
    Ok(cfg)
}
pub async fn git_config(urls: &[String]) -> Result<NookiConfig, String> {
    let mut cfg = load_nooki_config()?;
    let origin = credentials::https_origin(&cfg.gitnook.url).ok();
    for url in urls {
        let Ok(dest) = credentials::https_origin(url) else {
            continue;
        };
        if dest == "https://github.com" && cfg.stored_secrets.github && cfg.github.token.is_empty()
        {
            cfg.github = github_config().await?.github;
        } else if Some(&dest) == origin.as_ref()
            && cfg.stored_secrets.gitnook
            && cfg.gitnook.token.is_empty()
        {
            let gn = authenticated(Purpose::GitNook)?.gitnook;
            if gn.url != cfg.gitnook.url {
                return Err("Serveur modifié. Actualise les dépôts.".into());
            }
            cfg.gitnook = gn;
        }
    }
    Ok(cfg)
}
pub async fn project_config(path: &str) -> Result<NookiConfig, String> {
    let path = path.to_owned();
    let urls = tokio::task::spawn_blocking(move || {
        let raw = nooki_git::run_git(&path, &["remote", "-v"])?;
        Ok::<Vec<String>, String>(
            nooki_git::parse_remotes_output(&raw)
                .into_iter()
                .map(|(_, u)| u)
                .collect(),
        )
    })
    .await
    .map_err(|e| e.to_string())??;
    git_config(&urls).await
}
#[tauri::command]
pub async fn github_installations() -> Result<Option<Vec<u64>>, String> {
    let cfg = github_config().await?;
    if cfg.github_session.starts_with("app-") && cfg.stored_secrets.github {
        return github::installations(&cfg.github.token).await.map(Some);
    }
    Ok(None)
}
#[tauri::command]
pub async fn github_page(
    installation: Option<u64>,
    page: u32,
) -> Result<Vec<RemoteRepoItem>, String> {
    github::repo_page(&github_config().await?.github.token, installation, page).await
}

#[tauri::command]
pub async fn local_remotes() -> Result<Vec<(String, String)>, String> {
    tokio::task::spawn_blocking(|| {
        let mut result = Vec::new();
        for project in load_nooki_config()?
            .spaces
            .into_iter()
            .filter(|s| s.kind == SpaceKind::Project)
        {
            if let Ok(raw) = nooki_git::run_git(&project.path, &["remote", "-v"]) {
                for (_, url) in nooki_git::parse_remotes_output(&raw) {
                    if let Some(key) = remote_key(&url) {
                        result.push((project.id.clone(), key))
                    }
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}
fn remote_key(url: &str) -> Option<String> {
    let remote = if let Some(rest) = url.strip_prefix("git@") {
        rest.replacen(':', "/", 1)
    } else {
        let (_, rest) = url.split_once("://")?;
        rest.rsplit('@').next()?.to_owned()
    };
    Some(
        remote
            .trim_end_matches('/')
            .trim_end_matches(".git")
            .to_lowercase(),
    )
}

#[tauri::command]
pub fn save_identity(app: AppHandle, name: String, email: String) -> Result<NookiConfig, String> {
    if name.trim().is_empty()
        || !email.contains('@')
        || name.contains(['\n', '\r', '<', '>'])
        || email.contains([' ', '\n', '\r', '<', '>'])
    {
        return Err("Indique un nom et une adresse e-mail valides.".into());
    }
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    cfg.commit_name = name.trim().into();
    cfg.commit_email = email.trim().into();
    save_nooki_config(&cfg)?;
    broadcast_sync(&app, "nooki:config-updated", &cfg);
    Ok(cfg)
}

#[tauri::command]
pub fn current_identity() -> Result<(String, String), String> {
    let cfg = load_nooki_config()?;
    let value = |k: &str, fallback: String| {
        nooki_core::git_runtime::command()
            .args(["config", "--global", k])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_owned())
            .unwrap_or(fallback)
    };
    Ok((
        value("user.name", cfg.commit_name),
        value("user.email", cfg.commit_email),
    ))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_project_origins() {
        assert_eq!(
            remote_key("git@github.com:org/site.git"),
            remote_key("https://github.com/org/site")
        );
        assert_ne!(
            remote_key("https://github.com/org/site"),
            remote_key("https://github.com/me/site")
        );
    }
}
