use std::path::{Path, PathBuf};

use russh::keys::known_hosts::{
    check_known_hosts_path, known_host_keys_path, learn_known_hosts_path,
};
use russh::keys::parse_public_key_base64;
use russh::keys::ssh_key::{Algorithm, HashAlg, PublicKey};
use russh::keys::Error as KeyError;

/// Maximum size of a known_hosts file we are willing to parse (defensive bound).
const MAX_KNOWN_HOSTS_BYTES: u64 = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum KnownHostCheck {
    /// The presented key is recorded for this host.
    Match,
    /// The host is completely unknown (classic first-connection TOFU).
    Unknown,
    /// The host is known, but ONLY with keys of other algorithms.
    /// This is how a MITM downgrade presents itself (e.g. attacker offers RSA while ED25519 is known).
    UnknownOtherTypesKnown {
        known_algorithms: Vec<String>,
        known_fingerprints: Vec<String>,
    },
    /// The host is known with a DIFFERENT key of the SAME algorithm: hard reject.
    Mismatch {
        previous_fingerprint: Option<String>,
    },
    /// The presented key is explicitly marked `@revoked`: hard reject.
    Revoked,
}

pub fn default_known_hosts_path() -> Result<PathBuf, String> {
    let home = dirs::home_dir()
        .ok_or_else(|| "Impossible de localiser le répertoire personnel".to_string())?;
    Ok(home.join(".ssh").join("known_hosts"))
}

pub fn global_known_hosts_path() -> PathBuf {
    PathBuf::from("/etc/ssh/ssh_known_hosts")
}

pub fn fingerprint_sha256(key: &PublicKey) -> String {
    key.fingerprint(HashAlg::Sha256).to_string()
}

fn file_is_readable_and_bounded(path: &Path) -> bool {
    match std::fs::metadata(path) {
        Ok(m) => m.is_file() && m.len() <= MAX_KNOWN_HOSTS_BYTES,
        Err(_) => false,
    }
}

/// Scans `@revoked` markers (ignored by russh's parser) for the presented key.
pub fn is_key_revoked_in_file(pubkey: &PublicKey, path: &Path) -> bool {
    if !file_is_readable_and_bounded(path) {
        return false;
    }
    let Ok(content) = std::fs::read_to_string(path) else {
        return false;
    };
    for line in content.lines() {
        let trimmed = line.trim_start();
        if !trimmed.starts_with("@revoked") {
            continue;
        }
        // Format: @revoked <host-patterns> <key-type> <base64-key> [comment]
        let parts: Vec<&str> = trimmed.split_whitespace().collect();
        let Some(b64) = parts.get(3) else {
            continue;
        };
        if let Ok(revoked) = parse_public_key_base64(b64) {
            if revoked.key_data() == pubkey.key_data() {
                return true;
            }
        }
    }
    false
}

pub fn check_key_against_file(
    host: &str,
    port: u16,
    pubkey: &PublicKey,
    path: &Path,
) -> Result<KnownHostCheck, String> {
    if !file_is_readable_and_bounded(path) {
        return Ok(KnownHostCheck::Unknown);
    }
    if is_key_revoked_in_file(pubkey, path) {
        return Ok(KnownHostCheck::Revoked);
    }

    match check_known_hosts_path(host, port, pubkey, path) {
        Ok(true) => Ok(KnownHostCheck::Match),
        Ok(false) => {
            let others = known_host_keys_path(host, port, path)
                .map_err(|e| format!("Impossible de lire known_hosts : {e}"))?;
            if others.is_empty() {
                Ok(KnownHostCheck::Unknown)
            } else {
                let mut known_algorithms: Vec<String> = others
                    .iter()
                    .map(|(_, k)| k.algorithm().to_string())
                    .collect();
                known_algorithms.sort();
                known_algorithms.dedup();
                let known_fingerprints =
                    others.iter().map(|(_, k)| fingerprint_sha256(k)).collect();
                Ok(KnownHostCheck::UnknownOtherTypesKnown {
                    known_algorithms,
                    known_fingerprints,
                })
            }
        }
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

/// Checks the presented host key against the user AND system-wide known_hosts files,
/// applying OpenSSH-like precedence: revoked > changed > known > other-types-known > unknown.
pub fn check_host_key(
    host: &str,
    port: u16,
    pubkey: &PublicKey,
    user_path: &Path,
    global_path: &Path,
) -> Result<KnownHostCheck, String> {
    let user = check_key_against_file(host, port, pubkey, user_path)?;
    let global = check_key_against_file(host, port, pubkey, global_path)?;
    let results = [user, global];

    if results.iter().any(|r| matches!(r, KnownHostCheck::Revoked)) {
        return Ok(KnownHostCheck::Revoked);
    }
    if let Some(m) = results
        .iter()
        .find(|r| matches!(r, KnownHostCheck::Mismatch { .. }))
    {
        return Ok(m.clone());
    }
    if results.iter().any(|r| matches!(r, KnownHostCheck::Match)) {
        return Ok(KnownHostCheck::Match);
    }
    let mut algos = Vec::new();
    let mut fps = Vec::new();
    for r in &results {
        if let KnownHostCheck::UnknownOtherTypesKnown {
            known_algorithms,
            known_fingerprints,
        } = r
        {
            algos.extend(known_algorithms.iter().cloned());
            fps.extend(known_fingerprints.iter().cloned());
        }
    }
    if !algos.is_empty() {
        algos.sort();
        algos.dedup();
        fps.sort();
        fps.dedup();
        return Ok(KnownHostCheck::UnknownOtherTypesKnown {
            known_algorithms: algos,
            known_fingerprints: fps,
        });
    }
    Ok(KnownHostCheck::Unknown)
}

/// Returns the host-key algorithms already recorded for `host:port` (user + global files),
/// used to prefer known key types during negotiation like OpenSSH does.
pub fn known_algorithms_for_host(host: &str, port: u16) -> Vec<Algorithm> {
    let mut out = Vec::new();
    let mut paths = vec![global_known_hosts_path()];
    if let Ok(p) = default_known_hosts_path() {
        paths.insert(0, p);
    }
    for path in paths {
        if !file_is_readable_and_bounded(&path) {
            continue;
        }
        if let Ok(keys) = known_host_keys_path(host, port, &path) {
            for (_, k) in keys {
                let algo = k.algorithm();
                if !out.contains(&algo) {
                    out.push(algo);
                }
            }
        }
    }
    out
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

    #[test]
    fn revoked_keys_are_rejected_even_if_otherwise_unknown() {
        let tmp = TempDir::new().unwrap();
        let kh = tmp.path().join("known_hosts");
        let revoked = gen_ed25519(9);
        let openssh = revoked.to_openssh().unwrap();
        std::fs::write(&kh, format!("@revoked * {openssh}\n")).unwrap();

        assert_eq!(
            check_key_against_file("any.example.com", 22, &revoked, &kh).unwrap(),
            KnownHostCheck::Revoked
        );
    }

    #[test]
    fn host_known_only_with_other_algorithm_is_flagged_as_suspicious() {
        let tmp = TempDir::new().unwrap();
        let kh = tmp.path().join("known_hosts");
        // Real published ECDSA host key (GitHub) used purely as test fixture data.
        std::fs::write(
            &kh,
            "srv.example.com ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTYAAABBBEmKSENjQEezOmxkZMy7opKgwFB9nkt5YRrYMjNuG5N87uRgg6CLrbo5wAdT/y6v0mKV0U2w0WZ2YB/++Tpockg=\n",
        )
        .unwrap();
        let presented = gen_ed25519(5);
        match check_key_against_file("srv.example.com", 22, &presented, &kh).unwrap() {
            KnownHostCheck::UnknownOtherTypesKnown {
                known_algorithms, ..
            } => {
                assert_eq!(known_algorithms, vec!["ecdsa-sha2-nistp256".to_string()]);
            }
            other => panic!("expected other-types-known warning, got {other:?}"),
        }
    }

    #[test]
    fn global_file_mismatch_wins_over_user_unknown() {
        let tmp = TempDir::new().unwrap();
        let user_kh = tmp.path().join("known_hosts");
        let global_kh = tmp.path().join("ssh_known_hosts");
        let legit = gen_ed25519(3);
        let attacker = gen_ed25519(4);
        learn_key_to_file("srv.example.com", 22, &legit, &global_kh).unwrap();

        match check_host_key("srv.example.com", 22, &attacker, &user_kh, &global_kh).unwrap() {
            KnownHostCheck::Mismatch { .. } => {}
            other => panic!("expected mismatch from global file, got {other:?}"),
        }
        assert_eq!(
            check_host_key("srv.example.com", 22, &legit, &user_kh, &global_kh).unwrap(),
            KnownHostCheck::Match
        );
    }
}
