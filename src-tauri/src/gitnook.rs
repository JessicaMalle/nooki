use std::time::Duration;

use crate::git::redact_secrets;
use crate::models::{GitNookConfig, GitNookConnectionInfo, RemoteRepoItem};

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("Impossible de configurer le client GitNook: {e}"))
}

pub async fn test_connection(url: &str, token: &str) -> Result<GitNookConnectionInfo, String> {
    let base = url.trim().trim_end_matches('/').to_string();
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

    let val: serde_json::Value = res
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
        .unwrap_or_else(|| {
            base.trim_start_matches("https://")
                .trim_start_matches("http://")
                .split(':')
                .next()
                .unwrap_or("localhost")
                .to_string()
        });
    let ssh_port = val["ssh_port"].as_u64().unwrap_or(2222) as u16;

    Ok(GitNookConnectionInfo {
        username,
        ssh_host,
        ssh_port,
    })
}

pub async fn list_repos(cfg: &GitNookConfig) -> Result<Vec<RemoteRepoItem>, String> {
    let base = cfg.url.trim().trim_end_matches('/').to_string();
    let tok = cfg.token.trim().to_string();
    if base.is_empty() || tok.is_empty() {
        return Err("Serveur GitNook non configuré".to_string());
    }

    let ssh_host = if cfg.ssh_host.trim().is_empty() {
        base.trim_start_matches("https://")
            .trim_start_matches("http://")
            .split(':')
            .next()
            .unwrap_or("localhost")
            .to_string()
    } else {
        cfg.ssh_host.trim().to_string()
    };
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

    let arr: Vec<serde_json::Value> = res
        .json()
        .await
        .map_err(|e| format!("Réponse GitNook illisible: {e}"))?;

    let items = arr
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
            })
        })
        .collect();

    Ok(items)
}
