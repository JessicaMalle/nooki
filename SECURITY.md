# Security Policy

## Security Architecture

DocNook is a local-first desktop application built with Tauri v2:

- **Strict Path Sandboxing**: all file reads, writes, renames, deletes, and asset saves are canonicalized and confined to the registered repository root. Path traversal (`..`) and symlink escapes are rejected.
- **Git Protocol Hardening**: all `git` invocations disable `protocol.ext`, disallow `ext::` / `fd::` URLs, set `GIT_TERMINAL_PROMPT=0`, and validate remote URLs before cloning or syncing.
- **No Tokens in `.git/config`**: GitNook HTTP access tokens (`gnp_...`) are stored locally in the app config (with `0600` file permissions on Unix) and injected ephemerally via HTTP headers / credential askpass during network commands only.
- **Doc-Scoped Staging**: Git commit operations explicitly stage only documentation paths (`docs/` and configured root documentation files), preventing accidental inclusion of unrelated source code or secrets.
- **HTML Sanitization**: rendered Markdown passes through DOMPurify before entering the editor DOM.

## Reporting a Vulnerability

Please report security issues privately by opening a security advisory or contacting the maintainer directly.
