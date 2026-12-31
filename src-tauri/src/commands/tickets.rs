use std::path::{Path, PathBuf};

use nooki_core::config::{config_guard, load_nooki_config, save_nooki_config};
use nooki_core::models::{NookiConfig, SpaceEntry, SpaceKind, TicketStorageMode};
use nooki_tickets::{
    add_comment, claim_ticket, complete_ticket, create_ticket, delete_ticket,
    ensure_nooki_gitignored, get_ticket_detail, install_skill_in_repo, load_board_snapshot,
    migrate_storage_mode, move_ticket, release_ticket_lock, render_ticket_implementation_prompt,
    render_ticket_skill_markdown, reorder_column_tickets, resolve_board_dir, save_board_config,
    update_ticket, AddCommentInput, BoardConfig, BoardSnapshot, CompleteTicketInput,
    CreateTicketInput, MoveTicketResult, Ticket, TicketDetail, TicketFilter, TicketPriority,
    TicketType, UpdateTicketInput,
};
use tauri::{AppHandle, State};

use crate::watcher::MultiSpaceWatcher;
use crate::windows::broadcast_sync;

fn resolve_project_board(
    cfg: &NookiConfig,
    space_id: &str,
) -> Result<(SpaceEntry, PathBuf, TicketStorageMode), String> {
    let space = cfg
        .spaces
        .iter()
        .find(|s| s.id == space_id)
        .cloned()
        .ok_or_else(|| "Projet introuvable".to_string())?;
    if space.kind != SpaceKind::Project {
        return Err("Le tableau Kanban est réservé aux espaces de type Projet.".to_string());
    }
    let board_dir = resolve_board_dir(
        Path::new(&space.path),
        Some(&space.id),
        space.tickets_storage,
    )?;
    Ok((space.clone(), board_dir, space.tickets_storage))
}

fn mark_and_watch_board(watcher: &MultiSpaceWatcher, space_id: &str, board_dir: &Path) {
    watcher.mark_internal_write(space_id);
    watcher.ensure_path_watched(space_id, board_dir);
}

#[tauri::command]
pub fn collaboration_board(
    space_id: String,
    operation: String,
    scope: [String; 3],
    expected: Option<[String; 2]>,
) -> Result<Option<[String; 2]>, String> {
    use nooki_tickets::store::{set_shared_board, shared_board};
    let cfg = load_nooki_config()?;
    let (_, board, _) = resolve_project_board(&cfg, &space_id)?;
    match operation.as_str() {
        "read" => {}
        "detach" => set_shared_board(&board, expected, None)?,
        "activate" => {
            let mut store = nooki_collab::replica::Store::open(
                &nooki_core::config::nooki_config_dir()?.join("replicas.sqlite"),
            )?;
            store.update(scope.each_ref().map(String::as_str), |r| {
                if !r.pending.is_empty()
                    || !r.confirmed.values().any(|t| {
                        !t.deleted && t.kind == "ticket" && t.fields.contains_key("source")
                    })
                {
                    return Err(
                        "Confirme la synchronisation des tickets copiés avant la bascule.".into(),
                    );
                }
                set_shared_board(&board, None, Some([scope[0].clone(), scope[2].clone()]))
            })?;
        }
        _ => return Err("Opération inconnue".into()),
    }
    shared_board(&board)
}

#[tauri::command]
pub fn tickets_get_board(
    space_id: String,
    filter: Option<TicketFilter>,
) -> Result<BoardSnapshot, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, mode) = resolve_project_board(&cfg, &space_id)?;
    load_board_snapshot(&board_dir, mode, &space.name, filter.as_ref())
}

#[tauri::command]
pub fn tickets_get_one(space_id: String, ticket_id: String) -> Result<TicketDetail, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    get_ticket_detail(&board_dir, &space.name, &ticket_id)
}

#[tauri::command]
pub fn tickets_create(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    input: CreateTicketInput,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    watcher.mark_internal_write(&space_id);
    let ticket = create_ticket(&board_dir, &space.name, input)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_update(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
    patch: UpdateTicketInput,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let ticket = update_ticket(&board_dir, &space.name, &ticket_id, patch)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_move(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
    status: String,
    order: Option<i64>,
    comment: Option<String>,
) -> Result<MoveTicketResult, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let result = move_ticket(
        &board_dir,
        &space.name,
        &ticket_id,
        &status,
        order,
        comment,
        Some("human".to_string()),
    )?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(result)
}

#[tauri::command]
pub fn tickets_reorder_column(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    status: String,
    ordered_ids: Vec<String>,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    reorder_column_tickets(&board_dir, &space.name, &status, &ordered_ids)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(())
}

#[tauri::command]
pub fn tickets_delete(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
) -> Result<(), String> {
    let cfg = load_nooki_config()?;
    let (_space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    delete_ticket(&board_dir, &ticket_id)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(())
}

#[tauri::command]
pub fn tickets_claim(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
    agent_name: String,
    branch: Option<String>,
    force: Option<bool>,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let ticket = claim_ticket(
        &board_dir,
        &space.name,
        &ticket_id,
        &agent_name,
        branch,
        force.unwrap_or(false),
    )?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_release_lock(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
    reason: Option<String>,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (_space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let ticket = release_ticket_lock(&board_dir, &ticket_id, reason)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_add_comment(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
    input: AddCommentInput,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (_space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let ticket = add_comment(&board_dir, &ticket_id, input)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_complete(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    ticket_id: String,
    input: CompleteTicketInput,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let ticket = complete_ticket(&board_dir, &space.name, &ticket_id, input)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_update_board_config(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    config: BoardConfig,
) -> Result<BoardConfig, String> {
    let cfg = load_nooki_config()?;
    let (_space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    let saved = save_board_config(&board_dir, &config)?;
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(saved)
}

#[tauri::command]
pub fn tickets_set_storage_mode(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    mode: TicketStorageMode,
    add_to_gitignore: Option<bool>,
) -> Result<NookiConfig, String> {
    let _guard = config_guard()?;
    let mut cfg = load_nooki_config()?;
    let space = cfg
        .spaces
        .iter_mut()
        .find(|s| s.id == space_id)
        .ok_or_else(|| "Projet introuvable".to_string())?;
    if space.kind != SpaceKind::Project {
        return Err("Le stockage de tickets est réservé aux Projets.".to_string());
    }

    let prev_mode = space.tickets_storage;
    let repo_root = PathBuf::from(&space.path);
    watcher.mark_internal_write(&space_id);

    let new_dir = migrate_storage_mode(&repo_root, &space.id, prev_mode, mode)?;
    if mode == TicketStorageMode::Repo && add_to_gitignore == Some(true) {
        let _ = ensure_nooki_gitignored(&repo_root);
    }

    space.tickets_storage = mode;
    let saved_space_path = repo_root;
    let saved_space_kind = space.kind;
    save_nooki_config(&cfg)?;

    let bound = watcher.suspend_space_watch(&space_id);
    watcher.resume_space_watch(
        app.clone(),
        &bound,
        &space_id,
        &saved_space_path,
        saved_space_kind,
    );
    watcher.ensure_path_watched(&space_id, &new_dir);

    broadcast_sync(&app, "nooki:config-updated", &cfg);
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(cfg)
}

#[tauri::command]
pub fn tickets_add_to_gitignore(space_id: String) -> Result<bool, String> {
    let cfg = load_nooki_config()?;
    let (space, _board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    ensure_nooki_gitignored(Path::new(&space.path))
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn tickets_promote_markdown_task(
    app: AppHandle,
    watcher: State<'_, MultiSpaceWatcher>,
    space_id: String,
    rel_path: String,
    line_number: usize,
    title: String,
    tags: Vec<String>,
    due_date: Option<String>,
) -> Result<Ticket, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    let desc = format!("Promu depuis `{rel_path}:{line_number}`.");
    let input = CreateTicketInput {
        title,
        ticket_type: Some(TicketType::Task),
        priority: Some(TicketPriority::Medium),
        description: Some(desc),
        labels: Some(tags),
        due_date,
        linked_files: Some(vec![rel_path]),
        ..Default::default()
    };
    watcher.mark_internal_write(&space_id);
    let ticket = create_ticket(&board_dir, &space.name, input)?;
    mark_and_watch_board(&watcher, &space_id, &board_dir);
    broadcast_sync(&app, "nooki:tickets-updated", &space_id);
    Ok(ticket)
}

#[tauri::command]
pub fn tickets_get_agent_skill(locale: Option<String>) -> String {
    render_ticket_skill_markdown(locale.as_deref().unwrap_or("en"))
}

#[tauri::command]
pub fn tickets_install_agent_skill(space_id: String, target: String) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let (space, _board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    install_skill_in_repo(Path::new(&space.path), &target)
}

#[tauri::command]
pub fn tickets_build_agent_prompt(
    space_id: String,
    ticket_id: String,
    target_agent: Option<String>,
    locale: Option<String>,
) -> Result<String, String> {
    let cfg = load_nooki_config()?;
    let (space, board_dir, _mode) = resolve_project_board(&cfg, &space_id)?;
    let detail = get_ticket_detail(&board_dir, &space.name, &ticket_id)?;
    Ok(render_ticket_implementation_prompt(
        &space.name,
        &space.path,
        &detail.ticket,
        target_agent.as_deref().unwrap_or("agent"),
        locale.as_deref().unwrap_or(&cfg.locale),
    ))
}
