use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use nooki_core::models::GitHubConfig;
use nooki_git::{add_remote, enriched_path, redact_secrets, set_remote_url, validate_git_repo};
use serde::{Deserialize, Serialize};

use crate::gitnook::RemoteRepoItem;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubLocalConfig {
    pub detected: bool,
    pub authenticated: bool,
    pub can_create_repo: bool,
    pub username: String,
    pub source: String,
    pub preferred_protocol: String,
    pub gh_installed: bool,
    pub ssh_available: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitHubLinkResult {
    pub remote_url: String,
    pub created: bool,
    pub username: String,
}

fn home_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(PathBuf::from)
}

fn detect_ssh_available() -> bool {
    let Some(home) = home_dir() else {
        return false;
    };
    let ssh_dir = home.join(".ssh");
    if !ssh_dir.is_dir() {
        return false;
    }
    let key_names = ["id_ed25519", "id_rsa", "id_ecdsa", "id_ed25519_sk"];
    if key_names.iter().any(|k| ssh_dir.join(k).is_file()) {
        return true;
    }
    if let Ok(cfg) = std::fs::read_to_string(ssh_dir.join("config")) {
        if cfg.to_ascii_lowercase().contains("github.com") {
            return true;
        }
    }
    false
}

fn gh_path() -> Option<PathBuf> {
    if let Some(file) = std::env::split_paths(&enriched_path())
        .filter(|p| p.is_absolute())
        .map(|p| p.join(if cfg!(windows) { "gh.exe" } else { "gh" }))
        .find(|p| p.is_file())
    {
        return Some(file);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A running application retains its original environment after an MSI install.
        if let Some(win) = std::env::var_os("SystemRoot") {
            for hive in [
                r"HKCU\Environment",
                r"HKLM\SYSTEM\CurrentControlSet\Control\Session Manager\Environment",
            ] {
                let Ok(out) = Command::new(PathBuf::from(&win).join("System32/reg.exe"))
                    .creation_flags(0x08000000)
                    .args(["query", hive, "/v", "Path"])
                    .output()
                else {
                    continue;
                };
                for line in String::from_utf8_lossy(&out.stdout).lines() {
                    if let Some((_, value)) = line
                        .split_once("REG_EXPAND_SZ")
                        .or_else(|| line.split_once("REG_SZ"))
                    {
                        if let Some(file) = std::env::split_paths(value.trim())
                            .filter(|p| p.is_absolute())
                            .map(|p| p.join("gh.exe"))
                            .find(|p| p.is_file())
                        {
                            return Some(file);
                        }
                    }
                }
            }
        }
    }
    None
}

fn get_gh_token() -> Option<String> {
    let output = Command::new(gh_path()?)
        .args(["auth", "token", "--hostname", "github.com"])
        .env_remove("GH_TOKEN")
        .env_remove("GITHUB_TOKEN")
        .env("PATH", enriched_path())
        .env("GH_PROMPT_DISABLED", "1")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let tok = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if tok.is_empty() {
        None
    } else {
        Some(tok)
    }
}

fn get_git_credential_github() -> Option<(String, String)> {
    let mut child = nooki_core::git_runtime::command()
        .args(["-c", "credential.interactive=never", "credential", "fill"])
        .env("PATH", enriched_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(b"protocol=https\nhost=github.com\n\n");
    }
    let output = child.wait_with_output().ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut username = String::new();
    let mut password = String::new();
    for line in stdout.lines() {
        if let Some(v) = line.strip_prefix("username=") {
            username = v.trim().to_string();
        } else if let Some(v) = line.strip_prefix("password=") {
            password = v.trim().to_string();
        }
    }
    if password.is_empty() {
        None
    } else {
        Some((username, password))
    }
}

fn get_git_config_github_user() -> Option<String> {
    let output = nooki_core::git_runtime::command()
        .args(["config", "--global", "--get", "github.user"])
        .env("PATH", enriched_path())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if val.is_empty() {
        None
    } else {
        Some(val)
    }
}

fn get_env_github_token() -> Option<String> {
    std::env::var("GH_TOKEN")
        .ok()
        .or_else(|| std::env::var("GITHUB_TOKEN").ok())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

pub fn resolve_github_token(saved: &GitHubConfig) -> Option<(String, &'static str)> {
    (!saved.token.trim().is_empty()).then(|| (saved.token.clone(), "Nooki"))
}

/// Called only after an explicit request to reuse credentials on this computer.
pub fn local_token(source: &str) -> Option<String> {
    match source {
        "gh" => get_gh_token(),
        "env" => get_env_github_token(),
        "git" => get_git_credential_github().map(|(_, t)| t),
        _ => None,
    }
}
pub fn detect_github_local_config(saved: &GitHubConfig) -> GitHubLocalConfig {
    let gh_installed = gh_path().is_some();
    let has_token = !saved.token.is_empty();
    let source = if has_token {
        "Nooki"
    } else if get_env_github_token().is_some() {
        "env"
    } else if gh_installed {
        "gh"
    } else {
        "git"
    };
    GitHubLocalConfig {
        gh_installed,
        source: source.into(),
        authenticated: false,
        can_create_repo: false,
        detected: has_token || gh_installed || source == "env",
        username: if has_token {
            saved.username.clone()
        } else {
            get_git_config_github_user().unwrap_or_default()
        },
        preferred_protocol: "https".into(),
        ssh_available: detect_ssh_available(),
    }
}
pub async fn fetch_github_username(token: &str) -> Result<String, String> {
    let tok = token.trim();
    if tok.is_empty() {
        return Err("Token GitHub requis".to_string());
    }
    let client = reqwest::Client::new();
    let res = client
        .get("https://api.github.com/user")
        .header("User-Agent", "Nooki")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(tok)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Connexion impossible à GitHub: {}",
                redact_secrets(&e.to_string())
            )
        })?;

    if !res.status().is_success() {
        return Err(format!("GitHub a répondu HTTP {}", res.status()));
    }
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse GitHub illisible: {e}"))?;

    val["login"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(String::from)
        .ok_or_else(|| "Token GitHub invalide ou non reconnu".to_string())
}

pub async fn link_github_repo(
    repo_path: &str,
    remote_name: &str,
    repo_name: &str,
    description: &str,
    is_private: bool,
    protocol: &str,
    saved: &GitHubConfig,
) -> Result<GitHubLinkResult, String> {
    validate_git_repo(repo_path)?;
    let clean_repo = repo_name.trim().trim_end_matches(".git");
    if clean_repo.is_empty() {
        return Err("Nom du dépôt GitHub requis".to_string());
    }
    let clean_remote = remote_name.trim();
    if clean_remote.is_empty() {
        return Err("Nom du remote requis".to_string());
    }

    let saved_clone = saved.clone();
    let (token, _) = tokio::task::spawn_blocking(move || resolve_github_token(&saved_clone))
        .await
        .map_err(|e| format!("Tâche interrompue: {e}"))?
        .ok_or_else(|| {
            "Aucune authentification GitHub détectée. Connecte-toi avec `gh auth login` ou ajoute un token GitHub dans les Réglages.".to_string()
        })?;

    let username = fetch_github_username(&token).await?;
    let client = reqwest::Client::new();
    let res = client
        .post("https://api.github.com/user/repos")
        .header("User-Agent", "Nooki")
        .header("Accept", "application/vnd.github+json")
        .bearer_auth(&token)
        .json(&serde_json::json!({
            "name": clean_repo,
            "description": description.trim(),
            "private": is_private,
        }))
        .send()
        .await
        .map_err(|e| format!("Erreur réseau GitHub: {}", redact_secrets(&e.to_string())))?;

    let status = res.status();
    let created = if status.is_success() {
        true
    } else {
        let txt = res.text().await.unwrap_or_default();
        if status.as_u16() == 422 && txt.to_ascii_lowercase().contains("already exists") {
            false
        } else {
            return Err(format!(
                "Création dépôt GitHub impossible (HTTP {status}): {}",
                redact_secrets(&txt)
            ));
        }
    };

    let remote_url = if protocol == "ssh" {
        format!("git@github.com:{username}/{clean_repo}.git")
    } else {
        format!("https://github.com/{username}/{clean_repo}.git")
    };

    let rp = repo_path.to_string();
    let rn = clean_remote.to_string();
    let ru = remote_url.clone();
    tokio::task::spawn_blocking(move || {
        if add_remote(&rp, &rn, &ru).is_err() {
            set_remote_url(&rp, &rn, &ru)?;
        }
        Ok::<(), String>(())
    })
    .await
    .map_err(|e| format!("Tâche interrompue: {e}"))??;

    Ok(GitHubLinkResult {
        remote_url,
        created,
        username,
    })
}

fn parse_github_repo_item(v: &serde_json::Value) -> Option<RemoteRepoItem> {
    let name = v["name"].as_str()?.to_string();
    let owner = v["owner"]["login"].as_str().unwrap_or("").to_string();
    let full_name = v["full_name"]
        .as_str()
        .map(String::from)
        .unwrap_or_else(|| {
            if owner.is_empty() {
                name.clone()
            } else {
                format!("{owner}/{name}")
            }
        });
    let http_url = v["clone_url"]
        .as_str()
        .map(String::from)
        .unwrap_or_else(|| format!("https://github.com/{full_name}.git"));
    let ssh_url = v["ssh_url"]
        .as_str()
        .map(String::from)
        .unwrap_or_else(|| format!("git@github.com:{full_name}.git"));

    Some(RemoteRepoItem {
        provider: "github".to_string(),
        owner,
        name,
        full_name,
        description: v["description"].as_str().unwrap_or("").to_string(),
        is_private: v["private"].as_bool().unwrap_or(false),
        default_branch: v["default_branch"].as_str().unwrap_or("main").to_string(),
        http_url,
        ssh_url,
        updated_at: v["pushed_at"]
            .as_str()
            .or_else(|| v["updated_at"].as_str())
            .unwrap_or("")
            .to_string(),
        pinned: false,
        language: v["language"].as_str().unwrap_or("").to_string(),
        stars: v["stargazers_count"].as_u64().unwrap_or(0),
    })
}

async fn github_get(path: &str, token: &str, page: u32) -> Result<serde_json::Value, String> {
    if token.is_empty() {
        return Err("Connecte ton compte GitHub pour afficher tes dépôts.".into());
    }
    let res = reqwest::Client::new()
        .get(format!("https://api.github.com/{path}"))
        .timeout(std::time::Duration::from_secs(30))
        .query(&[("per_page", 100), ("page", page)])
        .header("User-Agent", "Nooki")
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "GitHub est inaccessible. Vérifie le réseau puis réessaie.")?;
    match res.status().as_u16(){
        200=>res.json().await.map_err(|_|"Réponse GitHub illisible.".into()),
        401=>Err("Session GitHub expirée. Reconnecte ton compte.".into()),
        403|429=>Err("Accès GitHub limité. Vérifie les autorisations de l’organisation ou réessaie plus tard.".into()),
        code=>Err(format!("GitHub indisponible (HTTP {code}). Réessaie."))
    }
}
pub async fn installations(token: &str) -> Result<Vec<u64>, String> {
    let mut ids = Vec::new();
    for page in 1.. {
        let v = github_get("user/installations", token, page).await?;
        let items = v["installations"]
            .as_array()
            .ok_or("Installations GitHub illisibles.")?;
        ids.extend(items.iter().filter_map(|i| i["id"].as_u64()));
        if items.len() < 100 {
            break;
        }
    }
    Ok(ids)
}
pub async fn repo_page(
    token: &str,
    installation: Option<u64>,
    page: u32,
) -> Result<Vec<RemoteRepoItem>, String> {
    let path = installation
        .map(|id| format!("user/installations/{id}/repositories"))
        .unwrap_or_else(|| {
            "user/repos?affiliation=owner,collaborator,organization_member&sort=updated".into()
        });
    let data = github_get(&path, token, page).await?;
    let items = if installation.is_some() {
        &data["repositories"]
    } else {
        &data
    };
    Ok(items
        .as_array()
        .ok_or("Liste GitHub illisible.")?
        .iter()
        .filter_map(parse_github_repo_item)
        .collect())
}
pub async fn list_github_user_repos(saved: &GitHubConfig) -> Result<Vec<RemoteRepoItem>, String> {
    let mut repos = Vec::new();
    for page in 1.. {
        let items = repo_page(&saved.token, None, page).await?;
        let end = items.len() < 100;
        repos.extend(items);
        if end {
            break;
        }
    }
    Ok(repos)
}
pub async fn search_github_repos(
    query: &str,
    saved: &GitHubConfig,
) -> Result<Vec<RemoteRepoItem>, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(Vec::new());
    }
    let saved_clone = saved.clone();
    let token_opt = tokio::task::spawn_blocking(move || resolve_github_token(&saved_clone))
        .await
        .map_err(|e| format!("Tâche interrompue: {e}"))?
        .map(|(t, _)| t);

    let client = reqwest::Client::new();
    let clean_slug = q
        .trim_start_matches("https://github.com/")
        .trim_start_matches("http://github.com/")
        .trim_end_matches(".git")
        .trim_matches('/');
    let parts: Vec<&str> = clean_slug.split('/').collect();
    if parts.len() == 2
        && !parts[0].is_empty()
        && !parts[1].is_empty()
        && !clean_slug.chars().any(char::is_whitespace)
    {
        let mut req = client
            .get(format!(
                "https://api.github.com/repos/{}/{}",
                parts[0], parts[1]
            ))
            .header("User-Agent", "Nooki")
            .header("Accept", "application/vnd.github+json");
        if let Some(ref tok) = token_opt {
            req = req.bearer_auth(tok);
        }
        if let Ok(res) = req.send().await {
            if res.status().is_success() {
                if let Ok(val) = res.json::<serde_json::Value>().await {
                    if let Some(item) = parse_github_repo_item(&val) {
                        return Ok(vec![item]);
                    }
                }
            }
        }
    }

    let mut req = client
        .get("https://api.github.com/search/repositories")
        .query(&[("q", q), ("per_page", "30"), ("sort", "stars")])
        .header("User-Agent", "Nooki")
        .header("Accept", "application/vnd.github+json");
    if let Some(ref tok) = token_opt {
        req = req.bearer_auth(tok);
    }

    let res = req.send().await.map_err(|e| {
        format!(
            "Recherche GitHub impossible: {}",
            redact_secrets(&e.to_string())
        )
    })?;

    if !res.status().is_success() {
        return Err(format!("Recherche GitHub a répondu HTTP {}", res.status()));
    }
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse recherche GitHub illisible: {e}"))?;

    let items = val["items"]
        .as_array()
        .map(|arr| arr.iter().filter_map(parse_github_repo_item).collect())
        .unwrap_or_default();
    Ok(items)
}
