# Security Policy

## Security Architecture

DocNook is a local-first desktop application built with Tauri v2:

- **Strict Path Sandboxing**: all file reads, writes, renames, deletes, and asset saves are canonicalized and confined to the registered repository root. Path traversal (`..`) and symlink escapes are rejected.
- **Git Protocol Hardening**: all `git` invocations disable `protocol.ext`, disallow `ext::` / `fd::` URLs, set `GIT_TERMINAL_PROMPT=0`, and validate remote URLs before cloning or syncing.
- **No Tokens in `.git/config`**: GitNook HTTP access tokens (`gnp_...`) are stored locally in the app config (with `0600` file permissions on Unix) and injected ephemerally via HTTP headers / credential askpass during network commands only.
- **Doc-Scoped Staging**: Git commit operations explicitly stage only documentation paths (`docs/` and configured root documentation files), preventing accidental inclusion of unrelated source code or secrets.
- **HTML Sanitization**: rendered Markdown passes through DOMPurify before entering the editor DOM.
- **Safe Integrated Terminal (`nooki-terminal`)**:
  - **Strict Isolation**: no bridge exists between the AI harness, local MCP server, or Markdown renderer and PTY creation or input; only explicit user interaction in the Terminal UI can spawn or write to a shell.
  - **Project-Confined Spawn & Shell Validation**: PTY working directories are resolved and canonicalized strictly from registered `Project` space IDs in `config.json` (never from arbitrary frontend paths), and custom shell paths are validated as absolute executable files without shell-command interpolation.
  - **Secret & Environment Hygiene**: internal `NOOKI_*` / `DOCNOOK_*` / `GITNOOK_*` / `TAURI_*` variables are stripped, and Nooki config tokens (GitNook, GitHub, AI keys) are never injected into PTY environments.
  - **Terminal Hardening & Lifecycle**: OSC 52 silent clipboard sequences are blocked, clickable links require explicit `⌘/Ctrl+click` and are restricted to `http://` / `https://`, multi-line paste confirmation prevents pastejacking, output streams and scrollback buffers are bounded against UI freezes, and process groups are cleanly terminated on tab close, project removal, module disable, or app exit.

## Reporting a Vulnerability

Please report security issues privately by opening a security advisory or contacting the maintainer directly.
