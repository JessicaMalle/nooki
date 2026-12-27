pub mod auth;
pub mod ops;
pub mod vault;

pub use auth::{
    enriched_path, git_auth_args_for_remote, git_auth_args_for_url, parse_http_origin,
    redact_secrets, validate_remote_name, validate_remote_url,
};
pub use ops::{
    add_remote, clone_repo, execute_commit_plan, get_commit_diff, get_commit_history,
    get_file_diff, get_repo_status, git_fetch_all, git_pull, git_push, init_git_repo,
    inspect_directory, list_remotes_with_status, parse_remotes_output, remove_remote, run_git,
    set_remote_url, validate_git_repo, ChangedFile, CommitInfo, CommitPolicy, ExecutedCommit,
    MultiPushResult, PathInspection, PlannedCommit, RemoteInfo, RemotePushOutcome, RepoStatus,
};
pub use vault::{
    commit_and_sync_vault, get_vault_git_status, get_vault_repo_summary, init_vault_repo,
    parse_remote_slug, resolve_vault_conflicts, VaultConflictChoice, VaultConflictFile,
    VaultConflictResolution, VaultGitStatusFile, VaultGitStatusInfo, VaultRepoSummary,
    VaultSyncResult,
};
