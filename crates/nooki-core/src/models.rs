use serde::{Deserialize, Serialize};

fn default_ssh_port() -> u16 {
    2222
}

fn default_push_target() -> String {
    "__all__".to_string()
}

fn default_auto_sync_interval() -> u64 {
    300
}

pub const CURRENT_CONFIG_VERSION: u32 = 1;

fn default_theme() -> String {
    "system".to_string()
}

fn default_locale() -> String {
    "fr".to_string()
}

fn default_initials_mode() -> String {
    "smart".to_string()
}

fn default_true() -> bool {
    true
}

fn default_rail_width() -> u32 {
    72
}

fn default_profile() -> String {
    "full".to_string()
}

fn default_commit_language() -> String {
    "en".to_string()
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

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "snake_case")]
pub enum SpaceKind {
    Project,
    Grimoire,
    Sanctuary,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ProjectSortMode {
    #[default]
    Manual,
    Recent,
    Activity,
    Alpha,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProjectGroup {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub emoji: Option<String>,
    #[serde(default)]
    pub collapsed: bool,
    #[serde(default)]
    pub sort_order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpaceEntry {
    pub id: String,
    pub kind: SpaceKind,
    pub name: String,
    pub path: String,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub emoji: Option<String>,
    #[serde(default)]
    pub icon_file: Option<String>,
    #[serde(default)]
    pub lucide_icon: Option<String>,
    #[serde(default = "default_push_target")]
    pub push_target: String,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub group_id: Option<String>,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub pinned_paths: Vec<String>,
    /// Background auto-sync is honored strictly for `Grimoire` and `Sanctuary` spaces, never `Project`.
    #[serde(default)]
    pub auto_sync_enabled: bool,
    #[serde(default = "default_auto_sync_interval")]
    pub auto_sync_interval_secs: u64,
    /// Optional link from a `Project` space to a private `Grimoire` space for personal notes/GDD.
    #[serde(default)]
    pub linked_grimoire_id: Option<String>,
    #[serde(default)]
    pub last_opened_at: Option<i64>,
}

impl SpaceEntry {
    /// Safety invariant: auto-sync can never run on a code project working tree.
    pub fn can_auto_sync(&self) -> bool {
        self.kind != SpaceKind::Project && self.auto_sync_enabled
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct ModulesConfig {
    pub git: bool,
    pub docs: bool,
    pub ai_harness: bool,
    pub grimoires: bool,
    pub sanctuary: bool,
    pub tasks: bool,
    pub forge: bool,
    pub onboarding_completed: bool,
    pub active_profile: String,
}

impl Default for ModulesConfig {
    fn default() -> Self {
        Self {
            git: true,
            docs: true,
            ai_harness: true,
            grimoires: true,
            sanctuary: true,
            tasks: true,
            forge: true,
            onboarding_completed: false,
            active_profile: default_profile(),
        }
    }
}

impl ModulesConfig {
    pub fn from_profile(profile: &str) -> Self {
        match profile {
            "dev_duo" => Self {
                git: true,
                docs: true,
                ai_harness: true,
                grimoires: false,
                sanctuary: false,
                tasks: true,
                forge: true,
                onboarding_completed: true,
                active_profile: "dev_duo".to_string(),
            },
            "sanctuary" => Self {
                git: false,
                docs: false,
                ai_harness: false,
                grimoires: true,
                sanctuary: true,
                tasks: true,
                forge: false,
                onboarding_completed: true,
                active_profile: "sanctuary".to_string(),
            },
            _ => Self {
                onboarding_completed: true,
                active_profile: "full".to_string(),
                ..Self::default()
            },
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct GitNookConfig {
    pub url: String,
    pub token: String,
    pub username: String,
    pub ssh_host: String,
    #[serde(default = "default_ssh_port")]
    pub ssh_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct GitHubConfig {
    pub username: String,
    pub token: String,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct UnifiedAiConfig {
    pub provider: AiProvider,
    pub model: String,
    pub fast_model: String,
    pub reasoning_model: String,
    pub api_key: String,
    pub base_url: String,
    pub idle_timeout_secs: u64,
    pub hard_timeout_secs: u64,
    pub max_turns: u32,
    pub concurrency: usize,
    pub commit_language: String,
    pub preview_before_commit: bool,
}

impl Default for UnifiedAiConfig {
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
            commit_language: default_commit_language(),
            preview_before_commit: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct McpConfig {
    /// Opt-in: personal Grimoires and Mental Dump Sanctuary are NEVER exposed to MCP unless enabled.
    pub expose_notes: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct MigrationSummary {
    pub from_gitnook_desktop: bool,
    pub from_docnook: bool,
    pub from_notenook: bool,
    pub imported_projects: usize,
    pub imported_grimoires: usize,
    pub imported_sanctuary: bool,
    pub migrated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct NookiConfig {
    #[serde(default)]
    pub config_version: u32,
    pub spaces: Vec<SpaceEntry>,
    pub active_space_id: Option<String>,
    pub sanctuary_space_id: Option<String>,
    #[serde(default)]
    pub project_groups: Vec<ProjectGroup>,
    #[serde(default)]
    pub project_sort_mode: ProjectSortMode,
    #[serde(default = "default_true")]
    pub project_rail_grouped: bool,
    #[serde(default = "default_rail_width")]
    pub rail_width: u32,
    pub modules: ModulesConfig,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_locale")]
    pub locale: String,
    #[serde(default = "default_initials_mode")]
    pub initials_mode: String,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    pub default_clone_dir: String,
    pub gitnook: GitNookConfig,
    pub github: GitHubConfig,
    pub ai: UnifiedAiConfig,
    pub mcp: McpConfig,
    pub migration: Option<MigrationSummary>,
}

impl Default for NookiConfig {
    fn default() -> Self {
        let default_clone_dir = dirs::home_dir()
            .map(|h| {
                let p = h.join("Projects");
                if p.is_dir() {
                    p.to_string_lossy().to_string()
                } else {
                    h.to_string_lossy().to_string()
                }
            })
            .unwrap_or_default();
        Self {
            config_version: CURRENT_CONFIG_VERSION,
            spaces: Vec::new(),
            active_space_id: None,
            sanctuary_space_id: None,
            project_groups: Vec::new(),
            project_sort_mode: ProjectSortMode::Manual,
            project_rail_grouped: true,
            rail_width: default_rail_width(),
            modules: ModulesConfig::default(),
            theme: default_theme(),
            locale: default_locale(),
            initials_mode: default_initials_mode(),
            close_to_tray: true,
            default_clone_dir,
            gitnook: GitNookConfig::default(),
            github: GitHubConfig::default(),
            ai: UnifiedAiConfig::default(),
            mcp: McpConfig::default(),
            migration: None,
        }
    }
}

impl NookiConfig {
    /// Automatically creates missing groups from each project's parent folder name (e.g. `godot`, `apps`)
    /// and assigns projects to them. When `overwrite_existing` is false, already-grouped projects keep their group.
    pub fn auto_group_projects_by_parent_folder(&mut self, overwrite_existing: bool) -> usize {
        use std::collections::HashMap;
        use std::path::Path;

        use crate::icons::pick_space_color;

        let mut existing_by_name: HashMap<String, String> = self
            .project_groups
            .iter()
            .map(|g| (g.name.trim().to_lowercase(), g.id.clone()))
            .collect();

        let mut next_order = self
            .project_groups
            .iter()
            .map(|g| g.sort_order)
            .max()
            .unwrap_or(-1)
            + 1;
        let mut assigned_count = 0usize;

        for space in self
            .spaces
            .iter_mut()
            .filter(|s| s.kind == SpaceKind::Project)
        {
            if !overwrite_existing && space.group_id.is_some() {
                continue;
            }
            let Some(parent_name) = Path::new(&space.path)
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|n| n.to_str())
                .map(str::trim)
                .filter(|n| !n.is_empty())
            else {
                continue;
            };
            let key = parent_name.to_lowercase();
            let group_id = if let Some(id) = existing_by_name.get(&key) {
                id.clone()
            } else {
                let id = uuid::Uuid::new_v4().to_string();
                let color = pick_space_color(self.project_groups.len());
                self.project_groups.push(ProjectGroup {
                    id: id.clone(),
                    name: parent_name.to_string(),
                    color: Some(color),
                    emoji: None,
                    collapsed: false,
                    sort_order: next_order,
                });
                next_order += 1;
                existing_by_name.insert(key, id.clone());
                id
            };
            space.group_id = Some(group_id);
            assigned_count += 1;
        }
        assigned_count
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_group_by_parent_folder_creates_groups_and_preserves_existing() {
        let mut cfg = NookiConfig::default();
        cfg.project_groups.push(ProjectGroup {
            id: "manual-g".to_string(),
            name: "Custom".to_string(),
            color: Some("#7c3aed".to_string()),
            emoji: Some("✨".to_string()),
            collapsed: false,
            sort_order: 0,
        });
        let make_proj = |id: &str, name: &str, path: &str, group_id: Option<&str>| SpaceEntry {
            id: id.to_string(),
            kind: SpaceKind::Project,
            name: name.to_string(),
            path: path.to_string(),
            color: None,
            emoji: None,
            icon_file: None,
            lucide_icon: None,
            push_target: "__all__".to_string(),
            pinned: false,
            group_id: group_id.map(String::from),
            sort_order: 0,
            pinned_paths: Vec::new(),
            auto_sync_enabled: false,
            auto_sync_interval_secs: 300,
            linked_grimoire_id: None,
            last_opened_at: None,
        };
        cfg.spaces.push(make_proj(
            "p1",
            "aetherloom",
            "/Users/j/Projects/godot/aetherloom",
            None,
        ));
        cfg.spaces.push(make_proj(
            "p2",
            "docnook",
            "/Users/j/Projects/apps/docnook",
            None,
        ));
        cfg.spaces.push(make_proj(
            "p3",
            "special",
            "/Users/j/Projects/apps/special",
            Some("manual-g"),
        ));

        let moved = cfg.auto_group_projects_by_parent_folder(false);
        assert_eq!(moved, 2);
        assert_eq!(cfg.project_groups.len(), 3);
        assert_eq!(cfg.spaces[2].group_id.as_deref(), Some("manual-g"));
        assert!(cfg.project_groups.iter().any(|g| g.name == "godot"));
        assert!(cfg.project_groups.iter().any(|g| g.name == "apps"));
    }

    #[test]
    fn deserializes_legacy_nooki_config_without_group_fields() {
        let legacy = r#"{"spaces":[],"theme":"dark","locale":"fr"}"#;
        let parsed: NookiConfig = serde_json::from_str(legacy).unwrap();
        assert!(parsed.project_groups.is_empty());
        assert_eq!(parsed.project_sort_mode, ProjectSortMode::Manual);
        assert!(parsed.project_rail_grouped);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UniversalSearchHit {
    pub kind: String, // "space" | "doc" | "note" | "task" | "dump"
    pub space_id: String,
    pub space_name: String,
    pub space_kind: SpaceKind,
    pub rel_path: Option<String>,
    pub title: String,
    pub snippet: String,
    pub icon: String,
    pub score: f64,
}
