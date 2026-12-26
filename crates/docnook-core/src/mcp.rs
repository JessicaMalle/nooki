use std::collections::HashSet;
use std::io::{self, BufRead, Write};
use std::path::Path;

use serde_json::{json, Value};

use crate::docs::{is_doc_path, is_root_doc_file, load_manifest, read_doc_page, resolve_safe_path};
use crate::harness::drift::{compute_doc_health_with_index, source_matches_path};
use crate::harness::sensors::{run_all_sensors, SensorContext};
use crate::index::index_repository;

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";

pub fn mcp_tool_definitions() -> Value {
    json!([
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
                "get_repo_map" => call_get_repo_map(repo_root, &args),
                "get_doc_tree" => call_get_doc_tree(repo_root, &args),
                "find_impacted_docs" => call_find_impacted_docs(repo_root, &args),
                "validate_doc_page" => call_validate_doc_page(repo_root, &args),
                "get_docnook_conventions" => call_get_docnook_conventions(repo_root, &args),
                other => tool_err(format!("Unknown DocNook MCP tool: `{other}`")),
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
        assert_eq!(tools.len(), 5);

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
    }
}
