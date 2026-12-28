use std::path::{Path, PathBuf};

use russh::keys::known_hosts::{
    check_known_hosts_path, known_host_keys_path, learn_known_hosts_path,
};
use russh::keys::ssh_key::{HashAlg, PublicKey};
use russh::keys::Error as KeyError;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KnownHostCheck {
    Match,
    Unknown,
    Mismatch {
        previous_fingerprint: Option<String>,
    },
}

pub fn default_known_hosts_path() -> Result<PathBuf, String> {
    let home = dirs::home_dir()
        .ok_or_else(|| "Impossible de localiser le répertoire personnel".to_string())?;
    Ok(home.join(".ssh").join("known_hosts"))
}

pub fn fingerprint_sha256(key: &PublicKey) -> String {
    key.fingerprint(HashAlg::Sha256).to_string()
}

pub fn check_key_against_file(
    host: &str,
    port: u16,
    pubkey: &PublicKey,
    path: &Path,
) -> Result<KnownHostCheck, String> {
    if !path.exists() {
        return Ok(KnownHostCheck::Unknown);
    }

    match check_known_hosts_path(host, port, pubkey, path) {
        Ok(true) => Ok(KnownHostCheck::Match),
        Ok(false) => Ok(KnownHostCheck::Unknown),
        Err(KeyError::KeyChanged { .. }) => {
            let prev = known_host_keys_path(host, port, path)
                .ok()
                .and_then(|keys| {
                    keys.into_iter()
                        .find(|(_, k)| k.algorithm() == pubkey.algorithm())
                        .map(|(_, k)| fingerprint_sha256(&k))
                });
            Ok(KnownHostCheck::Mismatch {
                previous_fingerprint: prev,
            })
        }
        Err(e) => Err(format!("Impossible de vérifier known_hosts : {e}")),
    }
}

pub fn learn_key_to_file(
    host: &str,
    port: u16,
    pubkey: &PublicKey,
    path: &Path,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.exists() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Impossible de créer le dossier ~/.ssh : {e}"))?;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
            }
        }
    }
    learn_known_hosts_path(host, port, pubkey, path)
        .map_err(|e| format!("Impossible d'enregistrer la clé dans known_hosts : {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use russh::keys::ssh_key::private::Ed25519Keypair;
    use russh::keys::ssh_key::PrivateKey;
    use tempfile::TempDir;

    fn gen_ed25519(tag: u8) -> PublicKey {
        let mut seed = [tag; 32];
        for (i, b) in seed.iter_mut().enumerate() {
            *b = b.wrapping_add((i as u8).wrapping_mul(37));
        }
        let kp = Ed25519Keypair::from_seed(&seed);
        PrivateKey::from(kp).public_key().clone()
    }

    #[test]
    fn known_hosts_handles_unknown_match_and_mismatch() {
        let tmp = TempDir::new().unwrap();
        let kh = tmp.path().join("known_hosts");
        let k1 = gen_ed25519(1);
        let k2 = gen_ed25519(2);

        assert_eq!(
            check_key_against_file("example.com", 22, &k1, &kh).unwrap(),
            KnownHostCheck::Unknown
        );

        learn_key_to_file("example.com", 22, &k1, &kh).unwrap();

        assert_eq!(
            check_key_against_file("example.com", 22, &k1, &kh).unwrap(),
            KnownHostCheck::Match
        );

        match check_key_against_file("example.com", 22, &k2, &kh).unwrap() {
            KnownHostCheck::Mismatch {
                previous_fingerprint,
            } => {
                assert_eq!(previous_fingerprint, Some(fingerprint_sha256(&k1)));
            }
            other => panic!("expected mismatch, got {other:?}"),
        }
    }
}
