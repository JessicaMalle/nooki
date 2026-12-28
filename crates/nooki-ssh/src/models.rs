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
