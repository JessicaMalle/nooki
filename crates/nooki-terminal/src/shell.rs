use std::collections::HashSet;
use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TerminalShellOption {
    pub path: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedShell {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub display_name: String,
}

// An interactive child gets only login, OS and locale essentials. Shell startup
// files are still under the user's control and can load their own credentials.
fn is_stripped_env_key(key: &str) -> bool {
    !matches!(
        key.to_ascii_uppercase().as_str(),
        "HOME"
            | "USER"
            | "LOGNAME"
            | "PATH"
            | "SHELL"
            | "TMP"
            | "TEMP"
            | "TMPDIR"
            | "LANG"
            | "LC_ALL"
            | "LC_CTYPE"
            | "LC_MESSAGES"
            | "LC_TIME"
            | "TZ"
            | "USERPROFILE"
            | "LOCALAPPDATA"
            | "APPDATA"
            | "USERNAME"
            | "SYSTEMDRIVE"
            | "SYSTEMROOT"
            | "WINDIR"
            | "PATHEXT"
            | "COMSPEC"
            | "PROGRAMFILES"
            | "PROGRAMFILES(X86)"
            | "PROGRAMDATA"
            | "HOMEDRIVE"
            | "HOMEPATH"
            | "PSMODULEPATH"
    )
}

/// Builds a minimal environment map from the parent process.
/// - Ensures terminal capability variables (`TERM`, `COLORTERM`, `TERM_PROGRAM`) are set.
/// - Preserves UTF-8 locale (`LANG`) on Unix GUI launches where Finder/Dock may omit it.
pub fn build_sanitized_env<I>(parent_env: I) -> Vec<(String, String)>
where
    I: IntoIterator<Item = (String, String)>,
{
    let mut result: Vec<(String, String)> = Vec::new();
    let mut has_lang = false;
    let mut has_lc_all = false;
    let mut has_lc_ctype = false;

    for (k, v) in parent_env {
        if k.is_empty() || is_stripped_env_key(&k) {
            continue;
        }
        // Override terminal descriptors explicitly below.
        if matches!(
            k.as_str(),
            "TERM" | "COLORTERM" | "TERM_PROGRAM" | "TERM_PROGRAM_VERSION"
        ) {
            continue;
        }
        match k.as_str() {
            "LANG" if !v.trim().is_empty() => has_lang = true,
            "LC_ALL" if !v.trim().is_empty() => has_lc_all = true,
            "LC_CTYPE" if !v.trim().is_empty() => has_lc_ctype = true,
            _ => {}
        }
        result.push((k, v));
    }

    result.push(("TERM".to_string(), "xterm-256color".to_string()));
    result.push(("COLORTERM".to_string(), "truecolor".to_string()));
    result.push(("TERM_PROGRAM".to_string(), "Nooki".to_string()));
    result.push((
        "TERM_PROGRAM_VERSION".to_string(),
        env!("CARGO_PKG_VERSION").to_string(),
    ));

    #[cfg(unix)]
    if !has_lang && !has_lc_all && !has_lc_ctype {
        result.push(("LANG".to_string(), "en_US.UTF-8".to_string()));
    }
    #[cfg(not(unix))]
    let _ = (has_lang, has_lc_all, has_lc_ctype);

    result
}

#[cfg(unix)]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    match std::fs::metadata(path) {
        Ok(meta) => meta.is_file() && (meta.permissions().mode() & 0o111 != 0),
        Err(_) => false,
    }
}

#[cfg(not(unix))]
fn is_executable_file(path: &Path) -> bool {
    path.is_file()
}

/// Validates a user-provided shell path: must be absolute, contain no control chars,
/// and point to an existing executable file.
pub fn validate_shell_path(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Le chemin du shell ne peut pas être vide.".to_string());
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(
            "Le chemin du shell contient des caractères de contrôle interdits.".to_string(),
        );
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err("Le chemin du shell doit être un chemin absolu.".to_string());
    }
    if !is_executable_file(&path) {
        return Err(format!(
            "Shell introuvable ou non exécutable : {}",
            path.display()
        ));
    }
    Ok(path)
}

fn shell_display_name(path: &Path) -> String {
    path.file_stem()
        .or_else(|| path.file_name())
        .and_then(|s| s.to_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "shell".to_string())
}

fn default_shell_args(program: &Path) -> Vec<String> {
    #[cfg(unix)]
    {
        let name = shell_display_name(program).to_ascii_lowercase();
        if matches!(name.as_str(), "zsh" | "bash" | "fish" | "ksh") {
            return vec!["-l".to_string()];
        }
        Vec::new()
    }
    #[cfg(windows)]
    {
        let name = shell_display_name(program).to_ascii_lowercase();
        if matches!(name.as_str(), "pwsh" | "powershell") {
            return vec!["-NoLogo".to_string()];
        }
        Vec::new()
    }
}

fn detect_default_shell_path() -> Option<PathBuf> {
    #[cfg(unix)]
    {
        if let Ok(env_shell) = std::env::var("SHELL") {
            if let Ok(valid) = validate_shell_path(&env_shell) {
                return Some(valid);
            }
        }
        for candidate in [
            "/bin/zsh",
            "/bin/bash",
            "/usr/bin/zsh",
            "/usr/bin/bash",
            "/bin/sh",
        ] {
            let p = Path::new(candidate);
            if is_executable_file(p) {
                return Some(p.to_path_buf());
            }
        }
        None
    }
    #[cfg(windows)]
    {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(pf) = std::env::var("ProgramFiles") {
            candidates.push(
                PathBuf::from(&pf)
                    .join("PowerShell")
                    .join("7")
                    .join("pwsh.exe"),
            );
        }
        if let Ok(sys_root) = std::env::var("SystemRoot") {
            candidates.push(
                PathBuf::from(&sys_root)
                    .join("System32")
                    .join("WindowsPowerShell")
                    .join("v1.0")
                    .join("powershell.exe"),
            );
            candidates.push(PathBuf::from(&sys_root).join("System32").join("cmd.exe"));
        }
        if let Ok(comspec) = std::env::var("COMSPEC") {
            candidates.push(PathBuf::from(comspec));
        }
        candidates.into_iter().find(|p| is_executable_file(p))
    }
}

/// Discovers installed system shells for the Settings selector.
pub fn detect_available_shells() -> Vec<TerminalShellOption> {
    let default_path = detect_default_shell_path();
    let mut seen: HashSet<String> = HashSet::new();
    let mut list: Vec<TerminalShellOption> = Vec::new();

    let mut push_candidate = |p: PathBuf| {
        if !is_executable_file(&p) {
            return;
        }
        let s = p.to_string_lossy().to_string();
        if !seen.insert(s.clone()) {
            return;
        }
        let is_default = default_path.as_ref().map(|d| d == &p).unwrap_or(false);
        list.push(TerminalShellOption {
            name: shell_display_name(&p),
            path: s,
            is_default,
        });
    };

    if let Some(def) = default_path.clone() {
        push_candidate(def);
    }

    #[cfg(unix)]
    {
        if let Ok(contents) = std::fs::read_to_string("/etc/shells") {
            for line in contents.lines() {
                let trimmed = line.trim();
                if trimmed.is_empty() || trimmed.starts_with('#') {
                    continue;
                }
                push_candidate(PathBuf::from(trimmed));
            }
        }
        for extra in [
            "/bin/zsh",
            "/bin/bash",
            "/opt/homebrew/bin/zsh",
            "/opt/homebrew/bin/bash",
            "/opt/homebrew/bin/fish",
            "/usr/local/bin/fish",
            "/usr/bin/fish",
            "/bin/sh",
        ] {
            push_candidate(PathBuf::from(extra));
        }
    }

    #[cfg(windows)]
    {
        if let Ok(pf) = std::env::var("ProgramFiles") {
            push_candidate(
                PathBuf::from(&pf)
                    .join("PowerShell")
                    .join("7")
                    .join("pwsh.exe"),
            );
            push_candidate(PathBuf::from(&pf).join("Git").join("bin").join("bash.exe"));
        }
        if let Ok(sys_root) = std::env::var("SystemRoot") {
            push_candidate(
                PathBuf::from(&sys_root)
                    .join("System32")
                    .join("WindowsPowerShell")
                    .join("v1.0")
                    .join("powershell.exe"),
            );
            push_candidate(PathBuf::from(&sys_root).join("System32").join("cmd.exe"));
        }
    }

    list
}

/// Resolves the shell executable and login flags from an optional user preference.
pub fn resolve_shell_command(preferred_shell: Option<&str>) -> Result<ResolvedShell, String> {
    let program = match preferred_shell.map(str::trim).filter(|s| !s.is_empty()) {
        Some(custom) => validate_shell_path(custom)?,
        None => detect_default_shell_path()
            .ok_or_else(|| "Aucun shell système exécutable détecté.".to_string())?,
    };
    let display_name = shell_display_name(&program);
    let args = default_shell_args(&program);
    Ok(ResolvedShell {
        program,
        args,
        display_name,
    })
}

/// Builds a shell-specific, injection-safe command that returns the interactive shell
/// to `target_dir` without expanding variables, globs, or command substitutions.
pub fn build_cd_command(shell_path: &str, target_dir: &str) -> Result<String, String> {
    if target_dir.is_empty() || target_dir.chars().any(|c| c.is_control()) {
        return Err("Chemin racine du projet invalide.".to_string());
    }
    let leaf = shell_path
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or(shell_path)
        .to_ascii_lowercase();
    let shell_name = leaf.strip_suffix(".exe").unwrap_or(&leaf);
    match shell_name {
        "pwsh" | "powershell" => {
            let escaped = target_dir.replace('\'', "''");
            Ok(format!("Set-Location -LiteralPath '{escaped}'\r"))
        }
        "cmd" => {
            if target_dir.contains('"') {
                return Err("Le chemin contient un caractère non supporté par cmd.exe.".to_string());
            }
            Ok(format!("cd /d \"{target_dir}\"\r"))
        }
        "fish" => {
            let escaped = target_dir.replace('\\', "\\\\").replace('\'', "\\'");
            Ok(format!("cd -- '{escaped}'\r"))
        }
        _ => {
            // POSIX single-quote escaping: safe in zsh, bash, sh, ksh against $, `, ", \, spaces, etc.
            let escaped = target_dir.replace('\'', "'\\''");
            Ok(format!("cd -- '{escaped}'\r"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitized_env_strips_internal_nooki_secrets_and_sets_term() {
        let input = vec![
            ("PATH".to_string(), "/usr/bin:/bin".to_string()),
            ("HOME".to_string(), "/Users/tester".to_string()),
            ("NOOKI_CONFIG_DIR".to_string(), "/tmp/secret".to_string()),
            ("GITNOOK_TOKEN".to_string(), "gnp_super_secret".to_string()),
            ("DOCNOOK_API_KEY".to_string(), "sk_secret".to_string()),
            ("TAURI_ENV_DEBUG".to_string(), "1".to_string()),
            ("SSH_AUTH_SOCK".into(), "hidden".into()),
            ("CLOUD_TOKEN".into(), "hidden".into()),
            ("TERM".to_string(), "dumb".to_string()),
        ];

        let out = build_sanitized_env(input);
        assert!(!out.iter().any(|(_, v)| v == "hidden"));
        assert!(out.iter().any(|(k, v)| k == "PATH" && v == "/usr/bin:/bin"));
        assert!(out
            .iter()
            .any(|(k, v)| k == "TERM" && v == "xterm-256color"));
        assert!(out
            .iter()
            .any(|(k, v)| k == "COLORTERM" && v == "truecolor"));
        assert!(out.iter().any(|(k, v)| k == "TERM_PROGRAM" && v == "Nooki"));
        assert!(!out.iter().any(|(k, _)| k == "NOOKI_CONFIG_DIR"));
        assert!(!out.iter().any(|(k, _)| k == "GITNOOK_TOKEN"));
        assert!(!out.iter().any(|(k, _)| k == "DOCNOOK_API_KEY"));
        assert!(!out.iter().any(|(k, _)| k == "TAURI_ENV_DEBUG"));
    }

    #[test]
    fn validate_shell_path_rejects_relative_and_control_chars() {
        assert!(validate_shell_path("").is_err());
        assert!(validate_shell_path("zsh").is_err());
        assert!(validate_shell_path("/bin/zsh\nrm -rf /").is_err());
        assert!(validate_shell_path("/nonexistent/shell/nooki_12345").is_err());
    }

    #[test]
    fn detects_at_least_one_system_shell() {
        let shells = detect_available_shells();
        assert!(!shells.is_empty());
        assert!(shells.iter().any(|s| s.is_default));
    }

    #[test]
    fn build_cd_command_safely_quotes_special_chars_per_shell() {
        let posix = build_cd_command("/bin/zsh", "/Users/dev/it's $HOME `rm`").unwrap();
        assert_eq!(posix, "cd -- '/Users/dev/it'\\''s $HOME `rm`'\r");

        let fish = build_cd_command("/opt/homebrew/bin/fish", "/Users/dev/a'b\\c").unwrap();
        assert_eq!(fish, "cd -- '/Users/dev/a\\'b\\\\c'\r");

        let pwsh = build_cd_command(
            "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
            "C:\\dev\\it's [1]",
        )
        .unwrap();
        assert_eq!(pwsh, "Set-Location -LiteralPath 'C:\\dev\\it''s [1]'\r");

        assert!(build_cd_command("/bin/zsh", "/tmp/bad\nrm -rf /").is_err());
    }
}
