pub mod manager;
pub mod shell;

pub use manager::{
    TerminalAttachPayload, TerminalCallbacks, TerminalManager, TerminalOutputEvent,
    TerminalSessionInfo, MAX_SESSIONS_PER_SPACE, MAX_SESSIONS_TOTAL,
};
pub use shell::{
    build_sanitized_env, detect_available_shells, resolve_shell_command, validate_shell_path,
    TerminalShellOption,
};
