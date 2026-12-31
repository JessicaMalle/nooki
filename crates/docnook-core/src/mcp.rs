use std::collections::HashSet;
use std::io::{self, BufRead, Write};
use std::path::Path;

use serde_json::{json, Value};

use crate::docs::{is_doc_path, is_root_doc_file, load_manifest, read_doc_page, resolve_safe_path};
use crate::harness::drift::{compute_doc_health_with_index, source_matches_path};
use crate::harness::sensors::{run_all_sensors, SensorContext};
use crate::index::index_repository;

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";

/// Both the destination and the credential come from the operator, never from tool input.
pub async fn shared_ticket_operation(op: &str, text: Option<&str>) -> Result<Value, String> {
    if !matches!(op, "claim" | "report")
        || (op == "report" && text.is_none_or(|s| s.trim().is_empty()))
    {
        return Err("Indique claim ou report avec un texte.".into());
    }
    let origin = std::env::var("NOOKI_AGENT_SERVER").map_err(|_| "NOOKI_AGENT_SERVER absent")?;
    let token = std::env::var("NOOKI_AGENT_TOKEN").map_err(|_| "NOOKI_AGENT_TOKEN absent")?;
    let url = reqwest::Url::parse(&origin).map_err(|_| "Origine invalide")?;
    if url.origin().ascii_serialization() != origin
        || !(url.scheme() == "https"
            || (url.scheme() == "http" && url.host_str() == Some("127.0.0.1")))
    {
        return Err("Origine HTTPS sans chemin ou adresse locale requise".into());
    }
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|_| "Client indisponible")?;
    let response = client
        .post(format!("{origin}/api/v1/actions"))
        .bearer_auth(token)
        .json(&json!({"protocol":1,"action":"agent","op":op,"text":text}))
        .send()
        .await
        .map_err(|_| "Serveur indisponible")?;
    let ok = response.status().is_success();
    let reply: Value = response.json().await.map_err(|_| "Réponse invalide")?;
    if ok {
        Ok(reply)
    } else {
        Err(reply["error"]
            .as_str()
            .unwrap_or("Mandat refusé")
            .to_owned())
    }
}

fn call_shared_ticket(args: Value) -> Value {
    // The synchronous stdio dispatcher may already run inside the CLI's Tokio runtime.
    let result = std::thread::spawn(move || {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .map_err(|e| e.to_string())?
            .block_on(shared_ticket_operation(
                args["op"].as_str().unwrap_or_default(),
                args["text"].as_str(),
            ))
    })
    .join();
    match result {
        Ok(Ok(reply)) => tool_ok(reply.to_string()),
        Ok(Err(message)) => tool_err(message),
        Err(_) => tool_err("Appel interrompu"),
    }
}

pub fn mcp_tool_definitions() -> Value {
    json!([
        {
            "name":"shared_ticket",
            "description":"Claim the single ticket assigned by the operator's mandate, or submit its final report.",
            "inputSchema":{"type":"object","properties":{"op":{"enum":["claim","report"]},"text":{"type":"string","maxLength":256}},"required":["op"],"additionalProperties":false}
        },
        {
            "name": "get_repo_map",
            "description": "Returns the AST-indexed, PageRank-ranked RepoMap of the repository (files, exported symbols, Tauri commands, signatures) within a token-safe budget.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "focus_paths": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Optional relative source paths to boost at the top of the RepoMap."
                    },
                    "max_chars": {
                        "type": "integer",
                        "minimum": 1000,
                        "maximum": 32000,
                        "description": "Maximum character budget for the rendered RepoMap (default: 10000)."
                    }
                }
            }
        },
        {
            "name": "get_doc_tree",
            "description": "Lists all documentation pages in the repository (root files and docs/) with their provenance metadata (managed mode, sources, synced_commit) and current health/drift metrics.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "include_drift": {
                        "type": "boolean",
                        "description": "Include per-page drift severity and broken reference counts (default: true)."
                    }
                }
            }
        },
        {
            "name": "find_impacted_docs",
            "description": "Finds documentation pages impacted by a list of changed source files (or current Git drift when omitted) using YAML frontmatter `docnook.sources` and automatic source inference.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "changed_files": {
                        "type": "array",
                        "items": { "type": "string" },
                        "description": "Optional list of modified source file paths relative to repository root. If omitted, returns all pages currently in drift."
                    }
                }
            }
        },
        {
            "name": "validate_doc_page",
            "description": "Runs DocNook's 4 deterministic verification sensors (Grounding paths/symbols, Mermaid syntax, Convention & relative Links, Human-Content/manual guard) against a page on disk or candidate Markdown content.",
            "inputSchema": {
                "type": "object",
                "required": ["rel_path"],
                "properties": {
                    "rel_path": {
                        "type": "string",
                        "description": "Relative documentation path (e.g. docs/02-architecture/index.md or README.md)."
                    },
                    "markdown_body": {
                        "type": "string",
                        "description": "Optional candidate Markdown body to validate before writing to disk. When omitted, reads the existing page on disk."
                    }
                }
            }
        },
        {
            "name": "get_docnook_conventions",
            "description": "Returns DocNook's documentation conventions, manifest structure, YAML frontmatter provenance schema (`docnook.managed`, `docnook.sources`, `docnook.synced_commit`), manual block markers, and Mermaid best practices for this repository.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "locale": {
                        "type": "string",
                        "enum": ["fr", "en"],
                        "description": "Language for the convention guide (default: en)."
                    }
                }
            }
        },
        {
            "name": "list_project_tasks",
            "description": "Lists open and completed Markdown tasks (`- [ ]` / `- [x]`) across this repository's `docs/`, `TODO.md`, `ROADMAP.md`, and `README.md`.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "only_open": {
                        "type": "boolean",
                        "description": "Return only incomplete tasks (default: false)."
                    }
                }
            }
        },
        {
            "name": "add_project_task",
            "description": "Appends a Markdown task (`- [ ] ...`) into `TODO.md` or a specific relative Markdown file in this repository.",
            "inputSchema": {
                "type": "object",
                "required": ["text"],
                "properties": {
                    "text": { "type": "string", "description": "Task text." },
                    "rel_path": { "type": "string", "description": "Optional target Markdown file (default: TODO.md)." },
                    "due_date": { "type": "string", "description": "Optional YYYY-MM-DD due date." },
                    "tags": { "type": "array", "items": { "type": "string" } }
                }
            }
        },
        {
            "name": "capture_thought",
            "description": "Opt-in Nooki Sanctuary tool: drops a thought into the user's Mental Dump Sanctuary (requires `mcp.expose_notes = true` in Nooki settings).",
            "inputSchema": {
                "type": "object",
                "required": ["content"],
                "properties": {
                    "content": { "type": "string" },
                    "category": { "type": "string" }
                }
            }
        },
        {
            "name": "search_grimoires",
            "description": "Opt-in Nooki Grimoires tool: searches across the user's personal Markdown Grimoires (requires `mcp.expose_notes = true` in Nooki settings).",
            "inputSchema": {
                "type": "object",
                "required": ["query"],
                "properties": {
                    "query": { "type": "string" }
                }
            }
        },
        {
            "name": "get_ticket_board",
            "description": "Returns the project's Jira-style Kanban ticket board configuration (columns, WIP limits, labels, sprints), stats, and filtered tickets. Honors repo `.nooki/` or private out-of-Git storage automatically.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "status": { "type": "string", "description": "Filter by column status id." },
                    "ticket_type": { "type": "string", "enum": ["epic", "story", "task", "bug", "chore"] },
                    "priority": { "type": "string", "enum": ["urgent", "high", "medium", "low"] },
                    "label": { "type": "string" },
                    "sprint_id": { "type": "string", "description": "Sprint id or `__backlog__`." },
                    "assignee": { "type": "string", "description": "Assignee or `__unassigned__`." },
                    "epic_id": { "type": "string" },
                    "search": { "type": "string" },
                    "include_done": { "type": "boolean", "description": "Include Done column tickets (default: true)." },
                    "only_ready": { "type": "boolean", "description": "Return only unblocked, unlocked tickets in Todo columns ready to implement." }
                }
            }
        },
        {
            "name": "get_ticket",
            "description": "Loads a full Kanban ticket including blockers status, Epic child tickets, and (by default) a focused AST RepoMap for its linked files plus current Git branch.",
            "inputSchema": {
                "type": "object",
                "required": ["ticket_id"],
                "properties": {
                    "ticket_id": { "type": "string", "description": "Ticket key, e.g. NOOKI-001." },
                    "include_repo_context": { "type": "boolean", "description": "Include focused AST RepoMap and Git branch (default: true)." },
                    "max_map_chars": { "type": "integer", "minimum": 1000, "maximum": 24000, "description": "Character budget for the focused RepoMap (default: 8000)." }
                }
            }
        },
        {
            "name": "create_ticket",
            "description": "Creates a new Kanban ticket in the project's Backlog column with sequential key allocation (e.g. KEY-001). New tickets always start in `backlog`.",
            "inputSchema": {
                "type": "object",
                "required": ["title"],
                "properties": {
                    "title": { "type": "string" },
                    "ticket_type": { "type": "string", "enum": ["epic", "story", "task", "bug", "chore"] },
                    "priority": { "type": "string", "enum": ["urgent", "high", "medium", "low"] },
                    "description": { "type": "string" },
                    "acceptance_criteria": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "required": ["text"],
                            "properties": {
                                "text": { "type": "string" },
                                "done": { "type": "boolean" }
                            }
                        }
                    },
                    "labels": { "type": "array", "items": { "type": "string" } },
                    "epic_id": { "type": "string" },
                    "sprint_id": { "type": "string" },
                    "story_points": { "type": "integer" },
                    "due_date": { "type": "string" },
                    "linked_files": { "type": "array", "items": { "type": "string" } },
                    "blocked_by": { "type": "array", "items": { "type": "string" } },
                    "assignee": { "type": "string" }
                }
            }
        },
        {
            "name": "update_ticket",
            "description": "Partially updates a Kanban ticket or toggles an acceptance criterion by index (`toggle_criterion_index`).",
            "inputSchema": {
                "type": "object",
                "required": ["ticket_id"],
                "properties": {
                    "ticket_id": { "type": "string" },
                    "title": { "type": "string" },
                    "ticket_type": { "type": "string", "enum": ["epic", "story", "task", "bug", "chore"] },
                    "priority": { "type": "string", "enum": ["urgent", "high", "medium", "low"] },
                    "status": { "type": "string" },
                    "description": { "type": "string" },
                    "toggle_criterion_index": { "type": "integer", "minimum": 0 },
                    "labels": { "type": "array", "items": { "type": "string" } },
                    "assignee": { "type": ["string", "null"] },
                    "epic_id": { "type": ["string", "null"] },
                    "sprint_id": { "type": ["string", "null"] },
                    "story_points": { "type": ["integer", "null"] },
                    "due_date": { "type": ["string", "null"] },
                    "branch": { "type": ["string", "null"] },
                    "linked_files": { "type": "array", "items": { "type": "string" } },
                    "linked_commits": { "type": "array", "items": { "type": "string" } },
                    "blocked_by": { "type": "array", "items": { "type": "string" } }
                }
            }
        },
        {
            "name": "move_ticket",
            "description": "Moves a Kanban ticket to another column status, records a transition comment, and reports WIP limit warnings.",
            "inputSchema": {
                "type": "object",
                "required": ["ticket_id", "status"],
                "properties": {
                    "ticket_id": { "type": "string" },
                    "status": { "type": "string" },
                    "order": { "type": "integer" },
                    "comment": { "type": "string" },
                    "author": { "type": "string" }
                }
            }
        },
        {
            "name": "claim_ticket",
            "description": "Locks a Kanban ticket for the calling AI agent, verifies it is not blocked or locked by another agent, assigns it to `agent:<name>`, moves it to the first In Progress column, and returns focused repo context.",
            "inputSchema": {
                "type": "object",
                "required": ["ticket_id", "agent_name"],
                "properties": {
                    "ticket_id": { "type": "string" },
                    "agent_name": { "type": "string" },
                    "branch": { "type": "string" },
                    "force": { "type": "boolean", "description": "Override active lock or open blockers (use ONLY with explicit user approval)." },
                    "include_repo_context": { "type": "boolean", "description": "Include focused AST RepoMap and Git branch (default: true)." }
                }
            }
        },
        {
            "name": "add_ticket_comment",
            "description": "Appends a progress note, clarification question, or review comment to a Kanban ticket.",
            "inputSchema": {
                "type": "object",
                "required": ["ticket_id", "body"],
                "properties": {
                    "ticket_id": { "type": "string" },
                    "body": { "type": "string" },
                    "author": { "type": "string" },
                    "author_kind": { "type": "string", "enum": ["human", "agent"] },
                    "kind": { "type": "string", "enum": ["comment", "review", "implementation_report"] }
                }
            }
        },
        {
            "name": "complete_ticket",
            "description": "Releases the agent lock, records a structured implementation report (summary, files_changed, commits, tests_run), optionally checks all acceptance criteria, moves the ticket to `in_review` (default) or `done`, and returns impacted DocNook pages.",
            "inputSchema": {
                "type": "object",
                "required": ["ticket_id", "summary"],
                "properties": {
                    "ticket_id": { "type": "string" },
                    "summary": { "type": "string" },
                    "agent_name": { "type": "string" },
                    "target_status": { "type": "string", "description": "Target column (default: in_review)." },
                    "files_changed": { "type": "array", "items": { "type": "string" } },
                    "commits": { "type": "array", "items": { "type": "string" } },
                    "tests_run": { "type": "string" },
                    "check_all_criteria": { "type": "boolean" }
                }
            }
        }
    ])
}

fn tool_ok(text: String) -> Value {
    json!({
        "content": [{ "type": "text", "text": text }],
        "isError": false
    })
}

fn tool_err(message: impl Into<String>) -> Value {
    json!({
        "content": [{ "type": "text", "text": message.into() }],
        "isError": true
    })
}

fn call_get_repo_map(repo_root: &Path, args: &Value) -> Value {
    let index = match index_repository(repo_root) {
        Ok(idx) => idx,
        Err(e) => return tool_err(format!("Indexing failed: {e}")),
    };
    let focus: Vec<String> = args["focus_paths"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let max_chars = args["max_chars"]
        .as_u64()
        .unwrap_or(10_000)
        .clamp(1_000, 32_000) as usize;
    let rendered = index.render_map(&focus, max_chars);
    let header = format!(
        "# Repository Map ({} files, {} symbols, {} edges, {} ms)\n\n",
        index.stats.total_files,
        index.stats.total_symbols,
        index.stats.total_edges,
        index.stats.elapsed_ms
    );
    tool_ok(format!("{header}{rendered}"))
}

fn call_get_doc_tree(repo_root: &Path, args: &Value) -> Value {
    let include_drift = args["include_drift"].as_bool().unwrap_or(true);
    let index = match index_repository(repo_root) {
        Ok(idx) => idx,
        Err(e) => return tool_err(format!("Indexing failed: {e}")),
    };
    let health = compute_doc_health_with_index(repo_root, &index);
    let manifest = load_manifest(repo_root);
    let payload = if include_drift {
        json!({
            "manifest": manifest,
            "health": health
        })
    } else {
        let pages: Vec<Value> = health
            .pages
            .iter()
            .map(|p| {
                json!({
                    "rel_path": p.rel_path,
                    "title": p.title,
                    "managed": p.managed,
                    "sources": p.sources,
                    "inferred_sources": p.inferred_sources,
                    "synced_commit": p.synced_commit
                })
            })
            .collect();
        json!({
            "manifest": manifest,
            "total_pages": health.total_pages,
            "pages": pages
        })
    };
    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string()))
}

fn call_find_impacted_docs(repo_root: &Path, args: &Value) -> Value {
    let index = match index_repository(repo_root) {
        Ok(idx) => idx,
        Err(e) => return tool_err(format!("Indexing failed: {e}")),
    };
    let health = compute_doc_health_with_index(repo_root, &index);
    let explicit_changed: Vec<String> = args["changed_files"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str())
                .map(|s| s.trim().trim_start_matches("./").replace('\\', "/"))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();

    let impacted: Vec<Value> = if explicit_changed.is_empty() {
        health
            .pages
            .iter()
            .filter(|p| !p.changed_files.is_empty() || !p.broken_refs.is_empty())
            .map(|p| json!(p))
            .collect()
    } else {
        health
            .pages
            .iter()
            .filter_map(|p| {
                let matched: Vec<String> = explicit_changed
                    .iter()
                    .filter(|changed| {
                        p.sources
                            .iter()
                            .any(|pattern| source_matches_path(pattern, changed))
                    })
                    .cloned()
                    .collect();
                if matched.is_empty() {
                    None
                } else {
                    Some(json!({
                        "rel_path": p.rel_path,
                        "title": p.title,
                        "managed": p.managed,
                        "matched_changed_files": matched,
                        "sources": p.sources,
                        "inferred_sources": p.inferred_sources,
                        "current_severity": p.severity
                    }))
                }
            })
            .collect()
    };

    let payload = json!({
        "overall_score": health.overall_score,
        "drifted_pages": health.drifted_pages,
        "impacted_count": impacted.len(),
        "impacted_pages": impacted
    });
    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string()))
}

fn call_validate_doc_page(repo_root: &Path, args: &Value) -> Value {
    let Some(rel_path) = args["rel_path"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `rel_path`");
    };
    let manifest = load_manifest(repo_root);
    if !is_doc_path(rel_path, manifest.as_ref()) {
        return tool_err(format!(
            "Path `{rel_path}` is outside DocNook documentation boundaries"
        ));
    }
    if let Err(e) = resolve_safe_path(repo_root, rel_path) {
        return tool_err(e);
    }

    let existing = read_doc_page(repo_root, rel_path).ok();
    let candidate = match args["markdown_body"].as_str() {
        Some(body) => body.to_string(),
        None => match existing.as_ref() {
            Some(page) => page.body.clone(),
            None => return tool_err(format!("Documentation page `{rel_path}` does not exist")),
        },
    };

    let index = match index_repository(repo_root) {
        Ok(idx) => idx,
        Err(e) => return tool_err(format!("Indexing failed: {e}")),
    };
    let is_root = is_root_doc_file(rel_path, manifest.as_ref());
    let planned = HashSet::new();
    let report = run_all_sensors(
        &candidate,
        &SensorContext {
            repo_root,
            index: &index,
            target_rel_path: Some(rel_path),
            is_root_file: is_root,
            original_body: existing.as_ref().map(|p| p.body.as_str()),
            instruction: "",
            planned_doc_paths: &planned,
        },
    );
    tool_ok(serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_string()))
}

fn call_get_docnook_conventions(repo_root: &Path, args: &Value) -> Value {
    let locale = args["locale"].as_str().unwrap_or("en");
    let manifest = load_manifest(repo_root);
    let manifest_str = manifest
        .as_ref()
        .and_then(|m| serde_json::to_string_pretty(m).ok())
        .unwrap_or_else(|| "Not initialized yet (no docs/docnook.json)".to_string());

    let text = if locale == "fr" {
        format!(
            "# Conventions DocNook\n\n\
            1. Toutes les pages de documentation résident dans `docs/` (plus les fichiers racine autorisés comme `README.md`).\n\
            2. Les pages dans `docs/` utilisent un frontmatter YAML avec provenance :\n\
            ```yaml\n\
            ---\n\
            title: Titre clair\n\
            icon: 🏗️\n\
            status: done\n\
            order: 2\n\
            tags: [architecture]\n\
            docnook:\n\
              managed: hybrid # auto | hybrid | manual\n\
              sources:\n\
                - \"src/core/**\"\n\
              synced_commit: \"abc1234\"\n\
            ---\n\
            ```\n\
            3. Ne mets JAMAIS de frontmatter YAML ni de double H1 dans les fichiers racine (`README.md`).\n\
            4. Préserve intégralement tous les blocs `<!-- docnook:manual -->...<!-- /docnook:manual -->`.\n\
            5. N'invente aucun chemin de fichier ou symbole : valide tes pages avec `validate_doc_page`.\n\n\
            ## Manifeste actuel\n```json\n{manifest_str}\n```"
        )
    } else {
        format!(
            "# DocNook Conventions\n\n\
            1. All documentation pages live under `docs/` (plus configured root files such as `README.md`).\n\
            2. Pages under `docs/` carry YAML frontmatter with Code ↔ Doc provenance:\n\
            ```yaml\n\
            ---\n\
            title: Clear Title\n\
            icon: 🏗️\n\
            status: done\n\
            order: 2\n\
            tags: [architecture]\n\
            docnook:\n\
              managed: hybrid # auto | hybrid | manual\n\
              sources:\n\
                - \"src/core/**\"\n\
              synced_commit: \"abc1234\"\n\
            ---\n\
            ```\n\
            3. NEVER add YAML frontmatter to root files (`README.md`, `CHANGELOG.md`).\n\
            4. Preserve all `<!-- docnook:manual -->...<!-- /docnook:manual -->` blocks verbatim.\n\
            5. Ground every file path and symbol in the repository and validate pages via `validate_doc_page`.\n\n\
            ## Current Manifest\n```json\n{manifest_str}\n```"
        )
    };
    tool_ok(text)
}

fn call_list_project_tasks(repo_root: &Path, args: &Value) -> Value {
    let only_open = args["only_open"].as_bool().unwrap_or(false);
    match nooki_notes::list_project_tasks(repo_root) {
        Ok(mut items) => {
            if only_open {
                items.retain(|t| !t.completed);
            }
            tool_ok(serde_json::to_string_pretty(&items).unwrap_or_else(|_| "[]".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn call_add_project_task(repo_root: &Path, args: &Value) -> Value {
    let text = args["text"].as_str().unwrap_or("").trim();
    if text.is_empty() {
        return tool_err("Missing required parameter `text`.");
    }
    let rel_path = args["rel_path"]
        .as_str()
        .map(String::from)
        .or_else(|| Some("TODO.md".to_string()));
    let due_date = args["due_date"].as_str().map(String::from);
    let tags: Vec<String> = args["tags"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    match nooki_notes::add_task(repo_root, rel_path, text, due_date, &tags) {
        Ok(item) => {
            tool_ok(serde_json::to_string_pretty(&item).unwrap_or_else(|_| "{}".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn call_capture_thought(args: &Value) -> Value {
    let cfg = match nooki_core::config::load_nooki_config() {
        Ok(c) => c,
        Err(e) => return tool_err(e),
    };
    if !cfg.mcp.expose_notes {
        return tool_err(
            "Privacy guard: personal notes & Sanctuary are disabled for MCP (`mcp.expose_notes = false`). Enable it in Nooki Settings -> MCP.",
        );
    }
    let content = args["content"].as_str().unwrap_or("").trim();
    if content.is_empty() {
        return tool_err("Missing required parameter `content`.");
    }
    let category = args["category"].as_str().map(String::from);
    let sanctuary = cfg
        .sanctuary_space_id
        .as_deref()
        .and_then(|id| cfg.spaces.iter().find(|s| s.id == id));
    let Some(space) = sanctuary else {
        return tool_err("No Sanctuary space configured in Nooki.");
    };
    match nooki_notes::add_dump_entry(Path::new(&space.path), content, category) {
        Ok(entry) => {
            tool_ok(serde_json::to_string_pretty(&entry).unwrap_or_else(|_| "{}".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn call_search_grimoires(args: &Value) -> Value {
    let cfg = match nooki_core::config::load_nooki_config() {
        Ok(c) => c,
        Err(e) => return tool_err(e),
    };
    if !cfg.mcp.expose_notes {
        return tool_err(
            "Privacy guard: personal Grimoires are disabled for MCP (`mcp.expose_notes = false`). Enable it in Nooki Settings -> MCP.",
        );
    }
    let query = args["query"].as_str().unwrap_or("").trim();
    if query.is_empty() {
        return tool_err("Missing required parameter `query`.");
    }
    let mut hits = Vec::new();
    for space in cfg
        .spaces
        .iter()
        .filter(|s| s.kind == nooki_core::models::SpaceKind::Grimoire)
    {
        let root = Path::new(&space.path);
        let meta = nooki_notes::read_grimoire_meta(root);
        let assets = meta.assets_dir.as_deref().unwrap_or("assets");
        if let Ok(found) = nooki_notes::search_notes(root, query, assets) {
            for item in found {
                hits.push(json!({
                    "grimoire": space.name,
                    "path": item.path,
                    "title": item.title,
                    "line_number": item.line_number,
                    "snippet": item.snippet,
                    "score": item.score,
                }));
            }
        }
    }
    tool_ok(serde_json::to_string_pretty(&hits).unwrap_or_else(|_| "[]".to_string()))
}

fn parse_json_vec_strings(v: &Value) -> Option<Vec<String>> {
    v.as_array().map(|arr| {
        arr.iter()
            .filter_map(|x| x.as_str().map(String::from))
            .collect()
    })
}

fn build_repo_context_payload(repo_root: &Path, focus_files: &[String], max_chars: usize) -> Value {
    let git_sum = crate::git::quick_git_summary(repo_root);
    let repo_map = index_repository(repo_root)
        .map(|idx| idx.render_map(focus_files, max_chars.clamp(1_000, 24_000)))
        .unwrap_or_default();
    json!({
        "git_branch": git_sum.branch,
        "code_dirty_count": git_sum.code_dirty_count,
        "repo_map": repo_map,
    })
}

fn find_impacted_doc_paths(repo_root: &Path, files_changed: &[String]) -> Vec<String> {
    if files_changed.is_empty() {
        return Vec::new();
    }
    let Ok(index) = index_repository(repo_root) else {
        return Vec::new();
    };
    let health = compute_doc_health_with_index(repo_root, &index);
    let normalized: Vec<String> = files_changed
        .iter()
        .map(|s| s.trim().trim_start_matches("./").replace('\\', "/"))
        .filter(|s| !s.is_empty())
        .collect();
    health
        .pages
        .into_iter()
        .filter(|p| {
            normalized.iter().any(|changed| {
                p.sources
                    .iter()
                    .any(|pattern| source_matches_path(pattern, changed))
            })
        })
        .map(|p| p.rel_path)
        .collect()
}

fn call_get_ticket_board(repo_root: &Path, args: &Value) -> Value {
    let (board_dir, mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let filter = nooki_tickets::TicketFilter {
        status: args["status"].as_str().map(String::from),
        ticket_type: args
            .get("ticket_type")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        priority: args
            .get("priority")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        label: args["label"].as_str().map(String::from),
        sprint_id: args["sprint_id"].as_str().map(String::from),
        assignee: args["assignee"].as_str().map(String::from),
        epic_id: args["epic_id"].as_str().map(String::from),
        search: args["search"].as_str().map(String::from),
        include_done: args["include_done"].as_bool(),
        only_ready: args["only_ready"].as_bool(),
    };
    match nooki_tickets::load_board_snapshot(&board_dir, mode, &project_name, Some(&filter)) {
        Ok(snapshot) => {
            tool_ok(serde_json::to_string_pretty(&snapshot).unwrap_or_else(|_| "{}".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn call_get_ticket(repo_root: &Path, args: &Value) -> Value {
    let Some(ticket_id) = args["ticket_id"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `ticket_id`.");
    };
    let (board_dir, _mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let detail = match nooki_tickets::get_ticket_detail(&board_dir, &project_name, ticket_id) {
        Ok(d) => d,
        Err(e) => return tool_err(e),
    };
    let include_ctx = args["include_repo_context"].as_bool().unwrap_or(true);
    let max_chars = args["max_map_chars"].as_u64().unwrap_or(8_000) as usize;
    let payload = if include_ctx {
        let ctx = build_repo_context_payload(repo_root, &detail.ticket.linked_files, max_chars);
        json!({
            "detail": detail,
            "repo_context": ctx,
        })
    } else {
        json!({ "detail": detail })
    };
    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string()))
}

fn call_create_ticket(repo_root: &Path, args: &Value) -> Value {
    let title = args["title"].as_str().unwrap_or("").trim();
    if title.is_empty() {
        return tool_err("Missing required parameter `title`.");
    }
    let (board_dir, _mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let criteria = args.get("acceptance_criteria").and_then(|v| {
        serde_json::from_value::<Vec<nooki_tickets::AcceptanceCriterion>>(v.clone()).ok()
    });
    let input = nooki_tickets::CreateTicketInput {
        title: title.to_string(),
        ticket_type: args
            .get("ticket_type")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        priority: args
            .get("priority")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        status: None,
        description: args["description"].as_str().map(String::from),
        acceptance_criteria: criteria,
        labels: args.get("labels").and_then(parse_json_vec_strings),
        assignee: args["assignee"].as_str().map(String::from),
        reporter: Some("agent".to_string()),
        epic_id: args["epic_id"].as_str().map(String::from),
        sprint_id: args["sprint_id"].as_str().map(String::from),
        story_points: args["story_points"].as_u64().map(|n| n as u32),
        due_date: args["due_date"].as_str().map(String::from),
        branch: args["branch"].as_str().map(String::from),
        linked_files: args.get("linked_files").and_then(parse_json_vec_strings),
        blocked_by: args.get("blocked_by").and_then(parse_json_vec_strings),
    };
    match nooki_tickets::create_ticket(&board_dir, &project_name, input) {
        Ok(ticket) => {
            tool_ok(serde_json::to_string_pretty(&ticket).unwrap_or_else(|_| "{}".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn parse_opt_opt_string(args: &Value, key: &str) -> Option<Option<String>> {
    match args.get(key) {
        None => None,
        Some(Value::Null) => Some(None),
        Some(Value::String(s)) => Some(Some(s.clone())),
        _ => None,
    }
}

fn call_update_ticket(repo_root: &Path, args: &Value) -> Value {
    let Some(ticket_id) = args["ticket_id"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `ticket_id`.");
    };
    let (board_dir, _mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let patch = nooki_tickets::UpdateTicketInput {
        title: args["title"].as_str().map(String::from),
        ticket_type: args
            .get("ticket_type")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        priority: args
            .get("priority")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        status: args["status"].as_str().map(String::from),
        order: args["order"].as_i64(),
        description: args["description"].as_str().map(String::from),
        acceptance_criteria: None,
        toggle_criterion_index: args["toggle_criterion_index"].as_u64().map(|n| n as usize),
        labels: args.get("labels").and_then(parse_json_vec_strings),
        assignee: parse_opt_opt_string(args, "assignee"),
        epic_id: parse_opt_opt_string(args, "epic_id"),
        sprint_id: parse_opt_opt_string(args, "sprint_id"),
        story_points: match args.get("story_points") {
            None => None,
            Some(Value::Null) => Some(None),
            Some(v) => v.as_u64().map(|n| Some(n as u32)),
        },
        due_date: parse_opt_opt_string(args, "due_date"),
        branch: parse_opt_opt_string(args, "branch"),
        linked_files: args.get("linked_files").and_then(parse_json_vec_strings),
        linked_commits: args.get("linked_commits").and_then(parse_json_vec_strings),
        blocked_by: args.get("blocked_by").and_then(parse_json_vec_strings),
    };
    match nooki_tickets::update_ticket(&board_dir, &project_name, ticket_id, patch) {
        Ok(ticket) => {
            tool_ok(serde_json::to_string_pretty(&ticket).unwrap_or_else(|_| "{}".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn call_move_ticket(repo_root: &Path, args: &Value) -> Value {
    let Some(ticket_id) = args["ticket_id"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `ticket_id`.");
    };
    let Some(status) = args["status"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `status`.");
    };
    let (board_dir, _mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    match nooki_tickets::move_ticket(
        &board_dir,
        &project_name,
        ticket_id,
        status,
        args["order"].as_i64(),
        args["comment"].as_str().map(String::from),
        args["author"].as_str().map(String::from),
    ) {
        Ok(res) => tool_ok(serde_json::to_string_pretty(&res).unwrap_or_else(|_| "{}".to_string())),
        Err(e) => tool_err(e),
    }
}

fn call_claim_ticket(repo_root: &Path, args: &Value) -> Value {
    let Some(ticket_id) = args["ticket_id"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `ticket_id`.");
    };
    let Some(agent_name) = args["agent_name"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `agent_name`.");
    };
    let (board_dir, _mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let branch = args["branch"].as_str().map(String::from);
    let force = args["force"].as_bool().unwrap_or(false);
    let ticket = match nooki_tickets::claim_ticket(
        &board_dir,
        &project_name,
        ticket_id,
        agent_name,
        branch,
        force,
    ) {
        Ok(t) => t,
        Err(e) => return tool_err(e),
    };
    let include_ctx = args["include_repo_context"].as_bool().unwrap_or(true);
    let payload = if include_ctx {
        let ctx = build_repo_context_payload(repo_root, &ticket.linked_files, 8_000);
        json!({
            "ticket": ticket,
            "repo_context": ctx,
        })
    } else {
        json!({ "ticket": ticket })
    };
    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string()))
}

fn call_add_ticket_comment(repo_root: &Path, args: &Value) -> Value {
    let Some(ticket_id) = args["ticket_id"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `ticket_id`.");
    };
    let Some(body) = args["body"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `body`.");
    };
    let (board_dir, _mode, _project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let input = nooki_tickets::AddCommentInput {
        body: body.to_string(),
        author: args["author"].as_str().map(String::from),
        author_kind: args
            .get("author_kind")
            .and_then(|v| serde_json::from_value(v.clone()).ok())
            .or(Some(nooki_tickets::CommentAuthorKind::Agent)),
        kind: args
            .get("kind")
            .and_then(|v| serde_json::from_value(v.clone()).ok()),
        files_changed: None,
        commits: None,
    };
    match nooki_tickets::add_comment(&board_dir, ticket_id, input) {
        Ok(ticket) => {
            tool_ok(serde_json::to_string_pretty(&ticket).unwrap_or_else(|_| "{}".to_string()))
        }
        Err(e) => tool_err(e),
    }
}

fn call_complete_ticket(repo_root: &Path, args: &Value) -> Value {
    let Some(ticket_id) = args["ticket_id"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `ticket_id`.");
    };
    let Some(summary) = args["summary"].as_str().map(str::trim) else {
        return tool_err("Missing required parameter `summary`.");
    };
    let (board_dir, _mode, project_name) =
        match nooki_tickets::resolve_project_board_location(repo_root) {
            Ok(v) => v,
            Err(e) => return tool_err(e),
        };
    let files_changed = args
        .get("files_changed")
        .and_then(parse_json_vec_strings)
        .unwrap_or_default();
    let input = nooki_tickets::CompleteTicketInput {
        summary: summary.to_string(),
        agent_name: args["agent_name"].as_str().map(String::from),
        target_status: args["target_status"].as_str().map(String::from),
        files_changed: Some(files_changed.clone()),
        commits: args.get("commits").and_then(parse_json_vec_strings),
        tests_run: args["tests_run"].as_str().map(String::from),
        check_all_criteria: args["check_all_criteria"].as_bool(),
    };
    let ticket = match nooki_tickets::complete_ticket(&board_dir, &project_name, ticket_id, input) {
        Ok(t) => t,
        Err(e) => return tool_err(e),
    };
    let impacted_docs = find_impacted_doc_paths(repo_root, &files_changed);
    let payload = json!({
        "ticket": ticket,
        "impacted_docs": impacted_docs,
    });
    tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".to_string()))
}

/// Handles a single MCP JSON-RPC 2.0 request. Returns `None` for notifications (no `id`).
pub fn handle_mcp_request(repo_root: &Path, request: &Value) -> Option<Value> {
    let method = request["method"].as_str().unwrap_or("");
    let id = request.get("id").cloned();

    // JSON-RPC notifications have no `id` and must not elicit a response
    let id = id?;

    let result_or_error = match method {
        "initialize" => {
            let requested_version = request["params"]["protocolVersion"]
                .as_str()
                .unwrap_or(MCP_PROTOCOL_VERSION);
            Ok(json!({
                "protocolVersion": requested_version,
                "capabilities": {
                    "tools": {}
                },
                "serverInfo": {
                    "name": "docnook-mcp",
                    "version": env!("CARGO_PKG_VERSION")
                }
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({
            "tools": mcp_tool_definitions()
        })),
        "tools/call" => {
            let name = request["params"]["name"].as_str().unwrap_or("");
            let args = request["params"]
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            let res = match name {
                "shared_ticket" => call_shared_ticket(args),
                "get_repo_map" => call_get_repo_map(repo_root, &args),
                "get_doc_tree" => call_get_doc_tree(repo_root, &args),
                "find_impacted_docs" => call_find_impacted_docs(repo_root, &args),
                "validate_doc_page" => call_validate_doc_page(repo_root, &args),
                "get_docnook_conventions" => call_get_docnook_conventions(repo_root, &args),
                "list_project_tasks" => call_list_project_tasks(repo_root, &args),
                "add_project_task" => call_add_project_task(repo_root, &args),
                "capture_thought" => call_capture_thought(&args),
                "search_grimoires" => call_search_grimoires(&args),
                "get_ticket_board" => call_get_ticket_board(repo_root, &args),
                "get_ticket" => call_get_ticket(repo_root, &args),
                "create_ticket" => call_create_ticket(repo_root, &args),
                "update_ticket" => call_update_ticket(repo_root, &args),
                "move_ticket" => call_move_ticket(repo_root, &args),
                "claim_ticket" => call_claim_ticket(repo_root, &args),
                "add_ticket_comment" => call_add_ticket_comment(repo_root, &args),
                "complete_ticket" => call_complete_ticket(repo_root, &args),
                other => tool_err(format!("Unknown Nooki MCP tool: `{other}`")),
            };
            Ok(res)
        }
        other => Err((-32601, format!("Method not found: {other}"))),
    };

    Some(match result_or_error {
        Ok(result) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": result
        }),
        Err((code, message)) => json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": {
                "code": code,
                "message": message
            }
        }),
    })
}

/// Runs the blocking newline-delimited JSON-RPC 2.0 MCP server loop over stdio.
pub fn serve_mcp_stdio(repo_root: &Path) -> Result<(), String> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut out = stdout.lock();

    for line in stdin.lock().lines() {
        let line = line.map_err(|e| format!("MCP stdin read error: {e}"))?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parsed: Value = match serde_json::from_str(trimmed) {
            Ok(v) => v,
            Err(e) => {
                let err_resp = json!({
                    "jsonrpc": "2.0",
                    "id": Value::Null,
                    "error": { "code": -32700, "message": format!("Parse error: {e}") }
                });
                let _ = writeln!(out, "{err_resp}");
                let _ = out.flush();
                continue;
            }
        };

        if let Some(response) = handle_mcp_request(repo_root, &parsed) {
            writeln!(out, "{response}").map_err(|e| format!("MCP stdout write error: {e}"))?;
            out.flush()
                .map_err(|e| format!("MCP stdout flush error: {e}"))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::TempDir;

    use super::*;

    #[test]
    fn mcp_server_handles_initialize_list_and_all_five_tools() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs/02-architecture")).unwrap();
        fs::write(
            dir.path().join("src/auth.rs"),
            "pub fn verify_token(tok: &str) -> bool { !tok.is_empty() }\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("docs/02-architecture/auth.md"),
            "---\ntitle: Auth\nicon: 🔐\nstatus: done\norder: 1\ndocnook:\n  managed: hybrid\n  sources:\n    - \"src/auth.rs\"\n---\n\nUses `src/auth.rs` and `verify_token`.\n",
        )
        .unwrap();

        // 1. initialize
        let init = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": { "protocolVersion": "2024-11-05" }
            }),
        )
        .unwrap();
        assert_eq!(init["result"]["serverInfo"]["name"], "docnook-mcp");

        // Notification yields None
        assert!(handle_mcp_request(
            dir.path(),
            &json!({ "jsonrpc": "2.0", "method": "notifications/initialized" })
        )
        .is_none());

        // 2. tools/list
        let list = handle_mcp_request(
            dir.path(),
            &json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
        )
        .unwrap();
        let tools = list["result"]["tools"].as_array().unwrap();
        assert_eq!(tools.len(), 18);
        assert!(tools.iter().any(|tool| tool["name"] == "shared_ticket"));

        // 3. get_repo_map
        let map = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 3,
                "method": "tools/call",
                "params": { "name": "get_repo_map", "arguments": {} }
            }),
        )
        .unwrap();
        assert_eq!(map["result"]["isError"], false);
        assert!(map["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("src/auth.rs"));

        // 4. get_doc_tree
        let tree = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 4,
                "method": "tools/call",
                "params": { "name": "get_doc_tree", "arguments": { "include_drift": true } }
            }),
        )
        .unwrap();
        assert!(tree["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("docs/02-architecture/auth.md"));

        // 5. find_impacted_docs
        let impacted = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 5,
                "method": "tools/call",
                "params": {
                    "name": "find_impacted_docs",
                    "arguments": { "changed_files": ["src/auth.rs"] }
                }
            }),
        )
        .unwrap();
        let impacted_text = impacted["result"]["content"][0]["text"].as_str().unwrap();
        assert!(impacted_text.contains("\"impacted_count\": 1"));
        assert!(impacted_text.contains("docs/02-architecture/auth.md"));

        // 6. validate_doc_page (catches hallucinated path)
        let validated = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 6,
                "method": "tools/call",
                "params": {
                    "name": "validate_doc_page",
                    "arguments": {
                        "rel_path": "docs/02-architecture/auth.md",
                        "markdown_body": "See `src/does_not_exist.rs`."
                    }
                }
            }),
        )
        .unwrap();
        let val_text = validated["result"]["content"][0]["text"].as_str().unwrap();
        assert!(val_text.contains("\"passed\": false"));
        assert!(val_text.contains("src/does_not_exist.rs"));

        // 7. get_docnook_conventions
        let conv = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 7,
                "method": "tools/call",
                "params": { "name": "get_docnook_conventions", "arguments": { "locale": "fr" } }
            }),
        )
        .unwrap();
        assert!(conv["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("docnook:manual"));

        // 8. add_project_task & list_project_tasks
        let added = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 8,
                "method": "tools/call",
                "params": {
                    "name": "add_project_task",
                    "arguments": { "text": "Finish Nooki verification", "tags": ["nooki"] }
                }
            }),
        )
        .unwrap();
        assert_eq!(added["result"]["isError"], false);

        let listed = handle_mcp_request(
            dir.path(),
            &json!({
                "jsonrpc": "2.0",
                "id": 9,
                "method": "tools/call",
                "params": {
                    "name": "list_project_tasks",
                    "arguments": { "only_open": true }
                }
            }),
        )
        .unwrap();
        assert_eq!(listed["result"]["isError"], false);
        assert!(listed["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Finish Nooki verification"));
    }

    #[test]
    fn mcp_privacy_guard_blocks_personal_notes_unless_opted_in() {
        let _guard = nooki_core::config::config_guard().unwrap();
        let cfg_dir = TempDir::new().unwrap();
        let sanctuary_dir = TempDir::new().unwrap();
        let grimoire_dir = TempDir::new().unwrap();
        fs::write(
            grimoire_dir.path().join("secret.md"),
            "# Secret Plan\nPrivate keyword alpha.\n",
        )
        .unwrap();

        let prev_env = std::env::var_os("NOOKI_CONFIG_DIR");
        // SAFETY: guarded by global CONFIG_LOCK mutex during this test.
        unsafe {
            std::env::set_var("NOOKI_CONFIG_DIR", cfg_dir.path());
        }

        let mut cfg = nooki_core::models::NookiConfig::default();
        cfg.mcp.expose_notes = false;
        cfg.sanctuary_space_id = Some("sanctuary-1".to_string());
        cfg.spaces.push(nooki_core::models::SpaceEntry {
            id: "sanctuary-1".to_string(),
            kind: nooki_core::models::SpaceKind::Sanctuary,
            name: "Sanctuary".to_string(),
            path: sanctuary_dir.path().to_string_lossy().to_string(),
            color: None,
            emoji: Some("🔮".to_string()),
            icon_file: None,
            lucide_icon: None,
            push_target: "origin".to_string(),
            pinned: false,
            group_id: None,
            sort_order: 0,
            pinned_paths: Vec::new(),
            auto_sync_enabled: false,
            auto_sync_interval_secs: 60,
            linked_grimoire_id: None,
            tickets_storage: nooki_core::models::TicketStorageMode::default(),
            last_opened_at: None,
        });
        cfg.spaces.push(nooki_core::models::SpaceEntry {
            id: "grim-1".to_string(),
            kind: nooki_core::models::SpaceKind::Grimoire,
            name: "Private".to_string(),
            path: grimoire_dir.path().to_string_lossy().to_string(),
            color: None,
            emoji: Some("📓".to_string()),
            icon_file: None,
            lucide_icon: None,
            push_target: "origin".to_string(),
            pinned: false,
            group_id: None,
            sort_order: 0,
            pinned_paths: Vec::new(),
            auto_sync_enabled: false,
            auto_sync_interval_secs: 60,
            linked_grimoire_id: None,
            tickets_storage: nooki_core::models::TicketStorageMode::default(),
            last_opened_at: None,
        });
        nooki_core::config::save_nooki_config(&cfg).unwrap();

        let blocked_capture = call_capture_thought(&json!({ "content": "private thought" }));
        assert_eq!(blocked_capture["isError"], true);
        assert!(blocked_capture["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Privacy guard"));

        let blocked_search = call_search_grimoires(&json!({ "query": "alpha" }));
        assert_eq!(blocked_search["isError"], true);
        assert!(blocked_search["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Privacy guard"));

        // Opt-in explicitly -> allowed
        cfg.mcp.expose_notes = true;
        nooki_core::config::save_nooki_config(&cfg).unwrap();

        let ok_capture = call_capture_thought(&json!({ "content": "opted in thought" }));
        assert_eq!(ok_capture["isError"], false);

        let ok_search = call_search_grimoires(&json!({ "query": "alpha" }));
        assert_eq!(ok_search["isError"], false);
        assert!(ok_search["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Secret Plan"));

        // Restore env var
        unsafe {
            match prev_env {
                Some(v) => std::env::set_var("NOOKI_CONFIG_DIR", v),
                None => std::env::remove_var("NOOKI_CONFIG_DIR"),
            }
        }
    }

    #[test]
    fn mcp_ticket_tools_full_agent_lifecycle_with_docs_impact() {
        let _guard = nooki_core::config::config_guard().unwrap();
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs/02-architecture")).unwrap();
        fs::write(dir.path().join("src/kanban.rs"), "pub fn init() {}\n").unwrap();
        fs::write(
            dir.path().join("docs/02-architecture/kanban.md"),
            "---\ntitle: Kanban\nicon: 🎫\nstatus: done\norder: 1\ndocnook:\n  managed: hybrid\n  sources:\n    - \"src/kanban.rs\"\n---\n\nUses `src/kanban.rs`.\n",
        )
        .unwrap();

        let call = |id: u64, name: &str, arguments: Value| -> Value {
            handle_mcp_request(
                dir.path(),
                &json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "method": "tools/call",
                    "params": { "name": name, "arguments": arguments }
                }),
            )
            .unwrap()["result"]
                .clone()
        };

        // Create ticket
        let created = call(
            1,
            "create_ticket",
            json!({
                "title": "Implement board drag-and-drop",
                "ticket_type": "story",
                "priority": "high",
                "linked_files": ["src/kanban.rs"],
                "acceptance_criteria": [{ "text": "Drop works" }]
            }),
        );
        assert_eq!(created["isError"], false);
        let created_json: Value =
            serde_json::from_str(created["content"][0]["text"].as_str().unwrap()).unwrap();
        let tid = created_json["id"].as_str().unwrap().to_string();

        // Create dependent blocked ticket
        let blocked = call(
            2,
            "create_ticket",
            json!({
                "title": "Add keyboard shortcuts",
                "blocked_by": [tid.clone()]
            }),
        );
        let blocked_json: Value =
            serde_json::from_str(blocked["content"][0]["text"].as_str().unwrap()).unwrap();
        let blocked_id = blocked_json["id"].as_str().unwrap().to_string();

        // Ready filter returns only the unblocked ticket
        let board = call(3, "get_ticket_board", json!({ "only_ready": true }));
        let board_json: Value =
            serde_json::from_str(board["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(board_json["tickets"].as_array().unwrap().len(), 1);

        // get_ticket includes focused repo context
        let detail = call(4, "get_ticket", json!({ "ticket_id": tid.clone() }));
        assert_eq!(detail["isError"], false);
        assert!(detail["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("src/kanban.rs"));

        // Blocked ticket cannot be claimed
        let blocked_claim = call(
            5,
            "claim_ticket",
            json!({ "ticket_id": blocked_id, "agent_name": "antigravity" }),
        );
        assert_eq!(blocked_claim["isError"], true);

        // Claim ready ticket
        let claim = call(
            6,
            "claim_ticket",
            json!({ "ticket_id": tid.clone(), "agent_name": "antigravity", "branch": "feat/kanban" }),
        );
        assert_eq!(claim["isError"], false);

        // Different agent cannot steal lock
        let steal = call(
            7,
            "claim_ticket",
            json!({ "ticket_id": tid.clone(), "agent_name": "claude" }),
        );
        assert_eq!(steal["isError"], true);

        // Toggle criterion & add comment
        let upd = call(
            8,
            "update_ticket",
            json!({ "ticket_id": tid.clone(), "toggle_criterion_index": 0 }),
        );
        assert_eq!(upd["isError"], false);
        let cmt = call(
            9,
            "add_ticket_comment",
            json!({ "ticket_id": tid.clone(), "body": "Working on drop indicators", "author": "antigravity" }),
        );
        assert_eq!(cmt["isError"], false);

        // Complete ticket and confirm impacted doc detection
        let done = call(
            10,
            "complete_ticket",
            json!({
                "ticket_id": tid.clone(),
                "agent_name": "antigravity",
                "summary": "Added pointer DnD across columns.",
                "files_changed": ["src/kanban.rs"],
                "commits": ["def5678"],
                "tests_run": "cargo test",
                "check_all_criteria": true
            }),
        );
        assert_eq!(done["isError"], false);
        let done_json: Value =
            serde_json::from_str(done["content"][0]["text"].as_str().unwrap()).unwrap();
        assert_eq!(done_json["ticket"]["status"], "in_review");
        assert!(done_json["ticket"]["agentLock"].is_null());
        assert!(done_json["impacted_docs"]
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v.as_str() == Some("docs/02-architecture/kanban.md")));
    }
}
