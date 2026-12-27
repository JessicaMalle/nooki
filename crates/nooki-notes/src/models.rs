use nooki_core::models::SpaceKind;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrimoireMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emoji: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub visibility: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub assets_dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub capture_mode: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub journal_dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inbox_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrimoireCard {
    pub id: String,
    pub path: String,
    pub slug: String,
    pub display_name: String,
    pub description: String,
    pub emoji: String,
    pub visibility: String,
    pub last_commit_message: Option<String>,
    pub last_commit_timestamp: Option<i64>,
    pub branch: Option<String>,
    pub dirty_count: usize,
    pub ahead: usize,
    pub behind: usize,
    pub has_remote: bool,
    pub remote_url: Option<String>,
    pub is_git_repo: bool,
    pub is_dump_vault: bool,
    pub missing_on_disk: bool,
    pub auto_sync_enabled: bool,
    pub auto_sync_interval_secs: u64,
    pub pinned_paths: Vec<String>,
    pub assets_dir: String,
    pub capture_mode: String,
    pub journal_dir: String,
    pub inbox_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GrimoireSettingsUpdate {
    pub id: String,
    pub name: Option<String>,
    pub slug: Option<String>,
    pub description: Option<String>,
    pub emoji: Option<String>,
    pub visibility: Option<String>,
    pub assets_dir: Option<String>,
    pub capture_mode: Option<String>,
    pub journal_dir: Option<String>,
    pub inbox_file: Option<String>,
    pub auto_sync_enabled: Option<bool>,
    pub auto_sync_interval_secs: Option<u64>,
    pub remote_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeNode {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
    pub children: Vec<FileTreeNode>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteIndexItem {
    pub path: String,
    pub title: String,
    pub tags: Vec<String>,
    pub wikilinks: Vec<String>,
    pub updated_at: i64,
    pub excerpt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BacklinkItem {
    pub source_path: String,
    pub source_title: String,
    pub snippet: String,
    pub line_number: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NoteSearchResult {
    pub path: String,
    pub title: String,
    pub line_number: usize,
    pub snippet: String,
    pub score: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DumpEntry {
    pub id: String,
    pub file_path: String,
    pub content: String,
    pub created_at: String,
    pub category: Option<String>,
    pub status: String,
    pub moved_to: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub id: String,
    pub path: String,
    pub note_title: String,
    pub line_number: usize,
    pub text: String,
    pub completed: bool,
    pub tags: Vec<String>,
    pub due_date: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GlobalTodoItem {
    pub space_id: String,
    pub space_name: String,
    pub space_kind: SpaceKind,
    pub space_emoji: String,
    #[serde(flatten)]
    pub item: TodoItem,
}
