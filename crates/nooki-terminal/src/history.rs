use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::shell::ResolvedShell;

const MAX_HISTORY_READ_BYTES: u64 = 2 * 1024 * 1024;
const DEFAULT_HISTORY_LIMIT: usize = 300;
const MAX_HISTORY_LIMIT: usize = 1000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TerminalHistoryEntry {
    pub command: String,
    pub count: usize,
    pub last_used_at: Option<i64>,
    pub shells: Vec<String>,
}

#[derive(Debug, Clone)]
pub struct PreparedShellHistory {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub extra_env: Vec<(String, String)>,
}

/// Maps a Nooki `space_id` to a strictly single-segment, path-traversal-safe directory name.
pub fn safe_space_dir_name(space_id: &str) -> Result<String, String> {
    let trimmed = space_id.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err("Identifiant de projet invalide pour l'historique terminal.".to_string());
    }
    let simple = trimmed.len() <= 96
        && !trimmed.starts_with('.')
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if simple {
        return Ok(trimmed.to_string());
    }
    let mut hex = String::with_capacity(trimmed.len().min(48) * 2 + 6);
    hex.push_str("space_");
    for b in trimmed.as_bytes().iter().take(48) {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    Ok(hex)
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir)
        .map_err(|e| format!("Impossible de créer le dossier d'historique terminal : {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn touch_private_file(path: &Path) -> Result<(), String> {
    let _file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(|e| format!("Impossible d'initialiser le fichier d'historique : {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn write_private_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        ensure_private_dir(parent)?;
    }
    let tmp = path.with_extension("nooki-tmp");
    {
        let mut f = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&tmp)
            .map_err(|e| format!("Impossible d'écrire le fichier d'historique : {e}"))?;
        f.write_all(bytes)
            .map_err(|e| format!("Échec d'écriture de l'historique : {e}"))?;
        let _ = f.sync_data();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| format!("Impossible de finaliser l'historique : {e}"))?;
    Ok(())
}

fn truncate_existing_file(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Ok(());
    }
    let _ = OpenOptions::new()
        .write(true)
        .truncate(true)
        .open(path)
        .map_err(|e| format!("Impossible de vider le fichier d'historique : {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

fn fish_session_name(safe_dir: &str) -> String {
    let clean: String = safe_dir
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect();
    format!("nooki_{clean}")
}

fn fish_history_path(safe_dir: &str) -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from)?;
    let xdg = std::env::var_os("XDG_DATA_HOME")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".local").join("share"));
    let session = fish_session_name(safe_dir);
    Some(xdg.join("fish").join(format!("{session}_history")))
}

const ZSH_ENV_SHIM: &str = r#"if [[ -n "$NOOKI_ORIG_ZDOTDIR" ]]; then
  export ZDOTDIR="$NOOKI_ORIG_ZDOTDIR"
else
  unset ZDOTDIR
fi
[[ -f "${ZDOTDIR:-$HOME}/.zshenv" ]] && source "${ZDOTDIR:-$HOME}/.zshenv"
export ZDOTDIR="$NOOKI_ZDOTDIR"
"#;

const ZSH_PROFILE_SHIM: &str = r#"() {
  local user_zdot="${NOOKI_ORIG_ZDOTDIR:-$HOME}"
  ZDOTDIR="$user_zdot"
  [[ -f "$user_zdot/.zprofile" ]] && source "$user_zdot/.zprofile"
}
export ZDOTDIR="$NOOKI_ZDOTDIR"
"#;

const ZSH_RC_SHIM: &str = r#"() {
  local user_zdot="${NOOKI_ORIG_ZDOTDIR:-$HOME}"
  ZDOTDIR="$user_zdot"
  [[ -f "$user_zdot/.zshrc" ]] && source "$user_zdot/.zshrc"
}
if [[ -n "$NOOKI_ORIG_ZDOTDIR" ]]; then
  export ZDOTDIR="$NOOKI_ORIG_ZDOTDIR"
else
  unset ZDOTDIR
fi
export HISTFILE="$NOOKI_HISTFILE"
(( ${HISTSIZE:-0} < 10000 )) && HISTSIZE=10000
(( ${SAVEHIST:-0} < 10000 )) && SAVEHIST=10000
setopt APPEND_HISTORY INC_APPEND_HISTORY EXTENDED_HISTORY HIST_IGNORE_DUPS HIST_IGNORE_SPACE
unset NOOKI_ZDOTDIR NOOKI_ORIG_ZDOTDIR NOOKI_HISTFILE
"#;

const BASH_RC_SHIM: &str = r#"[ -r /etc/profile ] && . /etc/profile
if [ -f "$HOME/.bash_profile" ]; then
  . "$HOME/.bash_profile"
elif [ -f "$HOME/.bash_login" ]; then
  . "$HOME/.bash_login"
elif [ -f "$HOME/.profile" ]; then
  . "$HOME/.profile"
elif [ -f "$HOME/.bashrc" ]; then
  . "$HOME/.bashrc"
fi
export HISTFILE="$NOOKI_HISTFILE"
export HISTSIZE=10000
export HISTFILESIZE=20000
export HISTCONTROL="${HISTCONTROL:-ignoreboth}"
shopt -s histappend 2>/dev/null || true
case "$(declare -p PROMPT_COMMAND 2>/dev/null)" in
  "declare -a"*) PROMPT_COMMAND=("history -a" "${PROMPT_COMMAND[@]}") ;;
  *)
    case ";${PROMPT_COMMAND:-};" in
      *"history -a"*) ;;
      *) PROMPT_COMMAND="history -a${PROMPT_COMMAND:+; $PROMPT_COMMAND}" ;;
    esac
    ;;
esac
unset NOOKI_HISTFILE
"#;

/// Prepares shell launch arguments and environment variables so interactive history (`↑`, `Ctrl+R`)
/// is isolated per project inside `history_root/<safe_space_dir>/`, while preserving the user's
/// full login and interactive shell configuration (`.zshrc`, `.bash_profile`, `.bashrc`, etc.).
pub fn prepare_shell_for_project_history(
    resolved: &ResolvedShell,
    history_root: &Path,
    space_id: &str,
    parent_zdotdir: Option<&str>,
) -> Result<PreparedShellHistory, String> {
    let safe_dir = safe_space_dir_name(space_id)?;
    let proj_dir = history_root.join(&safe_dir);
    ensure_private_dir(&proj_dir)?;

    let shell_lower = resolved.display_name.to_ascii_lowercase();
    let shell_name = shell_lower.strip_suffix(".exe").unwrap_or(&shell_lower);

    match shell_name {
        "zsh" => {
            let zdot = proj_dir.join("zdotdir");
            ensure_private_dir(&zdot)?;
            write_private_file(&zdot.join(".zshenv"), ZSH_ENV_SHIM.as_bytes())?;
            write_private_file(&zdot.join(".zprofile"), ZSH_PROFILE_SHIM.as_bytes())?;
            write_private_file(&zdot.join(".zshrc"), ZSH_RC_SHIM.as_bytes())?;

            let hist_file = proj_dir.join("zsh_history");
            touch_private_file(&hist_file)?;

            let zdot_str = zdot.to_string_lossy().to_string();
            let mut extra_env = vec![
                ("ZDOTDIR".to_string(), zdot_str.clone()),
                ("NOOKI_ZDOTDIR".to_string(), zdot_str),
                (
                    "NOOKI_HISTFILE".to_string(),
                    hist_file.to_string_lossy().to_string(),
                ),
            ];
            if let Some(orig) = parent_zdotdir.map(str::trim).filter(|s| !s.is_empty()) {
                extra_env.push(("NOOKI_ORIG_ZDOTDIR".to_string(), orig.to_string()));
            }
            Ok(PreparedShellHistory {
                program: resolved.program.clone(),
                args: resolved.args.clone(),
                extra_env,
            })
        }
        "bash" => {
            let rc_path = proj_dir.join("bashrc");
            write_private_file(&rc_path, BASH_RC_SHIM.as_bytes())?;
            let hist_file = proj_dir.join("bash_history");
            touch_private_file(&hist_file)?;

            Ok(PreparedShellHistory {
                program: resolved.program.clone(),
                args: vec![
                    "--rcfile".to_string(),
                    rc_path.to_string_lossy().to_string(),
                    "-i".to_string(),
                ],
                extra_env: vec![(
                    "NOOKI_HISTFILE".to_string(),
                    hist_file.to_string_lossy().to_string(),
                )],
            })
        }
        "fish" => {
            let session = fish_session_name(&safe_dir);
            let mut args = resolved.args.clone();
            args.push("-C".to_string());
            args.push(format!("set -gx fish_history {session}"));
            Ok(PreparedShellHistory {
                program: resolved.program.clone(),
                args,
                extra_env: vec![("fish_history".to_string(), session)],
            })
        }
        "pwsh" | "powershell" => {
            let hist_file = proj_dir.join("pwsh_history.txt");
            touch_private_file(&hist_file)?;
            let escaped = hist_file.to_string_lossy().replace('\'', "''");
            Ok(PreparedShellHistory {
                program: resolved.program.clone(),
                args: vec![
                    "-NoLogo".to_string(),
                    "-NoExit".to_string(),
                    "-Command".to_string(),
                    format!(
                        "try {{ Set-PSReadLineOption -HistorySavePath '{escaped}' }} catch {{}}"
                    ),
                ],
                extra_env: Vec::new(),
            })
        }
        _ => {
            let hist_file = proj_dir.join("sh_history");
            touch_private_file(&hist_file)?;
            Ok(PreparedShellHistory {
                program: resolved.program.clone(),
                args: resolved.args.clone(),
                extra_env: vec![
                    (
                        "HISTFILE".to_string(),
                        hist_file.to_string_lossy().to_string(),
                    ),
                    ("HISTSIZE".to_string(), "10000".to_string()),
                ],
            })
        }
    }
}

/// Decodes Zsh's `Meta` (`0x83`) byte escaping back into raw UTF-8 bytes.
pub fn unmetafy_zsh_bytes(raw: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(raw.len());
    let mut i = 0;
    while i < raw.len() {
        if raw[i] == 0x83 && i + 1 < raw.len() {
            out.push(raw[i + 1] ^ 0x20);
            i += 2;
        } else {
            out.push(raw[i]);
            i += 1;
        }
    }
    out
}

fn read_tail_bytes(path: &Path) -> Option<Vec<u8>> {
    let mut f = fs::File::open(path).ok()?;
    let len = f.metadata().ok()?.len();
    if len == 0 {
        return Some(Vec::new());
    }
    if len > MAX_HISTORY_READ_BYTES {
        let _ = f.seek(SeekFrom::End(-(MAX_HISTORY_READ_BYTES as i64)));
        let mut buf = Vec::with_capacity(MAX_HISTORY_READ_BYTES as usize);
        f.read_to_end(&mut buf).ok()?;
        // Align to next newline so we don't parse a truncated line prefix
        if let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            return Some(buf[pos + 1..].to_vec());
        }
        return Some(buf);
    }
    let mut buf = Vec::with_capacity(len as usize);
    f.read_to_end(&mut buf).ok()?;
    Some(buf)
}

struct ParsedRecord<'a> {
    command: String,
    timestamp: Option<i64>,
    raw_slice: &'a [u8],
}

fn split_zsh_records(raw: &[u8]) -> Vec<ParsedRecord<'_>> {
    let mut records = Vec::new();
    let mut start = 0usize;
    let mut cursor = 0usize;

    while cursor < raw.len() {
        let line_end = raw[cursor..]
            .iter()
            .position(|&b| b == b'\n')
            .map(|p| cursor + p)
            .unwrap_or(raw.len());
        let line = &raw[cursor..line_end];
        let trimmed_cr = line.strip_suffix(b"\r").unwrap_or(line);

        // Count trailing backslashes; odd count means Zsh multiline continuation
        let trailing_bs = trimmed_cr.iter().rev().take_while(|&&b| b == b'\\').count();
        let next_cursor = (line_end + 1).min(raw.len());

        if trailing_bs % 2 == 1 && line_end < raw.len() {
            cursor = next_cursor;
            continue;
        }

        let slice = &raw[start..next_cursor];
        let logical = &raw[start..line_end];
        let decoded = unmetafy_zsh_bytes(logical);
        let text = String::from_utf8_lossy(&decoded);
        let normalized = text.replace("\\\r\n", "\n").replace("\\\n", "\n");
        let (ts, cmd_str) = parse_zsh_extended_prefix(&normalized);
        let cleaned = cmd_str.trim();
        if !cleaned.is_empty() {
            records.push(ParsedRecord {
                command: cleaned.to_string(),
                timestamp: ts,
                raw_slice: slice,
            });
        }
        start = next_cursor;
        cursor = next_cursor;
    }
    records
}

fn parse_zsh_extended_prefix(line: &str) -> (Option<i64>, &str) {
    // Format: `: 1700000000:0;command...`
    if let Some(rest) = line.strip_prefix(": ") {
        if let Some(semi_idx) = rest.find(';') {
            let meta = &rest[..semi_idx];
            if let Some((ts_part, _dur)) = meta.split_once(':') {
                if let Ok(ts) = ts_part.trim().parse::<i64>() {
                    return (Some(ts), &rest[semi_idx + 1..]);
                }
            }
        }
    }
    (None, line)
}

fn split_line_records(raw: &[u8]) -> Vec<ParsedRecord<'_>> {
    let mut records = Vec::new();
    let mut cursor = 0usize;
    let mut pending_ts: Option<(i64, usize)> = None;

    while cursor < raw.len() {
        let line_end = raw[cursor..]
            .iter()
            .position(|&b| b == b'\n')
            .map(|p| cursor + p)
            .unwrap_or(raw.len());
        let next_cursor = (line_end + 1).min(raw.len());
        let line_bytes = &raw[cursor..line_end];
        let text = String::from_utf8_lossy(line_bytes);
        let trimmed = text.trim();

        // Bash timestamp comment line: `#1700000000`
        if let Some(num_str) = trimmed.strip_prefix('#') {
            if !num_str.is_empty() && num_str.bytes().all(|b| b.is_ascii_digit()) {
                if let Ok(ts) = num_str.parse::<i64>() {
                    pending_ts = Some((ts, cursor));
                    cursor = next_cursor;
                    continue;
                }
            }
        }

        if !trimmed.is_empty() {
            let (ts, slice_start) = match pending_ts.take() {
                Some((t, st)) => (Some(t), st),
                None => (None, cursor),
            };
            records.push(ParsedRecord {
                command: trimmed.to_string(),
                timestamp: ts,
                raw_slice: &raw[slice_start..next_cursor],
            });
        } else {
            pending_ts = None;
        }
        cursor = next_cursor;
    }
    records
}

fn unescape_fish_cmd(escaped: &str) -> String {
    let mut out = String::with_capacity(escaped.len());
    let mut chars = escaped.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') => out.push('\n'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn split_fish_records<'a>(raw: &'a [u8]) -> Vec<ParsedRecord<'a>> {
    let mut records: Vec<ParsedRecord<'a>> = Vec::new();
    let mut cursor = 0usize;
    let mut current_start: Option<usize> = None;
    let mut current_cmd: Option<String> = None;
    let mut current_ts: Option<i64> = None;

    let flush = |records: &mut Vec<ParsedRecord<'a>>,
                 start: Option<usize>,
                 end: usize,
                 cmd: Option<String>,
                 ts: Option<i64>| {
        if let (Some(st), Some(c)) = (start, cmd) {
            let cleaned = c.trim();
            if !cleaned.is_empty() {
                records.push(ParsedRecord {
                    command: cleaned.to_string(),
                    timestamp: ts,
                    raw_slice: &raw[st..end],
                });
            }
        }
    };

    while cursor < raw.len() {
        let line_end = raw[cursor..]
            .iter()
            .position(|&b| b == b'\n')
            .map(|p| cursor + p)
            .unwrap_or(raw.len());
        let next_cursor = (line_end + 1).min(raw.len());
        let line = String::from_utf8_lossy(&raw[cursor..line_end]);
        let trimmed_end = line.trim_end_matches('\r');

        if let Some(cmd_raw) = trimmed_end.strip_prefix("- cmd: ") {
            flush(
                &mut records,
                current_start.take(),
                cursor,
                current_cmd.take(),
                current_ts.take(),
            );
            current_start = Some(cursor);
            current_cmd = Some(unescape_fish_cmd(cmd_raw));
            current_ts = None;
        } else if let Some(when_raw) = trimmed_end.strip_prefix("  when: ") {
            if let Ok(ts) = when_raw.trim().parse::<i64>() {
                current_ts = Some(ts);
            }
        }
        cursor = next_cursor;
    }

    flush(
        &mut records,
        current_start,
        raw.len(),
        current_cmd,
        current_ts,
    );
    records
}

#[derive(Clone, Copy)]
enum HistoryFormat {
    Zsh,
    Line,
    Fish,
}

fn project_history_sources(
    history_root: &Path,
    space_id: &str,
) -> Result<Vec<(PathBuf, &'static str, HistoryFormat)>, String> {
    let safe_dir = safe_space_dir_name(space_id)?;
    let proj_dir = history_root.join(&safe_dir);
    let mut sources = vec![
        (proj_dir.join("zsh_history"), "zsh", HistoryFormat::Zsh),
        (proj_dir.join("bash_history"), "bash", HistoryFormat::Line),
        (
            proj_dir.join("pwsh_history.txt"),
            "pwsh",
            HistoryFormat::Line,
        ),
        (proj_dir.join("sh_history"), "sh", HistoryFormat::Line),
    ];
    if let Some(fish_path) = fish_history_path(&safe_dir) {
        sources.push((fish_path, "fish", HistoryFormat::Fish));
    }
    Ok(sources)
}

/// Lists deduplicated commands executed in a specific project, ordered from most recent to oldest.
pub fn list_project_history(
    history_root: &Path,
    space_id: &str,
    limit: Option<usize>,
) -> Result<Vec<TerminalHistoryEntry>, String> {
    let cap = limit
        .unwrap_or(DEFAULT_HISTORY_LIMIT)
        .clamp(1, MAX_HISTORY_LIMIT);
    let sources = project_history_sources(history_root, space_id)?;

    struct Acc {
        command: String,
        count: usize,
        last_used_at: Option<i64>,
        last_seq: u64,
        shells: Vec<String>,
    }

    let mut map: HashMap<String, Acc> = HashMap::new();
    let mut seq: u64 = 0;

    for (path, shell_label, fmt) in sources {
        let Some(raw) = read_tail_bytes(&path) else {
            continue;
        };
        if raw.is_empty() {
            continue;
        }
        let parsed = match fmt {
            HistoryFormat::Zsh => split_zsh_records(&raw),
            HistoryFormat::Line => split_line_records(&raw),
            HistoryFormat::Fish => split_fish_records(&raw),
        };

        for rec in parsed {
            seq += 1;
            let entry = map.entry(rec.command.clone()).or_insert_with(|| Acc {
                command: rec.command,
                count: 0,
                last_used_at: None,
                last_seq: 0,
                shells: Vec::new(),
            });
            entry.count += 1;
            entry.last_seq = seq;
            if let Some(ts) = rec.timestamp {
                entry.last_used_at = Some(entry.last_used_at.map_or(ts, |prev| prev.max(ts)));
            }
            if !entry.shells.iter().any(|s| s == shell_label) {
                entry.shells.push(shell_label.to_string());
            }
        }
    }

    let mut list: Vec<Acc> = map.into_values().collect();
    list.sort_by(|a, b| {
        (b.last_used_at.unwrap_or(0), b.last_seq).cmp(&(a.last_used_at.unwrap_or(0), a.last_seq))
    });

    list.truncate(cap);
    Ok(list
        .into_iter()
        .map(|a| TerminalHistoryEntry {
            command: a.command,
            count: a.count,
            last_used_at: a.last_used_at,
            shells: a.shells,
        })
        .collect())
}

/// Deletes all occurrences of a specific command from this project's shell history files.
pub fn delete_project_history_entry(
    history_root: &Path,
    space_id: &str,
    target_command: &str,
) -> Result<(), String> {
    let needle = target_command.trim();
    if needle.is_empty() {
        return Ok(());
    }
    for (path, _shell, fmt) in project_history_sources(history_root, space_id)? {
        if !path.is_file() {
            continue;
        }
        let raw = fs::read(&path)
            .map_err(|e| format!("Impossible de lire le fichier d'historique : {e}"))?;
        if raw.is_empty() {
            continue;
        }
        let parsed = match fmt {
            HistoryFormat::Zsh => split_zsh_records(&raw),
            HistoryFormat::Line => split_line_records(&raw),
            HistoryFormat::Fish => split_fish_records(&raw),
        };
        let mut kept = Vec::with_capacity(raw.len());
        let mut removed_any = false;
        for rec in parsed {
            if rec.command == needle {
                removed_any = true;
            } else {
                kept.extend_from_slice(rec.raw_slice);
            }
        }
        if removed_any {
            write_private_file(&path, &kept)?;
        }
    }
    Ok(())
}

/// Clears all shell history files recorded for a specific project.
pub fn clear_project_history(history_root: &Path, space_id: &str) -> Result<(), String> {
    for (path, _shell, _fmt) in project_history_sources(history_root, space_id)? {
        truncate_existing_file(&path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn safe_space_dir_blocks_traversal_and_keeps_clean_ids() {
        assert_eq!(safe_space_dir_name("proj-123_abc").unwrap(), "proj-123_abc");
        let escaped = safe_space_dir_name("../../etc/passwd").unwrap();
        assert!(!escaped.contains('.'));
        assert!(!escaped.contains('/'));
        assert!(safe_space_dir_name("   ").is_err());
        assert!(safe_space_dir_name("bad\nname").is_err());
    }

    #[test]
    fn unmetafies_zsh_utf8_and_parses_extended_multiline_entries() {
        let tmp = TempDir::new().unwrap();
        let proj = tmp.path().join("space-a");
        fs::create_dir_all(&proj).unwrap();

        // In UTF-8, 'à' is [0xC3, 0xA0]. Zsh metafies 0xA0 as [0x83, 0x80].
        let mut raw_zsh: Vec<u8> = Vec::new();
        raw_zsh.extend_from_slice(b": 1700000100:0;cargo test --workspace\n");
        raw_zsh.extend_from_slice(b": 1700000200:0;echo '\xc3\x83\x80 c\xc3\xb4t\xc3\xa9'\n");
        raw_zsh.extend_from_slice(b": 1700000300:0;docker build \\\n  -t nooki:dev .\n");
        raw_zsh.extend_from_slice(b": 1700000400:0;cargo test --workspace\n");
        fs::write(proj.join("zsh_history"), &raw_zsh).unwrap();

        fs::write(
            proj.join("bash_history"),
            b"#1700000350\nnpm run lint\nnpm run build\n",
        )
        .unwrap();

        let entries = list_project_history(tmp.path(), "space-a", None).unwrap();
        assert_eq!(entries.len(), 5);
        assert_eq!(entries[0].command, "cargo test --workspace");
        assert_eq!(entries[0].count, 2);
        assert_eq!(entries[0].last_used_at, Some(1700000400));
        assert!(entries.iter().any(|e| e.command == "echo 'à côté'"));
        assert!(entries
            .iter()
            .any(|e| e.command == "docker build \n  -t nooki:dev ."));
        assert!(entries.iter().any(|e| e.command == "npm run lint"));

        // Project B has a completely separate empty history
        let other = list_project_history(tmp.path(), "space-b", None).unwrap();
        assert!(other.is_empty());

        // Delete a single entry while keeping metafied UTF-8 entries intact
        delete_project_history_entry(tmp.path(), "space-a", "cargo test --workspace").unwrap();
        let after_del = list_project_history(tmp.path(), "space-a", None).unwrap();
        assert_eq!(after_del.len(), 4);
        assert!(!after_del
            .iter()
            .any(|e| e.command == "cargo test --workspace"));
        assert!(after_del.iter().any(|e| e.command == "echo 'à côté'"));

        // Clear all entries for space-a
        clear_project_history(tmp.path(), "space-a").unwrap();
        assert!(list_project_history(tmp.path(), "space-a", None)
            .unwrap()
            .is_empty());
    }
}
