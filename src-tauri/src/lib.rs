mod app_icon;
mod commands;
mod tray;
mod watcher;
mod windows;

use std::sync::Arc;

use docnook_core::harness::HarnessManager;
use nooki_core::config::{config_guard, load_nooki_config, save_nooki_config};
use nooki_notes::ensure_default_sanctuary;
use nooki_ssh::{SshCallbacks, SshManager};
use nooki_terminal::{TerminalCallbacks, TerminalManager};
use serde::Serialize;
use tauri::{Manager, RunEvent, WindowEvent};

use crate::commands::allow_space_assets;
use crate::tray::setup_tray;
use crate::watcher::MultiSpaceWatcher;

#[derive(Debug, Clone, Serialize)]
struct TerminalSessionsChangedPayload {
    space_id: String,
}

#[derive(Debug, Clone, Serialize)]
struct SshPtySessionsChangedPayload {
    host_id: String,
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let terminal_manager = Arc::new(TerminalManager::default());
    let terminal_for_setup = Arc::clone(&terminal_manager);
    let ssh_manager = Arc::new(SshManager::default());
    let ssh_for_setup = Arc::clone(&ssh_manager);

    let app = tauri::Builder::default()
        .setup(move |app| {
            let git_root = app.path().resource_dir()?.join("runtime/bundled-git");
            if !cfg!(debug_assertions) || git_root.is_dir() {
                nooki_core::git_runtime::set_bundle(git_root);
            }
            let output_handle = app.handle().clone();
            let sessions_handle = app.handle().clone();
            terminal_for_setup.set_callbacks(TerminalCallbacks {
                on_output: Some(Arc::new(move |ev| {
                    windows::emit_terminal(&output_handle,&ev.space_id,"nooki:terminal-output",&ev);
                })),
                on_sessions_changed: Some(Arc::new(move |space_id| {
                    windows::emit_terminal(&sessions_handle,space_id,
                        "nooki:terminal-sessions-changed",
                        &TerminalSessionsChangedPayload {
                            space_id: space_id.to_string(),
                        },
                    );
                })),
            });

            let ssh_conn_handle = app.handle().clone();
            let ssh_hk_handle = app.handle().clone();
            let ssh_auth_handle = app.handle().clone();
            let ssh_tx_handle = app.handle().clone();
            let ssh_pty_out_handle = app.handle().clone();
            let ssh_pty_chg_handle = app.handle().clone();
            let ssh_log_chunk_handle = app.handle().clone();
            let ssh_log_closed_handle = app.handle().clone();
            ssh_for_setup.set_callbacks(SshCallbacks {
                on_connection_changed: Some(Arc::new(move |info| {
                    windows::emit_ssh(&ssh_conn_handle,"nooki:ssh-connection-changed", info);
                })),
                on_host_key_challenge: Some(Arc::new(move |challenge| {
                    windows::emit_ssh(&ssh_hk_handle,"nooki:ssh-host-key-challenge", challenge);
                })),
                on_auth_prompt: Some(Arc::new(move |prompt| {
                    windows::emit_ssh(&ssh_auth_handle,"nooki:ssh-auth-prompt", prompt);
                })),
                on_transfer_update: Some(Arc::new(move |item| {
                    windows::emit_ssh(&ssh_tx_handle,"nooki:ssh-transfer-update", item);
                })),
                on_pty_output: Some(Arc::new(move |ev| {
                    windows::emit_ssh(&ssh_pty_out_handle,"nooki:ssh-terminal-output", ev);
                })),
                on_pty_sessions_changed: Some(Arc::new(move |host_id| {
                    windows::emit_ssh(&ssh_pty_chg_handle,
                        "nooki:ssh-terminal-sessions-changed",
                        SshPtySessionsChangedPayload {
                            host_id: host_id.to_string(),
                        },
                    );
                })),
                on_log_chunk: Some(Arc::new(move |ev| {
                    windows::emit_ssh(&ssh_log_chunk_handle,"nooki:ssh-log-chunk", ev);
                })),
                on_log_closed: Some(Arc::new(move |ev| {
                    windows::emit_ssh(&ssh_log_closed_handle,"nooki:ssh-log-closed", ev);
                })),
            });

            let cfg = {
                let _guard =
                    config_guard().map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
                let mut loaded =
                    load_nooki_config().map_err(|e| -> Box<dyn std::error::Error> { e.into() })?;
                if loaded.modules.sanctuary {
                    let _ = ensure_default_sanctuary(&mut loaded);
                    let _ = save_nooki_config(&loaded);
                }
                loaded
            };

            nooki_core::credentials::scrub_backups(&nooki_core::config::nooki_config_dir()?,&nooki_core::secrets::OsKeyringSecretStore::new())?;
            for space in &cfg.spaces {
                let _ = allow_space_assets(app.handle(), space);
            }

            let initial_is_dark = app_icon::resolve_theme_is_dark(&cfg.theme);
            app_icon::apply_and_persist_app_icon(app.handle(), &cfg.app_icon, initial_is_dark);

            setup_tray(app.handle(), &cfg.modules)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event,WindowEvent::Destroyed){
                window.state::<windows::PrivateStreams>().remove(window.label());
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let label = window.label().to_string();
                if label == "main" {
                    let close_to_tray =
                        load_nooki_config().map(|c| c.close_to_tray).unwrap_or(true);
                    let ssh=window.state::<Arc<SshManager>>().inner().clone();
                    let remote=ssh.list_connections().iter().filter(|c|!matches!(c.state,nooki_ssh::SshConnectionState::Disconnected|nooki_ssh::SshConnectionState::Error)).count();
                    let tunnels=ssh.list_active_tunnels(None).len();
                    let terminals=window.state::<Arc<TerminalManager>>().list_sessions(None).len();
                    if remote+tunnels+terminals>0 {
                        use tauri_plugin_dialog::{DialogExt,MessageDialogButtons};
                        api.prevent_close();
                        let w=window.clone();
                        window.dialog().message(format!("{remote} connexion(s) SSH en cours ou ouvertes, {tunnels} tunnel(s), {terminals} terminal(aux) local(aux). Fermer les connexions SSH et leurs transferts avant de fermer la fenêtre ? Les terminaux locaux restent actifs tant que Nooki tourne. Pour conserver SSH, annule et minimise la fenêtre."))
                        .title("Sessions Nooki").buttons(MessageDialogButtons::OkCancelCustom("Déconnecter et fermer".into(),"Annuler".into()))
                        .show(move |confirmed|{
                            if confirmed{
                                ssh.disconnect_all_blocking_safe();
                                if close_to_tray {let _=w.hide();}else{let _=w.destroy();}
                            }
                        });
                    }else if close_to_tray {
                        let _ = window.hide();
                        api.prevent_close();
                    }
                } else if let Some(w) = window.app_handle().try_state::<MultiSpaceWatcher>() {
                    w.unwatch_window(&label);
                }
            }
        })
        .manage(MultiSpaceWatcher::default())
        .manage(commands::collab::Host::default())
        .manage(Arc::new(commands::collab::CollabWatchers::default()))
        .manage(Arc::new(HarnessManager::default()))
        .manage(windows::PrivateStreams::default())
        .manage(terminal_manager)
        .manage(ssh_manager)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            // Unified Nooki Spaces, Config, Modules, Search & Multi-Window
            commands::spaces::get_nooki_config,
            commands::collab::collaboration_local,
            commands::collab::collaboration_host,
            commands::collab::collaboration_host_info,
            commands::collab::collaboration_request,
            commands::collab::collaboration_sync,
            commands::tickets::collaboration_board,
            commands::spaces::forget_credential,
            commands::spaces::set_app_icon_preview,
            commands::spaces::save_nooki_config_cmd,
            commands::spaces::apply_module_profile,
            commands::spaces::update_modules,
            commands::spaces::set_active_space,
            commands::spaces::add_local_repo,
            commands::spaces::create_empty_project,
            commands::spaces::change_project_root,
            commands::spaces::add_multiple_repos,
            commands::spaces::remove_repo,
            commands::spaces::scan_folder,
            commands::spaces::set_space_color,
            commands::spaces::set_space_lucide_icon,
            commands::spaces::set_space_icon_file,
            commands::spaces::clear_space_icon_file,
            commands::spaces::get_space_icons,
            commands::spaces::set_space_push_target,
            commands::spaces::set_project_linked_grimoire,
            commands::spaces::get_default_clone_dir,
            commands::spaces::rebuild_search_index,
            commands::spaces::universal_search,
            commands::spaces::watch_space,
            commands::spaces::stop_watching,
            commands::spaces::open_sanctuary_window_cmd,
            commands::spaces::open_quick_capture_window_cmd,
            commands::spaces::open_detached_space_window_cmd,
            commands::spaces::list_open_windows_cmd,
            commands::spaces::focus_window_cmd,
            commands::spaces::set_project_rail_prefs,
            commands::spaces::toggle_space_pinned,
            commands::spaces::create_project_group,
            commands::spaces::update_project_group,
            commands::spaces::delete_project_group,
            commands::spaces::toggle_project_group_collapsed,
            commands::spaces::assign_project_group,
            commands::spaces::auto_group_projects_by_folder,
            commands::spaces::reorder_projects,
            commands::spaces::move_project_drop,
            commands::spaces::create_group_with_projects,
            commands::spaces::reorder_project_groups,
            commands::spaces::set_rail_width,
            commands::spaces::rename_space,
            // Unified Full Git Client + AI Commits
            commands::git::get_git_repo_status,
            commands::git::get_git_file_diff,
            commands::git::get_git_commit_history,
            commands::git::get_git_commit_diff,
            commands::git::plan_ai_commits,
            commands::git::execute_git_commit_plan,
            commands::git::ai_commit_now,
            commands::git::git_add_remote,
            commands::git::git_set_remote_url,
            commands::git::git_remove_remote,
            commands::git::git_fetch_all_cmd,
            commands::git::git_push_project,
            commands::git::git_pull_project,
            commands::git::inspect_directory_cmd,
            commands::git::init_git_project,
            commands::git::clone_remote_project,
            commands::git::git_reword_commit,
            commands::git::git_rewrite_history,
            commands::git::git_cherry_pick,
            commands::git::git_revert_commit,
            commands::git::git_reset_soft,
            commands::git::git_get_project_conflicts,
            commands::git::git_resolve_project_conflict,
            commands::git::git_continue_operation,
            commands::git::git_abort_operation,
            commands::git::git_list_branches,
            commands::git::git_switch_branch,
            commands::git::git_create_branch,
            commands::git::git_delete_branch,
            commands::git::git_list_stashes,
            commands::git::git_create_stash,
            commands::git::git_apply_stash,
            commands::git::git_drop_stash,
            commands::git::git_bisect_state,
            commands::git::git_bisect_start,
            commands::git::git_bisect_mark,
            commands::git::git_bisect_reset,
            // Docs Studio + Doc-Scoped Git + AI Documentation Harness
            commands::docs::list_repos,
            commands::docs::open_repo_workspace,
            commands::docs::refresh_repo_tree,
            commands::docs::init_docnook,
            commands::docs::read_page,
            commands::docs::save_page,
            commands::docs::create_page,
            commands::docs::create_page_with_content,
            commands::docs::delete_page,
            commands::docs::save_asset,
            commands::docs::search_docs,
            commands::docs::git_doc_status,
            commands::docs::git_commit_docs,
            commands::docs::git_pull_repo,
            commands::docs::git_push_repo,
            commands::docs::git_clone_and_add,
            commands::docs::git_file_history,
            commands::docs::git_file_at_commit,
            commands::docs::git_restore_file,
            commands::docs::git_resolve_conflict,
            commands::docs::check_ai_availability,
            commands::docs::refresh_ai_availability,
            commands::docs::ai_edit_doc_page,
            commands::docs::ai_generate_doc_page,
            commands::docs::start_ai_edit_job,
            commands::docs::start_ai_generate_job,
            commands::docs::cancel_harness_job,
            commands::docs::get_repo_index_summary,
            commands::docs::compute_doc_health,
            commands::docs::propose_bootstrap_plan,
            commands::docs::start_bootstrap_run,
            commands::docs::start_drift_sync_run,
            commands::docs::retry_failed_harness_run,
            commands::docs::get_latest_harness_run,
            commands::docs::apply_harness_proposals,
            commands::docs::list_harness_run_history,
            // Grimoires, Notes, Sanctuary & Cross-Space Tasks
            commands::notes::list_grimoire_cards,
            commands::notes::add_existing_grimoire,
            commands::notes::create_new_grimoire,
            commands::notes::clone_grimoire_cmd,
            commands::notes::update_grimoire_settings_cmd,
            commands::notes::toggle_pinned_note,
            commands::notes::list_note_tree,
            commands::notes::index_grimoire_notes,
            commands::notes::read_note_file,
            commands::notes::write_note_file,
            commands::notes::create_note_file,
            commands::notes::create_note_folder,
            commands::notes::rename_note_file,
            commands::notes::delete_note_file,
            commands::notes::get_note_backlinks,
            commands::notes::search_grimoire_notes,
            commands::notes::save_note_pasted_image,
            commands::notes::append_grimoire_quick_capture,
            commands::notes::get_vault_git_status_cmd,
            commands::notes::commit_and_sync_vault_cmd,
            commands::notes::resolve_vault_git_conflicts_cmd,
            commands::notes::list_dump_entries_cmd,
            commands::notes::add_dump_entry_cmd,
            commands::notes::update_dump_entry_status_cmd,
            commands::notes::update_dump_entry_content_cmd,
            commands::notes::move_dump_entry_to_grimoire_cmd,
            commands::notes::move_dump_entry_to_project_doc_cmd,
            commands::notes::suggest_dump_triage_ai,
            commands::notes::list_space_tasks,
            commands::notes::list_all_tasks,
            commands::notes::add_space_task,
            commands::notes::toggle_space_task,
            commands::notes::delete_space_task,
            // Forge Native Client (GitNook Server + GitHub)
            commands::forge::test_gitnook_connection,
            commands::forge::list_gitnook_repos,
            commands::forge::create_gitnook_repo,
            commands::forge::update_gitnook_repo,
            commands::forge::link_gitnook_repo_cmd,
            commands::forge::get_gitnook_remote_tree,
            commands::forge::get_gitnook_remote_blob,
            commands::forge::get_gitnook_remote_commits,
            commands::forge::list_gitnook_tokens,
            commands::forge::create_gitnook_token,
            commands::forge::delete_gitnook_token,
            commands::forge::list_gitnook_ssh_keys,
            commands::forge::add_gitnook_ssh_key,
            commands::forge::delete_gitnook_ssh_key,
            commands::forge::get_gitnook_security_status,
            commands::forge::detect_github_config,
            commands::forge::test_github_connection,
            commands::forge::link_github_repo_cmd,
            commands::setup::setup_sources,
            commands::setup::start_device,
            commands::setup::cancel_device,
            commands::setup::poll_device,
            commands::setup::connect_source,
            commands::setup::github_installations,
            commands::setup::github_page,
            commands::setup::local_remotes,
            commands::setup::save_identity,
            commands::setup::current_identity,
            commands::forge::list_github_repos,
            commands::forge::search_github_repos_cmd,
            // Integrated Safe PTY Terminal
            commands::clipboard::clipboard_read_text,
            commands::clipboard::clipboard_write_text,
            commands::clipboard::reveal_in_file_manager,
            commands::terminal::terminal_subscribe,
            commands::terminal::terminal_list_shells,
            commands::terminal::terminal_list_sessions,
            commands::terminal::terminal_create_session,
            commands::terminal::terminal_attach_session,
            commands::terminal::terminal_write,
            commands::terminal::terminal_resize,
            commands::terminal::terminal_rename_session,
            commands::terminal::terminal_clear_scrollback,
            commands::terminal::terminal_return_to_root,
            commands::terminal::terminal_close_session,
            commands::terminal::terminal_close_space_sessions,
            commands::terminal::terminal_open_external_url,
            commands::terminal::terminal_list_history,
            commands::terminal::terminal_delete_history_entry,
            commands::terminal::terminal_clear_history,
            // SSH & Remote Finder (SFTP + Keychain + Remote PTY)
            commands::ssh::ssh_list_hosts,
            commands::ssh::ssh_discover_ssh_config,
            commands::ssh::ssh_list_local_keys,
            commands::ssh::ssh_save_host,
            commands::ssh::ssh_delete_host,
            commands::ssh::ssh_update_prefs,
            commands::ssh::ssh_toggle_pinned_path,
            commands::ssh::ssh_set_host_secret,
            commands::ssh::ssh_delete_host_secret,
            commands::ssh::ssh_has_host_secret,
            commands::ssh::ssh_connect,
            commands::ssh::ssh_disconnect,
            commands::ssh::ssh_list_connections,
            commands::ssh::ssh_resolve_host_key_challenge,
            commands::ssh::ssh_submit_auth_prompt,
            commands::ssh::ssh_list_dir,
            commands::ssh::ssh_stat,
            commands::ssh::ssh_read_preview,
            commands::ssh::ssh_write_file,
            commands::ssh::ssh_mkdir,
            commands::ssh::ssh_create_file,
            commands::ssh::ssh_rename,
            commands::ssh::ssh_delete,
            commands::ssh::ssh_chmod,
            commands::ssh::ssh_upload_files,
            commands::ssh::ssh_download_files,
            commands::ssh::ssh_resume_transfer,
            commands::ssh::ssh_list_local_dir,
            commands::ssh::ssh_set_project_link,
            commands::ssh::ssh_list_transfers,
            commands::ssh::ssh_cancel_transfer,
            commands::ssh::ssh_clear_finished_transfers,
            commands::ssh::ssh_terminal_list_sessions,
            commands::ssh::ssh_terminal_create_session,
            commands::ssh::ssh_terminal_attach_session,
            commands::ssh::ssh_terminal_write,
            commands::ssh::ssh_terminal_resize,
            commands::ssh::ssh_terminal_cd,
            commands::ssh::ssh_terminal_clear_scrollback,
            commands::ssh::ssh_terminal_close_session,
            commands::ssh::ssh_search_remote,
            commands::ssh::ssh_fetch_metrics,
            commands::ssh::ssh_list_systemd_units,
            commands::ssh::ssh_control_systemd_unit,
            commands::ssh::ssh_list_docker_containers,
            commands::ssh::ssh_control_docker_container,
            commands::ssh::ssh_start_log_stream,
            commands::ssh::ssh_stop_log_stream,
            commands::ssh::ssh_list_active_tunnels,
            commands::ssh::ssh_start_tunnel,
            commands::ssh::ssh_stop_tunnel,
            commands::ssh::ssh_save_tunnel_preset,
            commands::ssh::ssh_delete_tunnel_preset,
            commands::ssh::ssh_save_snippet,
            commands::ssh::ssh_delete_snippet,
            commands::ssh::ssh_run_snippet,
            commands::ssh::ssh_analyze_disk_usage,
            commands::ssh::ssh_fetch_security_audit,
            commands::ssh::ssh_git_discover_repos,
            commands::ssh::ssh_git_status,
            commands::ssh::ssh_git_diff,
            commands::ssh::ssh_git_fetch,
            commands::ssh::ssh_git_pull,
            commands::ssh::ssh_git_push,
            commands::ssh::ssh_git_checkout,
            commands::ssh::ssh_git_stage,
            commands::ssh::ssh_git_commit,
            commands::ssh::ssh_git_stash,
            commands::ssh::ssh_git_discard_file,
            // Jira-style Kanban Tickets & Agent Skills
            commands::tickets::tickets_get_board,
            commands::tickets::tickets_get_one,
            commands::tickets::tickets_create,
            commands::tickets::tickets_update,
            commands::tickets::tickets_move,
            commands::tickets::tickets_reorder_column,
            commands::tickets::tickets_delete,
            commands::tickets::tickets_claim,
            commands::tickets::tickets_release_lock,
            commands::tickets::tickets_add_comment,
            commands::tickets::tickets_complete,
            commands::tickets::tickets_update_board_config,
            commands::tickets::tickets_set_storage_mode,
            commands::tickets::tickets_add_to_gitignore,
            commands::tickets::tickets_promote_markdown_task,
            commands::tickets::tickets_get_agent_skill,
            commands::tickets::tickets_install_agent_skill,
            commands::tickets::tickets_build_agent_prompt,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Nooki application");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            if let Some(cw) = app_handle.try_state::<Arc<commands::collab::CollabWatchers>>() {
                cw.stop_all();
            }
            if let Some(host) = app_handle.try_state::<commands::collab::Host>() {
                if let Ok(mut guard) = host.0.try_lock() {
                    if let Some(running) = guard.take() {
                        let _ = tauri::async_runtime::block_on(running.shutdown());
                    }
                }
            }
            if let Some(s) = app_handle.try_state::<Arc<SshManager>>() {
                s.disconnect_all_blocking_safe();
            }
            if let Some(t) = app_handle.try_state::<Arc<TerminalManager>>() {
                t.close_all();
            }
            if let Some(w) = app_handle.try_state::<MultiSpaceWatcher>() {
                w.stop_all();
            }
        }
    });
}
