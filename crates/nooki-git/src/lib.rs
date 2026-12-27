pub mod auth;
pub mod bisect;
pub mod branches;
pub mod history;
pub mod ops;
pub mod vault;

pub use auth::{
    enriched_path, git_auth_args_for_remote, git_auth_args_for_url, parse_http_origin,
    redact_secrets, validate_remote_name, validate_remote_url,
};
pub use bisect::{
    bisect_mark, bisect_reset, bisect_start, get_bisect_state, BisectState, BisectVerdict,
};
pub use branches::{
    apply_stash, create_branch, create_stash, delete_branch, drop_stash, list_branches,
    list_stashes, switch_branch, BranchInfo, StashEntry,
};
pub use history::{
    cherry_pick_commit, reset_soft_commit, revert_commit, reword_commit, rewrite_history_plan,
    RewriteAction, RewritePlanEntry,
};
pub use ops::{
    abort_git_operation, add_remote, clone_repo, continue_git_operation, execute_commit_plan,
    get_commit_diff, get_commit_history, get_file_diff, get_project_conflicts, get_repo_status,
    git_fetch_all, git_pull, git_push, init_git_repo, inspect_directory, list_remotes_with_status,
    parse_remotes_output, remove_remote, resolve_project_conflict, run_git, set_remote_url,
    validate_git_repo, ChangedFile, CommitInfo, CommitPolicy, ExecutedCommit, GitOpOutcome,
    MultiPushResult, PathInspection, PlannedCommit, ProjectConflictChoice, ProjectConflictFile,
    RemoteInfo, RemotePushOutcome, RepoOperationState, RepoStatus,
};
pub use vault::{
    commit_and_sync_vault, get_vault_git_status, get_vault_repo_summary, init_vault_repo,
    parse_remote_slug, resolve_vault_conflicts, VaultConflictChoice, VaultConflictFile,
    VaultConflictResolution, VaultGitStatusFile, VaultGitStatusInfo, VaultRepoSummary,
    VaultSyncResult,
};
