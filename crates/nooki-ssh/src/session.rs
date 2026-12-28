use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use nooki_core::models::{SshAuthMethod, SshHostProfile};
use russh::client::{self, Handle};
use russh::keys::agent::client::AgentClient;
use russh::keys::{load_secret_key, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh_sftp::client::SftpSession;
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::host_config::{expand_tilde, parse_ssh_config_default};
use crate::known_hosts::{
    check_key_against_file, default_known_hosts_path, fingerprint_sha256, learn_key_to_file,
    KnownHostCheck,
};
use crate::models::{SshAuthPrompt, SshAuthPromptKind, SshHostKeyChallenge};
use crate::secrets::{host_passphrase_key, host_password_key, SecretStore};

pub type HostKeyPromptFn =
    Arc<dyn Fn(SshHostKeyChallenge) -> oneshot::Receiver<bool> + Send + Sync>;
pub type AuthPromptFn =
    Arc<dyn Fn(SshAuthPrompt) -> oneshot::Receiver<Option<String>> + Send + Sync>;

pub struct NookiSshHandler {
    host_id: String,
    host: String,
    port: u16,
    on_host_key: HostKeyPromptFn,
}

impl client::Handler for NookiSshHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let pubkey_owned;
        let pubkey = match server_public_key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key,
            PublicKeyOrCertificate::Certificate(cert) => {
                pubkey_owned = russh::keys::PublicKey::new(cert.public_key().clone(), "");
                &pubkey_owned
            }
        };
        let algorithm = pubkey.algorithm().to_string();
        let fp = fingerprint_sha256(pubkey);
        let kh_path = default_known_hosts_path().map_err(|_| russh::Error::UnknownKey)?;

        match check_key_against_file(&self.host, self.port, pubkey, &kh_path) {
            Ok(KnownHostCheck::Match) => Ok(true),
            Ok(KnownHostCheck::Mismatch {
                previous_fingerprint,
            }) => {
                // Always notify UI about the mismatch and strictly reject the connection.
                let challenge = SshHostKeyChallenge {
                    challenge_id: Uuid::new_v4().to_string(),
                    host_id: self.host_id.clone(),
                    host: self.host.clone(),
                    port: self.port,
                    algorithm,
                    fingerprint_sha256: fp,
                    mismatch: true,
                    previous_fingerprint,
                };
                drop((self.on_host_key)(challenge));
                Ok(false)
            }
            Ok(KnownHostCheck::Unknown) => {
                let challenge = SshHostKeyChallenge {
                    challenge_id: Uuid::new_v4().to_string(),
                    host_id: self.host_id.clone(),
                    host: self.host.clone(),
                    port: self.port,
                    algorithm,
                    fingerprint_sha256: fp,
                    mismatch: false,
                    previous_fingerprint: None,
                };
                let rx = (self.on_host_key)(challenge);
                let approved = tokio::time::timeout(Duration::from_secs(120), rx)
                    .await
                    .ok()
                    .and_then(|r| r.ok())
                    .unwrap_or(false);
                if approved {
                    let _ = learn_key_to_file(&self.host, self.port, pubkey, &kh_path);
                    Ok(true)
                } else {
                    Ok(false)
                }
            }
            Err(_) => Ok(false),
        }
    }
}

pub fn build_client_config() -> Arc<client::Config> {
    let mut config = client::Config::default();
    config.inactivity_timeout = Some(Duration::from_secs(1800));
    config.keepalive_interval = Some(Duration::from_secs(20));
    config.keepalive_max = 3;
    Arc::new(config)
}

fn resolve_proxy_jump_target(spec: &str) -> (String, u16, String) {
    let trimmed = spec.trim();
    let (user_opt, host_port) = match trimmed.split_once('@') {
        Some((u, hp)) => (Some(u.to_string()), hp),
        None => (None, trimmed),
    };
    let (raw_host, port_opt) = match host_port.rsplit_once(':') {
        Some((h, p)) if !h.contains(':') || h.starts_with('[') => (
            h.trim_matches(&['[', ']'][..]).to_string(),
            p.parse::<u16>().ok(),
        ),
        _ => (host_port.trim_matches(&['[', ']'][..]).to_string(), None),
    };

    // Match alias in ~/.ssh/config if present
    let discovered = parse_ssh_config_default()
        .into_iter()
        .find(|d| d.alias == raw_host);

    let fallback_user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "root".to_string());

    if let Some(d) = discovered {
        (
            d.host,
            port_opt.unwrap_or(d.port),
            user_opt.unwrap_or(d.user),
        )
    } else {
        (
            raw_host,
            port_opt.unwrap_or(22),
            user_opt.unwrap_or(fallback_user),
        )
    }
}

pub async fn connect_and_authenticate(
    profile: &SshHostProfile,
    secrets: &Arc<dyn SecretStore>,
    on_host_key: HostKeyPromptFn,
    on_auth_prompt: AuthPromptFn,
) -> Result<(Handle<NookiSshHandler>, Arc<SftpSession>, String), String> {
    let cfg = build_client_config();
    let user = if profile.user.trim().is_empty() {
        std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_else(|_| "root".to_string())
    } else {
        profile.user.trim().to_string()
    };

    let handler = NookiSshHandler {
        host_id: profile.id.clone(),
        host: profile.host.trim().to_string(),
        port: profile.port,
        on_host_key: Arc::clone(&on_host_key),
    };

    let mut handle = if let Some(ref jump_spec) = profile.proxy_jump {
        let (jump_host, jump_port, jump_user) = resolve_proxy_jump_target(jump_spec);
        let jump_handler = NookiSshHandler {
            host_id: profile.id.clone(),
            host: jump_host.clone(),
            port: jump_port,
            on_host_key: Arc::clone(&on_host_key),
        };
        let mut jump_handle = tokio::time::timeout(
            Duration::from_secs(20),
            client::connect(
                Arc::clone(&cfg),
                (jump_host.as_str(), jump_port),
                jump_handler,
            ),
        )
        .await
        .map_err(|_| format!("Délai dépassé sur le bastion {jump_host}:{jump_port}."))?
        .map_err(|e| format!("Connexion au bastion {jump_host}:{jump_port} impossible : {e}"))?;

        let (jump_authed, jump_note) = try_agent_auth(&mut jump_handle, &jump_user).await;
        if !jump_authed {
            let mut key_ok = false;
            for kp in default_identity_key_paths() {
                if let Ok((true, _)) = try_key_path_auth(
                    &mut jump_handle,
                    &jump_user,
                    &kp,
                    &profile.id,
                    secrets,
                    &on_auth_prompt,
                    false,
                )
                .await
                {
                    key_ok = true;
                    break;
                }
            }
            if !key_ok {
                return Err(format!(
                    "Authentification refusée sur le bastion {jump_user}@{jump_host} ({jump_note})."
                ));
            }
        }
        let tunnel = jump_handle
            .channel_open_direct_tcpip(profile.host.trim(), profile.port as u32, "127.0.0.1", 0)
            .await
            .map_err(|e| format!("Tunnel ProxyJump refusé : {e}"))?;
        tokio::time::timeout(
            Duration::from_secs(20),
            client::connect_stream(cfg, tunnel.into_stream(), handler),
        )
        .await
        .map_err(|_| "Délai de connexion SSH dépassé via ProxyJump.".to_string())?
        .map_err(|e| format!("Connexion SSH échouée via ProxyJump : {e}"))?
    } else {
        tokio::time::timeout(
            Duration::from_secs(20),
            client::connect(cfg, (profile.host.trim(), profile.port), handler),
        )
        .await
        .map_err(|_| {
            format!(
                "Délai de connexion dépassé vers {}:{}.",
                profile.host.trim(),
                profile.port
            )
        })?
        .map_err(|e| format!("Connexion SSH impossible : {e}"))?
    };

    let mut attempts: Vec<String> = Vec::new();
    let authed = match profile.auth_method {
        SshAuthMethod::Agent => {
            let (ok, note) = try_agent_auth(&mut handle, &user).await;
            if !ok {
                attempts.push(note);
            }
            ok
        }
        SshAuthMethod::KeyFile => {
            let (ok, note) =
                try_key_file_auth(&mut handle, &user, profile, secrets, &on_auth_prompt).await?;
            if !ok {
                attempts.push(note);
            }
            ok
        }
        SshAuthMethod::Password => {
            let ok =
                try_password_auth(&mut handle, &user, profile, secrets, &on_auth_prompt).await?;
            if !ok {
                attempts.push("mot de passe refusé ou annulé".to_string());
            }
            ok
        }
        SshAuthMethod::Auto => {
            let (agent_ok, agent_note) = try_agent_auth(&mut handle, &user).await;
            if agent_ok {
                true
            } else {
                attempts.push(agent_note);
                let mut key_authed = false;
                let mut keys_to_try: Vec<String> = Vec::new();
                if let Some(ref kp) = profile.key_path {
                    keys_to_try.push(kp.clone());
                } else {
                    keys_to_try.extend(default_identity_key_paths());
                }
                for kp in keys_to_try {
                    match try_key_path_auth(
                        &mut handle,
                        &user,
                        &kp,
                        &profile.id,
                        secrets,
                        &on_auth_prompt,
                        profile.key_path.is_some(),
                    )
                    .await
                    {
                        Ok((true, _)) => {
                            key_authed = true;
                            break;
                        }
                        Ok((false, note)) => attempts.push(note),
                        Err(err) => attempts.push(err),
                    }
                }
                if key_authed {
                    true
                } else if let Some(stored_pw) = secrets
                    .get_secret(&host_password_key(&profile.id))
                    .ok()
                    .flatten()
                {
                    let ok = handle
                        .authenticate_password(&user, stored_pw)
                        .await
                        .map(|r| r.success())
                        .unwrap_or(false);
                    if !ok {
                        attempts.push("mot de passe trousseau refusé".to_string());
                    }
                    ok
                } else {
                    let ok =
                        try_password_auth(&mut handle, &user, profile, secrets, &on_auth_prompt)
                            .await?;
                    if !ok {
                        attempts.push("mot de passe refusé ou annulé".to_string());
                    }
                    ok
                }
            }
        }
    };

    if !authed {
        let _ = handle
            .disconnect(russh::Disconnect::ByApplication, "", "")
            .await;
        let detail = if attempts.is_empty() {
            String::new()
        } else {
            format!(" ({})", attempts.join(" · "))
        };
        return Err(format!(
            "Authentification SSH refusée pour {user}@{}:{}{detail}.",
            profile.host.trim(),
            profile.port
        ));
    }

    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| format!("Impossible d'ouvrir le canal SFTP : {e}"))?;
    channel.request_subsystem(true, "sftp").await.map_err(|e| {
        format!(
            "Sous-système SFTP refusé par {}:{} ({e}). Vérifie que c'est bien un serveur SSH système (souvent port 22) et non un port Git-only (ex. 2222/2223).",
            profile.host.trim(),
            profile.port
        )
    })?;
    let sftp = SftpSession::new(channel.into_stream())
        .await
        .map_err(|e| format!("Initialisation SFTP impossible : {e}"))?;
    let remote_home = sftp
        .canonicalize(".")
        .await
        .unwrap_or_else(|_| "/".to_string());

    Ok((handle, Arc::new(sftp), remote_home))
}

pub fn default_identity_key_paths() -> Vec<String> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let candidates = [
        "id_ed25519",
        "id_ecdsa",
        "id_rsa",
        "id_ed25519_sk",
        "id_ecdsa_sk",
    ];
    candidates
        .iter()
        .filter(|name| home.join(".ssh").join(name).is_file())
        .map(|name| format!("~/.ssh/{name}"))
        .collect()
}

fn is_encrypted_key_error(err: &russh::keys::Error) -> bool {
    let msg = err.to_string().to_ascii_lowercase();
    msg.contains("encrypted")
        || msg.contains("passphrase")
        || msg.contains("password")
        || msg.contains("decrypt")
}

async fn try_agent_auth(handle: &mut Handle<NookiSshHandler>, user: &str) -> (bool, String) {
    let Ok(mut agent) = AgentClient::connect_env().await else {
        return (false, "ssh-agent indisponible".to_string());
    };
    let Ok(identities) = agent.request_identities().await else {
        return (false, "ssh-agent illisible".to_string());
    };
    if identities.is_empty() {
        return (false, "ssh-agent vide (0 clé chargée)".to_string());
    }
    let best_rsa = handle
        .best_supported_rsa_hash()
        .await
        .ok()
        .flatten()
        .flatten();
    let count = identities.len();
    for key in identities {
        let pub_key = key.public_key().into_owned();
        let hash_alg = if pub_key.algorithm().is_rsa() {
            best_rsa
        } else {
            None
        };
        if let Ok(res) = handle
            .authenticate_publickey_with(user, pub_key, hash_alg, &mut agent)
            .await
        {
            if res.success() {
                return (true, "ssh-agent OK".to_string());
            }
        }
    }
    (false, format!("ssh-agent ({count} clé(s) refusée(s))"))
}

async fn try_key_path_auth(
    handle: &mut Handle<NookiSshHandler>,
    user: &str,
    raw_key_path: &str,
    host_id: &str,
    secrets: &Arc<dyn SecretStore>,
    on_auth_prompt: &AuthPromptFn,
    prompt_if_encrypted: bool,
) -> Result<(bool, String), String> {
    let key_path: PathBuf = expand_tilde(raw_key_path);
    if !key_path.is_file() {
        return Err(format!("Clé privée introuvable : {raw_key_path}"));
    }

    let stored_pass = secrets
        .get_secret(&host_passphrase_key(host_id))
        .ok()
        .flatten();

    let key = match load_secret_key(&key_path, stored_pass.as_deref()) {
        Ok(k) => k,
        Err(err) if prompt_if_encrypted && is_encrypted_key_error(&err) => {
            let prompt = SshAuthPrompt {
                prompt_id: Uuid::new_v4().to_string(),
                host_id: host_id.to_string(),
                kind: SshAuthPromptKind::KeyPassphrase,
                target_label: raw_key_path.to_string(),
                message: Some("Cette clé privée est protégée par une passphrase.".to_string()),
            };
            let rx = on_auth_prompt(prompt);
            let entered = tokio::time::timeout(Duration::from_secs(120), rx)
                .await
                .ok()
                .and_then(|r| r.ok())
                .flatten();
            let Some(pass) = entered else {
                return Ok((false, format!("{raw_key_path} (passphrase annulée)")));
            };
            load_secret_key(&key_path, Some(&pass))
                .map_err(|e| format!("Impossible de déchiffrer {raw_key_path} : {e}"))?
        }
        Err(err) => {
            return Err(format!("Impossible de charger {raw_key_path} : {err}"));
        }
    };

    let best_rsa = handle
        .best_supported_rsa_hash()
        .await
        .ok()
        .flatten()
        .flatten();
    let hash_alg = if key.algorithm().is_rsa() {
        best_rsa
    } else {
        None
    };
    let res = handle
        .authenticate_publickey(user, PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg))
        .await
        .map_err(|e| format!("Erreur d'authentification avec {raw_key_path} : {e}"))?;
    if res.success() {
        Ok((true, format!("{raw_key_path} OK")))
    } else {
        Ok((false, format!("{raw_key_path} refusée")))
    }
}

async fn try_key_file_auth(
    handle: &mut Handle<NookiSshHandler>,
    user: &str,
    profile: &SshHostProfile,
    secrets: &Arc<dyn SecretStore>,
    on_auth_prompt: &AuthPromptFn,
) -> Result<(bool, String), String> {
    let Some(raw_key_path) = profile.key_path.as_deref() else {
        return Err("Aucune clé privée sélectionnée pour ce serveur.".to_string());
    };
    try_key_path_auth(
        handle,
        user,
        raw_key_path,
        &profile.id,
        secrets,
        on_auth_prompt,
        true,
    )
    .await
}

async fn try_password_auth(
    handle: &mut Handle<NookiSshHandler>,
    user: &str,
    profile: &SshHostProfile,
    secrets: &Arc<dyn SecretStore>,
    on_auth_prompt: &AuthPromptFn,
) -> Result<bool, String> {
    if let Some(stored) = secrets
        .get_secret(&host_password_key(&profile.id))
        .ok()
        .flatten()
    {
        if handle
            .authenticate_password(user, stored)
            .await
            .map(|r| r.success())
            .unwrap_or(false)
        {
            return Ok(true);
        }
    }

    let prompt = SshAuthPrompt {
        prompt_id: Uuid::new_v4().to_string(),
        host_id: profile.id.clone(),
        kind: SshAuthPromptKind::Password,
        target_label: format!("{user}@{}", profile.host.trim()),
        message: Some("Mot de passe SSH requis pour ce serveur.".to_string()),
    };
    let rx = on_auth_prompt(prompt);
    let entered = tokio::time::timeout(Duration::from_secs(120), rx)
        .await
        .ok()
        .and_then(|r| r.ok())
        .flatten();
    let Some(pw) = entered else {
        return Ok(false);
    };
    handle
        .authenticate_password(user, pw)
        .await
        .map(|r| r.success())
        .map_err(|e| format!("Erreur d'authentification par mot de passe : {e}"))
}
