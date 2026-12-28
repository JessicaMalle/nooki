use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SshConnectionState {
    Disconnected,
    Connecting,
    HostKeyPrompt,
    AuthPrompt,
    Connected,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshConnectionInfo {
    pub host_id: String,
    pub state: SshConnectionState,
    pub remote_home: Option<String>,
    pub server_banner: Option<String>,
    pub last_error: Option<String>,
    pub connected_at: Option<i64>,
    pub sftp_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshHostKeyChallenge {
    pub challenge_id: String,
    pub host_id: String,
    pub host: String,
    pub port: u16,
    pub algorithm: String,
    pub fingerprint_sha256: String,
    pub mismatch: bool,
    pub previous_fingerprint: Option<String>,
    /// The presented key is explicitly revoked in known_hosts (hard block).
    #[serde(default)]
    pub revoked: bool,
    /// Non-empty when the host is already known with keys of OTHER algorithms only
    /// (possible downgrade / MITM): the UI must show a strong warning.
    #[serde(default)]
    pub other_algorithms_known: Vec<String>,
    #[serde(default)]
    pub known_fingerprints: Vec<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SshAuthPromptKind {
    Password,
    KeyPassphrase,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshAuthPrompt {
    pub prompt_id: String,
    pub host_id: String,
    pub kind: SshAuthPromptKind,
    pub target_label: String,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RemoteEntryKind {
    File,
    Dir,
    Symlink,
    Other,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteDirEntry {
    pub name: String,
    pub path: String,
    pub kind: RemoteEntryKind,
    /// When `kind == Symlink`, indicates whether the resolved target is a directory.
    pub symlink_is_dir: bool,
    pub symlink_target: Option<String>,
    pub size: u64,
    pub modified_at: Option<i64>,
    pub permissions_octal: Option<String>,
    pub permissions_display: String,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
    pub is_hidden: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteFileStat {
    pub path: String,
    pub kind: RemoteEntryKind,
    pub symlink_is_dir: bool,
    pub symlink_target: Option<String>,
    pub size: u64,
    pub modified_at: Option<i64>,
    pub accessed_at: Option<i64>,
    pub permissions_octal: Option<String>,
    pub permissions_display: String,
    pub uid: Option<u32>,
    pub gid: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteFilePreview {
    pub path: String,
    pub name: String,
    pub size: u64,
    pub modified_at: Option<i64>,
    pub is_binary: bool,
    pub truncated: bool,
    /// Content is not valid UTF-8: shown lossily, must stay read-only to avoid corruption.
    #[serde(default)]
    pub is_lossy: bool,
    pub content: String,
    /// Optional base64 payload for image Quick Look (strictly capped in size).
    pub base64_data: Option<String>,
    pub mime_hint: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TransferDirection {
    Upload,
    Download,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TransferState {
    Queued,
    Running,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TransferItem {
    pub id: String,
    pub host_id: String,
    pub direction: TransferDirection,
    pub file_name: String,
    pub local_path: String,
    pub remote_path: String,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub state: TransferState,
    pub error: Option<String>,
    pub speed_bps: u64,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    /// Remote POSIX mode (downloads) used to restore safe local permissions.
    #[serde(default)]
    pub file_mode: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshPtySessionInfo {
    pub id: String,
    pub host_id: String,
    pub title: String,
    pub cwd: String,
    pub created_at: i64,
    pub alive: bool,
    pub exit_code: Option<i32>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshPtyAttachPayload {
    pub session: SshPtySessionInfo,
    pub snapshot: String,
    pub seq: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshPtyOutputEvent {
    pub session_id: String,
    pub host_id: String,
    pub seq: u64,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshPtySessionsChangedEvent {
    pub host_id: String,
}

// ── Phase 3: Remote Search, Metrics, Systemd, Docker & Live Logs ─────

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RemoteSearchMode {
    Filename,
    Content,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteSearchHit {
    pub path: String,
    pub line_number: Option<u32>,
    pub snippet: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteDiskMetric {
    pub filesystem: String,
    pub mount: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub avail_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteSystemMetrics {
    pub hostname: String,
    pub kernel: String,
    pub uptime_secs: Option<u64>,
    pub cpu_cores: u32,
    pub load_1: Option<f64>,
    pub load_5: Option<f64>,
    pub load_15: Option<f64>,
    pub mem_total_bytes: u64,
    pub mem_used_bytes: u64,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
    pub disks: Vec<RemoteDiskMetric>,
    pub has_systemctl: bool,
    pub has_docker: bool,
    pub has_rg: bool,
    pub collected_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemdUnitInfo {
    pub unit: String,
    pub load_state: String,
    pub active_state: String,
    pub sub_state: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockerContainerInfo {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub ports: String,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SshLogSourceKind {
    File,
    Systemd,
    Docker,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshLogChunkEvent {
    pub stream_id: String,
    pub host_id: String,
    pub data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshLogClosedEvent {
    pub stream_id: String,
    pub host_id: String,
    pub reason: Option<String>,
}

// ── Phase 5: Disk Usage, Security Audit & Snippet Results ────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskUsageEntry {
    pub path: String,
    pub name: String,
    pub size_bytes: u64,
    pub percent: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DiskUsageReport {
    pub base_path: String,
    pub total_bytes: u64,
    pub entries: Vec<DiskUsageEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ListeningPortInfo {
    pub proto: String,
    pub local_addr: String,
    pub process: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteSecurityAudit {
    pub listening_ports: Vec<ListeningPortInfo>,
    pub recent_ssh_failures: Vec<String>,
    pub pending_updates_count: Option<u32>,
    pub package_manager: Option<String>,
    pub collected_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshSnippetResult {
    pub exit_code: i32,
    pub output: String,
    pub duration_ms: u64,
}

// ── Phase 6: Simplified Remote Git Management ────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteGitChangedFile {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteGitBranch {
    pub name: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteGitCommit {
    pub hash: String,
    pub short_hash: String,
    pub message: String,
    pub author: String,
    pub date_relative: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteGitStatus {
    pub is_git_repo: bool,
    pub repo_root: String,
    pub branch: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
    pub stash_count: u32,
    pub changes: Vec<RemoteGitChangedFile>,
    pub branches: Vec<RemoteGitBranch>,
    pub remotes: Vec<String>,
    pub recent_commits: Vec<RemoteGitCommit>,
}
