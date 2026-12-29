use nooki_core::models::SshHostProfile;
pub use nooki_core::secrets::*;

pub fn identity(profile: &SshHostProfile) -> String {
    use ring::digest::{digest, SHA256};
    let account = if profile.user.trim().is_empty() {
        std::env::var("USER")
            .or_else(|_| std::env::var("USERNAME"))
            .unwrap_or_default()
    } else {
        profile.user.trim().to_owned()
    };
    let binding = serde_json::to_vec(&(
        profile.host.trim().to_ascii_lowercase(),
        profile.port,
        account,
        profile.auth_method,
        &profile.proxy_jump,
        &profile.key_path,
    ))
    .expect("SSH identity");
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest(&SHA256, &binding))
}

pub fn host_password_key(profile: &SshHostProfile) -> String {
    format!("ssh:v2:{}:{}:password", profile.id, identity(profile))
}
pub fn host_passphrase_key(profile: &SshHostProfile) -> String {
    format!("ssh:v2:{}:{}:passphrase", profile.id, identity(profile))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn credentials_follow_identity_not_display_name() {
        let a = SshHostProfile {
            host: "one".into(),
            user: "alice".into(),
            ..Default::default()
        };
        let mut b = a.clone();
        b.name = "rename".into();
        assert_eq!(identity(&a), identity(&b));
        for other in [
            SshHostProfile {
                host: "two".into(),
                ..a.clone()
            },
            SshHostProfile {
                port: 2222,
                ..a.clone()
            },
            SshHostProfile {
                user: "bob".into(),
                ..a.clone()
            },
            SshHostProfile {
                proxy_jump: Some("jump".into()),
                ..a.clone()
            },
            SshHostProfile {
                key_path: Some("other".into()),
                ..a.clone()
            },
        ] {
            assert_ne!(host_password_key(&a), host_password_key(&other));
            assert_ne!(host_passphrase_key(&a), host_passphrase_key(&other));
        }
    }

    #[test]
    fn in_memory_secret_store_roundtrip() {
        let store = InMemorySecretStore::default();
        let k = host_password_key(&SshHostProfile::default());
        assert_eq!(store.get_secret(&k).unwrap(), None);
        store.set_secret(&k, "s3cr3t").unwrap();
        assert_eq!(store.get_secret(&k).unwrap().as_deref(), Some("s3cr3t"));
        store.delete_secret(&k).unwrap();
        assert_eq!(store.get_secret(&k).unwrap(), None);
    }
}
