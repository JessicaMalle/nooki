//! Verify a downloaded draft with the same verifier and public key as the desktop updater.
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use minisign_verify::{PublicKey, Signature};
use serde_json::Value;
use std::{fs, path::Path};

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;

fn decode(s: &str) -> Result<String> {
    Ok(String::from_utf8(B64.decode(s.trim())?)?)
}

fn check_signature(key: &PublicKey, data: &[u8], encoded: &str, version: &str) -> Result<()> {
    let sig = Signature::decode(&decode(encoded)?)?;
    key.verify(data, &sig, true)?;
    let versions: Vec<_> = sig
        .trusted_comment()
        .split('\t')
        .filter_map(|field| field.strip_prefix("version:"))
        .collect();
    if versions != [version] {
        return Err("signed version missing or inconsistent".into());
    }
    Ok(())
}

fn verify(dir: &Path, version: &str, repo: &str, key: &PublicKey) -> Result<()> {
    let manifest: Value = serde_json::from_slice(&fs::read(dir.join("latest.json"))?)?;
    let actual = manifest["version"].as_str().ok_or("missing version")?;
    if actual.strip_prefix('v').unwrap_or(actual) != version {
        return Err("wrong manifest version".into());
    }
    let platforms = manifest["platforms"]
        .as_object()
        .ok_or("missing platforms")?;
    for target in ["darwin-aarch64", "windows-x86_64", "linux-x86_64"] {
        if !platforms.contains_key(target) {
            return Err(format!("missing {target}").into());
        }
    }
    let prefix = format!("https://github.com/{repo}/releases/download/v{version}/");
    for (target, entry) in platforms {
        let name = entry["url"]
            .as_str()
            .and_then(|u| u.strip_prefix(&prefix))
            .ok_or("unexpected asset origin or tag")?;
        if !name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-+".contains(&c))
            || name.starts_with('.')
            || name.is_empty()
        {
            return Err("unsafe asset name".into());
        }
        let ext = match target.split('-').next() {
            Some("darwin") => name.ends_with(".app.tar.gz"),
            Some("windows") => name.ends_with(".exe") || name.ends_with(".msi"),
            Some("linux") => {
                name.ends_with(".AppImage") || name.ends_with(".deb") || name.ends_with(".rpm")
            }
            _ => false,
        };
        if !ext {
            return Err(format!("unexpected {target} artifact").into());
        }
        let data = fs::read(dir.join(name))?;
        check_signature(
            key,
            &data,
            entry["signature"].as_str().ok_or("missing signature")?,
            version,
        )?;
        println!("Verified {target} ({name})");
    }
    Ok(())
}

fn main() -> Result<()> {
    let config: Value = serde_json::from_str(include_str!("../../../src-tauri/tauri.conf.json"))?;
    let key = PublicKey::decode(&decode(
        config["plugins"]["updater"]["pubkey"]
            .as_str()
            .ok_or("missing key")?,
    )?)?;
    let version = std::env::var("VERSION")?;
    if config["version"] != version {
        return Err("wrong release version".into());
    }
    verify(
        Path::new(&std::env::args().nth(1).ok_or("missing directory")?),
        &version,
        &std::env::var("GITHUB_REPOSITORY")?,
        &key,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{Ed25519KeyPair, KeyPair};
    use serde_json::json;
    #[test]
    fn draft_requires_all_platforms_correct_tag_and_signed_contents() {
        let dir = tempfile::tempdir().unwrap();
        let signer = Ed25519KeyPair::from_seed_unchecked(&[42; 32]).unwrap();
        let header = b"Ed12345678";
        let key = PublicKey::from_base64(
            &B64.encode([header.as_slice(), signer.public_key().as_ref()].concat()),
        )
        .unwrap();
        let comment = "version:1.0.0";
        let mut m = json!({"version":"1.0.0","platforms":{}});
        let save = |m: &Value| fs::write(dir.path().join("latest.json"), m.to_string()).unwrap();
        let check = || verify(dir.path(), "1.0.0", "org/app", &key);
        for (target, name) in [
            ("linux-x86_64", "test.AppImage"),
            ("windows-x86_64", "test.exe"),
            ("darwin-aarch64", "test.app.tar.gz"),
        ] {
            save(&m);
            assert!(check().is_err());
            let data = name.as_bytes();
            fs::write(dir.path().join(name), data).unwrap();
            let sig = signer.sign(data);
            let global = signer.sign(&[sig.as_ref(), comment.as_bytes()].concat());
            let encoded = B64.encode(format!(
                "untrusted comment: test\n{}\ntrusted comment: {comment}\n{}\n",
                B64.encode([header.as_slice(), sig.as_ref()].concat()),
                B64.encode(global.as_ref())
            ));
            assert!(check_signature(&key, data, &encoded, "1.0.1").is_err());
            m["platforms"][target] = json!({"url":format!("https://github.com/org/app/releases/download/v1.0.0/{name}"),"signature":encoded});
        }
        save(&m);
        check().unwrap();
        assert!(verify(dir.path(), "1.0.0", "other/app", &key).is_err());
        fs::write(dir.path().join("test.exe"), b"changed").unwrap();
        assert!(check().is_err());
    }
}
