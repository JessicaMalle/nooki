use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::models::{
    AcceptanceCriterion, AgentLock, CommentAuthorKind, CommentKind, Ticket, TicketComment,
    TicketPriority, TicketType,
};

const DESCRIPTION_HEADING: &str = "## Description";
const CRITERIA_HEADING: &str = "## Acceptance Criteria";
const ACTIVITY_HEADING: &str = "## Activity";
const COMMENT_META_PREFIX: &str = "<!-- nooki:comment ";
const COMMENT_META_SUFFIX: &str = " -->";

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommentMeta {
    id: String,
    author: String,
    #[serde(default)]
    author_kind: CommentAuthorKind,
    #[serde(default)]
    kind: CommentKind,
    created_at: String,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    files_changed: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    commits: Vec<String>,
}

fn json_str(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
}

fn json_str_list(items: &[String]) -> String {
    serde_json::to_string(items).unwrap_or_else(|_| "[]".to_string())
}

fn enum_str<T: Serialize>(value: &T) -> String {
    serde_json::to_value(value)
        .ok()
        .and_then(|v| v.as_str().map(String::from))
        .unwrap_or_default()
}

fn parse_enum<T: for<'de> Deserialize<'de>>(raw: &str, default: T) -> T {
    let trimmed = raw.trim().trim_matches('"').trim_matches('\'');
    serde_json::from_value(Value::String(trimmed.to_string())).unwrap_or(default)
}

fn parse_opt_string(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "null" || trimmed == "~" {
        return None;
    }
    if let Ok(Value::String(s)) = serde_json::from_str::<Value>(trimmed) {
        let s = s.trim().to_string();
        return if s.is_empty() { None } else { Some(s) };
    }
    let unquoted = trimmed.trim_matches('"').trim_matches('\'').trim();
    if unquoted.is_empty() {
        None
    } else {
        Some(unquoted.to_string())
    }
}

fn parse_string(raw: &str) -> String {
    parse_opt_string(raw).unwrap_or_default()
}

fn parse_string_list(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "[]" {
        return Vec::new();
    }
    if let Ok(list) = serde_json::from_str::<Vec<String>>(trimmed) {
        return list
            .into_iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
    }
    Vec::new()
}

/// Serializes a `Ticket` deterministically to Markdown with a YAML 1.2 compatible frontmatter
/// (JSON-quoted strings ensure special characters, colons, quotes, and unicode round-trip cleanly).
pub fn serialize_ticket(ticket: &Ticket) -> String {
    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("id: {}\n", json_str(&ticket.id)));
    out.push_str(&format!("number: {}\n", ticket.number));
    out.push_str(&format!("title: {}\n", json_str(&ticket.title)));
    out.push_str(&format!("type: {}\n", enum_str(&ticket.ticket_type)));
    out.push_str(&format!("status: {}\n", json_str(&ticket.status)));
    out.push_str(&format!("priority: {}\n", enum_str(&ticket.priority)));
    out.push_str(&format!("order: {}\n", ticket.order));
    out.push_str(&format!("labels: {}\n", json_str_list(&ticket.labels)));
    if let Some(ref a) = ticket.assignee {
        out.push_str(&format!("assignee: {}\n", json_str(a)));
    }
    out.push_str(&format!("reporter: {}\n", json_str(&ticket.reporter)));
    if let Some(ref e) = ticket.epic_id {
        out.push_str(&format!("epic_id: {}\n", json_str(e)));
    }
    if let Some(ref s) = ticket.sprint_id {
        out.push_str(&format!("sprint_id: {}\n", json_str(s)));
    }
    if let Some(pts) = ticket.story_points {
        out.push_str(&format!("story_points: {pts}\n"));
    }
    if let Some(ref d) = ticket.due_date {
        out.push_str(&format!("due_date: {}\n", json_str(d)));
    }
    if let Some(ref b) = ticket.branch {
        out.push_str(&format!("branch: {}\n", json_str(b)));
    }
    if !ticket.linked_files.is_empty() {
        out.push_str(&format!(
            "linked_files: {}\n",
            json_str_list(&ticket.linked_files)
        ));
    }
    if !ticket.linked_commits.is_empty() {
        out.push_str(&format!(
            "linked_commits: {}\n",
            json_str_list(&ticket.linked_commits)
        ));
    }
    if !ticket.blocked_by.is_empty() {
        out.push_str(&format!(
            "blocked_by: {}\n",
            json_str_list(&ticket.blocked_by)
        ));
    }
    if let Some(ref lock) = ticket.agent_lock {
        if let Ok(json_lock) = serde_json::to_string(lock) {
            out.push_str(&format!("agent_lock: {json_lock}\n"));
        }
    }
    out.push_str(&format!("created_at: {}\n", json_str(&ticket.created_at)));
    out.push_str(&format!("updated_at: {}\n", json_str(&ticket.updated_at)));
    out.push_str("---\n\n");

    out.push_str(DESCRIPTION_HEADING);
    out.push('\n');
    let desc = ticket.description.trim_end_matches('\n');
    if !desc.is_empty() {
        out.push_str(desc);
        out.push('\n');
    }

    if !ticket.acceptance_criteria.is_empty() {
        out.push('\n');
        out.push_str(CRITERIA_HEADING);
        out.push('\n');
        for crit in &ticket.acceptance_criteria {
            let mark = if crit.done { "x" } else { " " };
            out.push_str(&format!(
                "- [{}] {}\n",
                mark,
                crit.text.replace('\n', " ").trim()
            ));
        }
    }

    if !ticket.comments.is_empty() {
        out.push('\n');
        out.push_str(ACTIVITY_HEADING);
        out.push('\n');
        for comment in &ticket.comments {
            let meta = CommentMeta {
                id: comment.id.clone(),
                author: comment.author.clone(),
                author_kind: comment.author_kind,
                kind: comment.kind,
                created_at: comment.created_at.clone(),
                files_changed: comment.files_changed.clone(),
                commits: comment.commits.clone(),
            };
            let meta_json = serde_json::to_string(&meta).unwrap_or_else(|_| "{}".to_string());
            out.push_str(&format!(
                "\n{COMMENT_META_PREFIX}{meta_json}{COMMENT_META_SUFFIX}\n"
            ));
            out.push_str(&format!(
                "### {} · {} ({})\n",
                comment.author,
                comment.created_at,
                enum_str(&comment.kind)
            ));
            let body = comment.body.trim_end_matches('\n');
            if !body.is_empty() {
                out.push_str(body);
                out.push('\n');
            }
            out.push_str("<!-- /nooki:comment -->\n");
        }
    }

    out
}

fn split_frontmatter(raw: &str) -> Result<(&str, &str), String> {
    let normalized = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    if !normalized.starts_with("---\n") && !normalized.starts_with("---\r\n") {
        return Err("Ticket Markdown manquant de frontmatter YAML".to_string());
    }
    let after_open = if let Some(rest) = normalized.strip_prefix("---\r\n") {
        rest
    } else {
        &normalized[4..]
    };

    let mut offset = 0;
    for line in after_open.split_inclusive('\n') {
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed == "---" {
            let fm = &after_open[..offset];
            let body = &after_open[offset + line.len()..];
            return Ok((fm, body));
        }
        offset += line.len();
    }
    Err("Frontmatter YAML du ticket non fermé (`---`)".to_string())
}

fn parse_criteria(section: &str) -> Vec<AcceptanceCriterion> {
    let mut items = Vec::new();
    for line in section.lines() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("- [x] ") {
            let text = rest.trim();
            if !text.is_empty() {
                items.push(AcceptanceCriterion {
                    text: text.to_string(),
                    done: true,
                });
            }
        } else if let Some(rest) = trimmed.strip_prefix("- [X] ") {
            let text = rest.trim();
            if !text.is_empty() {
                items.push(AcceptanceCriterion {
                    text: text.to_string(),
                    done: true,
                });
            }
        } else if let Some(rest) = trimmed.strip_prefix("- [ ] ") {
            let text = rest.trim();
            if !text.is_empty() {
                items.push(AcceptanceCriterion {
                    text: text.to_string(),
                    done: false,
                });
            }
        }
    }
    items
}

fn parse_activity(section: &str) -> Vec<TicketComment> {
    let mut comments = Vec::new();
    let mut rest = section;

    while let Some(start_idx) = rest.find(COMMENT_META_PREFIX) {
        let after_prefix = &rest[start_idx + COMMENT_META_PREFIX.len()..];
        let Some(meta_end_idx) = after_prefix.find(COMMENT_META_SUFFIX) else {
            break;
        };
        let meta_raw = after_prefix[..meta_end_idx].trim();
        let after_meta = &after_prefix[meta_end_idx + COMMENT_META_SUFFIX.len()..];
        let after_meta = after_meta
            .strip_prefix("\r\n")
            .or_else(|| after_meta.strip_prefix('\n'))
            .unwrap_or(after_meta);

        let end_marker = "<!-- /nooki:comment -->";
        let (chunk, next_rest) = if let Some(end_idx) = after_meta.find(end_marker) {
            (
                &after_meta[..end_idx],
                &after_meta[end_idx + end_marker.len()..],
            )
        } else {
            (after_meta, "")
        };

        if let Ok(meta) = serde_json::from_str::<CommentMeta>(meta_raw) {
            // Strip the generated human-readable heading line `### author · ts (kind)`
            let body = if let Some(stripped) = chunk.strip_prefix("### ") {
                if let Some(nl) = stripped.find('\n') {
                    &stripped[nl + 1..]
                } else {
                    ""
                }
            } else {
                chunk
            };
            comments.push(TicketComment {
                id: meta.id,
                author: meta.author,
                author_kind: meta.author_kind,
                kind: meta.kind,
                body: body.trim_end_matches(['\r', '\n']).to_string(),
                created_at: meta.created_at,
                files_changed: meta.files_changed,
                commits: meta.commits,
            });
        }
        rest = next_rest;
    }

    comments
}

/// Splits body into Description, Acceptance Criteria, and Activity sections while respecting
/// fenced code blocks so headings like `## Activity` inside a code fence are never misread.
fn split_body_sections(body: &str) -> (String, String, String) {
    #[derive(Clone, Copy, PartialEq, Eq)]
    enum Section {
        Description,
        Criteria,
        Activity,
    }

    let mut current = Section::Description;
    let mut description = Vec::new();
    let mut criteria = Vec::new();
    let mut activity = Vec::new();
    let mut in_fence = false;
    let mut seen_description_heading = false;

    for raw_line in body.lines() {
        let trimmed = raw_line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
        }
        if !in_fence {
            if trimmed == DESCRIPTION_HEADING
                && !seen_description_heading
                && description.iter().all(|l: &&str| l.trim().is_empty())
            {
                description.clear();
                current = Section::Description;
                seen_description_heading = true;
                continue;
            }
            if trimmed == CRITERIA_HEADING && current != Section::Activity {
                current = Section::Criteria;
                continue;
            }
            if trimmed == ACTIVITY_HEADING {
                current = Section::Activity;
                continue;
            }
        }
        match current {
            Section::Description => description.push(raw_line),
            Section::Criteria => criteria.push(raw_line),
            Section::Activity => activity.push(raw_line),
        }
    }

    (
        description.join("\n").trim_matches('\n').to_string(),
        criteria.join("\n"),
        activity.join("\n"),
    )
}

/// Parses a Markdown+YAML ticket file back into a `Ticket`.
pub fn parse_ticket(raw: &str, rel_path: &str) -> Result<Ticket, String> {
    let (fm, body) = split_frontmatter(raw)?;

    let mut ticket = Ticket {
        id: String::new(),
        number: 0,
        title: String::new(),
        ticket_type: TicketType::Task,
        status: "todo".to_string(),
        priority: TicketPriority::Medium,
        order: 0,
        labels: Vec::new(),
        assignee: None,
        reporter: "human".to_string(),
        epic_id: None,
        sprint_id: None,
        story_points: None,
        due_date: None,
        branch: None,
        linked_files: Vec::new(),
        linked_commits: Vec::new(),
        blocked_by: Vec::new(),
        agent_lock: None,
        description: String::new(),
        acceptance_criteria: Vec::new(),
        comments: Vec::new(),
        created_at: String::new(),
        updated_at: String::new(),
        file_path: rel_path.to_string(),
    };

    for line in fm.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, val)) = line.split_once(':') else {
            continue;
        };
        let key = key.trim();
        let val = val.trim();
        match key {
            "id" => ticket.id = parse_string(val),
            "number" => ticket.number = val.parse::<u32>().unwrap_or(0),
            "title" => ticket.title = parse_string(val),
            "type" => ticket.ticket_type = parse_enum(val, TicketType::Task),
            "status" => ticket.status = parse_string(val),
            "priority" => ticket.priority = parse_enum(val, TicketPriority::Medium),
            "order" => ticket.order = val.parse::<i64>().unwrap_or(0),
            "labels" => ticket.labels = parse_string_list(val),
            "assignee" => ticket.assignee = parse_opt_string(val),
            "reporter" => ticket.reporter = parse_string(val),
            "epic_id" => ticket.epic_id = parse_opt_string(val),
            "sprint_id" => ticket.sprint_id = parse_opt_string(val),
            "story_points" => ticket.story_points = val.parse::<u32>().ok(),
            "due_date" => ticket.due_date = parse_opt_string(val),
            "branch" => ticket.branch = parse_opt_string(val),
            "linked_files" => ticket.linked_files = parse_string_list(val),
            "linked_commits" => ticket.linked_commits = parse_string_list(val),
            "blocked_by" => ticket.blocked_by = parse_string_list(val),
            "agent_lock" => {
                ticket.agent_lock = serde_json::from_str::<AgentLock>(val).ok();
            }
            "created_at" => ticket.created_at = parse_string(val),
            "updated_at" => ticket.updated_at = parse_string(val),
            _ => {}
        }
    }

    if ticket.id.is_empty() {
        return Err(format!("Ticket sans `id`: {rel_path}"));
    }

    let (desc, crit_raw, act_raw) = split_body_sections(body);
    ticket.description = desc;
    ticket.acceptance_criteria = parse_criteria(&crit_raw);
    ticket.comments = parse_activity(&act_raw);

    Ok(ticket)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_rich_ticket_with_special_chars_and_code_fences() {
        let original = Ticket {
            id: "NOOKI-042".to_string(),
            number: 42,
            title: "Ajouter le tableau \"Kanban\" : priorité haute — éàü".to_string(),
            ticket_type: TicketType::Story,
            status: "in_progress".to_string(),
            priority: TicketPriority::High,
            order: 2000,
            labels: vec!["frontend".to_string(), "mcp".to_string()],
            assignee: Some("agent:antigravity".to_string()),
            reporter: "jessica".to_string(),
            epic_id: Some("NOOKI-001".to_string()),
            sprint_id: Some("sprint-1".to_string()),
            story_points: Some(5),
            due_date: Some("2026-12-31".to_string()),
            branch: Some("feat/NOOKI-042-kanban".to_string()),
            linked_files: vec![
                "src/App.tsx".to_string(),
                "crates/nooki-tickets/src/lib.rs".to_string(),
            ],
            linked_commits: vec!["abc1234".to_string()],
            blocked_by: vec!["NOOKI-010".to_string()],
            agent_lock: Some(AgentLock {
                agent: "antigravity".to_string(),
                claimed_at: "2026-12-28T18:00:00Z".to_string(),
                session_id: Some("sess-1".to_string()),
            }),
            description: "Contexte:\n```md\n## Activity\nfake heading inside fence\n```\nFin."
                .to_string(),
            acceptance_criteria: vec![
                AcceptanceCriterion {
                    text: "Afficher les colonnes WIP".to_string(),
                    done: true,
                },
                AcceptanceCriterion {
                    text: "Gérer le drag-and-drop".to_string(),
                    done: false,
                },
            ],
            comments: vec![TicketComment {
                id: "c1".to_string(),
                author: "antigravity".to_string(),
                author_kind: CommentAuthorKind::Agent,
                kind: CommentKind::ImplementationReport,
                body: "Terminé !\n```bash\ncargo test\n```".to_string(),
                created_at: "2026-12-28T18:10:00Z".to_string(),
                files_changed: vec!["src/App.tsx".to_string()],
                commits: vec!["abc1234".to_string()],
            }],
            created_at: "2026-12-28T17:00:00Z".to_string(),
            updated_at: "2026-12-28T18:10:00Z".to_string(),
            file_path: "tickets/NOOKI-042.md".to_string(),
        };

        let serialized = serialize_ticket(&original);
        let parsed = parse_ticket(&serialized, "tickets/NOOKI-042.md").unwrap();
        assert_eq!(parsed, original);
    }

    #[test]
    fn round_trips_minimal_ticket() {
        let minimal = Ticket {
            id: "APP-001".to_string(),
            number: 1,
            title: "Simple task".to_string(),
            ticket_type: TicketType::Task,
            status: "todo".to_string(),
            priority: TicketPriority::Medium,
            order: 1000,
            labels: Vec::new(),
            assignee: None,
            reporter: "human".to_string(),
            epic_id: None,
            sprint_id: None,
            story_points: None,
            due_date: None,
            branch: None,
            linked_files: Vec::new(),
            linked_commits: Vec::new(),
            blocked_by: Vec::new(),
            agent_lock: None,
            description: String::new(),
            acceptance_criteria: Vec::new(),
            comments: Vec::new(),
            created_at: "2026-12-28T17:00:00Z".to_string(),
            updated_at: "2026-12-28T17:00:00Z".to_string(),
            file_path: "tickets/APP-001.md".to_string(),
        };

        let serialized = serialize_ticket(&minimal);
        let parsed = parse_ticket(&serialized, "tickets/APP-001.md").unwrap();
        assert_eq!(parsed, minimal);
    }
}
