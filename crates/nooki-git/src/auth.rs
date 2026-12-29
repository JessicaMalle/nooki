use base64::Engine;
use nooki_core::models::{GitHubConfig, GitNookConfig};

pub fn enriched_path() -> String {
    let base = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").unwrap_or_default();
    let mut parts = vec![
        format!("{home}/.local/bin"),
        "/opt/homebrew/bin".to_string(),
        "/usr/local/bin".to_string(),
        "/usr/bin".to_string(),
        "/bin".to_string(),
    ];
    if !base.is_empty() {
        parts.push(base);
    }
    parts.join(":")
}

pub fn redact_secrets(input: &str) -> String {
    let mut out = input.to_string();

    let mut auth_idx = 0;
    while let Some(rel) = out[auth_idx..].find("Authorization: Basic ") {
        let start = auth_idx + rel + "Authorization: Basic ".len();
        let end = out[start..]
            .find(|c: char| c.is_whitespace() || c == '\'' || c == '"')
            .map(|r| start + r)
            .unwrap_or(out.len());
        out.replace_range(start..end, "[REDACTED]");
        auth_idx = start + "[REDACTED]".len();
    }

    for prefix in ["gnp_", "ghp_", "gho_", "ghu_", "ghs_", "github_pat_"] {
        let mut idx = 0;
        while let Some(rel) = out[idx..].find(prefix) {
            let start = idx + rel;
            let end = out[start..]
                .find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
                .map(|r| start + r)
                .unwrap_or(out.len());
            if end > start + prefix.len() {
                let replacement = format!("{prefix}[REDACTED]");
                out.replace_range(start..end, &replacement);
                idx = start + replacement.len();
            } else {
                idx = start + prefix.len();
            }
        }
    }

    out
}

pub fn parse_http_origin(url: &str) -> Option<(String, String)> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    let (scheme, rest) = if let Some(r) = lower.strip_prefix("https://") {
        ("https".to_string(), r)
    } else {
        let r = lower.strip_prefix("http://")?;
        ("http".to_string(), r)
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return None;
    }
    Some((scheme, authority.to_string()))
}

/// Injects an in-memory HTTP Basic Auth header strictly for exact-matching GitNook origins.
pub fn git_auth_args_for_url(remote_url: &str, server: &GitNookConfig) -> Vec<String> {
    let tok = server.token.trim();
    if tok.is_empty() {
        return Vec::new();
    }
    let Some(server_origin) = parse_http_origin(&server.url) else {
        return Vec::new();
    };
    let Some(remote_origin) = parse_http_origin(remote_url) else {
        return Vec::new();
    };
    if remote_origin.0 != "https" || remote_origin != server_origin {
        return Vec::new();
    }
    let user = if server.username.trim().is_empty() {
        "gitnook"
    } else {
        server.username.trim()
    };
    let cred = base64::engine::general_purpose::STANDARD.encode(format!("{user}:{tok}"));
    vec![
        "-c".to_string(),
        format!(
            "http.https://{}/.extraHeader=Authorization: Basic {cred}",
            remote_origin.1
        ),
    ]
}

/// Injects scoped in-memory HTTP Basic Auth for GitNook or a configured GitHub token.
pub fn git_auth_args_for_remote(
    remote_url: &str,
    server: &GitNookConfig,
    github: &GitHubConfig,
) -> Vec<String> {
    let gn_args = git_auth_args_for_url(remote_url, server);
    if !gn_args.is_empty() {
        return gn_args;
    }
    let gh_tok = github.token.trim();
    if gh_tok.is_empty() {
        return Vec::new();
    }
    let Some(remote_origin) = parse_http_origin(remote_url) else {
        return Vec::new();
    };
    if remote_origin != ("https".to_string(), "github.com".to_string()) {
        return Vec::new();
    }
    let cred = base64::engine::general_purpose::STANDARD.encode(format!("x-access-token:{gh_tok}"));
    vec![
        "-c".to_string(),
        format!(
            "http.https://{}/.extraHeader=Authorization: Basic {cred}",
            remote_origin.1
        ),
    ]
}

pub fn validate_remote_name(name: &str) -> Result<String, String> {
    let clean = name.trim();
    if clean.is_empty()
        || clean.starts_with('-')
        || clean.contains("..")
        || clean.contains('/')
        || clean.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Nom de remote invalide".to_string());
    }
    Ok(clean.to_string())
}

pub fn validate_remote_url(url: &str) -> Result<String, String> {
    let clean = url.trim();
    if clean.is_empty()
        || clean.starts_with('-')
        || clean.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("URL du remote invalide".to_string());
    }
    let lower = clean.to_ascii_lowercase();
    if lower.starts_with("ext::") || lower.starts_with("file://") {
        return Err("Protocole de remote interdit".to_string());
    }
    let is_valid_scheme = lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("ssh://");
    let is_scp = clean.contains('@') && clean.contains(':') && !clean.contains("://");
    if !is_valid_scheme && !is_scp {
        return Err(
            "Format d'URL de remote non autorisé (utilisez https://, ssh:// ou git@...)"
                .to_string(),
        );
    }
    Ok(clean.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn injects_auth_only_for_exact_matching_gitnook_origin() {
        let server = GitNookConfig {
            url: "https://gitnook.kijewoku.com/".to_string(),
            username: "jessica".to_string(),
            token: "gnp_secret123".to_string(),
            ssh_host: "gitnook.kijewoku.com".to_string(),
            ssh_port: 2222,
        };
        assert_eq!(
            git_auth_args_for_url("https://gitnook.kijewoku.com/jessica/demo.git", &server).len(),
            2
        );
        assert!(
            git_auth_args_for_url("https://gitnook.kijewoku.com.evil.org/a/b.git", &server)
                .is_empty()
        );
        assert!(
            git_auth_args_for_url("https://gitnook.kijewoku.com@evil.org/a/b.git", &server)
                .is_empty()
        );
        assert!(git_auth_args_for_url("https://github.com/a/b.git", &server).is_empty());
        let insecure = GitNookConfig {
            url: "http://example.org".into(),
            ..server
        };
        assert!(git_auth_args_for_url("http://example.org/repo", &insecure).is_empty());
    }

    #[test]
    fn redacts_tokens_and_rejects_unsafe_remotes() {
        let leaked = "Authorization: Basic dXNlcjpnbnBfc2VjcmV0 with gnp_abc123 and ghp_xyz999";
        let clean = redact_secrets(leaked);
        assert!(!clean.contains("dXNlcjpnbnBfc2VjcmV0"));
        assert!(!clean.contains("gnp_abc123"));
        assert!(!clean.contains("ghp_xyz999"));
        assert!(validate_remote_url("ext::sh -c id").is_err());
        assert!(validate_remote_url("file:///etc/passwd").is_err());
        assert!(validate_remote_name("--upload-pack=sh").is_err());
    }
}
