use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

const SERVICE_NAME: &str = "app.nooki.ssh";

/// Pluggable secret storage so passwords and passphrases NEVER touch `config.json`
/// and headless CI/unit tests can substitute an in-memory store.
pub trait SecretStore: Send + Sync {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String>;
    fn set_secret(&self, key: &str, secret: &str) -> Result<(), String>;
    fn delete_secret(&self, key: &str) -> Result<(), String>;
}

pub fn host_password_key(host_id: &str) -> String {
    format!("host:{host_id}:password")
}

pub fn host_passphrase_key(host_id: &str) -> String {
    format!("host:{host_id}:passphrase")
}

#[derive(Default)]
pub struct InMemorySecretStore {
    map: Mutex<HashMap<String, String>>,
}

impl SecretStore for InMemorySecretStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        Ok(self
            .map
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(key)
            .cloned())
    }

    fn set_secret(&self, key: &str, secret: &str) -> Result<(), String> {
        self.map
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(key.to_string(), secret.to_string());
        Ok(())
    }

    fn delete_secret(&self, key: &str) -> Result<(), String> {
        self.map
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(key);
        Ok(())
    }
}

pub struct OsKeyringSecretStore {
    init_error: Option<String>,
}

static KEYRING_INIT_ERROR: OnceLock<Option<String>> = OnceLock::new();

fn ensure_default_store() -> Option<String> {
    KEYRING_INIT_ERROR
        .get_or_init(|| {
            #[cfg(target_os = "macos")]
            let res = apple_native_keyring_store::keychain::Store::new()
                .map(|s| keyring_core::set_default_store(s))
                .map_err(|e| format!("Trousseau macOS indisponible : {e}"));

            #[cfg(target_os = "linux")]
            let res = dbus_secret_service_keyring_store::Store::new()
                .map(|s| keyring_core::set_default_store(s))
                .map_err(|e| format!("Secret Service indisponible : {e}"));

            #[cfg(target_os = "windows")]
            let res = windows_native_keyring_store::Store::new()
                .map(|s| keyring_core::set_default_store(s))
                .map_err(|e| format!("Windows Credential Manager indisponible : {e}"));

            #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
            let res: Result<(), String> =
                Err("Trousseau système non supporté sur cet OS.".to_string());

            res.err()
        })
        .clone()
}

impl OsKeyringSecretStore {
    pub fn new() -> Self {
        Self {
            init_error: ensure_default_store(),
        }
    }

    fn entry(&self, key: &str) -> Result<keyring_core::Entry, String> {
        if let Some(ref err) = self.init_error {
            return Err(err.clone());
        }
        keyring_core::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Impossible d'accéder au trousseau système : {e}"))
    }
}

impl Default for OsKeyringSecretStore {
    fn default() -> Self {
        Self::new()
    }
}

impl SecretStore for OsKeyringSecretStore {
    fn get_secret(&self, key: &str) -> Result<Option<String>, String> {
        let entry = self.entry(key)?;
        match entry.get_password() {
            Ok(pw) => Ok(Some(pw)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Lecture du trousseau impossible : {e}")),
        }
    }

    fn set_secret(&self, key: &str, secret: &str) -> Result<(), String> {
        let entry = self.entry(key)?;
        entry
            .set_password(secret)
            .map_err(|e| format!("Enregistrement dans le trousseau impossible : {e}"))
    }

    fn delete_secret(&self, key: &str) -> Result<(), String> {
        let entry = self.entry(key)?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Suppression dans le trousseau impossible : {e}")),
        }
    }
}

pub fn default_secret_store() -> Arc<dyn SecretStore> {
    Arc::new(OsKeyringSecretStore::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn in_memory_secret_store_roundtrip() {
        let store = InMemorySecretStore::default();
        let k = host_password_key("srv-1");
        assert_eq!(store.get_secret(&k).unwrap(), None);
        store.set_secret(&k, "s3cr3t").unwrap();
        assert_eq!(store.get_secret(&k).unwrap().as_deref(), Some("s3cr3t"));
        store.delete_secret(&k).unwrap();
        assert_eq!(store.get_secret(&k).unwrap(), None);
    }
}
