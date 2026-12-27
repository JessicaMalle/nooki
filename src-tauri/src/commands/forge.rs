use nooki_core::config::{find_space_by_id, load_nooki_config};
use nooki_forge::{
    add_ssh_key, create_repo, create_token, delete_ssh_key, delete_token,
    detect_github_local_config, fetch_github_username, get_remote_blob, get_remote_commits,
    get_remote_tree, get_security_status, link_github_repo, link_gitnook_repo,
    list_github_user_repos, list_repos, list_ssh_keys, list_tokens, search_github_repos,
    test_connection, update_repo, GitHubLinkResult, GitHubLocalConfig, GitNookConnectionInfo,
    GitNookLinkResult, GitNookPatItem, GitNookSecurityStatus, GitNookSshKeyItem, RemoteBlobContent,
    RemoteCommitItem, RemoteRepoItem, RemoteTreeEntry,
};

#[tauri::command]
pub async fn test_gitnook_connection(
    url: String,
    token: String,
) -> Result<GitNookConnectionInfo, String> {
    test_connection(&url, &token).await
}

#[tauri::command]
pub async fn list_gitnook_repos() -> Result<Vec<RemoteRepoItem>, String> {
    let cfg = load_nooki_config()?;
    list_repos(&cfg.gitnook).await
}

#[tauri::command]
pub async fn create_gitnook_repo(
    name: String,
    description: String,
    is_private: bool,
) -> Result<RemoteRepoItem, String> {
    let cfg = load_nooki_config()?;
    create_repo(&cfg.gitnook, &name, &description, is_private).await
}

#[tauri::command]
pub async fn update_gitnook_repo(
    owner: String,
    name: String,
    description: Option<String>,
    is_private: Option<bool>,
    pinned: Option<bool>,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    update_repo(
        &cfg.gitnook,
        &owner,
        &name,
        description.as_deref(),
        is_private,
        pinned,
    )
    .await
}

#[tauri::command]
pub async fn link_gitnook_repo_cmd(
    space_id: Option<String>,
    repo_path: Option<String>,
    remote_name: String,
    repo_name: String,
    description: String,
    is_private: bool,
    protocol: String,
) -> Result<GitNookLinkResult, String> {
    let cfg = load_nooki_config()?;
    let rp = match (repo_path, space_id) {
        (Some(p), _) if !p.trim().is_empty() => p,
        (_, Some(sid)) => find_space_by_id(&cfg, &sid)?.path.clone(),
        _ => return Err("Projet cible requis".to_string()),
    };
    link_gitnook_repo(
        &rp,
        &remote_name,
        &repo_name,
        &description,
        is_private,
        &protocol,
        &cfg.gitnook,
    )
    .await
}

#[tauri::command]
pub async fn get_gitnook_remote_tree(
    owner: String,
    name: String,
    branch: Option<String>,
    path: Option<String>,
) -> Result<Vec<RemoteTreeEntry>, String> {
    let cfg = load_nooki_config()?;
    get_remote_tree(
        &cfg.gitnook,
        &owner,
        &name,
        branch.as_deref(),
        path.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn get_gitnook_remote_blob(
    owner: String,
    name: String,
    branch: Option<String>,
    path: String,
) -> Result<RemoteBlobContent, String> {
    let cfg = load_nooki_config()?;
    get_remote_blob(&cfg.gitnook, &owner, &name, branch.as_deref(), &path).await
}

#[tauri::command]
pub async fn get_gitnook_remote_commits(
    owner: String,
    name: String,
    branch: Option<String>,
) -> Result<Vec<RemoteCommitItem>, String> {
    let cfg = load_nooki_config()?;
    get_remote_commits(&cfg.gitnook, &owner, &name, branch.as_deref()).await
}

#[tauri::command]
pub async fn list_gitnook_tokens() -> Result<Vec<GitNookPatItem>, String> {
    let cfg = load_nooki_config()?;
    list_tokens(&cfg.gitnook).await
}

#[tauri::command]
pub async fn create_gitnook_token(
    name: String,
    expires_in_days: Option<u32>,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    create_token(&cfg.gitnook, &name, expires_in_days).await
}

#[tauri::command]
pub async fn delete_gitnook_token(id: i64) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    delete_token(&cfg.gitnook, id).await
}

#[tauri::command]
pub async fn list_gitnook_ssh_keys() -> Result<Vec<GitNookSshKeyItem>, String> {
    let cfg = load_nooki_config()?;
    list_ssh_keys(&cfg.gitnook).await
}

#[tauri::command]
pub async fn add_gitnook_ssh_key(name: String, public_key: String) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    add_ssh_key(&cfg.gitnook, &name, &public_key).await
}

#[tauri::command]
pub async fn delete_gitnook_ssh_key(id: i64) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    delete_ssh_key(&cfg.gitnook, id).await
}

#[tauri::command]
pub async fn get_gitnook_security_status() -> Result<GitNookSecurityStatus, String> {
    let cfg = load_nooki_config()?;
    get_security_status(&cfg.gitnook).await
}

// ── GitHub ────────────────────────────────────────────────────────────

#[tauri::command]
pub async fn detect_github_config() -> Result<GitHubLocalConfig, String> {
    let cfg = load_nooki_config()?;
    tokio::task::spawn_blocking(move || detect_github_local_config(&cfg.github))
        .await
        .map_err(|e| format!("Détection GitHub interrompue: {e}"))
}

#[tauri::command]
pub async fn test_github_connection(token: String) -> Result<String, String> {
    fetch_github_username(&token).await
}

#[tauri::command]
pub async fn link_github_repo_cmd(
    space_id: Option<String>,
    repo_path: Option<String>,
    remote_name: String,
    repo_name: String,
    description: String,
    is_private: bool,
    protocol: String,
) -> Result<GitHubLinkResult, String> {
    let cfg = load_nooki_config()?;
    let rp = match (repo_path, space_id) {
        (Some(p), _) if !p.trim().is_empty() => p,
        (_, Some(sid)) => find_space_by_id(&cfg, &sid)?.path.clone(),
        _ => return Err("Projet cible requis".to_string()),
    };
    link_github_repo(
        &rp,
        &remote_name,
        &repo_name,
        &description,
        is_private,
        &protocol,
        &cfg.github,
    )
    .await
}

#[tauri::command]
pub async fn list_github_repos() -> Result<Vec<RemoteRepoItem>, String> {
    let cfg = load_nooki_config()?;
    list_github_user_repos(&cfg.github).await
}

#[tauri::command]
pub async fn search_github_repos_cmd(query: String) -> Result<Vec<RemoteRepoItem>, String> {
    let cfg = load_nooki_config()?;
    search_github_repos(&query, &cfg.github).await
}
