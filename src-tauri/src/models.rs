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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiProvider {
    Agy,
    Claude,
    Vibe,
    GeminiApi,
    AnthropicApi,
    OpenAiApi,
    MistralApi,
}

impl Default for AiProvider {
    fn default() -> Self {
        Self::Agy
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct AiConfig {
    pub provider: AiProvider,
    /// Empty string = automatically pick the recommended/lightest model for the chosen provider.
    pub model: String,
    pub api_key: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliAvailability {
    pub agy_available: bool,
    pub claude_available: bool,
    pub vibe_available: bool,
    pub agy_default_model: String,
    pub claude_default_model: String,
    pub vibe_default_model: String,
    pub gemini_default_model: String,
    pub anthropic_default_model: String,
    pub openai_default_model: String,
    pub mistral_default_model: String,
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
    pub ahead: usize,
    pub behind: usize,
    pub has_remote: bool,
    pub remotes: Vec<String>,
    pub last_commit_message: Option<String>,
    pub last_commit_timestamp: Option<i64>,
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
    pub rel_path: string_alias::Str,
    pub is_root_file: bool,
    pub raw_content: String,
    pub frontmatter: Option<DocPageMeta>,
    pub body: String,
    pub updated_at: i64,
}

mod string_alias {
    pub type Str = String;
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
