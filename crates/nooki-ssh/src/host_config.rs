use std::fs;
use std::path::{Path, PathBuf};

use nooki_core::models::SshHostProfile;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DiscoveredSshHost {
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub key_path: Option<String>,
    pub proxy_jump: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct LocalSshKeyInfo {
    pub name: String,
    pub path: String,
    pub has_public_key: bool,
}

/// Strictly quotes a string for POSIX shells (`sh`/`bash`/`zsh`).
///
/// SECURITY: this quoting is only correct when the string is parsed by a POSIX `sh`.
/// Never interpolate it into a command that will be parsed by the remote *login* shell
/// (which may be fish/csh/tcsh, where `\'` inside single quotes has a different meaning).
/// Use `exec::run_exec_capture` which always runs scripts through `/bin/sh`.
pub fn shell_quote(value: &str) -> String {
    if value.is_empty() {
        return "''".to_string();
    }
    let mut out = String::with_capacity(value.len() + 2);
    out.push('\'');
    for ch in value.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

/// Quotes a path used as a positional argument for tools like `find`, `du`, `tail`,
/// neutralising option injection for paths that start with `-` (e.g. `-delete`).
pub fn quote_path_arg(path: &str) -> String {
    if path.starts_with('-') {
        shell_quote(&format!("./{path}"))
    } else {
        shell_quote(path)
    }
}

/// Builds a `cd` argument that is safe to *type* into ANY interactive shell
/// (bash, zsh, fish, csh/tcsh, dash) because it only contains characters that are
/// never special in any of them. Spaces are backslash-escaped (understood by all).
/// Returns `None` when the path contains anything else: callers must then skip the
/// automatic `cd` instead of risking keystroke/command injection.
pub fn interactive_cd_arg(path: &str) -> Option<String> {
    if !path.starts_with('/') || path.len() > 1024 {
        return None;
    }
    let mut out = String::with_capacity(path.len() + 8);
    for ch in path.chars() {
        if ch.is_alphanumeric() || matches!(ch, '/' | '.' | '_' | '-' | '+' | '@' | ':' | ',') {
            out.push(ch);
        } else if ch == ' ' {
            out.push_str("\\ ");
        } else {
            return None;
        }
    }
    Some(out)
}

/// Validates and normalizes a POSIX remote path, rejecting control/NUL bytes.
pub fn validate_remote_path(raw: &str) -> Result<String, String> {
    if raw.contains('\0') {
        return Err("Chemin distant invalide (caractère nul interdit).".to_string());
    }
    if raw.chars().any(|c| c == '\r' || c == '\n') {
        return Err("Chemin distant invalide (retour à la ligne interdit).".to_string());
    }
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(".".to_string());
    }
    Ok(trimmed.to_string())
}

/// Validates an SSH host profile before saving or connecting.
pub fn validate_host_profile(profile: &SshHostProfile) -> Result<(), String> {
    let host = profile.host.trim();
    if host.is_empty() {
        return Err("L'adresse du serveur (Host) est obligatoire.".to_string());
    }
    // Strict hostname / IPv4 / IPv6 charset: also prevents known_hosts pattern injection
    // (e.g. `evil.com,github.com`) and option-like values.
    if host.len() > 253
        || host.starts_with('-')
        || !host.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '%' | '[' | ']')
        })
    {
        return Err("Adresse de serveur invalide.".to_string());
    }
    if profile.port == 0 {
        return Err("Le port SSH doit être compris entre 1 et 65535.".to_string());
    }
    let user = profile.user.trim();
    if user.len() > 128
        || user.starts_with('-')
        || user.chars().any(|c| {
            c.is_whitespace() || c.is_control() || matches!(c, ',' | ':' | '/' | '\'' | '"')
        })
    {
        return Err("Nom d'utilisateur SSH invalide.".to_string());
    }
    if let Some(ref kp) = profile.key_path {
        if kp.contains('\0') || kp.contains('\n') || kp.contains('\r') {
            return Err("Chemin de clé SSH invalide.".to_string());
        }
    }
    if let Some(ref jump) = profile.proxy_jump {
        if jump.starts_with('-') || jump.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err("Bastion ProxyJump invalide.".to_string());
        }
    }
    if let Some(ref dp) = profile.default_path {
        let _ = validate_remote_path(dp)?;
    }
    Ok(())
}

pub fn expand_tilde(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if let Some(home) = dirs::home_dir() {
            return home.join(rest);
        }
    } else if trimmed == "~" {
        if let Some(home) = dirs::home_dir() {
            return home;
        }
    }
    PathBuf::from(trimmed)
}

#[derive(Default)]
struct RawHostBlock {
    patterns: Vec<String>,
    hostname: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_file: Option<String>,
    proxy_jump: Option<String>,
}

fn strip_ssh_config_comment(line: &str) -> &str {
    let mut in_quotes = false;
    for (idx, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '#' if !in_quotes => return &line[..idx],
            _ => {}
        }
    }
    line
}

fn parse_directive(line: &str) -> Option<(String, String)> {
    let cleaned = strip_ssh_config_comment(line).trim();
    if cleaned.is_empty() {
        return None;
    }
    let sep_idx = cleaned.find(|c: char| c.is_whitespace() || c == '=')?;
    let key = cleaned[..sep_idx].trim().to_ascii_lowercase();
    let rest = cleaned[sep_idx..]
        .trim_start_matches(|c: char| c.is_whitespace() || c == '=')
        .trim();
    if rest.is_empty() {
        return None;
    }
    let value = rest.trim_matches('"').to_string();
    Some((key, value))
}

fn is_wildcard_pattern(pat: &str) -> bool {
    pat.contains('*') || pat.contains('?') || pat.starts_with('!')
}

fn collect_config_lines(path: &Path, depth: u8, out: &mut Vec<String>) {
    if depth > 4 || !path.is_file() {
        return;
    }
    let Ok(content) = fs::read_to_string(path) else {
        return;
    };
    let parent = path.parent().unwrap_or_else(|| Path::new("."));
    for line in content.lines() {
        if let Some((key, val)) = parse_directive(line) {
            if key == "include" {
                for pat in val.split_whitespace() {
                    let resolved = if pat.starts_with('~') {
                        expand_tilde(pat)
                    } else if Path::new(pat).is_absolute() {
                        PathBuf::from(pat)
                    } else {
                        parent.join(pat)
                    };
                    if resolved.is_file() {
                        collect_config_lines(&resolved, depth + 1, out);
                    } else if let Some(dir) = resolved.parent() {
                        if let (Some(fname), Ok(entries)) = (
                            resolved.file_name().and_then(|s| s.to_str()),
                            fs::read_dir(dir),
                        ) {
                            if fname.contains('*') {
                                let (prefix, suffix) = fname.split_once('*').unwrap_or((fname, ""));
                                let mut matched: Vec<PathBuf> = entries
                                    .flatten()
                                    .map(|e| e.path())
                                    .filter(|p| {
                                        p.is_file()
                                            && p.file_name().and_then(|n| n.to_str()).is_some_and(
                                                |n| n.starts_with(prefix) && n.ends_with(suffix),
                                            )
                                    })
                                    .collect();
                                matched.sort();
                                for p in matched {
                                    collect_config_lines(&p, depth + 1, out);
                                }
                            }
                        }
                    }
                }
                continue;
            }
        }
        out.push(line.to_string());
    }
}

/// Parses OpenSSH config text into discoverable concrete host entries.
pub fn parse_ssh_config(content: &str) -> Vec<DiscoveredSshHost> {
    parse_ssh_config_lines(content.lines().map(String::from).collect())
}

fn parse_ssh_config_lines(lines: Vec<String>) -> Vec<DiscoveredSshHost> {
    let mut blocks: Vec<RawHostBlock> = Vec::new();
    let mut defaults = RawHostBlock::default();
    let mut current: Option<RawHostBlock> = None;

    for line in &lines {
        let Some((key, val)) = parse_directive(line) else {
            continue;
        };
        if key == "host" {
            if let Some(prev) = current.take() {
                if prev.patterns.iter().all(|p| p == "*") {
                    if defaults.user.is_none() {
                        defaults.user = prev.user.clone();
                    }
                    if defaults.port.is_none() {
                        defaults.port = prev.port;
                    }
                    if defaults.identity_file.is_none() {
                        defaults.identity_file = prev.identity_file.clone();
                    }
                    if defaults.proxy_jump.is_none() {
                        defaults.proxy_jump = prev.proxy_jump.clone();
                    }
                } else {
                    blocks.push(prev);
                }
            }
            current = Some(RawHostBlock {
                patterns: val.split_whitespace().map(String::from).collect(),
                ..Default::default()
            });
            continue;
        }
        if key == "match" {
            if let Some(prev) = current.take() {
                blocks.push(prev);
            }
            continue;
        }

        let target = current.as_mut().unwrap_or(&mut defaults);
        match key.as_str() {
            "hostname" => target.hostname = Some(val),
            "user" => target.user = Some(val),
            "port" => target.port = val.parse::<u16>().ok().filter(|p| *p > 0),
            "identityfile" => {
                if target.identity_file.is_none() {
                    target.identity_file = Some(val);
                }
            }
            "proxyjump" if !val.eq_ignore_ascii_case("none") => {
                target.proxy_jump = Some(val);
            }
            _ => {}
        }
    }

    if let Some(prev) = current.take() {
        if prev.patterns.iter().all(|p| p == "*") {
            if defaults.user.is_none() {
                defaults.user = prev.user;
            }
            if defaults.port.is_none() {
                defaults.port = prev.port;
            }
            if defaults.identity_file.is_none() {
                defaults.identity_file = prev.identity_file;
            }
            if defaults.proxy_jump.is_none() {
                defaults.proxy_jump = prev.proxy_jump;
            }
        } else {
            blocks.push(prev);
        }
    }

    let fallback_user = std::env::var("USER")
        .or_else(|_| std::env::var("USERNAME"))
        .unwrap_or_else(|_| "root".to_string());

    let mut discovered = Vec::new();
    for block in blocks {
        for alias in block.patterns {
            if is_wildcard_pattern(&alias) {
                continue;
            }
            discovered.push(DiscoveredSshHost {
                host: block.hostname.clone().unwrap_or_else(|| alias.clone()),
                port: block.port.or(defaults.port).unwrap_or(22),
                user: block
                    .user
                    .clone()
                    .or_else(|| defaults.user.clone())
                    .unwrap_or_else(|| fallback_user.clone()),
                key_path: block
                    .identity_file
                    .clone()
                    .or_else(|| defaults.identity_file.clone()),
                proxy_jump: block
                    .proxy_jump
                    .clone()
                    .or_else(|| defaults.proxy_jump.clone()),
                alias,
            });
        }
    }
    discovered
}

pub fn parse_ssh_config_default() -> Vec<DiscoveredSshHost> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let path = home.join(".ssh").join("config");
    let mut lines = Vec::new();
    collect_config_lines(&path, 0, &mut lines);
    parse_ssh_config_lines(lines)
}

/// Lists candidate private key files under `~/.ssh` without reading their secret contents.
pub fn discover_local_ssh_keys() -> Vec<LocalSshKeyInfo> {
    let Some(home) = dirs::home_dir() else {
        return Vec::new();
    };
    let ssh_dir = home.join(".ssh");
    let Ok(entries) = fs::read_dir(&ssh_dir) else {
        return Vec::new();
    };

    let skip_names = [
        "config",
        "known_hosts",
        "known_hosts.old",
        "authorized_keys",
        "environment",
    ];
    let mut keys = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') || name.ends_with(".pub") || skip_names.contains(&name) {
            continue;
        }
        let pub_path = ssh_dir.join(format!("{name}.pub"));
        let looks_like_key = name.starts_with("id_") || pub_path.is_file();
        if !looks_like_key {
            continue;
        }
        keys.push(LocalSshKeyInfo {
            name: name.to_string(),
            path: format!("~/.ssh/{name}"),
            has_public_key: pub_path.is_file(),
        });
    }
    keys.sort_by(|a, b| a.name.cmp(&b.name));
    keys
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_quote_escapes_single_quotes_and_special_chars() {
        assert_eq!(shell_quote("/var/www"), "'/var/www'");
        assert_eq!(shell_quote("/tmp/my folder"), "'/tmp/my folder'");
        assert_eq!(
            shell_quote("/tmp/it's;rm -rf /"),
            "'/tmp/it'\\''s;rm -rf /'"
        );
        assert_eq!(shell_quote(""), "''");
    }

    #[test]
    fn validates_remote_paths_and_rejects_control_chars() {
        assert_eq!(validate_remote_path("/var/log").unwrap(), "/var/log");
        assert_eq!(validate_remote_path("").unwrap(), ".");
        assert!(validate_remote_path("/tmp/\0evil").is_err());
        assert!(validate_remote_path("/tmp/foo\nbar").is_err());
    }

    #[test]
    fn neutralises_option_injection_in_path_arguments() {
        assert_eq!(quote_path_arg("/var/www"), "'/var/www'");
        assert_eq!(quote_path_arg("-delete"), "'./-delete'");
    }

    #[test]
    fn interactive_cd_arg_only_allows_universally_safe_characters() {
        assert_eq!(
            interactive_cd_arg("/var/www/mon site").as_deref(),
            Some("/var/www/mon\\ site")
        );
        assert_eq!(
            interactive_cd_arg("/home/jérôme/projets").as_deref(),
            Some("/home/jérôme/projets")
        );
        // fish/csh-specific injection payloads must be refused, never typed
        assert!(interactive_cd_arg("/tmp/x\\';touch pwned;'").is_none());
        assert!(interactive_cd_arg("/tmp/$(whoami)").is_none());
        assert!(interactive_cd_arg("/tmp/a;b").is_none());
        assert!(interactive_cd_arg("/tmp/`id`").is_none());
        assert!(interactive_cd_arg("relative/path").is_none());
    }

    #[test]
    fn rejects_dangerous_host_profiles() {
        let base = SshHostProfile {
            host: "srv.example.com".to_string(),
            user: "deploy".to_string(),
            ..Default::default()
        };
        assert!(validate_host_profile(&base).is_ok());
        let mut bad = base.clone();
        bad.host = "evil.com,github.com".to_string();
        assert!(validate_host_profile(&bad).is_err());
        bad.host = "-oProxyCommand=id".to_string();
        assert!(validate_host_profile(&bad).is_err());
        let mut bad_user = base.clone();
        bad_user.user = "-l root".to_string();
        assert!(validate_host_profile(&bad_user).is_err());
        let mut v6 = base;
        v6.host = "[2001:db8::1]".to_string();
        assert!(validate_host_profile(&v6).is_ok());
    }

    #[test]
    fn parses_ssh_config_with_defaults_and_proxy_jump() {
        let sample = r#"
            Host *
                User deploy
                IdentityFile ~/.ssh/id_ed25519

            # Production bastion
            Host prod-app
                HostName 10.0.1.42
                Port 2222
                ProxyJump bastion

            Host staging
                HostName staging.example.com
                User ubuntu
        "#;
        let hosts = parse_ssh_config(sample);
        assert_eq!(hosts.len(), 2);
        assert_eq!(hosts[0].alias, "prod-app");
        assert_eq!(hosts[0].host, "10.0.1.42");
        assert_eq!(hosts[0].port, 2222);
        assert_eq!(hosts[0].user, "deploy");
        assert_eq!(hosts[0].key_path.as_deref(), Some("~/.ssh/id_ed25519"));
        assert_eq!(hosts[0].proxy_jump.as_deref(), Some("bastion"));

        assert_eq!(hosts[1].alias, "staging");
        assert_eq!(hosts[1].user, "ubuntu");
        assert_eq!(hosts[1].port, 22);
    }
}
