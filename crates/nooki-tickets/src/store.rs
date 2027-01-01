use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use chrono::Utc;
use nooki_core::config::{load_nooki_config, nooki_config_dir};
use nooki_core::fsutil::{ensure_private_dir, resolve_safe_path, write_atomic};
use nooki_core::models::{SpaceKind, TicketStorageMode};
use uuid::Uuid;

use crate::format::{parse_ticket, serialize_ticket};
use crate::models::{
    AddCommentInput, AgentLock, BlockerStatus, BoardConfig, BoardSnapshot, BoardStats,
    ColumnCategory, CommentAuthorKind, CommentKind, CompleteTicketInput, CreateTicketInput,
    MoveTicketResult, Ticket, TicketComment, TicketDetail, TicketFilter, TicketPriority,
    TicketType, UpdateTicketInput,
};

static BOARD_LOCK: Mutex<()> = Mutex::new(());

struct BoardGuard {
    file: fs::File,
    _guard: MutexGuard<'static, ()>,
}

impl Drop for BoardGuard {
    fn drop(&mut self) {
        // Unlock before releasing the mutex. On Unix a child process can still
        // hold a duplicate descriptor between fork and exec.
        let _ = self.file.unlock();
    }
}

fn lock_boards() -> Result<BoardGuard, String> {
    let guard = BOARD_LOCK
        .lock()
        .map_err(|_| "Verrou Kanban tickets corrompu".to_string())?;
    let lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(nooki_config_dir()?.join("boards.lock"))
        .map_err(|e| e.to_string())?;
    lock.try_lock()
        .map_err(|_| "Un autre processus modifie le tableau.".to_string())?;
    Ok(BoardGuard {
        file: lock,
        _guard: guard,
    })
}

type Bindings = std::collections::BTreeMap<PathBuf, [String; 2]>;
fn bindings() -> Result<Bindings, String> {
    match fs::read(nooki_config_dir()?.join("shared-boards.json")) {
        Ok(raw) => serde_json::from_slice(&raw).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Bindings::new()),
        Err(e) => Err(e.to_string()),
    }
}
fn canonical_board(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_owned())
}
fn check_writable(board: &Path) -> Result<(), String> {
    if bindings()?.contains_key(&canonical_board(board)) {
        return Err(
            "Tableau local en lecture seule. Utilise le tableau partagé dans Équipe.".into(),
        );
    }
    Ok(())
}
fn lock_writable(board: &Path) -> Result<BoardGuard, String> {
    let guard = lock_boards()?;
    check_writable(board)?;
    Ok(guard)
}

/// This association is per installation. It never writes metadata into the worktree.
pub fn shared_board(board: &Path) -> Result<Option<[String; 2]>, String> {
    Ok(bindings()?.remove(&canonical_board(board)))
}

pub fn set_shared_board(
    board: &Path,
    expected: Option<[String; 2]>,
    next: Option<[String; 2]>,
) -> Result<(), String> {
    let _guard = lock_boards()?;
    let mut map = bindings()?;
    let key = board
        .canonicalize()
        .map_err(|_| "Tableau local introuvable")?;
    if map.remove(&key) != expected {
        return Err("Association modifiée. Actualise le tableau.".into());
    }
    if let Some(target) = next {
        map.insert(key, target);
    }
    write_atomic(
        &nooki_config_dir()?.join("shared-boards.json"),
        &serde_json::to_vec_pretty(&map).map_err(|e| e.to_string())?,
        Some(0o600),
    )
}

fn now_iso() -> String {
    Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true)
}

/// Derives a Jira-style uppercase project key (2..=8 ASCII alphanumeric chars) from a name/path.
pub fn derive_project_key(name_or_path: &str) -> String {
    let base = Path::new(name_or_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(name_or_path);
    let cleaned: String = base
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .collect();
    if cleaned.len() >= 2 {
        cleaned.chars().take(6).collect()
    } else if cleaned.len() == 1 {
        format!("{cleaned}X")
    } else {
        "PROJ".to_string()
    }
}

pub fn repo_board_dir(repo_root: &Path) -> PathBuf {
    repo_root.join(".nooki")
}

pub fn private_board_dir(space_id: &str) -> Result<PathBuf, String> {
    let safe_id: String = space_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if safe_id.is_empty() {
        return Err("Identifiant d'espace invalide pour le board privé".to_string());
    }
    let dir = nooki_config_dir()?.join("boards").join(safe_id);
    Ok(dir)
}

pub fn resolve_board_dir(
    repo_root: &Path,
    space_id: Option<&str>,
    mode: TicketStorageMode,
) -> Result<PathBuf, String> {
    match mode {
        TicketStorageMode::Repo => Ok(repo_board_dir(repo_root)),
        TicketStorageMode::Private => {
            let sid = space_id.ok_or_else(|| {
                "space_id requis pour résoudre le board privé hors-Git".to_string()
            })?;
            private_board_dir(sid)
        }
    }
}

/// Resolves the active board directory, storage mode, and project name for a repository path
/// (used by MCP server & CLI). Checks Nooki's config to honor `tickets_storage: private` automatically.
pub fn resolve_project_board_location(
    repo_root: &Path,
) -> Result<(PathBuf, TicketStorageMode, String), String> {
    let canon_repo = fs::canonicalize(repo_root).unwrap_or_else(|_| repo_root.to_path_buf());
    let fallback_name = repo_root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("project")
        .to_string();

    if let Ok(cfg) = load_nooki_config() {
        for space in cfg.spaces.iter().filter(|s| s.kind == SpaceKind::Project) {
            let space_canon =
                fs::canonicalize(&space.path).unwrap_or_else(|_| PathBuf::from(&space.path));
            let linked = cfg.project_layouts.get(&space.id).is_some_and(|layout| {
                layout
                    .roots
                    .iter()
                    .any(|root| Path::new(&root.path) == canon_repo)
            });
            if space_canon == canon_repo || linked {
                let dir = resolve_board_dir(&space_canon, Some(&space.id), space.tickets_storage)?;
                return Ok((dir, space.tickets_storage, space.name.clone()));
            }
        }
    }

    Ok((
        repo_board_dir(repo_root),
        TicketStorageMode::Repo,
        fallback_name,
    ))
}

fn board_config_path(board_dir: &Path) -> PathBuf {
    board_dir.join("board.json")
}

fn tickets_dir(board_dir: &Path) -> PathBuf {
    board_dir.join("tickets")
}

fn format_ticket_id(project_key: &str, number: u32) -> String {
    format!("{project_key}-{number:03}")
}

fn normalize_ticket_id(id: &str) -> String {
    id.trim().to_ascii_uppercase()
}

fn dedupe_push(target: &mut Vec<String>, items: &[String]) {
    let mut seen: HashSet<String> = target.iter().cloned().collect();
    for item in items {
        let trimmed = item.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
            target.push(trimmed.to_string());
        }
    }
}

pub fn load_board_config(board_dir: &Path, project_name_hint: &str) -> BoardConfig {
    let path = board_config_path(board_dir);
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<BoardConfig>(&raw) {
            return cfg;
        }
    }
    BoardConfig::default_for_key(derive_project_key(project_name_hint))
}

pub fn ensure_board_initialized(
    board_dir: &Path,
    project_name_hint: &str,
) -> Result<BoardConfig, String> {
    check_writable(board_dir)?;
    let cfg_path = board_config_path(board_dir);
    let t_dir = tickets_dir(board_dir);
    if cfg_path.is_file() {
        fs::create_dir_all(&t_dir)
            .map_err(|e| format!("Impossible de créer le dossier tickets: {e}"))?;
        let raw = fs::read_to_string(&cfg_path)
            .map_err(|e| format!("Impossible de lire board.json: {e}"))?;
        let cfg: BoardConfig =
            serde_json::from_str(&raw).map_err(|e| format!("board.json invalide: {e}"))?;
        return Ok(cfg);
    }

    fs::create_dir_all(&t_dir)
        .map_err(|e| format!("Impossible de créer le dossier tickets: {e}"))?;
    let cfg = BoardConfig::default_for_key(derive_project_key(project_name_hint));
    write_board_config_unchecked(board_dir, &cfg)?;
    Ok(cfg)
}

fn write_board_config_unchecked(board_dir: &Path, cfg: &BoardConfig) -> Result<(), String> {
    let serialized = serde_json::to_string_pretty(cfg)
        .map_err(|e| format!("Sérialisation board.json impossible: {e}"))?;
    write_atomic(&board_config_path(board_dir), serialized.as_bytes(), None)
}

pub fn save_board_config(board_dir: &Path, cfg: &BoardConfig) -> Result<BoardConfig, String> {
    let _guard = lock_writable(board_dir)?;
    let mut sanitized = cfg.clone();
    let key = derive_project_key(&sanitized.project_key);
    sanitized.project_key = key;
    if sanitized.columns.is_empty() {
        sanitized.columns = crate::models::default_columns();
    }
    sanitized.columns.sort_by_key(|c| c.order);
    for (idx, col) in sanitized.columns.iter_mut().enumerate() {
        col.order = idx as i32;
        if col.id.trim().is_empty() {
            col.id = format!("col_{}", idx + 1);
        }
    }
    fs::create_dir_all(tickets_dir(board_dir))
        .map_err(|e| format!("Impossible de créer le dossier tickets: {e}"))?;
    write_board_config_unchecked(board_dir, &sanitized)?;
    Ok(sanitized)
}

fn write_ticket_file(board_dir: &Path, ticket: &Ticket) -> Result<String, String> {
    let t_dir = tickets_dir(board_dir);
    fs::create_dir_all(&t_dir)
        .map_err(|e| format!("Impossible de créer le dossier tickets: {e}"))?;
    let rel_path = if ticket.file_path.trim().is_empty() {
        format!("tickets/{}.md", ticket.id)
    } else {
        ticket.file_path.clone()
    };
    let abs = resolve_safe_path(board_dir, &rel_path)?;
    let content = serialize_ticket(ticket);
    write_atomic(&abs, content.as_bytes(), None)?;
    Ok(rel_path)
}

fn read_all_tickets_unchecked(board_dir: &Path) -> Vec<Ticket> {
    let t_dir = tickets_dir(board_dir);
    if !t_dir.is_dir() {
        return Vec::new();
    }
    let mut tickets = Vec::new();
    let Ok(entries) = fs::read_dir(&t_dir) else {
        return Vec::new();
    };
    for entry in entries.flatten() {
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
        let Some(file_name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let rel = format!("tickets/{file_name}");
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(ticket) = parse_ticket(&raw, &rel) {
                tickets.push(ticket);
            }
        }
    }
    tickets.sort_by(|a, b| {
        a.status
            .cmp(&b.status)
            .then_with(|| a.order.cmp(&b.order))
            .then_with(|| a.number.cmp(&b.number))
    });
    tickets
}

fn find_ticket_unchecked(board_dir: &Path, ticket_id: &str) -> Result<Ticket, String> {
    let target = normalize_ticket_id(ticket_id);
    let all = read_all_tickets_unchecked(board_dir);
    all.into_iter()
        .find(|t| normalize_ticket_id(&t.id) == target)
        .ok_or_else(|| format!("Ticket introuvable: {ticket_id}"))
}

fn is_ticket_blocked(
    ticket: &Ticket,
    all_map: &HashMap<String, &Ticket>,
    cfg: &BoardConfig,
) -> bool {
    ticket.blocked_by.iter().any(|bid| {
        let key = normalize_ticket_id(bid);
        match all_map.get(&key) {
            Some(blocker) => !cfg.is_done_status(&blocker.status),
            None => false,
        }
    })
}

fn compute_stats(tickets: &[Ticket], cfg: &BoardConfig) -> BoardStats {
    let mut by_status: HashMap<String, usize> = HashMap::new();
    for col in &cfg.columns {
        by_status.insert(col.id.clone(), 0);
    }
    let all_map: HashMap<String, &Ticket> = tickets
        .iter()
        .map(|t| (normalize_ticket_id(&t.id), t))
        .collect();

    let mut blocked_count = 0;
    let mut locked_count = 0;
    let mut ready_count = 0;

    for t in tickets {
        *by_status.entry(t.status.clone()).or_insert(0) += 1;
        let blocked = is_ticket_blocked(t, &all_map, cfg);
        let locked = t.agent_lock.is_some();
        if blocked {
            blocked_count += 1;
        }
        if locked {
            locked_count += 1;
        }
        let is_todo_cat = cfg
            .column_by_id(&t.status)
            .map(|c| c.category == ColumnCategory::Todo)
            .unwrap_or(false);
        if is_todo_cat && !blocked && !locked {
            ready_count += 1;
        }
    }

    BoardStats {
        total: tickets.len(),
        by_status,
        blocked_count,
        locked_count,
        ready_count,
    }
}

fn matches_filter(
    ticket: &Ticket,
    filter: &TicketFilter,
    all_map: &HashMap<String, &Ticket>,
    cfg: &BoardConfig,
) -> bool {
    if let Some(ref st) = filter.status {
        if ticket.status != *st {
            return false;
        }
    }
    if filter.include_done == Some(false) && cfg.is_done_status(&ticket.status) {
        return false;
    }
    if let Some(tt) = filter.ticket_type {
        if ticket.ticket_type != tt {
            return false;
        }
    }
    if let Some(pr) = filter.priority {
        if ticket.priority != pr {
            return false;
        }
    }
    if let Some(ref lbl) = filter.label {
        let needle = lbl.trim().to_ascii_lowercase();
        if !ticket
            .labels
            .iter()
            .any(|l| l.to_ascii_lowercase() == needle)
        {
            return false;
        }
    }
    if let Some(ref sprint) = filter.sprint_id {
        if sprint == "__backlog__" {
            if ticket.sprint_id.is_some() {
                return false;
            }
        } else if ticket.sprint_id.as_deref() != Some(sprint.as_str()) {
            return false;
        }
    }
    if let Some(ref assignee) = filter.assignee {
        if assignee == "__unassigned__" {
            if ticket.assignee.is_some() {
                return false;
            }
        } else if !ticket
            .assignee
            .as_deref()
            .map(|a| a.eq_ignore_ascii_case(assignee))
            .unwrap_or(false)
        {
            return false;
        }
    }
    if let Some(ref epic) = filter.epic_id {
        if ticket.epic_id.as_deref().map(normalize_ticket_id) != Some(normalize_ticket_id(epic)) {
            return false;
        }
    }
    if filter.only_ready == Some(true) {
        let is_todo_cat = cfg
            .column_by_id(&ticket.status)
            .map(|c| c.category == ColumnCategory::Todo)
            .unwrap_or(false);
        if !is_todo_cat || ticket.agent_lock.is_some() || is_ticket_blocked(ticket, all_map, cfg) {
            return false;
        }
    }
    if let Some(ref q) = filter.search {
        let q = q.trim().to_ascii_lowercase();
        if !q.is_empty() {
            let hay = format!(
                "{} {} {} {} {}",
                ticket.id,
                ticket.title,
                ticket.description,
                ticket.labels.join(" "),
                ticket.assignee.as_deref().unwrap_or("")
            )
            .to_ascii_lowercase();
            if !hay.contains(&q) {
                return false;
            }
        }
    }
    true
}

pub fn load_board_snapshot(
    board_dir: &Path,
    storage_mode: TicketStorageMode,
    project_name_hint: &str,
    filter: Option<&TicketFilter>,
) -> Result<BoardSnapshot, String> {
    let cfg = load_board_config(board_dir, project_name_hint);
    let all_tickets = read_all_tickets_unchecked(board_dir);
    let stats = compute_stats(&all_tickets, &cfg);

    let filtered = if let Some(f) = filter {
        let all_map: HashMap<String, &Ticket> = all_tickets
            .iter()
            .map(|t| (normalize_ticket_id(&t.id), t))
            .collect();
        all_tickets
            .iter()
            .filter(|t| matches_filter(t, f, &all_map, &cfg))
            .cloned()
            .collect()
    } else {
        all_tickets
    };

    Ok(BoardSnapshot {
        config: cfg,
        storage_mode,
        board_dir: board_dir.to_string_lossy().to_string(),
        tickets: filtered,
        stats,
    })
}

pub fn get_ticket_detail(
    board_dir: &Path,
    project_name_hint: &str,
    ticket_id: &str,
) -> Result<TicketDetail, String> {
    let cfg = load_board_config(board_dir, project_name_hint);
    let all = read_all_tickets_unchecked(board_dir);
    let target_norm = normalize_ticket_id(ticket_id);
    let ticket = all
        .iter()
        .find(|t| normalize_ticket_id(&t.id) == target_norm)
        .cloned()
        .ok_or_else(|| format!("Ticket introuvable: {ticket_id}"))?;

    let all_map: HashMap<String, &Ticket> = all
        .iter()
        .map(|t| (normalize_ticket_id(&t.id), t))
        .collect();

    let mut blockers = Vec::new();
    let mut is_blocked = false;
    for bid in &ticket.blocked_by {
        let bnorm = normalize_ticket_id(bid);
        if let Some(bt) = all_map.get(&bnorm) {
            let done = cfg.is_done_status(&bt.status);
            if !done {
                is_blocked = true;
            }
            blockers.push(BlockerStatus {
                id: bt.id.clone(),
                title: bt.title.clone(),
                status: bt.status.clone(),
                done,
            });
        }
    }

    let children: Vec<Ticket> = all
        .iter()
        .filter(|t| t.epic_id.as_deref().map(normalize_ticket_id) == Some(target_norm.clone()))
        .cloned()
        .collect();

    Ok(TicketDetail {
        ticket,
        blockers,
        children,
        is_blocked,
    })
}

pub fn create_ticket(
    board_dir: &Path,
    project_name_hint: &str,
    input: CreateTicketInput,
) -> Result<Ticket, String> {
    let _guard = lock_writable(board_dir)?;
    let title = input.title.trim();
    if title.is_empty() {
        return Err("Le titre du ticket est obligatoire".to_string());
    }

    let mut cfg = ensure_board_initialized(board_dir, project_name_hint)?;
    let existing = read_all_tickets_unchecked(board_dir);

    let max_existing = existing.iter().map(|t| t.number).max().unwrap_or(0);
    let mut number = cfg.next_number.max(max_existing + 1);
    let existing_ids: HashSet<String> = existing
        .iter()
        .map(|t| normalize_ticket_id(&t.id))
        .collect();
    let mut id = format_ticket_id(&cfg.project_key, number);
    while existing_ids.contains(&normalize_ticket_id(&id)) {
        number += 1;
        id = format_ticket_id(&cfg.project_key, number);
    }
    cfg.next_number = number + 1;

    // New tickets always start in the Backlog column (ignoring any requested status).
    let status = cfg.default_status_for_new_ticket();

    let max_order = existing
        .iter()
        .filter(|t| t.status == status)
        .map(|t| t.order)
        .max()
        .unwrap_or(0);

    let now = now_iso();
    let rel_path = format!("tickets/{id}.md");
    let ticket = Ticket {
        id: id.clone(),
        number,
        title: title.to_string(),
        ticket_type: input.ticket_type.unwrap_or(TicketType::Task),
        status,
        priority: input.priority.unwrap_or(TicketPriority::Medium),
        order: max_order + 1000,
        labels: input.labels.unwrap_or_default(),
        assignee: input.assignee.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        }),
        reporter: input
            .reporter
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "human".to_string()),
        epic_id: input.epic_id.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        }),
        sprint_id: input.sprint_id.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        }),
        story_points: input.story_points,
        due_date: input.due_date.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        }),
        branch: input.branch.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        }),
        linked_files: input.linked_files.unwrap_or_default(),
        linked_commits: Vec::new(),
        blocked_by: input.blocked_by.unwrap_or_default(),
        agent_lock: None,
        description: input.description.unwrap_or_default(),
        acceptance_criteria: input.acceptance_criteria.unwrap_or_default(),
        comments: Vec::new(),
        created_at: now.clone(),
        updated_at: now,
        file_path: rel_path,
    };

    write_ticket_file(board_dir, &ticket)?;
    write_board_config_unchecked(board_dir, &cfg)?;
    Ok(ticket)
}

pub fn update_ticket(
    board_dir: &Path,
    project_name_hint: &str,
    ticket_id: &str,
    patch: UpdateTicketInput,
) -> Result<Ticket, String> {
    let _guard = lock_writable(board_dir)?;
    let cfg = load_board_config(board_dir, project_name_hint);
    let mut ticket = find_ticket_unchecked(board_dir, ticket_id)?;

    if let Some(title) = patch.title {
        let trimmed = title.trim();
        if !trimmed.is_empty() {
            ticket.title = trimmed.to_string();
        }
    }
    if let Some(tt) = patch.ticket_type {
        ticket.ticket_type = tt;
    }
    if let Some(pr) = patch.priority {
        ticket.priority = pr;
    }
    if let Some(st) = patch.status {
        if cfg.column_by_id(&st).is_none() {
            return Err(format!("Colonne inconnue: {st}"));
        }
        ticket.status = st;
    }
    if let Some(order) = patch.order {
        ticket.order = order;
    }
    if let Some(desc) = patch.description {
        ticket.description = desc;
    }
    if let Some(criteria) = patch.acceptance_criteria {
        ticket.acceptance_criteria = criteria;
    }
    if let Some(idx) = patch.toggle_criterion_index {
        let crit = ticket
            .acceptance_criteria
            .get_mut(idx)
            .ok_or_else(|| format!("Critère d'acceptation #{idx} introuvable"))?;
        crit.done = !crit.done;
    }
    if let Some(labels) = patch.labels {
        ticket.labels = labels;
    }
    if let Some(assignee) = patch.assignee {
        ticket.assignee = assignee.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
    }
    if let Some(epic) = patch.epic_id {
        ticket.epic_id = epic.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
    }
    if let Some(sprint) = patch.sprint_id {
        ticket.sprint_id = sprint.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
    }
    if let Some(pts) = patch.story_points {
        ticket.story_points = pts;
    }
    if let Some(due) = patch.due_date {
        ticket.due_date = due.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
    }
    if let Some(branch) = patch.branch {
        ticket.branch = branch.and_then(|s| {
            let t = s.trim().to_string();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
    }
    if let Some(files) = patch.linked_files {
        ticket.linked_files = files;
    }
    if let Some(commits) = patch.linked_commits {
        ticket.linked_commits = commits;
    }
    if let Some(blocked) = patch.blocked_by {
        ticket.blocked_by = blocked
            .into_iter()
            .filter(|id| normalize_ticket_id(id) != normalize_ticket_id(&ticket.id))
            .collect();
    }

    ticket.updated_at = now_iso();
    write_ticket_file(board_dir, &ticket)?;
    Ok(ticket)
}

pub fn move_ticket(
    board_dir: &Path,
    project_name_hint: &str,
    ticket_id: &str,
    target_status: &str,
    target_order: Option<i64>,
    comment: Option<String>,
    author: Option<String>,
) -> Result<MoveTicketResult, String> {
    let _guard = lock_writable(board_dir)?;
    let cfg = load_board_config(board_dir, project_name_hint);
    let Some(col) = cfg.column_by_id(target_status) else {
        return Err(format!("Colonne cible inconnue: {target_status}"));
    };

    let all = read_all_tickets_unchecked(board_dir);
    let mut ticket = all
        .iter()
        .find(|t| normalize_ticket_id(&t.id) == normalize_ticket_id(ticket_id))
        .cloned()
        .ok_or_else(|| format!("Ticket introuvable: {ticket_id}"))?;

    let prev_status = ticket.status.clone();
    let count_in_target = all
        .iter()
        .filter(|t| t.status == target_status && t.id != ticket.id)
        .count();

    let wip_warning = col.wip_limit.and_then(|limit| {
        if count_in_target + 1 > limit {
            Some(format!(
                "Limite WIP dépassée pour « {} » ({}/{})",
                col.name,
                count_in_target + 1,
                limit
            ))
        } else {
            None
        }
    });

    ticket.status = target_status.to_string();
    ticket.order = target_order.unwrap_or_else(|| {
        all.iter()
            .filter(|t| t.status == target_status && t.id != ticket.id)
            .map(|t| t.order)
            .max()
            .unwrap_or(0)
            + 1000
    });

    let now = now_iso();
    if prev_status != target_status {
        let who = author
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "human".to_string());
        let note = comment
            .map(|c| c.trim().to_string())
            .filter(|c| !c.is_empty());
        let body = match note {
            Some(n) => format!("`{prev_status}` → `{target_status}`\n\n{n}"),
            None => format!("`{prev_status}` → `{target_status}`"),
        };
        ticket.comments.push(TicketComment {
            id: Uuid::new_v4().to_string(),
            author: who,
            author_kind: CommentAuthorKind::Human,
            kind: CommentKind::StatusChange,
            body,
            created_at: now.clone(),
            files_changed: Vec::new(),
            commits: Vec::new(),
        });
    }

    ticket.updated_at = now;
    write_ticket_file(board_dir, &ticket)?;

    Ok(MoveTicketResult {
        ticket,
        wip_warning,
    })
}

pub fn reorder_column_tickets(
    board_dir: &Path,
    project_name_hint: &str,
    status: &str,
    ordered_ids: &[String],
) -> Result<(), String> {
    let _guard = lock_writable(board_dir)?;
    let cfg = load_board_config(board_dir, project_name_hint);
    if cfg.column_by_id(status).is_none() {
        return Err(format!("Colonne inconnue: {status}"));
    }

    let all = read_all_tickets_unchecked(board_dir);
    let mut by_id: HashMap<String, Ticket> = all
        .into_iter()
        .map(|t| (normalize_ticket_id(&t.id), t))
        .collect();
    let now = now_iso();

    for (idx, raw_id) in ordered_ids.iter().enumerate() {
        let key = normalize_ticket_id(raw_id);
        if let Some(ticket) = by_id.get_mut(&key) {
            let new_order = ((idx + 1) * 1000) as i64;
            if ticket.status != status || ticket.order != new_order {
                ticket.status = status.to_string();
                ticket.order = new_order;
                ticket.updated_at = now.clone();
                write_ticket_file(board_dir, ticket)?;
            }
        }
    }
    Ok(())
}

pub fn delete_ticket(board_dir: &Path, ticket_id: &str) -> Result<(), String> {
    let _guard = lock_writable(board_dir)?;
    let all = read_all_tickets_unchecked(board_dir);
    let target_norm = normalize_ticket_id(ticket_id);
    let target = all
        .iter()
        .find(|t| normalize_ticket_id(&t.id) == target_norm)
        .ok_or_else(|| format!("Ticket introuvable: {ticket_id}"))?;

    let abs = resolve_safe_path(board_dir, &target.file_path)?;
    if abs.is_file() {
        fs::remove_file(&abs).map_err(|e| format!("Impossible de supprimer le ticket: {e}"))?;
    }

    // Clean up references in other tickets
    let now = now_iso();
    for mut other in all {
        if normalize_ticket_id(&other.id) == target_norm {
            continue;
        }
        let mut changed = false;
        let prev_len = other.blocked_by.len();
        other
            .blocked_by
            .retain(|b| normalize_ticket_id(b) != target_norm);
        if other.blocked_by.len() != prev_len {
            changed = true;
        }
        if other.epic_id.as_deref().map(normalize_ticket_id) == Some(target_norm.clone()) {
            other.epic_id = None;
            changed = true;
        }
        if changed {
            other.updated_at = now.clone();
            let _ = write_ticket_file(board_dir, &other);
        }
    }

    Ok(())
}

pub fn claim_ticket(
    board_dir: &Path,
    project_name_hint: &str,
    ticket_id: &str,
    agent_name: &str,
    branch: Option<String>,
    force: bool,
) -> Result<Ticket, String> {
    let _guard = lock_writable(board_dir)?;
    let agent = agent_name.trim();
    if agent.is_empty() {
        return Err("Le nom de l'agent (`agent_name`) est obligatoire".to_string());
    }
    let cfg = load_board_config(board_dir, project_name_hint);
    let all = read_all_tickets_unchecked(board_dir);
    let all_map: HashMap<String, &Ticket> = all
        .iter()
        .map(|t| (normalize_ticket_id(&t.id), t))
        .collect();

    let mut ticket = all
        .iter()
        .find(|t| normalize_ticket_id(&t.id) == normalize_ticket_id(ticket_id))
        .cloned()
        .ok_or_else(|| format!("Ticket introuvable: {ticket_id}"))?;

    if !force {
        if let Some(ref existing_lock) = ticket.agent_lock {
            if !existing_lock.agent.eq_ignore_ascii_case(agent) {
                return Err(format!(
                    "Ticket {} déjà verrouillé par l'agent `{}` depuis {}. Utilise `force: true` uniquement avec accord explicite de l'utilisateur.",
                    ticket.id, existing_lock.agent, existing_lock.claimed_at
                ));
            }
        }
        let open_blockers: Vec<String> = ticket
            .blocked_by
            .iter()
            .filter(|bid| {
                all_map
                    .get(&normalize_ticket_id(bid))
                    .map(|bt| !cfg.is_done_status(&bt.status))
                    .unwrap_or(false)
            })
            .cloned()
            .collect();
        if !open_blockers.is_empty() {
            return Err(format!(
                "Ticket {} est bloqué par des tickets non terminés: {}",
                ticket.id,
                open_blockers.join(", ")
            ));
        }
    }

    let now = now_iso();
    let prev_status = ticket.status.clone();
    if let Some(in_prog) = cfg.first_in_progress_column_id() {
        let is_currently_todo = cfg
            .column_by_id(&ticket.status)
            .map(|c| c.category == ColumnCategory::Todo)
            .unwrap_or(true);
        if is_currently_todo {
            ticket.status = in_prog.to_string();
        }
    }

    ticket.agent_lock = Some(AgentLock {
        agent: agent.to_string(),
        claimed_at: now.clone(),
        session_id: None,
    });
    ticket.assignee = Some(format!("agent:{agent}"));
    if let Some(b) = branch
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
    {
        ticket.branch = Some(b);
    }

    let body = if prev_status != ticket.status {
        format!(
            "Pris en charge par `{agent}` (`{prev_status}` → `{}`)",
            ticket.status
        )
    } else {
        format!("Pris en charge par `{agent}`")
    };
    ticket.comments.push(TicketComment {
        id: Uuid::new_v4().to_string(),
        author: agent.to_string(),
        author_kind: CommentAuthorKind::Agent,
        kind: CommentKind::Claimed,
        body,
        created_at: now.clone(),
        files_changed: Vec::new(),
        commits: Vec::new(),
    });
    ticket.updated_at = now;
    write_ticket_file(board_dir, &ticket)?;
    Ok(ticket)
}

pub fn release_ticket_lock(
    board_dir: &Path,
    ticket_id: &str,
    reason: Option<String>,
) -> Result<Ticket, String> {
    let _guard = lock_writable(board_dir)?;
    let mut ticket = find_ticket_unchecked(board_dir, ticket_id)?;
    let prev_agent = ticket.agent_lock.take().map(|l| l.agent);
    let now = now_iso();
    if let Some(agent) = prev_agent {
        let body = match reason
            .map(|r| r.trim().to_string())
            .filter(|r| !r.is_empty())
        {
            Some(r) => format!("Verrou de `{agent}` libéré : {r}"),
            None => format!("Verrou de `{agent}` libéré"),
        };
        ticket.comments.push(TicketComment {
            id: Uuid::new_v4().to_string(),
            author: "human".to_string(),
            author_kind: CommentAuthorKind::Human,
            kind: CommentKind::Comment,
            body,
            created_at: now.clone(),
            files_changed: Vec::new(),
            commits: Vec::new(),
        });
    }
    ticket.updated_at = now;
    write_ticket_file(board_dir, &ticket)?;
    Ok(ticket)
}

pub fn add_comment(
    board_dir: &Path,
    ticket_id: &str,
    input: AddCommentInput,
) -> Result<Ticket, String> {
    let _guard = lock_writable(board_dir)?;
    let body = input.body.trim();
    if body.is_empty() {
        return Err("Le contenu du commentaire est vide".to_string());
    }
    let mut ticket = find_ticket_unchecked(board_dir, ticket_id)?;
    let now = now_iso();
    ticket.comments.push(TicketComment {
        id: Uuid::new_v4().to_string(),
        author: input
            .author
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "human".to_string()),
        author_kind: input.author_kind.unwrap_or(CommentAuthorKind::Human),
        kind: input.kind.unwrap_or(CommentKind::Comment),
        body: body.to_string(),
        created_at: now.clone(),
        files_changed: input.files_changed.unwrap_or_default(),
        commits: input.commits.unwrap_or_default(),
    });
    ticket.updated_at = now;
    write_ticket_file(board_dir, &ticket)?;
    Ok(ticket)
}

pub fn complete_ticket(
    board_dir: &Path,
    project_name_hint: &str,
    ticket_id: &str,
    input: CompleteTicketInput,
) -> Result<Ticket, String> {
    let _guard = lock_writable(board_dir)?;
    let summary = input.summary.trim();
    if summary.is_empty() {
        return Err("Le résumé d'implémentation (`summary`) est obligatoire".to_string());
    }
    let cfg = load_board_config(board_dir, project_name_hint);
    let mut ticket = find_ticket_unchecked(board_dir, ticket_id)?;

    let target_status = input
        .target_status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && cfg.column_by_id(s).is_some())
        .map(String::from)
        .unwrap_or_else(|| {
            if cfg.column_by_id("in_review").is_some() {
                "in_review".to_string()
            } else {
                cfg.first_done_column_id()
                    .map(String::from)
                    .unwrap_or_else(|| ticket.status.clone())
            }
        });

    let files_changed = input.files_changed.unwrap_or_default();
    let commits = input.commits.unwrap_or_default();
    dedupe_push(&mut ticket.linked_files, &files_changed);
    dedupe_push(&mut ticket.linked_commits, &commits);

    if input.check_all_criteria == Some(true) {
        for c in &mut ticket.acceptance_criteria {
            c.done = true;
        }
    }

    let author = input
        .agent_name
        .filter(|s| !s.trim().is_empty())
        .or_else(|| ticket.agent_lock.as_ref().map(|l| l.agent.clone()))
        .unwrap_or_else(|| "agent".to_string());

    let mut report_body = summary.to_string();
    if let Some(tests) = input
        .tests_run
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        report_body.push_str(&format!("\n\n**Tests:** `{tests}`"));
    }

    let now = now_iso();
    ticket.agent_lock = None;
    ticket.status = target_status;
    ticket.comments.push(TicketComment {
        id: Uuid::new_v4().to_string(),
        author,
        author_kind: CommentAuthorKind::Agent,
        kind: CommentKind::ImplementationReport,
        body: report_body,
        created_at: now.clone(),
        files_changed,
        commits,
    });
    ticket.updated_at = now;
    write_ticket_file(board_dir, &ticket)?;
    Ok(ticket)
}

/// Copies `board.json` and `tickets/*.md` atomically from `from_mode` to `to_mode`, then removes
/// the source board files only once all copies succeed.
pub fn migrate_storage_mode(
    repo_root: &Path,
    space_id: &str,
    from_mode: TicketStorageMode,
    to_mode: TicketStorageMode,
) -> Result<PathBuf, String> {
    let _guard = lock_boards()?;
    let from_dir = resolve_board_dir(repo_root, Some(space_id), from_mode)?;
    let to_dir = resolve_board_dir(repo_root, Some(space_id), to_mode)?;

    check_writable(&from_dir)?;
    check_writable(&to_dir)?;
    if from_mode == to_mode || from_dir == to_dir {
        return Ok(to_dir);
    }

    if to_mode == TicketStorageMode::Private {
        ensure_private_dir(&to_dir)?;
    } else {
        fs::create_dir_all(&to_dir)
            .map_err(|e| format!("Impossible de créer le dossier cible: {e}"))?;
    }

    if !from_dir.is_dir() {
        return Ok(to_dir);
    }

    let to_tickets = tickets_dir(&to_dir);
    fs::create_dir_all(&to_tickets)
        .map_err(|e| format!("Impossible de créer tickets/ cible: {e}"))?;

    let mut copied_files: Vec<PathBuf> = Vec::new();
    let from_cfg = board_config_path(&from_dir);
    if from_cfg.is_file() {
        let bytes = fs::read(&from_cfg)
            .map_err(|e| format!("Lecture board.json source impossible: {e}"))?;
        write_atomic(&board_config_path(&to_dir), &bytes, None)?;
        copied_files.push(from_cfg);
    }

    let from_tickets = tickets_dir(&from_dir);
    if from_tickets.is_dir() {
        for entry in fs::read_dir(&from_tickets)
            .map_err(|e| format!("Lecture tickets/ source impossible: {e}"))?
        {
            let entry = entry.map_err(|e| format!("Erreur lecture ticket: {e}"))?;
            let path = entry.path();
            if path.is_file() {
                if let Some(name) = path.file_name().and_then(|s| s.to_str()) {
                    let bytes = fs::read(&path)
                        .map_err(|e| format!("Lecture ticket {name} impossible: {e}"))?;
                    write_atomic(&to_tickets.join(name), &bytes, None)?;
                    copied_files.push(path);
                }
            }
        }
    }

    for src in copied_files {
        let _ = fs::remove_file(src);
    }
    let _ = fs::remove_dir(&from_tickets);
    let _ = fs::remove_dir(&from_dir);

    Ok(to_dir)
}

/// Ensures `.nooki/` is listed in the repository's `.gitignore`.
pub fn ensure_nooki_gitignored(repo_root: &Path) -> Result<bool, String> {
    let gitignore_path = repo_root.join(".gitignore");
    let existing = if gitignore_path.is_file() {
        fs::read_to_string(&gitignore_path)
            .map_err(|e| format!("Impossible de lire .gitignore: {e}"))?
    } else {
        String::new()
    };

    let already = existing
        .lines()
        .map(str::trim)
        .any(|l| l == ".nooki" || l == ".nooki/" || l == "/.nooki" || l == "/.nooki/");
    if already {
        return Ok(false);
    }

    let mut updated = existing;
    if !updated.is_empty() && !updated.ends_with('\n') {
        updated.push('\n');
    }
    updated.push_str("\n# Nooki local Kanban board\n.nooki/\n");
    write_atomic(&gitignore_path, updated.as_bytes(), None)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::AcceptanceCriterion;
    use tempfile::TempDir;

    #[test]
    fn board_guard_unlocks_even_when_a_descriptor_is_duplicated() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("boards.lock");
        let file = fs::File::create(&path).unwrap();
        let _duplicate = file.try_clone().unwrap();
        let contender = fs::OpenOptions::new().write(true).open(&path).unwrap();
        let guard = BoardGuard {
            file,
            _guard: BOARD_LOCK.lock().unwrap(),
        };
        guard.file.try_lock().unwrap();
        assert!(matches!(
            contender.try_lock(),
            Err(fs::TryLockError::WouldBlock)
        ));
        drop(guard);
        contender.try_lock().unwrap();
    }

    #[test]
    fn ticket_lifecycle_claim_blockers_complete_and_migration() {
        let repo = TempDir::new().unwrap();
        let cfg_dir = TempDir::new().unwrap();
        let _cfg_guard = nooki_core::config::config_guard().unwrap();
        let prev_env = std::env::var_os("NOOKI_CONFIG_DIR");
        // SAFETY: guarded by global CONFIG_LOCK mutex during this test.
        unsafe {
            std::env::set_var("NOOKI_CONFIG_DIR", cfg_dir.path());
        }

        let board = repo_board_dir(repo.path());
        let blocker = create_ticket(
            &board,
            "my-app",
            CreateTicketInput {
                title: "Base schema".to_string(),
                ticket_type: Some(TicketType::Task),
                priority: Some(TicketPriority::High),
                status: Some("in_progress".to_string()),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(blocker.id, "MYAPP-001");
        let target = ["https://studio.example".to_string(), "test".to_string()];
        set_shared_board(&board, None, Some(target.clone())).unwrap();
        assert!(set_shared_board(&board, None, None).is_err());
        assert!(delete_ticket(&board, &blocker.id).is_err());
        assert!(save_board_config(&board, &load_board_config(&board, "my-app")).is_err());
        assert!(get_ticket_detail(&board, "my-app", &blocker.id).is_ok());
        set_shared_board(&board, Some(target), None).unwrap();
        assert_eq!(blocker.status, "backlog");

        let child = create_ticket(
            &board,
            "my-app",
            CreateTicketInput {
                title: "Build UI board".to_string(),
                ticket_type: Some(TicketType::Story),
                blocked_by: Some(vec![blocker.id.clone()]),
                acceptance_criteria: Some(vec![AcceptanceCriterion {
                    text: "Drag works".to_string(),
                    done: false,
                }]),
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(child.id, "MYAPP-002");

        // Child is blocked by blocker -> claim fails
        let blocked_err = claim_ticket(&board, "my-app", &child.id, "claude", None, false);
        assert!(blocked_err.is_err());

        // Claim blocker
        let claimed = claim_ticket(
            &board,
            "my-app",
            &blocker.id,
            "antigravity",
            Some("feat/MYAPP-001".to_string()),
            false,
        )
        .unwrap();
        assert_eq!(claimed.status, "in_progress");
        assert!(claimed.agent_lock.is_some());

        // Another agent cannot steal lock without force
        assert!(claim_ticket(&board, "my-app", &blocker.id, "claude", None, false).is_err());

        // Complete blocker into done
        let done_blocker = complete_ticket(
            &board,
            "my-app",
            &blocker.id,
            CompleteTicketInput {
                summary: "Schema added".to_string(),
                agent_name: Some("antigravity".to_string()),
                target_status: Some("done".to_string()),
                files_changed: Some(vec!["src/schema.rs".to_string()]),
                commits: Some(vec!["abc1234".to_string()]),
                tests_run: Some("cargo test".to_string()),
                check_all_criteria: Some(true),
            },
        )
        .unwrap();
        assert_eq!(done_blocker.status, "done");
        assert!(done_blocker.agent_lock.is_none());

        // Now child is ready and claimable
        let ready = load_board_snapshot(
            &board,
            TicketStorageMode::Repo,
            "my-app",
            Some(&TicketFilter {
                only_ready: Some(true),
                ..Default::default()
            }),
        )
        .unwrap();
        assert_eq!(ready.tickets.len(), 1);
        assert_eq!(ready.tickets[0].id, child.id);

        // Toggle acceptance criterion
        let toggled = update_ticket(
            &board,
            "my-app",
            &child.id,
            UpdateTicketInput {
                toggle_criterion_index: Some(0),
                ..Default::default()
            },
        )
        .unwrap();
        assert!(toggled.acceptance_criteria[0].done);

        // Migrate Repo -> Private -> Repo
        let priv_dir = migrate_storage_mode(
            repo.path(),
            "space-1",
            TicketStorageMode::Repo,
            TicketStorageMode::Private,
        )
        .unwrap();
        assert!(priv_dir.join("tickets/MYAPP-001.md").is_file());
        assert!(!board.join("tickets/MYAPP-001.md").exists());

        let back_dir = migrate_storage_mode(
            repo.path(),
            "space-1",
            TicketStorageMode::Private,
            TicketStorageMode::Repo,
        )
        .unwrap();
        assert!(back_dir.join("tickets/MYAPP-002.md").is_file());

        // Gitignore helper is idempotent
        assert!(ensure_nooki_gitignored(repo.path()).unwrap());
        assert!(!ensure_nooki_gitignored(repo.path()).unwrap());

        unsafe {
            if let Some(prev) = prev_env {
                std::env::set_var("NOOKI_CONFIG_DIR", prev);
            } else {
                std::env::remove_var("NOOKI_CONFIG_DIR");
            }
        }
    }
}
