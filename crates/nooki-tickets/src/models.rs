use std::collections::HashMap;

use nooki_core::models::TicketStorageMode;
use serde::{Deserialize, Serialize};

pub const CURRENT_BOARD_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TicketType {
    Epic,
    Story,
    #[default]
    Task,
    Bug,
    Chore,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum TicketPriority {
    Urgent,
    High,
    #[default]
    Medium,
    Low,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ColumnCategory {
    #[default]
    Todo,
    InProgress,
    Done,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SprintStatus {
    #[default]
    Planned,
    Active,
    Completed,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum CommentAuthorKind {
    #[default]
    Human,
    Agent,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum CommentKind {
    #[default]
    Comment,
    StatusChange,
    Claimed,
    ImplementationReport,
    Review,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BoardColumn {
    pub id: String,
    pub name: String,
    pub category: ColumnCategory,
    pub color: String,
    #[serde(default)]
    pub wip_limit: Option<usize>,
    pub order: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BoardLabel {
    pub name: String,
    pub color: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BoardSprint {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub goal: String,
    #[serde(default)]
    pub status: SprintStatus,
    #[serde(default)]
    pub start_date: Option<String>,
    #[serde(default)]
    pub end_date: Option<String>,
}

fn default_board_version() -> u32 {
    CURRENT_BOARD_VERSION
}

fn default_next_number() -> u32 {
    1
}

fn default_branch_prefix() -> String {
    "feat/".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BoardConfig {
    #[serde(default = "default_board_version")]
    pub version: u32,
    pub project_key: String,
    #[serde(default = "default_next_number")]
    pub next_number: u32,
    #[serde(default = "default_branch_prefix")]
    pub default_branch_prefix: String,
    pub columns: Vec<BoardColumn>,
    #[serde(default)]
    pub labels: Vec<BoardLabel>,
    #[serde(default)]
    pub sprints: Vec<BoardSprint>,
}

impl BoardConfig {
    pub fn default_for_key(project_key: impl Into<String>) -> Self {
        Self {
            version: CURRENT_BOARD_VERSION,
            project_key: project_key.into(),
            next_number: 1,
            default_branch_prefix: default_branch_prefix(),
            columns: default_columns(),
            labels: default_labels(),
            sprints: Vec::new(),
        }
    }

    pub fn column_by_id(&self, id: &str) -> Option<&BoardColumn> {
        self.columns.iter().find(|c| c.id == id)
    }

    pub fn is_done_status(&self, status: &str) -> bool {
        self.column_by_id(status)
            .map(|c| c.category == ColumnCategory::Done)
            .unwrap_or(false)
    }

    pub fn first_in_progress_column_id(&self) -> Option<&str> {
        let mut cols: Vec<&BoardColumn> = self
            .columns
            .iter()
            .filter(|c| c.category == ColumnCategory::InProgress)
            .collect();
        cols.sort_by_key(|c| c.order);
        cols.first().map(|c| c.id.as_str())
    }

    pub fn first_done_column_id(&self) -> Option<&str> {
        let mut cols: Vec<&BoardColumn> = self
            .columns
            .iter()
            .filter(|c| c.category == ColumnCategory::Done)
            .collect();
        cols.sort_by_key(|c| c.order);
        cols.first().map(|c| c.id.as_str())
    }

    pub fn first_todo_column_id(&self) -> Option<&str> {
        let mut cols: Vec<&BoardColumn> = self
            .columns
            .iter()
            .filter(|c| c.category == ColumnCategory::Todo)
            .collect();
        cols.sort_by_key(|c| c.order);
        cols.first().map(|c| c.id.as_str())
    }

    pub fn default_status_for_new_ticket(&self) -> String {
        if self.column_by_id("backlog").is_some() {
            "backlog".to_string()
        } else if let Some(todo) = self.first_todo_column_id() {
            todo.to_string()
        } else {
            self.columns
                .iter()
                .min_by_key(|c| c.order)
                .map(|c| c.id.clone())
                .unwrap_or_else(|| "backlog".to_string())
        }
    }
}

pub fn default_columns() -> Vec<BoardColumn> {
    vec![
        BoardColumn {
            id: "backlog".to_string(),
            name: "Backlog".to_string(),
            category: ColumnCategory::Todo,
            color: "#64748b".to_string(),
            wip_limit: None,
            order: 0,
        },
        BoardColumn {
            id: "todo".to_string(),
            name: "À faire".to_string(),
            category: ColumnCategory::Todo,
            color: "#3b82f6".to_string(),
            wip_limit: None,
            order: 1,
        },
        BoardColumn {
            id: "in_progress".to_string(),
            name: "En cours".to_string(),
            category: ColumnCategory::InProgress,
            color: "#f59e0b".to_string(),
            wip_limit: Some(3),
            order: 2,
        },
        BoardColumn {
            id: "in_review".to_string(),
            name: "En revue".to_string(),
            category: ColumnCategory::InProgress,
            color: "#8b5cf6".to_string(),
            wip_limit: Some(3),
            order: 3,
        },
        BoardColumn {
            id: "done".to_string(),
            name: "Terminé".to_string(),
            category: ColumnCategory::Done,
            color: "#10b981".to_string(),
            wip_limit: None,
            order: 4,
        },
    ]
}

pub fn default_labels() -> Vec<BoardLabel> {
    vec![
        BoardLabel {
            name: "frontend".to_string(),
            color: "#3b82f6".to_string(),
        },
        BoardLabel {
            name: "backend".to_string(),
            color: "#8b5cf6".to_string(),
        },
        BoardLabel {
            name: "bug".to_string(),
            color: "#ef4444".to_string(),
        },
        BoardLabel {
            name: "ux".to_string(),
            color: "#ec4899".to_string(),
        },
        BoardLabel {
            name: "docs".to_string(),
            color: "#10b981".to_string(),
        },
        BoardLabel {
            name: "security".to_string(),
            color: "#f59e0b".to_string(),
        },
    ]
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcceptanceCriterion {
    pub text: String,
    #[serde(default)]
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AgentLock {
    pub agent: String,
    pub claimed_at: String,
    #[serde(default)]
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TicketComment {
    pub id: String,
    pub author: String,
    #[serde(default)]
    pub author_kind: CommentAuthorKind,
    #[serde(default)]
    pub kind: CommentKind,
    pub body: String,
    pub created_at: String,
    #[serde(default)]
    pub files_changed: Vec<String>,
    #[serde(default)]
    pub commits: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Ticket {
    pub id: String,
    pub number: u32,
    pub title: String,
    #[serde(default)]
    pub ticket_type: TicketType,
    pub status: String,
    #[serde(default)]
    pub priority: TicketPriority,
    #[serde(default)]
    pub order: i64,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub reporter: String,
    #[serde(default)]
    pub epic_id: Option<String>,
    #[serde(default)]
    pub sprint_id: Option<String>,
    #[serde(default)]
    pub story_points: Option<u32>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub linked_files: Vec<String>,
    #[serde(default)]
    pub linked_commits: Vec<String>,
    #[serde(default)]
    pub blocked_by: Vec<String>,
    #[serde(default)]
    pub agent_lock: Option<AgentLock>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub acceptance_criteria: Vec<AcceptanceCriterion>,
    #[serde(default)]
    pub comments: Vec<TicketComment>,
    pub created_at: String,
    pub updated_at: String,
    #[serde(default)]
    pub file_path: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketFilter {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub ticket_type: Option<TicketType>,
    #[serde(default)]
    pub priority: Option<TicketPriority>,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub sprint_id: Option<String>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub epic_id: Option<String>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub include_done: Option<bool>,
    #[serde(default)]
    pub only_ready: Option<bool>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardStats {
    pub total: usize,
    pub by_status: HashMap<String, usize>,
    pub blocked_count: usize,
    pub locked_count: usize,
    pub ready_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoardSnapshot {
    pub config: BoardConfig,
    pub storage_mode: TicketStorageMode,
    pub board_dir: String,
    pub tickets: Vec<Ticket>,
    pub stats: BoardStats,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BlockerStatus {
    pub id: String,
    pub title: String,
    pub status: String,
    pub done: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TicketDetail {
    pub ticket: Ticket,
    pub blockers: Vec<BlockerStatus>,
    pub children: Vec<Ticket>,
    pub is_blocked: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTicketInput {
    pub title: String,
    #[serde(default)]
    pub ticket_type: Option<TicketType>,
    #[serde(default)]
    pub priority: Option<TicketPriority>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub acceptance_criteria: Option<Vec<AcceptanceCriterion>>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub reporter: Option<String>,
    #[serde(default)]
    pub epic_id: Option<String>,
    #[serde(default)]
    pub sprint_id: Option<String>,
    #[serde(default)]
    pub story_points: Option<u32>,
    #[serde(default)]
    pub due_date: Option<String>,
    #[serde(default)]
    pub branch: Option<String>,
    #[serde(default)]
    pub linked_files: Option<Vec<String>>,
    #[serde(default)]
    pub blocked_by: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateTicketInput {
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub ticket_type: Option<TicketType>,
    #[serde(default)]
    pub priority: Option<TicketPriority>,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub order: Option<i64>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub acceptance_criteria: Option<Vec<AcceptanceCriterion>>,
    #[serde(default)]
    pub toggle_criterion_index: Option<usize>,
    #[serde(default)]
    pub labels: Option<Vec<String>>,
    #[serde(default)]
    pub assignee: Option<Option<String>>,
    #[serde(default)]
    pub epic_id: Option<Option<String>>,
    #[serde(default)]
    pub sprint_id: Option<Option<String>>,
    #[serde(default)]
    pub story_points: Option<Option<u32>>,
    #[serde(default)]
    pub due_date: Option<Option<String>>,
    #[serde(default)]
    pub branch: Option<Option<String>>,
    #[serde(default)]
    pub linked_files: Option<Vec<String>>,
    #[serde(default)]
    pub linked_commits: Option<Vec<String>>,
    #[serde(default)]
    pub blocked_by: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MoveTicketResult {
    pub ticket: Ticket,
    #[serde(default)]
    pub wip_warning: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCommentInput {
    pub body: String,
    #[serde(default)]
    pub author: Option<String>,
    #[serde(default)]
    pub author_kind: Option<CommentAuthorKind>,
    #[serde(default)]
    pub kind: Option<CommentKind>,
    #[serde(default)]
    pub files_changed: Option<Vec<String>>,
    #[serde(default)]
    pub commits: Option<Vec<String>>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteTicketInput {
    pub summary: String,
    #[serde(default)]
    pub agent_name: Option<String>,
    #[serde(default)]
    pub target_status: Option<String>,
    #[serde(default)]
    pub files_changed: Option<Vec<String>>,
    #[serde(default)]
    pub commits: Option<Vec<String>>,
    #[serde(default)]
    pub tests_run: Option<String>,
    #[serde(default)]
    pub check_all_criteria: Option<bool>,
}
