pub mod exec;
pub mod host_config;
pub mod known_hosts;
pub mod manager;
pub mod models;
pub mod pty;
pub mod secrets;
pub mod session;
pub mod sftp;
pub mod transfers;

pub use host_config::{
    discover_local_ssh_keys, parse_ssh_config, parse_ssh_config_default, shell_quote,
    validate_host_profile, validate_remote_path, DiscoveredSshHost, LocalSshKeyInfo,
};
pub use known_hosts::{
    check_key_against_file, default_known_hosts_path, fingerprint_sha256, learn_key_to_file,
    KnownHostCheck,
};
pub use manager::{SshCallbacks, SshManager};
pub use models::{
    DockerContainerInfo, RemoteDirEntry, RemoteDiskMetric, RemoteEntryKind, RemoteFilePreview,
    RemoteFileStat, RemoteSearchHit, RemoteSearchMode, RemoteSystemMetrics, SshAuthPrompt,
    SshAuthPromptKind, SshConnectionInfo, SshConnectionState, SshHostKeyChallenge,
    SshLogChunkEvent, SshLogClosedEvent, SshLogSourceKind, SshPtyAttachPayload, SshPtyOutputEvent,
    SshPtySessionInfo, SystemdUnitInfo, TransferDirection, TransferItem, TransferState,
};
pub use secrets::{default_secret_store, InMemorySecretStore, SecretStore};
