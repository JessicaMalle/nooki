use std::collections::BTreeSet;
use std::fs;
use std::path::Path;

use nooki_core::fsutil::resolve_safe_path;
use nooki_core::models::{SpaceEntry, SpaceKind};
use regex::Regex;
use walkdir::WalkDir;

use crate::grimoire::read_grimoire_meta;
use crate::models::{GlobalTodoItem, TodoItem};
use crate::notes::{index_grimoire, parse_note_metadata, write_note};

const DEFAULT_TASKS_FILE: &str = "taches.md";

fn task_line_regex() -> Regex {
    Regex::new(r"^(\s*[-*+]\s+\[)([ xX])(\]\s+)(.+)$").unwrap()
}

fn tag_regex() -> Regex {
    Regex::new(r"(?:^|[\s(])#([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]+)").unwrap()
}

fn due_date_regex() -> Regex {
    Regex::new(r"(?:@|📅\s*)(\d{4}-\d{2}-\d{2})\b").unwrap()
}

fn parse_task_line(
    rel_path: &str,
    note_title: &str,
    line_number: usize,
    line: &str,
    task_re: &Regex,
    tag_re: &Regex,
    due_re: &Regex,
) -> Option<TodoItem> {
    let cap = task_re.captures(line)?;
    let mark = cap.get(2)?.as_str();
    let body = cap.get(4)?.as_str().trim().to_string();
    if body.is_empty() {
        return None;
    }

    let completed = mark.eq_ignore_ascii_case("x");
    let mut tags = BTreeSet::new();
    for tcap in tag_re.captures_iter(&body) {
        if let Some(m) = tcap.get(1) {
            tags.insert(m.as_str().to_string());
        }
    }

    let due_date = due_re
        .captures(&body)
        .and_then(|c| c.get(1).map(|m| m.as_str().to_string()));

    Some(TodoItem {
        id: format!("{rel_path}:{line_number}"),
        path: rel_path.to_string(),
        note_title: note_title.to_string(),
        line_number,
        text: body,
        completed,
        tags: tags.into_iter().collect(),
        due_date,
    })
}

fn scan_file_for_tasks(
    rel_path: &str,
    content: &str,
    task_re: &Regex,
    tag_re: &Regex,
    due_re: &Regex,
    out: &mut Vec<TodoItem>,
) {
    let (note_title, _, _, _) = parse_note_metadata(rel_path, content);
    let mut in_fence = false;
    for (idx, line) in content.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        if let Some(item) = parse_task_line(
            rel_path,
            &note_title,
            idx + 1,
            line,
            task_re,
            tag_re,
            due_re,
        ) {
            out.push(item);
        }
    }
}

fn sort_todos(items: &mut [TodoItem]) {
    items.sort_by(|a, b| {
        a.completed
            .cmp(&b.completed)
            .then_with(|| match (&a.due_date, &b.due_date) {
                (Some(da), Some(db)) => da.cmp(db),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            })
            .then_with(|| a.path.cmp(&b.path))
            .then_with(|| a.line_number.cmp(&b.line_number))
    });
}

pub fn list_tasks(repo_path: &Path, assets_dir: &str) -> Result<Vec<TodoItem>, String> {
    let indexed = index_grimoire(repo_path, assets_dir)?;
    let task_re = task_line_regex();
    let tag_re = tag_regex();
    let due_re = due_date_regex();

    let mut items = Vec::new();
    for note in indexed {
        let abs = repo_path.join(&note.path);
        let Ok(content) = fs::read_to_string(&abs) else {
            continue;
        };
        scan_file_for_tasks(&note.path, &content, &task_re, &tag_re, &due_re, &mut items);
    }

    sort_todos(&mut items);
    Ok(items)
}

/// Scans a Code Project's documentation (`docs/**/*.md`) and root task/doc markdown files
/// (`TODO.md`, `README.md`, `ROADMAP.md`) for interactive Markdown tasks.
pub fn list_project_tasks(project_path: &Path) -> Result<Vec<TodoItem>, String> {
    if !project_path.is_dir() {
        return Ok(Vec::new());
    }
    let task_re = task_line_regex();
    let tag_re = tag_regex();
    let due_re = due_date_regex();
    let mut items = Vec::new();

    for root_file in ["TODO.md", "ROADMAP.md", "README.md"] {
        let abs = project_path.join(root_file);
        if abs.is_file() {
            if let Ok(content) = fs::read_to_string(&abs) {
                scan_file_for_tasks(root_file, &content, &task_re, &tag_re, &due_re, &mut items);
            }
        }
    }

    let docs_dir = project_path.join("docs");
    if docs_dir.is_dir() {
        for entry in WalkDir::new(&docs_dir).into_iter().flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if path
                .extension()
                .and_then(|s| s.to_str())
                .map(|e| !e.eq_ignore_ascii_case("md"))
                .unwrap_or(true)
            {
                continue;
            }
            let rel = path
                .strip_prefix(project_path)
                .unwrap_or(path)
                .to_string_lossy()
                .replace('\\', "/");
            if let Ok(content) = fs::read_to_string(path) {
                scan_file_for_tasks(&rel, &content, &task_re, &tag_re, &due_re, &mut items);
            }
        }
    }

    sort_todos(&mut items);
    Ok(items)
}

/// Aggregates tasks across all registered Grimoires and Code Projects.
pub fn list_global_tasks(spaces: &[SpaceEntry]) -> Vec<GlobalTodoItem> {
    let mut all = Vec::new();
    for space in spaces {
        let root = Path::new(&space.path);
        if !root.is_dir() {
            continue;
        }
        let todos = match space.kind {
            SpaceKind::Project => list_project_tasks(root).unwrap_or_default(),
            SpaceKind::Grimoire => {
                let meta = read_grimoire_meta(root);
                let assets = meta.assets_dir.as_deref().unwrap_or("assets");
                list_tasks(root, assets).unwrap_or_default()
            }
            SpaceKind::Sanctuary => continue,
        };
        let emoji = space.emoji.clone().unwrap_or_else(|| {
            if space.kind == SpaceKind::Project {
                "📚"
            } else {
                "📓"
            }
            .to_string()
        });
        for item in todos {
            all.push(GlobalTodoItem {
                space_id: space.id.clone(),
                space_name: space.name.clone(),
                space_kind: space.kind,
                space_emoji: emoji.clone(),
                item,
            });
        }
    }
    all.sort_by(|a, b| {
        a.item
            .completed
            .cmp(&b.item.completed)
            .then_with(|| match (&a.item.due_date, &b.item.due_date) {
                (Some(da), Some(db)) => da.cmp(db),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => std::cmp::Ordering::Equal,
            })
            .then_with(|| a.space_name.cmp(&b.space_name))
            .then_with(|| a.item.path.cmp(&b.item.path))
    });
    all
}

pub fn toggle_task(
    repo_path: &Path,
    rel_path: &str,
    line_number: usize,
) -> Result<TodoItem, String> {
    if line_number == 0 {
        return Err("Numéro de ligne invalide".to_string());
    }
    let abs = resolve_safe_path(repo_path, rel_path)?;
    let content =
        fs::read_to_string(&abs).map_err(|e| format!("Impossible de lire la note : {e}"))?;

    let had_trailing_newline = content.ends_with('\n');
    let mut lines: Vec<String> = content.lines().map(String::from).collect();
    if line_number > lines.len() {
        return Err("Ligne de tâche introuvable".to_string());
    }

    let target_idx = line_number - 1;
    let task_re = task_line_regex();
    let tag_re = tag_regex();
    let due_re = due_date_regex();

    let cap = task_re
        .captures(&lines[target_idx])
        .ok_or_else(|| "La ligne ciblée n'est pas une tâche Markdown".to_string())?;

    let prefix = cap.get(1).unwrap().as_str();
    let mark = cap.get(2).unwrap().as_str();
    let mid = cap.get(3).unwrap().as_str();
    let rest = cap.get(4).unwrap().as_str();

    let next_mark = if mark.eq_ignore_ascii_case("x") {
        " "
    } else {
        "x"
    };

    let updated_line = format!("{prefix}{next_mark}{mid}{rest}");
    lines[target_idx] = updated_line.clone();

    let mut next_content = lines.join("\n");
    if had_trailing_newline {
        next_content.push('\n');
    }
    write_note(repo_path, rel_path, &next_content)?;

    let (note_title, _, _, _) = parse_note_metadata(rel_path, &next_content);
    parse_task_line(
        rel_path,
        &note_title,
        line_number,
        &updated_line,
        &task_re,
        &tag_re,
        &due_re,
    )
    .ok_or_else(|| "Erreur de lecture de la tâche mise à jour".to_string())
}

pub fn add_task(
    repo_path: &Path,
    rel_path: Option<String>,
    text: &str,
    due_date: Option<String>,
    tags: &[String],
) -> Result<TodoItem, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("Le texte de la tâche est vide".to_string());
    }

    let target_rel = rel_path
        .map(|s| s.trim().trim_start_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_TASKS_FILE.to_string());

    let abs = resolve_safe_path(repo_path, &target_rel)?;
    let existing = if abs.exists() {
        fs::read_to_string(&abs).map_err(|e| format!("Impossible de lire la note : {e}"))?
    } else {
        "# Tâches\n\n".to_string()
    };

    let mut parts = vec![trimmed.to_string()];
    for tag in tags {
        let clean = tag.trim().trim_start_matches('#');
        if !clean.is_empty() && !trimmed.contains(&format!("#{clean}")) {
            parts.push(format!("#{clean}"));
        }
    }
    if let Some(due) = due_date.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        if !trimmed.contains(&format!("@{due}")) && !trimmed.contains(due) {
            parts.push(format!("@{due}"));
        }
    }

    let task_line = format!("- [ ] {}", parts.join(" "));
    let sep = if existing.is_empty() || existing.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    let next_content = format!("{existing}{sep}{task_line}\n");
    write_note(repo_path, &target_rel, &next_content)?;

    let line_number = next_content.lines().count();
    let (note_title, _, _, _) = parse_note_metadata(&target_rel, &next_content);
    let task_re = task_line_regex();
    let tag_re = tag_regex();
    let due_re = due_date_regex();

    parse_task_line(
        &target_rel,
        &note_title,
        line_number,
        &task_line,
        &task_re,
        &tag_re,
        &due_re,
    )
    .ok_or_else(|| "Impossible de créer la tâche".to_string())
}

pub fn delete_task(repo_path: &Path, rel_path: &str, line_number: usize) -> Result<(), String> {
    if line_number == 0 {
        return Err("Numéro de ligne invalide".to_string());
    }
    let abs = resolve_safe_path(repo_path, rel_path)?;
    let content =
        fs::read_to_string(&abs).map_err(|e| format!("Impossible de lire la note : {e}"))?;

    let had_trailing_newline = content.ends_with('\n');
    let mut lines: Vec<String> = content.lines().map(String::from).collect();
    if line_number > lines.len() {
        return Err("Ligne de tâche introuvable".to_string());
    }

    let target_idx = line_number - 1;
    let task_re = task_line_regex();
    if !task_re.is_match(&lines[target_idx]) {
        return Err("La ligne ciblée n'est pas une tâche Markdown".to_string());
    }

    lines.remove(target_idx);
    let mut next_content = lines.join("\n");
    if had_trailing_newline && !next_content.is_empty() {
        next_content.push('\n');
    }
    write_note(repo_path, rel_path, &next_content)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn aggregates_tasks_across_projects_and_grimoires() {
        let dir = tempdir().unwrap();
        let proj = dir.path().join("app");
        let grim = dir.path().join("notes");
        fs::create_dir_all(proj.join("docs")).unwrap();
        fs::create_dir_all(&grim).unwrap();

        fs::write(proj.join("TODO.md"), "- [ ] Ship v1 #release @2026-12-30\n").unwrap();
        fs::write(grim.join("daily.md"), "- [ ] Buy tea #perso @2026-12-28\n").unwrap();

        let spaces = vec![
            SpaceEntry {
                id: "p1".to_string(),
                kind: SpaceKind::Project,
                name: "App".to_string(),
                path: proj.to_string_lossy().to_string(),
                color: None,
                emoji: Some("🚀".to_string()),
                icon_file: None,
                lucide_icon: None,
                push_target: "__all__".to_string(),
                pinned: false,
                group_id: None,
                sort_order: 0,
                pinned_paths: vec![],
                auto_sync_enabled: false,
                auto_sync_interval_secs: 300,
                linked_grimoire_id: None,
                tickets_storage: nooki_core::models::TicketStorageMode::default(),
                last_opened_at: None,
            },
            SpaceEntry {
                id: "g1".to_string(),
                kind: SpaceKind::Grimoire,
                name: "Notes".to_string(),
                path: grim.to_string_lossy().to_string(),
                color: None,
                emoji: Some("📓".to_string()),
                icon_file: None,
                lucide_icon: None,
                push_target: "__all__".to_string(),
                pinned: false,
                group_id: None,
                sort_order: 0,
                pinned_paths: vec![],
                auto_sync_enabled: false,
                auto_sync_interval_secs: 300,
                linked_grimoire_id: None,
                tickets_storage: nooki_core::models::TicketStorageMode::default(),
                last_opened_at: None,
            },
        ];

        let global = list_global_tasks(&spaces);
        assert_eq!(global.len(), 2);
        // Earlier due date first
        assert_eq!(global[0].space_id, "g1");
        assert_eq!(global[1].space_id, "p1");
    }
}
