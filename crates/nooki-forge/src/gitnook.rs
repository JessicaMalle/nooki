use std::time::Duration;

use nooki_core::models::GitNookConfig;
use nooki_git::{add_remote, redact_secrets, set_remote_url, validate_git_repo};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitNookConnectionInfo {
    pub username: String,
    pub ssh_host: String,
    pub ssh_port: u16,
    #[serde(default)]
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteRepoItem {
    pub provider: String,
    pub owner: String,
    pub name: String,
    pub full_name: String,
    pub description: String,
    pub is_private: bool,
    pub default_branch: String,
    pub http_url: String,
    pub ssh_url: String,
    pub updated_at: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub language: String,
    #[serde(default)]
    pub stars: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitNookLinkResult {
    pub remote_url: String,
    pub created: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteTreeEntry {
    pub name: String,
    pub path: String,
    pub kind: String, // "tree" | "blob"
    pub size: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteBlobContent {
    pub path: String,
    pub content: String,
    pub is_binary: bool,
    pub size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteCommitItem {
    pub hash: String,
    pub short_hash: String,
    pub message: String,
    pub author: String,
    pub date: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitNookPatItem {
    pub id: i64,
    pub name: String,
    pub prefix: String,
    pub created_at: String,
    pub expires_at: Option<String>,
    pub last_used_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitNookSshKeyItem {
    pub id: i64,
    pub name: String,
    pub fingerprint: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitNookSecurityStatus {
    pub totp_enabled: bool,
    pub active_sessions: usize,
    pub pat_count: usize,
    pub ssh_key_count: usize,
    pub recent_events: Vec<Value>,
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Impossible de configurer le client GitNook: {e}"))
}

fn require_cfg(cfg: &GitNookConfig) -> Result<(String, String), String> {
    let base = cfg.url.trim().trim_end_matches('/').to_string();
    let tok = cfg.token.trim().to_string();
    if base.is_empty() || tok.is_empty() {
        return Err("Serveur GitNook non configuré".to_string());
    }
    nooki_core::credentials::https_origin(&base)?;
    Ok((base, tok))
}

fn resolved_ssh_host(base: &str, configured: &str) -> String {
    if !configured.trim().is_empty() {
        return configured.trim().to_string();
    }
    base.trim_start_matches("https://")
        .trim_start_matches("http://")
        .split(':')
        .next()
        .unwrap_or("localhost")
        .to_string()
}

pub async fn test_connection(url: &str, token: &str) -> Result<GitNookConnectionInfo, String> {
    let base = url.trim().trim_end_matches('/').to_string();
    nooki_core::credentials::https_origin(&base)?;
    let tok = token.trim().to_string();
    if base.is_empty() || tok.is_empty() {
        return Err("URL du serveur GitNook et token requis".to_string());
    }

    let client = http_client()?;
    let res = client
        .get(format!("{base}/api/auth/me"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Connexion impossible à {base}: {}",
                redact_secrets(&e.to_string())
            )
        })?;

    if !res.status().is_success() {
        return Err(format!("GitNook a répondu HTTP {}", res.status()));
    }

    let val: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse GitNook illisible: {e}"))?;

    let username = val["user"]["username"]
        .as_str()
        .ok_or_else(|| "Token invalide ou non reconnu par GitNook".to_string())?
        .to_string();

    let ssh_host = val["ssh_host"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| resolved_ssh_host(&base, ""));
    let ssh_port = val["ssh_port"].as_u64().unwrap_or(2222) as u16;
    let version = val["version"].as_str().unwrap_or("").to_string();

    Ok(GitNookConnectionInfo {
        username,
        ssh_host,
        ssh_port,
        version,
    })
}

pub async fn list_repos(cfg: &GitNookConfig) -> Result<Vec<RemoteRepoItem>, String> {
    let (base, tok) = require_cfg(cfg)?;
    let ssh_host = resolved_ssh_host(&base, &cfg.ssh_host);
    let ssh_port = if cfg.ssh_port == 0 {
        2222
    } else {
        cfg.ssh_port
    };

    let client = http_client()?;
    let res = client
        .get(format!("{base}/api/repos"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Connexion impossible à GitNook: {}",
                redact_secrets(&e.to_string())
            )
        })?;

    if !res.status().is_success() {
        return Err(format!("GitNook a répondu HTTP {}", res.status()));
    }

    let arr: Vec<Value> = res
        .json()
        .await
        .map_err(|e| format!("Réponse GitNook illisible: {e}"))?;

    Ok(arr
        .iter()
        .filter_map(|v| {
            let name = v["name"].as_str()?.to_string();
            let owner = v["owner"]
                .as_str()
                .filter(|s| !s.is_empty())
                .map(String::from)
                .unwrap_or_else(|| cfg.username.clone());
            let full_name = if owner.is_empty() {
                name.clone()
            } else {
                format!("{owner}/{name}")
            };
            let http_url = format!("{base}/{full_name}.git");
            let ssh_url = if ssh_port == 22 {
                format!("ssh://git@{ssh_host}/{full_name}.git")
            } else {
                format!("ssh://git@{ssh_host}:{ssh_port}/{full_name}.git")
            };
            Some(RemoteRepoItem {
                provider: "gitnook".to_string(),
                owner,
                name,
                full_name,
                description: v["description"].as_str().unwrap_or("").to_string(),
                is_private: v["is_private"].as_bool().unwrap_or(false),
                default_branch: v["default_branch"].as_str().unwrap_or("main").to_string(),
                http_url,
                ssh_url,
                updated_at: v["last_commit_date"]
                    .as_str()
                    .or_else(|| v["created_at"].as_str())
                    .unwrap_or("")
                    .to_string(),
                pinned: v["pinned"].as_bool().unwrap_or(false),
                language: String::new(),
                stars: 0,
            })
        })
        .collect())
}

pub async fn create_repo(
    cfg: &GitNookConfig,
    name: &str,
    description: &str,
    is_private: bool,
) -> Result<RemoteRepoItem, String> {
    let (base, tok) = require_cfg(cfg)?;
    let clean_name = name.trim().trim_end_matches(".git");
    if clean_name.is_empty() {
        return Err("Nom du dépôt requis".to_string());
    }

    let client = http_client()?;
    let res = client
        .post(format!("{base}/api/repos"))
        .bearer_auth(&tok)
        .json(&json!({
            "name": clean_name,
            "description": description.trim(),
            "is_private": is_private,
        }))
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!(
            "Création dépôt GitNook impossible (HTTP {status}): {}",
            redact_secrets(&body)
        ));
    }

    let v: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse GitNook illisible: {e}"))?;

    let owner = v["owner"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| cfg.username.clone());
    let repo_name = v["name"].as_str().unwrap_or(clean_name).to_string();
    let full_name = format!("{owner}/{repo_name}");
    let ssh_host = resolved_ssh_host(&base, &cfg.ssh_host);
    let ssh_port = if cfg.ssh_port == 0 {
        2222
    } else {
        cfg.ssh_port
    };

    Ok(RemoteRepoItem {
        provider: "gitnook".to_string(),
        owner,
        name: repo_name,
        full_name: full_name.clone(),
        description: v["description"].as_str().unwrap_or(description).to_string(),
        is_private: v["is_private"].as_bool().unwrap_or(is_private),
        default_branch: v["default_branch"].as_str().unwrap_or("main").to_string(),
        http_url: format!("{base}/{full_name}.git"),
        ssh_url: format!("ssh://git@{ssh_host}:{ssh_port}/{full_name}.git"),
        updated_at: v["created_at"].as_str().unwrap_or("").to_string(),
        pinned: v["pinned"].as_bool().unwrap_or(false),
        language: String::new(),
        stars: 0,
    })
}

pub async fn update_repo(
    cfg: &GitNookConfig,
    owner: &str,
    name: &str,
    description: Option<&str>,
    is_private: Option<bool>,
    pinned: Option<bool>,
) -> Result<(), String> {
    let (base, tok) = require_cfg(cfg)?;
    let mut payload = serde_json::Map::new();
    if let Some(d) = description {
        payload.insert("description".to_string(), json!(d));
    }
    if let Some(p) = is_private {
        payload.insert("is_private".to_string(), json!(p));
    }
    if let Some(pin) = pinned {
        payload.insert("pinned".to_string(), json!(pin));
    }
    let client = http_client()?;
    let res = client
        .patch(format!("{base}/api/repos/{owner}/{name}"))
        .bearer_auth(&tok)
        .json(&Value::Object(payload))
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        return Err(format!(
            "Mise à jour GitNook refusée (HTTP {})",
            res.status()
        ));
    }
    Ok(())
}

pub async fn link_gitnook_repo(
    repo_path: &str,
    remote_name: &str,
    repo_name: &str,
    description: &str,
    is_private: bool,
    protocol: &str,
    cfg: &GitNookConfig,
) -> Result<GitNookLinkResult, String> {
    validate_git_repo(repo_path)?;
    let (base, tok) = require_cfg(cfg)?;
    let clean_repo = repo_name.trim().trim_end_matches(".git");
    if clean_repo.is_empty() {
        return Err("Nom du dépôt requis".to_string());
    }

    let info = test_connection(&base, &tok).await?;
    let client = http_client()?;
    let res = client
        .post(format!("{base}/api/repos"))
        .bearer_auth(&tok)
        .json(&json!({
            "name": clean_repo,
            "description": description.trim(),
            "is_private": is_private,
        }))
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    let created = if res.status().is_success() {
        true
    } else if res.status().as_u16() == 409 {
        false
    } else {
        let status = res.status();
        let body = res.text().await.unwrap_or_default();
        return Err(format!(
            "Création dépôt GitNook impossible (HTTP {status}): {}",
            redact_secrets(&body)
        ));
    };

    let ssh_host = resolved_ssh_host(&base, &info.ssh_host);
    let remote_url = if protocol == "ssh" {
        format!(
            "ssh://git@{}:{}/{}/{}.git",
            ssh_host, info.ssh_port, info.username, clean_repo
        )
    } else {
        format!("{base}/{}/{clean_repo}.git", info.username)
    };

    let rp = repo_path.to_string();
    let rn = remote_name.trim().to_string();
    let ru = remote_url.clone();
    tokio::task::spawn_blocking(move || {
        if add_remote(&rp, &rn, &ru).is_err() {
            set_remote_url(&rp, &rn, &ru)?;
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("Tâche interrompue: {e}"))??;

    Ok(GitNookLinkResult {
        remote_url,
        created,
    })
}

pub async fn get_remote_tree(
    cfg: &GitNookConfig,
    owner: &str,
    name: &str,
    branch: Option<&str>,
    path: Option<&str>,
) -> Result<Vec<RemoteTreeEntry>, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let mut query: Vec<(&str, String)> = Vec::new();
    if let Some(b) = branch.filter(|s| !s.trim().is_empty()) {
        query.push(("ref", b.to_string()));
    }
    if let Some(p) = path.filter(|s| !s.trim().is_empty()) {
        query.push(("path", p.to_string()));
    }
    let res = client
        .get(format!("{base}/api/repos/{owner}/{name}/tree"))
        .query(&query)
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        return Err(format!(
            "Arborescence distante indisponible (HTTP {})",
            res.status()
        ));
    }
    let val: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse tree GitNook illisible: {e}"))?;

    let entries = val
        .get("entries")
        .and_then(Value::as_array)
        .or_else(|| val.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(entries
        .iter()
        .filter_map(|e| {
            let name = e["name"].as_str()?.to_string();
            let path = e["path"].as_str().unwrap_or(&name).to_string();
            let kind = e["kind"]
                .as_str()
                .or_else(|| e["entry_type"].as_str())
                .unwrap_or("blob")
                .to_string();
            let size = e["size"].as_u64();
            Some(RemoteTreeEntry {
                name,
                path,
                kind,
                size,
            })
        })
        .collect())
}

pub async fn get_remote_blob(
    cfg: &GitNookConfig,
    owner: &str,
    name: &str,
    branch: Option<&str>,
    path: &str,
) -> Result<RemoteBlobContent, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let mut query: Vec<(&str, String)> = vec![("path", path.to_string())];
    if let Some(b) = branch.filter(|s| !s.trim().is_empty()) {
        query.push(("ref", b.to_string()));
    }
    let res = client
        .get(format!("{base}/api/repos/{owner}/{name}/blob"))
        .query(&query)
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        return Err(format!(
            "Fichier distant indisponible (HTTP {})",
            res.status()
        ));
    }
    let val: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse blob GitNook illisible: {e}"))?;

    let content = val["content"].as_str().unwrap_or("").to_string();
    let is_binary = val["is_binary"].as_bool().unwrap_or(false);
    let size = val["size"].as_u64().unwrap_or(content.len() as u64) as usize;
    Ok(RemoteBlobContent {
        path: path.to_string(),
        content,
        is_binary,
        size,
    })
}

pub async fn get_remote_commits(
    cfg: &GitNookConfig,
    owner: &str,
    name: &str,
    branch: Option<&str>,
) -> Result<Vec<RemoteCommitItem>, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let mut query: Vec<(&str, String)> = Vec::new();
    if let Some(b) = branch.filter(|s| !s.trim().is_empty()) {
        query.push(("ref", b.to_string()));
    }
    let res = client
        .get(format!("{base}/api/repos/{owner}/{name}/commits"))
        .query(&query)
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        return Err(format!(
            "Commits distants indisponibles (HTTP {})",
            res.status()
        ));
    }
    let val: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse commits GitNook illisible: {e}"))?;

    let arr = val
        .get("commits")
        .and_then(Value::as_array)
        .or_else(|| val.as_array())
        .cloned()
        .unwrap_or_default();

    Ok(arr
        .iter()
        .filter_map(|c| {
            let hash = c["hash"].as_str()?.to_string();
            let short_hash = c["short_hash"]
                .as_str()
                .map(String::from)
                .unwrap_or_else(|| hash.chars().take(7).collect());
            Some(RemoteCommitItem {
                hash,
                short_hash,
                message: c["message"].as_str().unwrap_or("").to_string(),
                author: c["author"].as_str().unwrap_or("").to_string(),
                date: c["date"].as_str().unwrap_or("").to_string(),
            })
        })
        .collect())
}

pub async fn list_tokens(cfg: &GitNookConfig) -> Result<Vec<GitNookPatItem>, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .get(format!("{base}/api/tokens"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        return Err(format!(
            "Tokens GitNook indisponibles (HTTP {})",
            res.status()
        ));
    }
    let arr: Vec<Value> = res
        .json()
        .await
        .map_err(|e| format!("Réponse tokens GitNook illisible: {e}"))?;

    Ok(arr
        .iter()
        .filter_map(|t| {
            Some(GitNookPatItem {
                id: t["id"].as_i64()?,
                name: t["name"].as_str().unwrap_or("").to_string(),
                prefix: t["token_prefix"]
                    .as_str()
                    .or_else(|| t["prefix"].as_str())
                    .unwrap_or("gnp_…")
                    .to_string(),
                created_at: t["created_at"].as_str().unwrap_or("").to_string(),
                expires_at: t["expires_at"].as_str().map(String::from),
                last_used_at: t["last_used_at"].as_str().map(String::from),
            })
        })
        .collect())
}

pub async fn create_token(
    cfg: &GitNookConfig,
    name: &str,
    expires_in_days: Option<u32>,
) -> Result<String, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .post(format!("{base}/api/tokens"))
        .bearer_auth(&tok)
        .json(&json!({
            "name": name.trim(),
            "expires_in_days": expires_in_days,
        }))
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;

    if !res.status().is_success() {
        return Err(format!("Création token refusée (HTTP {})", res.status()));
    }
    let v: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse token illisible: {e}"))?;
    v["token"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| "Token absent de la réponse GitNook".to_string())
}

pub async fn delete_token(cfg: &GitNookConfig, id: i64) -> Result<(), String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .delete(format!("{base}/api/tokens/{id}"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;
    if !res.status().is_success() {
        return Err(format!("Suppression token refusée (HTTP {})", res.status()));
    }
    Ok(())
}

pub async fn list_ssh_keys(cfg: &GitNookConfig) -> Result<Vec<GitNookSshKeyItem>, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .get(format!("{base}/api/ssh-keys"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;
    if !res.status().is_success() {
        return Err(format!("Clés SSH indisponibles (HTTP {})", res.status()));
    }
    let arr: Vec<Value> = res
        .json()
        .await
        .map_err(|e| format!("Réponse clés SSH illisible: {e}"))?;

    Ok(arr
        .iter()
        .filter_map(|k| {
            Some(GitNookSshKeyItem {
                id: k["id"].as_i64()?,
                name: k["name"]
                    .as_str()
                    .or_else(|| k["title"].as_str())
                    .unwrap_or("SSH Key")
                    .to_string(),
                fingerprint: k["fingerprint"].as_str().unwrap_or("").to_string(),
                created_at: k["created_at"].as_str().unwrap_or("").to_string(),
            })
        })
        .collect())
}

pub async fn add_ssh_key(cfg: &GitNookConfig, name: &str, public_key: &str) -> Result<(), String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .post(format!("{base}/api/ssh-keys"))
        .bearer_auth(&tok)
        .json(&json!({
            "name": name.trim(),
            "title": name.trim(),
            "public_key": public_key.trim(),
        }))
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;
    if !res.status().is_success() {
        return Err(format!("Ajout clé SSH refusé (HTTP {})", res.status()));
    }
    Ok(())
}

pub async fn delete_ssh_key(cfg: &GitNookConfig, id: i64) -> Result<(), String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .delete(format!("{base}/api/ssh-keys/{id}"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;
    if !res.status().is_success() {
        return Err(format!(
            "Suppression clé SSH refusée (HTTP {})",
            res.status()
        ));
    }
    Ok(())
}

pub async fn get_security_status(cfg: &GitNookConfig) -> Result<GitNookSecurityStatus, String> {
    let (base, tok) = require_cfg(cfg)?;
    let client = http_client()?;
    let res = client
        .get(format!("{base}/api/security/status"))
        .bearer_auth(&tok)
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitNook: {}", redact_secrets(&e.to_string())))?;
    if !res.status().is_success() {
        return Err(format!(
            "Statut sécurité GitNook indisponible (HTTP {})",
            res.status()
        ));
    }
    let v: Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse sécurité GitNook illisible: {e}"))?;

    let sessions = v["sessions"].as_array().map(|a| a.len()).unwrap_or(0);
    let recent_events = v["audit_logs"]
        .as_array()
        .or_else(|| v["events"].as_array())
        .cloned()
        .unwrap_or_default();
    let pats = list_tokens(cfg).await.map(|l| l.len()).unwrap_or(0);
    let ssh = list_ssh_keys(cfg).await.map(|l| l.len()).unwrap_or(0);

    Ok(GitNookSecurityStatus {
        totp_enabled: v["totp_enabled"].as_bool().unwrap_or(false),
        active_sessions: sessions,
        pat_count: pats,
        ssh_key_count: ssh,
        recent_events,
    })
}
