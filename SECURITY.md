# Security Policy

## Security Architecture

DocNook is a local-first desktop application built with Tauri v2:

- **Strict Path Sandboxing**: all file reads, writes, renames, deletes, and asset saves are canonicalized and confined to the registered repository root. Path traversal (`..`) and symlink escapes are rejected.
- **Git Protocol Hardening**: all `git` invocations disable `protocol.ext`, disallow `ext::` / `fd::` URLs, set `GIT_TERMINAL_PROMPT=0`, and validate remote URLs before cloning or syncing.
- **Desktop credentials** use the OS credential store. Nooki serializes empty token fields and presence flags. Configuration change events carry no settings. GitNook credentials require HTTPS and are bound to an origin. Cloud API keys are bound to the selected provider. Local OpenAI-compatible endpoints receive no API key and must use HTTPS outside loopback.
- **Git authentication** uses URL-scoped, per-process environment settings with redirects disabled for authenticated operations. Git and its child processes can read those settings. Review repository hooks, helpers, and local Git configuration before using credentials in a repository.
- **Doc-Scoped Staging**: Git commit operations explicitly stage only documentation paths (`docs/` and configured root documentation files), preventing accidental inclusion of unrelated source code or secrets.
- **HTML Sanitization**: rendered Markdown passes through DOMPurify before entering the editor DOM.
- **Safe Integrated Terminal (`nooki-terminal`)**:
  - Only the main window and project windows can invoke terminal commands. The backend checks the project against the invoking window for each session operation. Terminal output travels over window-specific IPC channels. Only the main window receives SSH prompts and streams or can issue SSH commands.
  - **Project-Confined Spawn & Shell Validation**: PTY working directories are resolved and canonicalized strictly from registered `Project` space IDs in `config.json` (never from arbitrary frontend paths), and custom shell paths are validated as absolute executable files without shell-command interpolation.
  - PTYs start with a small allowlist of OS, login, and locale variables. The shell still runs as the current OS user. Startup scripts can load credentials, and programs can read the user's files. Use a separate account or a VM for untrusted code. Opening the project root starts a new terminal tab. Remote directory shortcuts only insert a suggestion and never press Enter.
  - **Terminal Hardening & Lifecycle**: OSC 52 silent clipboard sequences are blocked, clickable plain-text and OSC 8 hyperlinks require explicit `⌘/Ctrl+click` and are restricted to `http://` / `https://` (never falling back to `window.open`), multi-line paste confirmation prevents pastejacking, output streams and scrollback buffers are bounded against UI freezes, and process groups are cleanly terminated on tab close, project removal, module disable, or app exit.
- **Hardened SSH/SFTP Client & Remote DevOps (`nooki-ssh`)**:
  - Host keys are checked against user and system known_hosts files. Unreadable, malformed or unsupported policies, revoked keys and same-algorithm mismatches block the connection. Verify new fingerprints independently, including those for jump hosts. Use OpenSSH for certificate-authority policies.
  - SSH passwords and passphrases are scoped to a profile and connection identity. Changing a destination requires disconnecting and removing links first, or creating another profile. A new identity cannot reuse saved credentials or transfers from the previous identity.
  - Remote operations use validated arguments. Treat server output, repositories and snippets as untrusted. Check the target account, host, port and path before authorizing a destructive operation.
  - SFTP edits and uploads use private, exclusive staging files. Replacements require matching ownership and permissions and POSIX rename support. Quick Look compares the original bytes and modification time. SFTP v3 cannot guarantee compare-and-swap against a concurrent writer or preserve extended ACLs and xattrs. A lost connection can leave a staging file or an uncertain final status. Check the destination before retrying.
  - Downloads start with a fresh private file for every attempt. Unix publication uses a directory handle and a non-replacing hard link. Windows requires persistent ACL support. Existing destinations are never intentionally replaced. Each selected download tree is limited to 16 GiB. Keep confidential files in an account-private destination.
  - SSH forwards bind to IPv4 loopback, with up to 16 tunnels and 32 connections per tunnel. Other local processes can reach a forwarded port. Always authenticate the forwarded service. Minimizing the window keeps connections open.
  - Remote Markdown is rendered without raw HTML, active links, images or diagram execution. Removing a project revokes its asset tree for the rest of the process. Restart Nooki after re-adding that folder to restore asset access.
- **Agent access** is checked when dispatching native tools and ACP filesystem requests. Reads check canonical targets, protected names and a 1 MiB per-file limit. External CLI tools retain their own OS permissions.
- **Releases** use commit-pinned actions. The publication gate requires the expected tag, repository, three platform entries, matching signed versions and valid updater signatures for the downloaded assets. The updater signing secret is still available to the signed build step. Restrict changes to release workflows, build scripts, tags and signing secrets to trusted maintainers. The gate covers updater artifacts only.

## Upgrading from 0.7.1

On first launch the desktop app moves GitNook, GitHub and cloud AI credentials from the active configuration into the OS credential store. It checks each write before rewriting the configuration. Unlock the credential store if migration fails. Recognized versioned JSON backups are scrubbed separately. Backup credentials and credentials with unsupported destinations are stored separately and never used for authentication. Older files belonging to other applications, external backups and OS snapshots are outside this migration. Rotate previously exposed secrets.

Legacy SSH credentials stored by profile ID alone are ignored. Re-enter them for the verified destination. Use the OS credential manager to review obsolete entries under app.nooki.ssh. Retried transfers restart from byte zero. Review old partial downloads separately.

## Regression checks

Run `npm run typecheck`, `npm run lint`, `npm test`, `cargo test --workspace --locked`, `cargo test --locked -p nooki-core --example verify_release`, `npm audit` and `cargo audit`. Use disposable credentials for native integration checks. On each supported OS verify first-launch keyring migration, two simultaneous project windows, close and minimize behavior, and refusal of an invalid updater artifact before shipping.

## Reporting a Vulnerability

Please report security issues privately by opening a security advisory or contacting the maintainer directly.
