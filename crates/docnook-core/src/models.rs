use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GitNookConfig {
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub token: String,
    #[serde(default)]
    pub username: String,
    #[serde(default)]
    pub ssh_host: String,
    #[serde(default = "default_ssh_port")]
    pub ssh_port: u16,
}

fn default_ssh_port() -> u16 {
    2222
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitNookConnectionInfo {
    pub username: String,
    pub ssh_host: String,
    pub ssh_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteRepoItem {
    pub provider: String,
    pub owner: String,
    pub name: String,
    pub full_name: String,
    pub description: String,
    pub is_private: bool,
    pub default_branch: String,
    pub http_url: String,
    pub ssh_url: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoEntry {
    pub id: String,
    pub name: String,
    pub path: String,
    #[serde(default = "default_repo_icon")]
    pub icon: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub last_opened_at: Option<i64>,
}

fn default_repo_icon() -> String {
    "📚".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    #[default]
    Agy,
    Claude,
    Vibe,
    GeminiApi,
    AnthropicApi,
    OpenAiApi,
    MistralApi,
    LocalOpenAi,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum AiRole {
    Fast,
    #[default]
    Reasoning,
}

fn default_base_url() -> String {
    "http://localhost:11434/v1".to_string()
}

fn default_idle_timeout_secs() -> u64 {
    45
}

fn default_hard_timeout_secs() -> u64 {
    300
}

fn default_max_turns() -> u32 {
    4
}

fn default_concurrency() -> usize {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AiConfig {
    pub provider: AiProvider,
    /// Legacy single-model override (still honored if fast/reasoning overrides are empty).
    pub model: String,
    /// Optional model override for fast tasks (micro-sync, repair, summaries).
    pub fast_model: String,
    /// Optional model override for deep tasks (architecture, generation, blueprint).
    pub reasoning_model: String,
    pub api_key: String,
    /// Base URL for OpenAI-compatible local runtimes (Ollama, LM Studio, vLLM).
    pub base_url: String,
    /// Idle timeout (seconds) without any streaming token/tool activity before aborting.
    pub idle_timeout_secs: u64,
    /// Hard upper bound (seconds) for a single page task.
    pub hard_timeout_secs: u64,
    /// Maximum agentic tool turns per task for CLI/native tool loops.
    pub max_turns: u32,
    /// Maximum parallel workers for multi-page orchestration.
    pub concurrency: usize,
}

impl Default for AiConfig {
    fn default() -> Self {
        Self {
            provider: AiProvider::Agy,
            model: String::new(),
            fast_model: String::new(),
            reasoning_model: String::new(),
            api_key: String::new(),
            base_url: default_base_url(),
            idle_timeout_secs: default_idle_timeout_secs(),
            hard_timeout_secs: default_hard_timeout_secs(),
            max_turns: default_max_turns(),
            concurrency: default_concurrency(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliAvailability {
    pub agy_available: bool,
    pub claude_available: bool,
    pub vibe_available: bool,
    pub agy_default_model: String,
    #[serde(default)]
    pub agy_fast_model: String,
    #[serde(default)]
    pub agy_reasoning_model: String,
    #[serde(default)]
    pub agy_models: Vec<String>,
    pub claude_default_model: String,
    pub vibe_default_model: String,
    pub gemini_default_model: String,
    pub anthropic_default_model: String,
    pub openai_default_model: String,
    pub mistral_default_model: String,
    #[serde(default)]
    pub local_default_model: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiDocResult {
    pub model_used: String,
    pub provider_used: String,
    pub title: Option<String>,
    pub icon: Option<String>,
    pub tags: Vec<String>,
    pub markdown_body: String,
    pub summary: String,
    #[serde(default)]
    pub used_fallback: bool,
    #[serde(default)]
    pub elapsed_ms: u64,
    #[serde(default)]
    pub input_tokens: Option<u64>,
    #[serde(default)]
    pub output_tokens: Option<u64>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunKind {
    EditPage,
    GeneratePage,
    Bootstrap,
    DriftSync,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum TaskState {
    Queued,
    Running,
    Verifying,
    Repairing,
    ReadyForReview,
    Applied,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    Running,
    Completed,
    PartialFailure,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum DocManagedMode {
    Auto,
    #[default]
    Hybrid,
    Manual,
}

impl DocManagedMode {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Auto => "auto",
            Self::Hybrid => "hybrid",
            Self::Manual => "manual",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value.trim().to_ascii_lowercase().as_str() {
            "auto" => Some(Self::Auto),
            "hybrid" => Some(Self::Hybrid),
            "manual" => Some(Self::Manual),
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
pub struct DocProvenance {
    #[serde(default)]
    pub managed: DocManagedMode,
    #[serde(default)]
    pub sources: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub synced_commit: Option<String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SensorSeverity {
    Error,
    Warning,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SensorIssue {
    pub sensor: String,
    pub severity: SensorSeverity,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suggestion: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct VerificationReport {
    pub passed: bool,
    pub grounding_score: u8,
    pub checked_refs: usize,
    pub valid_refs: usize,
    pub mermaid_blocks: usize,
    pub issues: Vec<SensorIssue>,
    #[serde(default)]
    pub repair_attempts: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageProposal {
    pub rel_path: Option<String>,
    pub section_dir: Option<String>,
    pub result: AiDocResult,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub verification: Option<VerificationReport>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provenance: Option<DocProvenance>,
    #[serde(default)]
    pub auto_applied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum HarnessEvent {
    RunStarted {
        run_id: String,
        kind: RunKind,
        total_tasks: usize,
    },
    TaskStateChanged {
        run_id: String,
        task_id: String,
        label: String,
        state: TaskState,
    },
    Activity {
        run_id: String,
        task_id: String,
        label: String,
        detail: Option<String>,
    },
    TokenDelta {
        run_id: String,
        task_id: String,
        delta: String,
    },
    SensorReport {
        run_id: String,
        task_id: String,
        report: VerificationReport,
    },
    FallbackTriggered {
        run_id: String,
        task_id: String,
        reason: String,
    },
    TaskCompleted {
        run_id: String,
        task_id: String,
        proposal: Box<PageProposal>,
    },
    TaskFailed {
        run_id: String,
        task_id: String,
        error: String,
        retryable: bool,
    },
    RunFinished {
        run_id: String,
        status: RunStatus,
        elapsed_ms: u64,
    },
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord, Default)]
#[serde(rename_all = "lowercase")]
pub enum DriftSeverity {
    #[default]
    None,
    Low,
    Moderate,
    Critical,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PageDriftInfo {
    pub rel_path: String,
    pub title: String,
    pub managed: DocManagedMode,
    pub sources: Vec<String>,
    pub inferred_sources: bool,
    pub synced_commit: Option<String>,
    pub severity: DriftSeverity,
    pub changed_files: Vec<String>,
    pub commits_behind: usize,
    pub broken_refs: Vec<String>,
    pub broken_links: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DocHealthReport {
    pub overall_score: u8,
    pub coverage_score: u8,
    pub freshness_score: u8,
    pub integrity_score: u8,
    pub total_pages: usize,
    pub drifted_pages: usize,
    pub critical_drift_pages: usize,
    pub pages: Vec<PageDriftInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlueprintPageSpec {
    pub id: String,
    pub section_dir: String,
    pub rel_path: String,
    pub title: String,
    pub icon: String,
    pub goal: String,
    #[serde(default)]
    pub sources: Vec<String>,
    #[serde(default)]
    pub include_mermaid: bool,
    #[serde(default)]
    pub managed: DocManagedMode,
    #[serde(default = "default_true")]
    pub selected: bool,
    #[serde(default)]
    pub already_exists: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BootstrapPlan {
    pub summary: String,
    pub pages: Vec<BlueprintPageSpec>,
    pub model_used: String,
    pub provider_used: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedTaskRecord {
    pub task_id: String,
    pub label: String,
    pub rel_path: Option<String>,
    pub section_dir: Option<String>,
    pub state: TaskState,
    pub proposal: Option<PageProposal>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PersistedRunSnapshot {
    pub run_id: String,
    pub kind: RunKind,
    pub status: RunStatus,
    pub created_at: i64,
    pub tasks: Vec<PersistedTaskRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyProposalItem {
    pub rel_path: Option<String>,
    pub section_dir: Option<String>,
    pub title: String,
    pub icon: String,
    pub tags: Vec<String>,
    pub markdown_body: String,
    pub provenance: Option<DocProvenance>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyProposalsResult {
    pub applied_paths: Vec<String>,
    pub suggested_commit_message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunHistoryItem {
    pub run_id: String,
    pub kind: RunKind,
    pub status: RunStatus,
    pub created_at: i64,
    pub elapsed_ms: u64,
    pub provider_used: Option<String>,
    pub model_used: Option<String>,
    pub total_tasks: usize,
    pub succeeded_tasks: usize,
    pub failed_tasks: usize,
    pub avg_grounding_score: Option<u8>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub used_fallback: bool,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StartHarnessJobResponse {
    pub run_id: String,
    pub task_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    #[serde(default)]
    pub repos: Vec<RepoEntry>,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_locale")]
    pub locale: String,
    #[serde(default)]
    pub default_clone_dir: String,
    #[serde(default)]
    pub gitnook: GitNookConfig,
    #[serde(default)]
    pub ai: AiConfig,
}

fn default_theme() -> String {
    "system".to_string()
}

fn default_locale() -> String {
    "fr".to_string()
}

impl Default for AppConfig {
    fn default() -> Self {
        let default_clone_dir = dirs::home_dir()
            .map(|h| h.join("Projects").to_string_lossy().to_string())
            .unwrap_or_default();
        Self {
            repos: Vec::new(),
            theme: default_theme(),
            locale: default_locale(),
            default_clone_dir,
            gitnook: GitNookConfig::default(),
            ai: AiConfig::default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ManifestSection {
    pub id: String,
    pub title: String,
    #[serde(default = "default_section_icon")]
    pub icon: String,
}

fn default_section_icon() -> String {
    "📁".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ManifestHarnessConfig {
    #[serde(default)]
    pub ignore_paths: Vec<String>,
    #[serde(default)]
    pub protected_pages: Vec<String>,
    #[serde(default)]
    pub custom_rules: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DocNookManifest {
    #[serde(default = "default_manifest_version")]
    pub version: u32,
    pub name: String,
    #[serde(default = "default_repo_icon")]
    pub icon: String,
    #[serde(default)]
    pub description: String,
    #[serde(default = "default_root_files")]
    pub root_files: Vec<String>,
    #[serde(default = "default_docs_dir")]
    pub docs_dir: String,
    #[serde(default = "default_assets_dir")]
    pub assets_dir: String,
    #[serde(default)]
    pub sections: Vec<ManifestSection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub harness: Option<ManifestHarnessConfig>,
}

fn default_manifest_version() -> u32 {
    1
}

pub fn default_root_files() -> Vec<String> {
    vec![
        "README.md".to_string(),
        "CHANGELOG.md".to_string(),
        "SECURITY.md".to_string(),
    ]
}

pub fn default_docs_dir() -> String {
    "docs".to_string()
}

pub fn default_assets_dir() -> String {
    "docs/assets".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoSummary {
    pub id: String,
    pub name: String,
    pub path: String,
    pub icon: String,
    pub description: String,
    pub initialized: bool,
    pub doc_count: usize,
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub doc_dirty_count: usize,
    pub code_dirty_count: usize,
    pub code_commits_since_doc: usize,
    pub recent_code_files: Vec<String>,
    pub ahead: usize,
    pub behind: usize,
    pub has_remote: bool,
    pub remotes: Vec<String>,
    pub last_commit_message: Option<String>,
    pub last_commit_timestamp: Option<i64>,
    pub last_opened_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScannedRepoCandidate {
    pub name: String,
    pub path: String,
    pub is_git_repo: bool,
    pub has_docnook: bool,
    pub doc_count: usize,
    pub already_added: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocPageMeta {
    pub title: String,
    pub icon: String,
    pub status: String,
    pub order: i32,
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub docnook: Option<DocProvenance>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocTreeNode {
    pub id: String,
    pub title: String,
    pub icon: String,
    pub rel_path: Option<String>,
    pub dir_path: Option<String>,
    pub is_root_file: bool,
    pub is_section: bool,
    pub status: Option<String>,
    pub order: i32,
    pub tags: Vec<String>,
    pub children: Vec<DocTreeNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RepoWorkspaceData {
    pub repo: RepoSummary,
    pub manifest: Option<DocNookManifest>,
    pub root_files: Vec<DocTreeNode>,
    pub sections: Vec<DocTreeNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DocPageContent {
    pub rel_path: String,
    pub is_root_file: bool,
    pub raw_content: String,
    pub frontmatter: Option<DocPageMeta>,
    pub body: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHit {
    pub repo_id: String,
    pub repo_name: String,
    pub repo_icon: String,
    pub rel_path: String,
    pub title: String,
    pub icon: String,
    pub snippet: String,
    pub is_root_file: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitDocFileChange {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RemoteStatus {
    pub name: String,
    pub url: String,
    pub ahead: usize,
    pub behind: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitConflictFile {
    pub path: String,
    pub ours: String,
    pub theirs: String,
    pub raw: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitDocStatus {
    pub is_git_repo: bool,
    pub branch: Option<String>,
    pub remotes: Vec<RemoteStatus>,
    pub doc_changes: Vec<GitDocFileChange>,
    pub code_dirty_count: usize,
    pub conflicts: Vec<GitConflictFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GitCommitItem {
    pub hash: String,
    pub short_hash: String,
    pub message: String,
    pub author: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub success: bool,
    pub message: String,
    pub conflicts: Vec<GitConflictFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConflictChoice {
    Ours,
    Theirs,
    Both,
    Custom,
}
