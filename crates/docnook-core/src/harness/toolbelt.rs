use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::docs::{load_manifest, read_doc_page, resolve_safe_path};
use crate::git::collect_recent_code_diff;
use crate::harness::prompts::truncate_utf8;
use crate::index::scanner::is_sensitive_path;
use crate::index::RepoIndex;

pub(super) fn read_project_text(root: &Path, target: &Path) -> Result<String, String> {
    use std::io::Read;
    const MAX: u64 = 1024 * 1024;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let target = target.canonicalize().map_err(|e| e.to_string())?;
    let rel = target.strip_prefix(root).map_err(|_| "Chemin hors dépôt")?;
    if super::acp::is_blocked_secret_path(rel)
        || is_sensitive_path(&rel.to_string_lossy())
        || !target.is_file()
    {
        return Err("Lecture refusée".into());
    }
    let file = fs::File::open(target).map_err(|e| e.to_string())?;
    let meta = file.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() || meta.len() > MAX {
        return Err("Fichier refusé ou trop volumineux".into());
    }
    let mut data = String::new();
    file.take(MAX + 1)
        .read_to_string(&mut data)
        .map_err(|e| e.to_string())?;
    if data.len() as u64 > MAX {
        return Err("Fichier trop volumineux".into());
    }
    Ok(data)
}

const MAX_READ_LINES: usize = 200;
const MAX_SEARCH_MATCHES: usize = 25;
const MAX_LIST_FILES: usize = 80;
const MAX_TOOL_OUTPUT_BYTES: usize = 12_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StructuredDocOutput {
    pub title: Option<String>,
    pub icon: Option<String>,
    pub tags: Vec<String>,
    pub markdown_body: String,
}

#[derive(Debug, Clone)]
pub enum ToolExecutionOutcome {
    TextResult {
        output: String,
        detail: Option<String>,
    },
    EmitDoc(StructuredDocOutput),
}

pub fn parse_emit_doc_args(args: &Value) -> Result<StructuredDocOutput, String> {
    let body = args["markdown_body"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Champ `markdown_body` manquant dans emit_doc_page".to_string())?
        .to_string();
    let title = args["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let icon = args["icon"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let tags = args["tags"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()))
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();

    Ok(StructuredDocOutput {
        title,
        icon,
        tags,
        markdown_body: body,
    })
}

/// Executes a strictly sandboxed read-only tool call inside `repo_root`, blocking path escapes
/// and sensitive files (`.env`, private keys, `.git/`).
pub fn execute_readonly_tool(
    allow_explore: bool,
    repo_root: &Path,
    index: &RepoIndex,
    name: &str,
    args: &Value,
) -> ToolExecutionOutcome {
    if !allow_explore && name != "emit_doc_page" {
        return ToolExecutionOutcome::TextResult {
            output: "Error: tool access disabled".into(),
            detail: None,
        };
    }
    if name == "emit_doc_page" {
        return match parse_emit_doc_args(args) {
            Ok(doc) => ToolExecutionOutcome::EmitDoc(doc),
            Err(err) => ToolExecutionOutcome::TextResult {
                output: format!("Error: {err}"),
                detail: None,
            },
        };
    }

    match name {
        "read_file_lines" => {
            let rel_path = args["path"].as_str().unwrap_or("").trim();
            if rel_path.is_empty() {
                return ToolExecutionOutcome::TextResult {
                    output: "Error: `path` is required".to_string(),
                    detail: None,
                };
            }
            if is_sensitive_path(rel_path)
                || super::acp::is_blocked_secret_path(Path::new(rel_path))
            {
                return ToolExecutionOutcome::TextResult {
                    output: format!("Error: access denied for sensitive file `{rel_path}`"),
                    detail: Some(rel_path.to_string()),
                };
            }
            let start = args["start_line"].as_u64().unwrap_or(1).max(1) as usize;
            let requested_end = args["end_line"]
                .as_u64()
                .map(|v| v as usize)
                .unwrap_or(start.saturating_add(120));
            let end = requested_end.clamp(start, start.saturating_add(MAX_READ_LINES - 1));

            let output = match resolve_safe_path(repo_root, rel_path) {
                Err(e) => format!("Error: {e}"),
                Ok(full) => match read_project_text(repo_root, &full) {
                    Err(e) => format!("Error reading `{rel_path}`: {e}"),
                    Ok(content) => {
                        let lines: Vec<&str> = content.lines().collect();
                        let total = lines.len();
                        if start > total {
                            format!("File `{rel_path}` has only {total} lines.")
                        } else {
                            let slice_end = end.min(total);
                            let numbered: Vec<String> = lines[start - 1..slice_end]
                                .iter()
                                .enumerate()
                                .map(|(i, line)| format!("{}: {line}", start + i))
                                .collect();
                            truncate_utf8(
                                format!(
                                    "File `{rel_path}` (lines {start}-{slice_end} of {total}):\n{}",
                                    numbered.join("\n")
                                ),
                                MAX_TOOL_OUTPUT_BYTES,
                                "\n... [truncated]",
                            )
                        }
                    }
                },
            };
            ToolExecutionOutcome::TextResult {
                output,
                detail: Some(format!("{rel_path}:{start}-{end}")),
            }
        }
        "search_code" => {
            let query = args["query"].as_str().unwrap_or("").trim();
            let prefix = args["path_prefix"].as_str().unwrap_or("").trim();
            if query.is_empty() {
                return ToolExecutionOutcome::TextResult {
                    output: "Error: `query` is required".to_string(),
                    detail: None,
                };
            }
            let q_lower = query.to_ascii_lowercase();
            let mut hits = Vec::new();

            for file in &index.files {
                if !prefix.is_empty() && !file.rel_path.starts_with(prefix) {
                    continue;
                }
                if is_sensitive_path(&file.rel_path) {
                    continue;
                }
                let Ok(full) = resolve_safe_path(repo_root, &file.rel_path) else {
                    continue;
                };
                let Ok(content) = read_project_text(repo_root, &full) else {
                    continue;
                };
                for (idx, line) in content.lines().enumerate() {
                    if line.to_ascii_lowercase().contains(&q_lower) {
                        hits.push(format!("{}:{}: {}", file.rel_path, idx + 1, line.trim()));
                        if hits.len() >= MAX_SEARCH_MATCHES {
                            break;
                        }
                    }
                }
                if hits.len() >= MAX_SEARCH_MATCHES {
                    break;
                }
            }

            let output = if hits.is_empty() {
                format!("No matches found for `{query}`.")
            } else {
                truncate_utf8(hits.join("\n"), MAX_TOOL_OUTPUT_BYTES, "\n... [truncated]")
            };
            ToolExecutionOutcome::TextResult {
                output,
                detail: Some(query.to_string()),
            }
        }
        "get_symbol_outline" => {
            let rel_path = args["path"].as_str().unwrap_or("").trim();
            let output = match index.file_by_path(rel_path) {
                Some(file) => {
                    if file.symbols.is_empty() {
                        format!(
                            "No extracted symbols in `{rel_path}` ({} lines).",
                            file.line_count
                        )
                    } else {
                        let lines: Vec<String> = file
                            .symbols
                            .iter()
                            .map(|s| format!("L{}: [{}] {}", s.line, s.kind, s.signature))
                            .collect();
                        format!("Symbols in `{rel_path}`:\n{}", lines.join("\n"))
                    }
                }
                None => format!("File `{rel_path}` is not in the repository index."),
            };
            ToolExecutionOutcome::TextResult {
                output,
                detail: Some(rel_path.to_string()),
            }
        }
        "list_repo_files" => {
            let prefix = args["prefix"].as_str().unwrap_or("").trim();
            let matched: Vec<&str> = index
                .files
                .iter()
                .map(|f| f.rel_path.as_str())
                .filter(|p| prefix.is_empty() || p.starts_with(prefix))
                .take(MAX_LIST_FILES)
                .collect();
            let output = if matched.is_empty() {
                format!("No indexed files matching prefix `{prefix}`.")
            } else {
                matched.join("\n")
            };
            ToolExecutionOutcome::TextResult {
                output,
                detail: if prefix.is_empty() {
                    None
                } else {
                    Some(prefix.to_string())
                },
            }
        }
        "get_git_diff" => {
            let manifest = load_manifest(repo_root);
            let output = collect_recent_code_diff(repo_root, manifest.as_ref(), 8_000)
                .unwrap_or_else(|| "No recent code diff available.".to_string());
            ToolExecutionOutcome::TextResult {
                output,
                detail: None,
            }
        }
        "read_doc_page" => {
            let rel_path = args["rel_path"].as_str().unwrap_or("").trim();
            let output = match read_doc_page(repo_root, rel_path) {
                Ok(page) => {
                    truncate_utf8(page.raw_content, MAX_TOOL_OUTPUT_BYTES, "\n... [truncated]")
                }
                Err(e) => format!("Error: {e}"),
            };
            ToolExecutionOutcome::TextResult {
                output,
                detail: Some(rel_path.to_string()),
            }
        }
        unknown => ToolExecutionOutcome::TextResult {
            output: format!("Error: unknown tool `{unknown}`"),
            detail: None,
        },
    }
}

fn core_tool_specs(allow_explore: bool) -> Vec<(&'static str, &'static str, Value)> {
    let mut specs = Vec::new();
    if allow_explore {
        specs.push((
            "read_file_lines",
            "Read a bounded line range (max 200 lines) of a source file inside the repository.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Repository-relative path (e.g. src/App.tsx)" },
                    "start_line": { "type": "integer", "description": "1-indexed start line (default 1)" },
                    "end_line": { "type": "integer", "description": "1-indexed end line inclusive (max start+199)" }
                },
                "required": ["path"]
            }),
        ));
        specs.push((
            "search_code",
            "Search for a case-insensitive substring across indexed repository files (max 25 hits).",
            json!({
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Substring or symbol name to search for" },
                    "path_prefix": { "type": "string", "description": "Optional directory prefix filter (e.g. crates/)" }
                },
                "required": ["query"]
            }),
        ));
        specs.push((
            "get_symbol_outline",
            "Return the AST symbol outline (functions, structs, components, commands) for an indexed file.",
            json!({
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "Repository-relative file path" }
                },
                "required": ["path"]
            }),
        ));
        specs.push((
            "list_repo_files",
            "List indexed files in the repository, optionally filtered by a path prefix.",
            json!({
                "type": "object",
                "properties": {
                    "prefix": { "type": "string", "description": "Optional path prefix" }
                }
            }),
        ));
        specs.push((
            "get_git_diff",
            "Return the recent code diff since the last documentation commit and uncommitted changes.",
            json!({
                "type": "object",
                "properties": {}
            }),
        ));
        specs.push((
            "read_doc_page",
            "Read an existing documentation page inside docs/ or root markdown files for cross-page coherence.",
            json!({
                "type": "object",
                "properties": {
                    "rel_path": { "type": "string", "description": "Documentation relative path (e.g. docs/02-architecture/index.md)" }
                },
                "required": ["rel_path"]
            }),
        ));
    }

    specs.push((
        "emit_doc_page",
        "Submit the final documentation page cleanly once ready. Prefer calling this to finish with guaranteed structure.",
        json!({
            "type": "object",
            "properties": {
                "title": { "type": "string", "description": "Page title (for newly generated pages)" },
                "icon": { "type": "string", "description": "Single emoji icon (for newly generated pages)" },
                "tags": {
                    "type": "array",
                    "items": { "type": "string" },
                    "description": "2-4 short lowercase tags"
                },
                "markdown_body": { "type": "string", "description": "Clean GitHub-Flavored Markdown body WITHOUT YAML frontmatter" }
            },
            "required": ["markdown_body"]
        }),
    ));

    specs
}

pub fn anthropic_tool_defs(allow_explore: bool) -> Vec<Value> {
    core_tool_specs(allow_explore)
        .into_iter()
        .map(|(name, desc, schema)| {
            json!({
                "name": name,
                "description": desc,
                "input_schema": schema
            })
        })
        .collect()
}

pub fn openai_tool_defs(allow_explore: bool) -> Vec<Value> {
    core_tool_specs(allow_explore)
        .into_iter()
        .map(|(name, desc, schema)| {
            json!({
                "type": "function",
                "function": {
                    "name": name,
                    "description": desc,
                    "parameters": schema
                }
            })
        })
        .collect()
}

pub fn gemini_tool_defs(allow_explore: bool) -> Vec<Value> {
    let decls: Vec<Value> = core_tool_specs(allow_explore)
        .into_iter()
        .map(|(name, desc, schema)| {
            json!({
                "name": name,
                "description": desc,
                "parameters": schema
            })
        })
        .collect();
    vec![json!({ "functionDeclarations": decls })]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::index_repository_with_store;
    use tempfile::tempdir;

    #[test]
    fn toolbelt_blocks_secrets_and_path_traversal() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(
            dir.path().join("src/main.rs"),
            "fn main() {\n    println!(\"hi\");\n}\n",
        )
        .unwrap();
        fs::write(dir.path().join(".env"), "API_KEY=secret\n").unwrap();

        let idx = index_repository_with_store(dir.path(), &[], None).unwrap();

        let disabled = execute_readonly_tool(
            false,
            dir.path(),
            &idx,
            "read_file_lines",
            &json!({"path":"src/main.rs"}),
        );
        assert!(
            matches!(disabled,ToolExecutionOutcome::TextResult{output,..} if output.contains("disabled"))
        );
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(".env", dir.path().join("alias")).unwrap();
            let denied = execute_readonly_tool(
                true,
                dir.path(),
                &idx,
                "read_file_lines",
                &json!({"path":"alias"}),
            );
            assert!(
                matches!(denied,ToolExecutionOutcome::TextResult{output,..} if output.contains("Error")&&!output.contains("API_KEY"))
            );
        }
        let blocked_env = execute_readonly_tool(
            true,
            dir.path(),
            &idx,
            "read_file_lines",
            &json!({ "path": ".env" }),
        );
        match blocked_env {
            ToolExecutionOutcome::TextResult { output, .. } => {
                assert!(output.contains("access denied"));
                assert!(!output.contains("secret"));
            }
            _ => panic!("expected text error"),
        }

        let blocked_escape = execute_readonly_tool(
            true,
            dir.path(),
            &idx,
            "read_file_lines",
            &json!({ "path": "../etc/passwd" }),
        );
        match blocked_escape {
            ToolExecutionOutcome::TextResult { output, .. } => {
                assert!(output.contains("Error"));
            }
            _ => panic!("expected text error"),
        }

        let ok_read = execute_readonly_tool(
            true,
            dir.path(),
            &idx,
            "read_file_lines",
            &json!({ "path": "src/main.rs", "start_line": 1, "end_line": 2 }),
        );
        match ok_read {
            ToolExecutionOutcome::TextResult { output, .. } => {
                assert!(output.contains("1: fn main()"));
            }
            _ => panic!("expected file content"),
        }
    }

    #[test]
    fn toolbelt_handles_emit_doc_page_structured_output() {
        let dir = tempdir().unwrap();
        let idx = index_repository_with_store(dir.path(), &[], None).unwrap();
        let res = execute_readonly_tool(
            true,
            dir.path(),
            &idx,
            "emit_doc_page",
            &json!({
                "title": "Architecture",
                "icon": "🏗️",
                "tags": ["rust", "tauri"],
                "markdown_body": "## Overview\nClean body."
            }),
        );
        match res {
            ToolExecutionOutcome::EmitDoc(doc) => {
                assert_eq!(doc.title.as_deref(), Some("Architecture"));
                assert_eq!(doc.icon.as_deref(), Some("🏗️"));
                assert_eq!(doc.tags, vec!["rust", "tauri"]);
                assert_eq!(doc.markdown_body, "## Overview\nClean body.");
            }
            _ => panic!("expected EmitDoc"),
        }
    }
}
