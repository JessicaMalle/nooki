pub mod history;
pub mod manager;
pub mod shell;

pub use history::{
    clear_project_history, delete_project_history_entry, list_project_history,
    prepare_shell_for_project_history, safe_space_dir_name, TerminalHistoryEntry,
};
pub use manager::{
    TerminalAttachPayload, TerminalCallbacks, TerminalManager, TerminalOutputEvent,
    TerminalSessionInfo, MAX_SESSIONS_PER_SPACE, MAX_SESSIONS_TOTAL,
};
pub use shell::{
    build_sanitized_env, detect_available_shells, resolve_shell_command, validate_shell_path,
    TerminalShellOption,
};
