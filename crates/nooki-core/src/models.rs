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

pub const CURRENT_CONFIG_VERSION: u32 = 2;

fn default_theme() -> String {
    "system".to_string()
}

fn default_app_icon() -> String {
    "dynamic".to_string()
}

fn default_theme_preset() -> String {
    "nooki".to_string()
}

fn default_reading_font() -> String {
    "sans".to_string()
}

fn default_reading_font_size() -> u16 {
    15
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

fn default_ssh_host_port() -> u16 {
    22
}

fn default_terminal_font_size() -> u16 {
    13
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

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TicketStorageMode {
    #[default]
    Repo,
    Private,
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
    pub tickets_storage: TicketStorageMode,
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
    #[serde(default = "default_true")]
    pub tickets: bool,
    pub tasks: bool,
    pub forge: bool,
    #[serde(default = "default_true")]
    pub terminal: bool,
    #[serde(default = "default_true")]
    pub ssh: bool,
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
            tickets: true,
            tasks: true,
            forge: true,
            terminal: true,
            ssh: true,
            onboarding_completed: false,
            active_profile: default_profile(),
        }
    }
}

impl ModulesConfig {
    pub fn from_profile(profile: &str) -> Self {
        match profile {
            "product_builder" => Self {
                git: true,
                docs: true,
                ai_harness: true,
                grimoires: true,
                sanctuary: true,
                tickets: true,
                tasks: true,
                forge: false,
                terminal: true,
                ssh: false,
                onboarding_completed: true,
                active_profile: "product_builder".to_string(),
            },
            "dev_duo" => Self {
                git: true,
                docs: true,
                ai_harness: true,
                grimoires: false,
                sanctuary: false,
                tickets: true,
                tasks: true,
                forge: true,
                terminal: true,
                ssh: true,
                onboarding_completed: true,
                active_profile: "dev_duo".to_string(),
            },
            "sanctuary" => Self {
                git: false,
                docs: false,
                ai_harness: false,
                grimoires: true,
                sanctuary: true,
                tickets: false,
                tasks: true,
                forge: false,
                terminal: false,
                ssh: false,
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

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TerminalThemeMode {
    #[default]
    Auto,
    Dark,
    Light,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct TerminalConfig {
    /// Optional explicit path to shell binary. Empty string uses the OS default login shell.
    pub shell: String,
    #[serde(default = "default_terminal_font_size")]
    pub font_size: u16,
    #[serde(default)]
    pub theme_mode: TerminalThemeMode,
    #[serde(default = "default_true")]
    pub confirm_multiline_paste: bool,
}

impl Default for TerminalConfig {
    fn default() -> Self {
        Self {
            shell: String::new(),
            font_size: default_terminal_font_size(),
            theme_mode: TerminalThemeMode::Auto,
            confirm_multiline_paste: true,
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SshViewMode {
    List,
    #[default]
    Columns,
    Grid,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SshAuthMethod {
    #[default]
    Auto,
    Agent,
    KeyFile,
    Password,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SshHostSource {
    #[default]
    Manual,
    SshConfig,
    Gitnook,
}

/// Non-sensitive SSH host metadata persisted in `config.json`.
/// Passwords and key passphrases are NEVER stored here (OS Keychain only).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct SshHostProfile {
    pub id: String,
    pub name: String,
    pub host: String,
    #[serde(default = "default_ssh_host_port")]
    pub port: u16,
    pub user: String,
    #[serde(default)]
    pub auth_method: SshAuthMethod,
    #[serde(default)]
    pub key_path: Option<String>,
    #[serde(default)]
    pub proxy_jump: Option<String>,
    #[serde(default)]
    pub default_path: Option<String>,
    #[serde(default)]
    pub pinned_paths: Vec<String>,
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub emoji: Option<String>,
    #[serde(default)]
    pub group: Option<String>,
    #[serde(default)]
    pub source: SshHostSource,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub last_connected_at: Option<i64>,
}

impl Default for SshHostProfile {
    fn default() -> Self {
        Self {
            id: String::new(),
            name: String::new(),
            host: String::new(),
            port: default_ssh_host_port(),
            user: String::new(),
            auth_method: SshAuthMethod::Auto,
            key_path: None,
            proxy_jump: None,
            default_path: None,
            pinned_paths: Vec::new(),
            color: None,
            emoji: None,
            group: None,
            source: SshHostSource::Manual,
            pinned: false,
            last_connected_at: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default)]
pub struct SshProjectLink {
    pub host_id: String,
    #[serde(default)]
    pub remote_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default)]
pub struct SshTunnelPreset {
    pub id: String,
    pub host_id: String,
    pub name: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(default)]
pub struct SshSnippet {
    pub id: String,
    /// `None` makes the snippet available across all servers.
    #[serde(default)]
    pub host_id: Option<String>,
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct SshConfig {
    #[serde(default)]
    pub default_view: SshViewMode,
    #[serde(default)]
    pub show_hidden_files: bool,
    /// Opt-in: typing `cd` into the remote shell can interfere with foreground
    /// programs, so it is disabled by default.
    #[serde(default)]
    pub sync_terminal_cwd: bool,
    #[serde(default = "default_true")]
    pub confirm_delete: bool,
    #[serde(default)]
    pub hosts: Vec<SshHostProfile>,
    #[serde(default)]
    pub project_links: std::collections::BTreeMap<String, SshProjectLink>,
    #[serde(default)]
    pub saved_tunnels: Vec<SshTunnelPreset>,
    #[serde(default)]
    pub snippets: Vec<SshSnippet>,
}

impl Default for SshConfig {
    fn default() -> Self {
        Self {
            default_view: SshViewMode::Columns,
            show_hidden_files: false,
            sync_terminal_cwd: false,
            confirm_delete: true,
            hosts: Vec::new(),
            project_links: std::collections::BTreeMap::new(),
            saved_tunnels: Vec::new(),
            snippets: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct GitNookConfig {
    pub url: String,
    #[serde(serialize_with = "crate::credentials::redact")]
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
    #[serde(serialize_with = "crate::credentials::redact")]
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
    #[serde(serialize_with = "crate::credentials::redact")]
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
    pub commit_name: String,
    pub commit_email: String,
    pub github_session: String,
    pub gitnook_session: String,
    pub stored_secrets: crate::credentials::StoredSecrets,
    #[serde(default)]
    pub config_version: u32,
    pub spaces: Vec<SpaceEntry>,
    /// Only extra worktrees and managed storage. Legacy project IDs and paths stay intact.
    pub project_layouts: std::collections::BTreeMap<String, crate::projects::ProjectLayout>,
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
    #[serde(default = "default_app_icon")]
    pub app_icon: String,
    #[serde(default = "default_theme_preset")]
    pub theme_preset: String,
    #[serde(default = "default_reading_font")]
    pub reading_font: String,
    #[serde(default = "default_reading_font_size")]
    pub reading_font_size: u16,
    #[serde(default = "default_locale")]
    pub locale: String,
    /// Passerelle Produit <-> Tech: pairs real developer terms (Commit, Push, npm run dev)
    /// with human action sublabels so non-devs learn technical jargon while devs keep exact terms.
    #[serde(default = "default_true")]
    pub ui_bridge_mode: bool,
    #[serde(default = "default_initials_mode")]
    pub initials_mode: String,
    #[serde(default = "default_true")]
    pub close_to_tray: bool,
    pub default_clone_dir: String,
    pub gitnook: GitNookConfig,
    pub github: GitHubConfig,
    pub ai: UnifiedAiConfig,
    pub mcp: McpConfig,
    #[serde(default)]
    pub terminal: TerminalConfig,
    #[serde(default)]
    pub ssh: SshConfig,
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
            project_layouts: Default::default(),
            active_space_id: None,
            sanctuary_space_id: None,
            project_groups: Vec::new(),
            project_sort_mode: ProjectSortMode::Manual,
            project_rail_grouped: true,
            rail_width: default_rail_width(),
            modules: ModulesConfig::default(),
            theme: default_theme(),
            app_icon: default_app_icon(),
            theme_preset: default_theme_preset(),
            reading_font: default_reading_font(),
            reading_font_size: default_reading_font_size(),
            locale: default_locale(),
            ui_bridge_mode: true,
            initials_mode: default_initials_mode(),
            close_to_tray: true,
            default_clone_dir,
            gitnook: GitNookConfig::default(),
            github: GitHubConfig::default(),
            commit_name: String::new(),
            commit_email: String::new(),
            github_session: String::new(),
            gitnook_session: String::new(),
            stored_secrets: Default::default(),
            ai: UnifiedAiConfig::default(),
            mcp: McpConfig::default(),
            terminal: TerminalConfig::default(),
            ssh: SshConfig::default(),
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

    /// Atomically applies a project drag-and-drop operation:
    /// - Optionally updates `group_id` (validated against existing groups)
    /// - Optionally updates `pinned` (e.g. unpinning when dragged into a group, or pinning when dropped in Favorites)
    /// - Optionally applies `ordered_ids` (switches sort mode to `Manual` ONLY when manual reordering is requested)
    pub fn apply_project_drop(
        &mut self,
        space_id: &str,
        update_group: bool,
        target_group_id: Option<String>,
        pinned: Option<bool>,
        ordered_ids: Option<&[String]>,
    ) -> Result<(), String> {
        if update_group {
            if let Some(ref gid) = target_group_id {
                if !self.project_groups.iter().any(|g| g.id == *gid) {
                    return Err("Groupe cible introuvable".to_string());
                }
            }
        }

        let space = self
            .spaces
            .iter_mut()
            .find(|s| s.id == space_id && s.kind == SpaceKind::Project)
            .ok_or_else(|| "Projet introuvable".to_string())?;

        if update_group {
            space.group_id = target_group_id;
        }
        if let Some(pin_val) = pinned {
            space.pinned = pin_val;
        }

        if let Some(ids) = ordered_ids {
            for (idx, sid) in ids.iter().enumerate() {
                if let Some(sp) = self.spaces.iter_mut().find(|s| s.id == *sid) {
                    sp.sort_order = idx as i32;
                }
            }
            self.project_sort_mode = ProjectSortMode::Manual;
        }

        Ok(())
    }

    /// Creates a new project group and atomically assigns `project_ids` to it (unpinning them so they appear inside).
    pub fn create_group_with_projects(
        &mut self,
        name: &str,
        color: Option<String>,
        emoji: Option<String>,
        project_ids: &[String],
    ) -> Result<String, String> {
        use crate::icons::{pick_space_color, validate_hex_color};

        let trimmed = name.trim();
        if trimmed.is_empty() {
            return Err("Le nom du groupe ne peut pas être vide".to_string());
        }
        let validated_color = match color.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
            Some(c) => Some(validate_hex_color(c)?),
            None => None,
        };
        let clean_emoji = emoji
            .as_deref()
            .map(str::trim)
            .filter(|e| !e.is_empty())
            .map(String::from);

        let next_order = self
            .project_groups
            .iter()
            .map(|g| g.sort_order)
            .max()
            .unwrap_or(-1)
            + 1;
        let group_id = uuid::Uuid::new_v4().to_string();
        let color_final =
            validated_color.or_else(|| Some(pick_space_color(self.project_groups.len())));

        self.project_groups.push(ProjectGroup {
            id: group_id.clone(),
            name: trimmed.to_string(),
            color: color_final,
            emoji: clean_emoji,
            collapsed: false,
            sort_order: next_order,
        });

        for pid in project_ids {
            if let Some(sp) = self
                .spaces
                .iter_mut()
                .find(|s| s.id == *pid && s.kind == SpaceKind::Project)
            {
                sp.group_id = Some(group_id.clone());
                sp.pinned = false;
            }
        }

        self.project_rail_grouped = true;
        Ok(group_id)
    }

    /// Updates `pinned_paths` inside a Grimoire space when a note or folder is moved/renamed.
    /// Returns `true` if any pinned path changed.
    pub fn remap_space_pinned_paths(
        &mut self,
        space_id: &str,
        old_rel: &str,
        new_rel: &str,
    ) -> bool {
        let Some(space) = self.spaces.iter_mut().find(|s| s.id == space_id) else {
            return false;
        };
        let old_prefix = format!("{}/", old_rel.trim_end_matches('/'));
        let new_prefix = format!("{}/", new_rel.trim_end_matches('/'));
        let mut changed = false;
        for pinned in &mut space.pinned_paths {
            if pinned == old_rel {
                *pinned = new_rel.to_string();
                changed = true;
            } else if let Some(rest) = pinned.strip_prefix(&old_prefix) {
                *pinned = format!("{new_prefix}{rest}");
                changed = true;
            }
        }
        changed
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
            tickets_storage: TicketStorageMode::default(),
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
        assert!(parsed.modules.ssh);
        assert!(parsed.ui_bridge_mode);
        assert!(parsed.ssh.hosts.is_empty());
        assert_eq!(parsed.ssh.default_view, SshViewMode::Columns);
        assert!(!parsed.ssh.sync_terminal_cwd);
        assert!(parsed.ssh.confirm_delete);
    }

    #[test]
    fn apply_project_drop_moves_and_unpins_while_preserving_sort_mode() {
        let mut cfg = NookiConfig {
            project_sort_mode: ProjectSortMode::Activity,
            ..Default::default()
        };
        cfg.project_groups.push(ProjectGroup {
            id: "g1".to_string(),
            name: "Godot".to_string(),
            color: Some("#10b981".to_string()),
            emoji: None,
            collapsed: false,
            sort_order: 0,
        });
        cfg.spaces.push(SpaceEntry {
            id: "p1".to_string(),
            kind: SpaceKind::Project,
            name: "aether".to_string(),
            path: "/tmp/aether".to_string(),
            color: None,
            emoji: None,
            icon_file: None,
            lucide_icon: None,
            push_target: "__all__".to_string(),
            pinned: true,
            group_id: None,
            sort_order: 0,
            pinned_paths: Vec::new(),
            auto_sync_enabled: false,
            auto_sync_interval_secs: 300,
            linked_grimoire_id: None,
            tickets_storage: TicketStorageMode::default(),
            last_opened_at: None,
        });

        cfg.apply_project_drop("p1", true, Some("g1".to_string()), Some(false), None)
            .unwrap();
        assert_eq!(cfg.spaces[0].group_id.as_deref(), Some("g1"));
        assert!(!cfg.spaces[0].pinned);
        // Sort mode preserved when not manually reordering
        assert_eq!(cfg.project_sort_mode, ProjectSortMode::Activity);

        // Passing ordered_ids switches to Manual
        cfg.apply_project_drop("p1", false, None, None, Some(&["p1".to_string()]))
            .unwrap();
        assert_eq!(cfg.project_sort_mode, ProjectSortMode::Manual);
    }

    #[test]
    fn create_group_with_projects_assigns_and_unpins_atomically() {
        let mut cfg = NookiConfig {
            project_rail_grouped: false,
            ..Default::default()
        };
        for (id, pinned) in [("p1", true), ("p2", false)] {
            cfg.spaces.push(SpaceEntry {
                id: id.to_string(),
                kind: SpaceKind::Project,
                name: id.to_string(),
                path: format!("/tmp/{id}"),
                color: None,
                emoji: None,
                icon_file: None,
                lucide_icon: None,
                push_target: "__all__".to_string(),
                pinned,
                group_id: None,
                sort_order: 0,
                pinned_paths: Vec::new(),
                auto_sync_enabled: false,
                auto_sync_interval_secs: 300,
                linked_grimoire_id: None,
                tickets_storage: TicketStorageMode::default(),
                last_opened_at: None,
            });
        }

        let gid = cfg
            .create_group_with_projects(
                "Jeux",
                Some("#10b981".to_string()),
                Some("🎮".to_string()),
                &["p1".to_string(), "p2".to_string()],
            )
            .unwrap();
        assert!(cfg.project_rail_grouped);
        assert_eq!(cfg.project_groups.len(), 1);
        assert_eq!(cfg.spaces[0].group_id.as_deref(), Some(gid.as_str()));
        assert!(!cfg.spaces[0].pinned);
        assert_eq!(cfg.spaces[1].group_id.as_deref(), Some(gid.as_str()));
    }

    #[test]
    fn remap_space_pinned_paths_updates_moved_note_and_folder_descendants() {
        let mut cfg = NookiConfig::default();
        cfg.spaces.push(SpaceEntry {
            id: "g1".to_string(),
            kind: SpaceKind::Grimoire,
            name: "Notes".to_string(),
            path: "/tmp/notes".to_string(),
            color: None,
            emoji: None,
            icon_file: None,
            lucide_icon: None,
            push_target: "origin".to_string(),
            pinned: false,
            group_id: None,
            sort_order: 0,
            pinned_paths: vec![
                "lore/world.md".to_string(),
                "lore/sub/npc.md".to_string(),
                "other.md".to_string(),
            ],
            auto_sync_enabled: false,
            auto_sync_interval_secs: 300,
            linked_grimoire_id: None,
            tickets_storage: TicketStorageMode::default(),
            last_opened_at: None,
        });

        assert!(cfg.remap_space_pinned_paths("g1", "lore", "archive/lore"));
        assert_eq!(
            cfg.spaces[0].pinned_paths,
            vec![
                "archive/lore/world.md".to_string(),
                "archive/lore/sub/npc.md".to_string(),
                "other.md".to_string(),
            ]
        );
    }
}
