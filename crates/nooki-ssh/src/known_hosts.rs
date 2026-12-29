use std::path::{Path, PathBuf};

use russh::keys::known_hosts::learn_known_hosts_path;
use russh::keys::ssh_key::known_hosts::{Entry, HostPatterns, Marker};
use russh::keys::ssh_key::{Algorithm, HashAlg, PublicKey};
use std::io::Read;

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

// Parse the exact snapshot we checked. Only an absent file means first use.
fn snapshot(path: &Path) -> Result<Vec<Entry>, String> {
    let bad = |e| format!("Vérification SSH impossible dans {} ({e}).", path.display());
    match std::fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(bad(e)),
        Ok(_) => {}
    }
    let meta = std::fs::metadata(path).map_err(bad)?;
    if !meta.is_file() || meta.len() > MAX_KNOWN_HOSTS_BYTES {
        return Err(format!(
            "Fichier known_hosts invalide ou trop grand : {}",
            path.display()
        ));
    }
    let mut content = String::new();
    std::fs::File::open(path)
        .map_err(bad)?
        .take(MAX_KNOWN_HOSTS_BYTES + 1)
        .read_to_string(&mut content)
        .map_err(bad)?;
    if content.len() as u64 > MAX_KNOWN_HOSTS_BYTES {
        return Err("known_hosts dépasse 8 Mio".into());
    }
    content
        .lines()
        .enumerate()
        .filter(|(_, l)| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
        .map(|(i, l)| {
            if l.len() > 65536 {
                return Err("Ligne known_hosts trop longue".into());
            }
            l.parse().map_err(|_| {
                format!(
                    "Entrée known_hosts non prise en charge : {} ligne {}",
                    path.display(),
                    i + 1
                )
            })
        })
        .collect()
}

// OpenSSH uses only * and ? as wildcards. Brackets surrounding a
// non-default port are literal. Bound work for malformed policy files.
fn hostname_pattern(pattern: &str, name: &str) -> Result<bool, String> {
    if !pattern.contains(['*', '?']) {
        return Ok(pattern.eq_ignore_ascii_case(name));
    }
    if !pattern.is_ascii() || !name.is_ascii() || pattern.len() > 1024 || name.len() > 512 {
        return Err("Motif de nom d’hôte non pris en charge.".into());
    }
    let mut matched = vec![false; name.len() + 1];
    matched[0] = true;
    for p in pattern.bytes() {
        if p == b'*' {
            for i in 1..matched.len() {
                matched[i] |= matched[i - 1];
            }
        } else {
            for (i, c) in name.bytes().enumerate().rev() {
                matched[i + 1] = matched[i] && (p == b'?' || p.eq_ignore_ascii_case(&c));
            }
            matched[0] = false;
        }
    }
    Ok(matched[name.len()])
}

fn matches_host(patterns: &HostPatterns, host: &str, port: u16) -> Result<bool, String> {
    let name = if port == 22 {
        host.to_string()
    } else {
        format!("[{host}]:{port}")
    };
    match patterns {
        HostPatterns::HashedName { salt, hash } => {
            use ring::hmac;
            // OpenSSH's existing |1| format, unrelated to signature negotiation.
            let k = hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, salt);
            Ok(hmac::verify(&k, name.as_bytes(), hash).is_ok()
                || hmac::verify(&k, name.to_ascii_lowercase().as_bytes(), hash).is_ok())
        }
        HostPatterns::Patterns(list) => {
            let mut positive = false;
            for entry in list {
                let pattern = entry.strip_prefix('!').unwrap_or(entry);
                if pattern.contains('\\') || pattern.starts_with('|') {
                    return Err("Motif known_hosts non pris en charge. Utilise OpenSSH pour cette politique.".into());
                }
                if hostname_pattern(pattern, &name)? {
                    if entry.starts_with('!') {
                        return Ok(false);
                    }
                    positive = true;
                }
            }
            Ok(positive)
        }
    }
}

pub fn check_key_against_file(
    host: &str,
    port: u16,
    pubkey: &PublicKey,
    path: &Path,
) -> Result<KnownHostCheck, String> {
    let entries = snapshot(path)?;
    if entries.iter().any(|e| {
        e.marker() == Some(&Marker::Revoked) && e.public_key().key_data() == pubkey.key_data()
    }) {
        return Ok(KnownHostCheck::Revoked);
    }
    let mut algs = Vec::new();
    let mut fps = Vec::new();
    let mut changed = None;
    let mut matched = false;
    for entry in entries {
        if entry.marker() == Some(&Marker::Revoked)
            || !matches_host(entry.host_patterns(), host, port)?
        {
            continue;
        }
        if entry.marker() == Some(&Marker::CertAuthority) {
            return Err("Autorité SSH requise. Utilise OpenSSH pour ce serveur.".into());
        }
        let key = entry.public_key();
        if key.key_data() == pubkey.key_data() {
            matched = true;
        } else if key.algorithm() == pubkey.algorithm() {
            changed = Some(fingerprint_sha256(key));
        } else {
            algs.push(key.algorithm().to_string());
            fps.push(fingerprint_sha256(key));
        }
    }
    if matched {
        return Ok(KnownHostCheck::Match);
    }
    if changed.is_some() {
        return Ok(KnownHostCheck::Mismatch {
            previous_fingerprint: changed,
        });
    }
    if algs.is_empty() {
        return Ok(KnownHostCheck::Unknown);
    }
    Ok(KnownHostCheck::UnknownOtherTypesKnown {
        known_algorithms: algs,
        known_fingerprints: fps,
    })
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
        if let Ok(entries) = snapshot(&path) {
            for entry in entries {
                if entry.marker().is_none()
                    && matches_host(entry.host_patterns(), host, port) == Ok(true)
                {
                    let alg = entry.public_key().algorithm();
                    if !out.contains(&alg) {
                        out.push(alg);
                    }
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
    fn unreadable_policy_never_means_first_use() {
        let tmp = TempDir::new().unwrap();
        let k = gen_ed25519(7);
        let check = |p: &Path| check_key_against_file("test", 22, &k, p);
        assert!(check(tmp.path()).is_err());
        let path = tmp.path().join("hosts");
        std::fs::write(&path, "invalid").unwrap();
        assert!(check(&path).is_err());
        std::fs::File::create(&path)
            .unwrap()
            .set_len(MAX_KNOWN_HOSTS_BYTES + 1)
            .unwrap();
        assert!(check(&path).is_err());
        std::fs::write(
            &path,
            format!("@cert-authority test {}", k.to_openssh().unwrap()),
        )
        .unwrap();
        assert!(check(&path).is_err());
        std::fs::write(&path, format!("@revoked * {}", k.to_openssh().unwrap())).unwrap();
        let user = tmp.path().join("user");
        learn_key_to_file("test", 22, &k, &user).unwrap();
        assert_eq!(
            check_host_key("test", 22, &k, &user, &path).unwrap(),
            KnownHostCheck::Revoked
        );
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

    #[test]
    fn wildcard_negation_and_nondefault_ports_are_respected() {
        let patterns =
            HostPatterns::Patterns(vec!["*.example.org".into(), "!test.example.org".into()]);
        assert!(matches_host(&patterns, "ok.example.org", 22).unwrap());
        assert!(!matches_host(&patterns, "test.example.org", 22).unwrap());
        assert!(hostname_pattern("[dev?]:2200", "[dev1]:2200").unwrap());
        assert!(!hostname_pattern("[dev?]:2200", "[dev1]:22").unwrap());
    }
}
