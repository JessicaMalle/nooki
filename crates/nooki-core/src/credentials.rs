//! Keep native values out of all JSON, including IPC replies and config broadcasts.
use crate::{
    models::{AiProvider, NookiConfig},
    secrets::{OsKeyringSecretStore, SecretStore},
};
use base64::Engine;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Default, Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct StoredSecrets {
    pub gitnook: bool,
    pub github: bool,
    pub ai: bool,
}

pub fn redact<S: serde::Serializer>(_: &str, out: S) -> Result<S::Ok, S::Error> {
    out.serialize_str("")
}

pub fn https_origin(input: &str) -> Result<String, String> {
    let url = url::Url::parse(input.trim()).map_err(|_| "URL invalide.")?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Utilise une URL HTTPS sans identifiants, paramètres ni fragment.".into());
    }
    Ok(url.origin().ascii_serialization())
}

fn key(kind: &str, origin: &str) -> String {
    use ring::digest::{digest, SHA256};
    let scope =
        base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest(&SHA256, origin.as_bytes()));
    format!("credential:v1:{kind}:{scope}")
}

fn bindings(cfg: &NookiConfig) -> [Option<String>; 3] {
    let ai = match cfg.ai.provider {
        AiProvider::GeminiApi => Some("https://generativelanguage.googleapis.com"),
        AiProvider::AnthropicApi => Some("https://api.anthropic.com"),
        AiProvider::MistralApi => Some("https://api.mistral.ai"),
        AiProvider::OpenAiApi => Some("https://api.openai.com"),
        _ => None,
    };
    [
        https_origin(&cfg.gitnook.url)
            .ok()
            .map(|origin| key(&format!("gitnook{}", cfg.gitnook_session), &origin)),
        Some(key(
            &format!("github{}", cfg.github_session),
            "https://github.com",
        )),
        ai.map(|origin| key("ai", origin)),
    ]
}
pub fn contains_plaintext(c: &NookiConfig) -> bool {
    !c.gitnook.token.is_empty() || !c.github.token.is_empty() || !c.ai.api_key.is_empty()
}

fn verified(store: &dyn SecretStore, k: &str, value: &str) -> Result<(), String> {
    store.set_secret(k, value)?;
    if store.get_secret(k)?.as_deref() != Some(value) {
        return Err("Échec de vérification du trousseau.".into());
    }
    Ok(())
}

pub fn prepare(
    c: &mut NookiConfig,
    previous: Option<&NookiConfig>,
    store: &dyn SecretStore,
) -> Result<(), String> {
    let keys = bindings(c);
    let old = previous.map(bindings).unwrap_or_default();
    let stored = &mut c.stored_secrets;
    let flags = [&mut stored.gitnook, &mut stored.github, &mut stored.ai];
    let prev = previous
        .map(|p| p.stored_secrets.clone())
        .unwrap_or_default();
    // Editing a displayed login must never silently retain another user's access.
    let keep = [
        prev.gitnook && previous.is_some_and(|p| p.gitnook.username == c.gitnook.username),
        prev.github && previous.is_some_and(|p| p.github.username == c.github.username),
        prev.ai,
    ];
    let fields = [&mut c.gitnook.token, &mut c.github.token, &mut c.ai.api_key];
    for (i, (field, flag)) in fields.into_iter().zip(flags).enumerate() {
        if !field.is_empty() {
            if let Some(k) = &keys[i] {
                verified(store, k, field)?;
                *flag = true;
            } else if previous.is_none() {
                // Retain legacy values with ambiguous/insecure destinations for recovery only.
                verified(
                    store,
                    &key("legacy", &uuid::Uuid::new_v4().to_string()),
                    field,
                )?;
                *flag = false;
            } else {
                return Err("Destination incompatible avec cet identifiant.".into());
            }
            field.clear();
        } else if previous.is_some() {
            *flag = keep[i] && old[i] == keys[i] && keys[i].is_some();
        }
    }
    Ok(())
}

#[derive(Clone, Copy)]
pub enum Purpose {
    GitNook,
    GitHub,
    Git,
    Ai,
}

fn fill(c: &mut NookiConfig, store: &dyn SecretStore, purpose: Purpose) -> Result<(), String> {
    let keys = bindings(c);
    let f = &c.stored_secrets;
    for ((field, enabled), k) in [
        (
            &mut c.gitnook.token,
            f.gitnook && matches!(purpose, Purpose::GitNook | Purpose::Git),
        ),
        (
            &mut c.github.token,
            f.github && matches!(purpose, Purpose::GitHub | Purpose::Git),
        ),
        (&mut c.ai.api_key, f.ai && matches!(purpose, Purpose::Ai)),
    ]
    .into_iter()
    .zip(keys)
    {
        field.clear();
        if let Some(k) = k.filter(|_| enabled) {
            *field = store
                .get_secret(&k)?
                .ok_or("Identifiant absent du trousseau. Saisis-le à nouveau.")?;
        }
    }
    Ok(())
}
pub fn authenticated(purpose: Purpose) -> Result<NookiConfig, String> {
    let mut c = crate::config::load_nooki_config()?;
    fill(&mut c, &OsKeyringSecretStore::new(), purpose)?;
    Ok(c)
}
pub fn forget(c: &mut NookiConfig, kind: &str) -> Result<(), String> {
    let keys = bindings(c);
    let (i, flag) = match kind {
        "gitnook" => (0, &mut c.stored_secrets.gitnook),
        "github" => (1, &mut c.stored_secrets.github),
        "ai" => (2, &mut c.stored_secrets.ai),
        _ => return Err("Identifiant inconnu.".into()),
    };
    if let Some(k) = &keys[i] {
        OsKeyringSecretStore::new().delete_secret(k)?;
    }
    *flag = false;
    if kind == "github" && c.github_session.starts_with("app-") {
        OsKeyringSecretStore::new().delete_secret(&format!("refresh:{}", c.github_session))?;
    }
    Ok(())
}

/// Preserve old backup values independently. Never activate a backup credential.
pub fn scrub_backups(dir: &Path, store: &dyn SecretStore) -> Result<(), String> {
    for entry in std::fs::read_dir(dir).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("config.v")
            || !name.ends_with(".bak.json")
            || !entry.file_type().map_err(|e| e.to_string())?.is_file()
        {
            continue;
        }
        let path = entry.path();
        let data = std::fs::read(&path).map_err(|e| e.to_string())?;
        let Ok(mut json) = serde_json::from_slice::<serde_json::Value>(&data) else {
            continue;
        };
        let mut changed = false;
        for (service, field) in [("github", "token"), ("gitnook", "token"), ("ai", "api_key")] {
            if let Some(value) = json.get_mut(service).and_then(|v| v.get_mut(field)) {
                if let Some(secret) = value.as_str().filter(|s| !s.is_empty()) {
                    verified(store, &key("backup", &format!("{name}:{service}")), secret)?;
                    *value = serde_json::Value::String(String::new());
                    changed = true;
                }
            }
        }
        if changed {
            crate::fsutil::write_atomic(
                &path,
                &serde_json::to_vec_pretty(&json).map_err(|e| e.to_string())?,
                Some(0o600),
            )?;
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_config_never_exports_credentials_or_reuses_them_after_switch() {
        let store = crate::secrets::InMemorySecretStore::default();
        let mut c = NookiConfig::default();
        c.ai.provider = AiProvider::OpenAiApi;
        c.ai.api_key = "private-ai".into();
        c.gitnook.url = "https://git.example.org".into();
        c.gitnook.token = "private-gn".into();
        c.github.token = "private-gh".into();
        prepare(&mut c, None, &store).unwrap();
        fill(&mut c, &store, Purpose::Ai).unwrap();
        assert_eq!(c.ai.api_key, "private-ai");
        assert!(c.gitnook.token.is_empty() && c.github.token.is_empty());
        fill(&mut c, &store, Purpose::Git).unwrap();
        assert_eq!(c.gitnook.token, "private-gn");
        assert!(c.ai.api_key.is_empty());
        let text = serde_json::to_string(&c).unwrap();
        assert!(!text.contains("private-"));
        let mut next: NookiConfig = serde_json::from_str(&text).unwrap();
        next.ai.provider = AiProvider::LocalOpenAi;
        next.gitnook.url = "https://other.example.org".into();
        prepare(&mut next, Some(&c), &store).unwrap();
        fill(&mut next, &store, Purpose::Git).unwrap();
        assert!(!next.stored_secrets.ai);
        assert!(next.ai.api_key.is_empty() && next.gitnook.token.is_empty());
        assert_eq!(next.github.token, "private-gh");
        assert!(https_origin("http://server").is_err());
        assert!(https_origin("https://name@server").is_err());
    }

    #[test]
    fn switching_accounts_on_one_instance_never_reuses_previous_credentials() {
        let store = crate::secrets::InMemorySecretStore::default();
        let mut owner = NookiConfig::default();
        owner.gitnook.url = "https://git.example.org".into();
        owner.gitnook.username = "owner".into();
        owner.gitnook.token = "owner-token".into();
        owner.gitnook_session = "first".into();
        prepare(&mut owner, None, &store).unwrap();
        let mut guest = owner.clone();
        guest.gitnook.username = "guest".into();
        prepare(&mut guest, Some(&owner), &store).unwrap();
        fill(&mut guest, &store, Purpose::GitNook).unwrap();
        assert!(!guest.stored_secrets.gitnook && guest.gitnook.token.is_empty());
        guest.gitnook_session = "second".into();
        guest.gitnook.token = "guest-token".into();
        prepare(&mut guest, Some(&owner), &store).unwrap();
        fill(&mut guest, &store, Purpose::GitNook).unwrap();
        fill(&mut owner, &store, Purpose::GitNook).unwrap();
        assert_eq!(guest.gitnook.token, "guest-token");
        assert_eq!(owner.gitnook.token, "owner-token");
    }

    #[test]
    fn backup_migration_removes_only_secrets_and_never_activates_them() {
        let store = crate::secrets::InMemorySecretStore::default();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("config.v2.bak.json");
        std::fs::write(
            &path,
            r#"{"unknown":5,"github":{"token":"backup-private"}}"#,
        )
        .unwrap();
        scrub_backups(dir.path(), &store).unwrap();
        let data = std::fs::read_to_string(&path).unwrap();
        assert!(!data.contains("backup-private"));
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&data).unwrap()["unknown"],
            5
        );
        assert!(store
            .get_secret(&key("github", "https://github.com"))
            .unwrap()
            .is_none());
    }
    #[test]
    fn migration_keeps_unbound_values_out_of_local_requests() {
        let store = crate::secrets::InMemorySecretStore::default();
        let mut c = NookiConfig::default();
        c.ai.provider = AiProvider::LocalOpenAi;
        c.ai.api_key = "private".into();
        prepare(&mut c, None, &store).unwrap();
        assert!(!c.stored_secrets.ai && c.ai.api_key.is_empty());
        c.ai.api_key = "unsuitable".into();
        assert!(prepare(&mut c, Some(&NookiConfig::default()), &store).is_err());
    }
}
