use regex::Regex;
use serde::{Deserialize, Serialize};
use tree_sitter::{Language, Node, Parser};

const MAX_SYMBOLS_PER_FILE: usize = 80;
const MAX_IMPORTS_PER_FILE: usize = 80;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IndexedSymbol {
    pub name: String,
    pub kind: String,
    pub signature: String,
    pub line: usize,
    pub is_public: bool,
}

#[derive(Debug, Clone, Default)]
pub struct AstExtraction {
    pub symbols: Vec<IndexedSymbol>,
    pub imports: Vec<String>,
    pub line_count: usize,
}

fn compact_signature(raw: &str) -> String {
    let first_part = raw
        .split('{')
        .next()
        .unwrap_or(raw)
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let collapsed = first_part.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.len() > 150 {
        let mut end = 147;
        while !collapsed.is_char_boundary(end) && end > 0 {
            end -= 1;
        }
        format!("{}...", &collapsed[..end])
    } else {
        collapsed
    }
}

fn node_text<'a>(node: Node<'_>, src: &'a [u8]) -> &'a str {
    node.utf8_text(src).unwrap_or("")
}

fn child_text<'a>(node: Node<'_>, field: &str, src: &'a [u8]) -> Option<&'a str> {
    node.child_by_field_name(field)
        .map(|n| node_text(n, src).trim())
        .filter(|s| !s.is_empty())
}

fn push_unique_import(imports: &mut Vec<String>, raw: String) {
    let cleaned = raw
        .trim()
        .trim_matches(|c| c == '"' || c == '\'' || c == '`' || c == ';')
        .trim()
        .to_string();
    if !cleaned.is_empty() && imports.len() < MAX_IMPORTS_PER_FILE && !imports.contains(&cleaned) {
        imports.push(cleaned);
    }
}

fn parse_with_language(language: Language, source: &str) -> Option<tree_sitter::Tree> {
    let mut parser = Parser::new();
    parser.set_language(&language).ok()?;
    parser.parse(source, None)
}

fn prev_sibling_has_tauri_command(node: Node<'_>, src: &[u8]) -> bool {
    let mut cur = node.prev_named_sibling();
    let mut steps = 0;
    while let Some(prev) = cur {
        if prev.kind() != "attribute_item" || steps >= 6 {
            break;
        }
        if node_text(prev, src).contains("tauri::command") {
            return true;
        }
        cur = prev.prev_named_sibling();
        steps += 1;
    }
    false
}

fn extract_rust(source: &str) -> AstExtraction {
    let mut out = AstExtraction {
        line_count: source.lines().count(),
        ..Default::default()
    };
    let Some(tree) = parse_with_language(tree_sitter_rust::LANGUAGE.into(), source) else {
        return out;
    };
    let src = source.as_bytes();
    let root = tree.root_node();

    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        if out.symbols.len() >= MAX_SYMBOLS_PER_FILE && out.imports.len() >= MAX_IMPORTS_PER_FILE {
            break;
        }

        let kind = node.kind();
        let text = node_text(node, src);
        let is_pub = text.trim_start().starts_with("pub");

        match kind {
            "use_declaration" => {
                let imp = text
                    .trim()
                    .trim_start_matches("pub")
                    .trim()
                    .trim_start_matches("use")
                    .trim()
                    .trim_end_matches(';');
                push_unique_import(&mut out.imports, imp.to_string());
                continue;
            }
            "mod_item" => {
                if let Some(name) = child_text(node, "name", src) {
                    push_unique_import(&mut out.imports, format!("mod::{name}"));
                    if out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: "module".to_string(),
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public: is_pub,
                        });
                    }
                }
            }
            "function_item" => {
                let is_tauri_cmd = prev_sibling_has_tauri_command(node, src);
                if (is_pub
                    || is_tauri_cmd
                    || node.parent().map(|p| p.kind()) == Some("source_file"))
                    && out.symbols.len() < MAX_SYMBOLS_PER_FILE
                {
                    if let Some(name) = child_text(node, "name", src) {
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: if is_tauri_cmd {
                                "tauri_command".to_string()
                            } else {
                                "function".to_string()
                            },
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public: is_pub || is_tauri_cmd,
                        });
                    }
                }
                continue;
            }
            "struct_item" | "enum_item" | "trait_item" | "type_item" => {
                if out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                    if let Some(name) = child_text(node, "name", src) {
                        let sym_kind = match kind {
                            "struct_item" => "struct",
                            "enum_item" => "enum",
                            "trait_item" => "trait",
                            _ => "type",
                        };
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: sym_kind.to_string(),
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public: is_pub,
                        });
                    }
                }
                continue;
            }
            "impl_item" => {
                // Descend into impl block to collect public methods
                if let Some(body) = node.child_by_field_name("body") {
                    for idx in
                        (0..u32::try_from(body.named_child_count()).unwrap_or(u32::MAX)).rev()
                    {
                        if let Some(child) = body.named_child(idx) {
                            stack.push(child);
                        }
                    }
                }
                continue;
            }
            _ => {}
        }

        if kind == "source_file" {
            for idx in (0..u32::try_from(node.named_child_count()).unwrap_or(u32::MAX)).rev() {
                if let Some(child) = node.named_child(idx) {
                    stack.push(child);
                }
            }
        }
    }

    out
}

fn extract_ts_js(source: &str, language: Language) -> AstExtraction {
    let mut out = AstExtraction {
        line_count: source.lines().count(),
        ..Default::default()
    };
    let Some(tree) = parse_with_language(language, source) else {
        return out;
    };
    let src = source.as_bytes();
    let root = tree.root_node();

    let mut stack = vec![(root, false)];
    while let Some((node, exported)) = stack.pop() {
        if out.symbols.len() >= MAX_SYMBOLS_PER_FILE && out.imports.len() >= MAX_IMPORTS_PER_FILE {
            break;
        }

        let kind = node.kind();
        let text = node_text(node, src);

        match kind {
            "import_statement" => {
                if let Some(source_node) = node.child_by_field_name("source") {
                    push_unique_import(&mut out.imports, node_text(source_node, src).to_string());
                }
                continue;
            }
            "export_statement" => {
                if let Some(source_node) = node.child_by_field_name("source") {
                    push_unique_import(&mut out.imports, node_text(source_node, src).to_string());
                }
                for idx in (0..u32::try_from(node.named_child_count()).unwrap_or(u32::MAX)).rev() {
                    if let Some(child) = node.named_child(idx) {
                        stack.push((child, true));
                    }
                }
                continue;
            }
            "function_declaration" => {
                if out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                    if let Some(name) = child_text(node, "name", src) {
                        let is_component = name
                            .chars()
                            .next()
                            .map(|c| c.is_ascii_uppercase())
                            .unwrap_or(false);
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: if is_component {
                                "component".to_string()
                            } else {
                                "function".to_string()
                            },
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public: exported,
                        });
                    }
                }
                continue;
            }
            "class_declaration"
            | "interface_declaration"
            | "type_alias_declaration"
            | "enum_declaration" => {
                if out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                    if let Some(name) = child_text(node, "name", src) {
                        let sym_kind = match kind {
                            "class_declaration" => "class",
                            "interface_declaration" => "interface",
                            "enum_declaration" => "enum",
                            _ => "type",
                        };
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: sym_kind.to_string(),
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public: exported,
                        });
                    }
                }
                continue;
            }
            "lexical_declaration" | "variable_declaration" => {
                if exported && out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                    for idx in 0..u32::try_from(node.named_child_count()).unwrap_or(u32::MAX) {
                        if let Some(decl) = node.named_child(idx) {
                            if decl.kind() == "variable_declarator" {
                                if let Some(name) = child_text(decl, "name", src) {
                                    out.symbols.push(IndexedSymbol {
                                        name: name.to_string(),
                                        kind: "const".to_string(),
                                        signature: compact_signature(text),
                                        line: node.start_position().row + 1,
                                        is_public: true,
                                    });
                                }
                            }
                        }
                    }
                }
                continue;
            }
            "program" => {
                for idx in (0..u32::try_from(node.named_child_count()).unwrap_or(u32::MAX)).rev() {
                    if let Some(child) = node.named_child(idx) {
                        stack.push((child, false));
                    }
                }
            }
            _ => {}
        }
    }

    out
}

fn extract_python(source: &str) -> AstExtraction {
    let mut out = AstExtraction {
        line_count: source.lines().count(),
        ..Default::default()
    };
    let Some(tree) = parse_with_language(tree_sitter_python::LANGUAGE.into(), source) else {
        return out;
    };
    let src = source.as_bytes();
    let root = tree.root_node();

    for idx in 0..u32::try_from(root.named_child_count()).unwrap_or(u32::MAX) {
        let Some(node) = root.named_child(idx) else {
            continue;
        };
        let target = if node.kind() == "decorated_definition" {
            node.child_by_field_name("definition").unwrap_or(node)
        } else {
            node
        };
        let kind = target.kind();
        let text = node_text(target, src);

        match kind {
            "import_statement" | "import_from_statement" => {
                if let Some(module) = target.child_by_field_name("module_name") {
                    push_unique_import(&mut out.imports, node_text(module, src).to_string());
                } else {
                    let cleaned = text.trim().trim_start_matches("import").trim();
                    push_unique_import(&mut out.imports, cleaned.to_string());
                }
            }
            "function_definition" | "class_definition"
                if out.symbols.len() < MAX_SYMBOLS_PER_FILE =>
            {
                if let Some(name) = child_text(target, "name", src) {
                    let is_public = !name.starts_with('_');
                    let sig = text.lines().next().unwrap_or(text);
                    out.symbols.push(IndexedSymbol {
                        name: name.to_string(),
                        kind: if kind == "class_definition" {
                            "class".to_string()
                        } else {
                            "function".to_string()
                        },
                        signature: compact_signature(sig),
                        line: target.start_position().row + 1,
                        is_public,
                    });
                }
            }
            _ => {}
        }
    }

    out
}

fn extract_go(source: &str) -> AstExtraction {
    let mut out = AstExtraction {
        line_count: source.lines().count(),
        ..Default::default()
    };
    let Some(tree) = parse_with_language(tree_sitter_go::LANGUAGE.into(), source) else {
        return out;
    };
    let src = source.as_bytes();
    let root = tree.root_node();

    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        let kind = node.kind();
        let text = node_text(node, src);

        match kind {
            "import_spec" => {
                if let Some(path) = node.child_by_field_name("path") {
                    push_unique_import(&mut out.imports, node_text(path, src).to_string());
                }
                continue;
            }
            "function_declaration" | "method_declaration" => {
                if out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                    if let Some(name) = child_text(node, "name", src) {
                        let is_public = name
                            .chars()
                            .next()
                            .map(|c| c.is_ascii_uppercase())
                            .unwrap_or(false);
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: "function".to_string(),
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public,
                        });
                    }
                }
                continue;
            }
            "type_spec" => {
                if out.symbols.len() < MAX_SYMBOLS_PER_FILE {
                    if let Some(name) = child_text(node, "name", src) {
                        let is_public = name
                            .chars()
                            .next()
                            .map(|c| c.is_ascii_uppercase())
                            .unwrap_or(false);
                        out.symbols.push(IndexedSymbol {
                            name: name.to_string(),
                            kind: "type".to_string(),
                            signature: compact_signature(text),
                            line: node.start_position().row + 1,
                            is_public,
                        });
                    }
                }
                continue;
            }
            "source_file" | "import_declaration" | "import_spec_list" | "type_declaration" => {
                for idx in (0..u32::try_from(node.named_child_count()).unwrap_or(u32::MAX)).rev() {
                    if let Some(child) = node.named_child(idx) {
                        stack.push(child);
                    }
                }
            }
            _ => {}
        }
    }

    out
}

fn extract_sql(source: &str) -> AstExtraction {
    let mut out = AstExtraction {
        line_count: source.lines().count(),
        ..Default::default()
    };
    let Some(tree) = parse_with_language(tree_sitter_sequel::LANGUAGE.into(), source) else {
        return extract_heuristic(source, "sql");
    };
    let src = source.as_bytes();
    let root = tree.root_node();

    let mut stack = vec![root];
    while let Some(node) = stack.pop() {
        if out.symbols.len() >= MAX_SYMBOLS_PER_FILE {
            break;
        }
        let kind = node.kind();
        if matches!(
            kind,
            "create_table" | "create_view" | "create_function" | "create_index"
        ) {
            let text = node_text(node, src);
            let sym_kind = match kind {
                "create_table" => "table",
                "create_view" => "view",
                "create_function" => "function",
                _ => "index",
            };
            let first_line = text.lines().next().unwrap_or(text);
            let name = first_line
                .split_whitespace()
                .find(|tok| {
                    !matches!(
                        tok.to_ascii_uppercase().as_str(),
                        "CREATE"
                            | "OR"
                            | "REPLACE"
                            | "TEMP"
                            | "TEMPORARY"
                            | "UNIQUE"
                            | "TABLE"
                            | "VIEW"
                            | "FUNCTION"
                            | "INDEX"
                            | "IF"
                            | "NOT"
                            | "EXISTS"
                    )
                })
                .unwrap_or("sql_object")
                .trim_matches(|c| c == '(' || c == '"' || c == '`' || c == ';');

            out.symbols.push(IndexedSymbol {
                name: name.to_string(),
                kind: sym_kind.to_string(),
                signature: compact_signature(first_line),
                line: node.start_position().row + 1,
                is_public: true,
            });
            continue;
        }

        for idx in (0..u32::try_from(node.named_child_count()).unwrap_or(u32::MAX)).rev() {
            if let Some(child) = node.named_child(idx) {
                stack.push(child);
            }
        }
    }

    if out.symbols.is_empty() {
        return extract_heuristic(source, "sql");
    }
    out
}

fn extract_heuristic(source: &str, language: &str) -> AstExtraction {
    let mut out = AstExtraction {
        line_count: source.lines().count(),
        ..Default::default()
    };

    if language == "markdown" {
        for (idx, line) in source.lines().enumerate() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed
                .strip_prefix("# ")
                .or_else(|| trimmed.strip_prefix("## "))
            {
                let name = rest.trim();
                if !name.is_empty() && out.symbols.len() < 20 {
                    out.symbols.push(IndexedSymbol {
                        name: name.to_string(),
                        kind: "heading".to_string(),
                        signature: compact_signature(trimmed),
                        line: idx + 1,
                        is_public: true,
                    });
                }
            }
        }
        return out;
    }

    let decl_re = Regex::new(
        r"^\s*(?:export\s+|public\s+|pub\s+)?(class|struct|interface|enum|func|fn|def|CREATE\s+TABLE)\s+([A-Za-z_][A-Za-z0-9_]*)",
    )
    .ok();

    if let Some(re) = decl_re {
        for (idx, line) in source.lines().enumerate() {
            if out.symbols.len() >= MAX_SYMBOLS_PER_FILE {
                break;
            }
            if let Some(caps) = re.captures(line) {
                let kind = caps.get(1).map(|m| m.as_str()).unwrap_or("symbol");
                let name = caps.get(2).map(|m| m.as_str()).unwrap_or("");
                if !name.is_empty() {
                    out.symbols.push(IndexedSymbol {
                        name: name.to_string(),
                        kind: kind.to_ascii_lowercase(),
                        signature: compact_signature(line),
                        line: idx + 1,
                        is_public: true,
                    });
                }
            }
        }
    }

    out
}

pub fn extract_file_ast(source: &str, language: &str) -> AstExtraction {
    match language {
        "rust" => extract_rust(source),
        "typescript" => extract_ts_js(source, tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into()),
        "tsx" => extract_ts_js(source, tree_sitter_typescript::LANGUAGE_TSX.into()),
        "javascript" | "jsx" => extract_ts_js(source, tree_sitter_javascript::LANGUAGE.into()),
        "python" => extract_python(source),
        "go" => extract_go(source),
        "sql" => extract_sql(source),
        other => extract_heuristic(source, other),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_rust_tauri_commands_structs_and_uses() {
        let code = r#"
use crate::docs::load_manifest;
pub mod harness;

pub struct RepoIndex {
    pub files: Vec<String>,
}

#[tauri::command]
async fn start_ai_edit_job(repo_id: String) -> Result<String, String> {
    Ok(repo_id)
}
"#;
        let res = extract_file_ast(code, "rust");
        assert!(res
            .imports
            .iter()
            .any(|i| i.contains("crate::docs::load_manifest")));
        assert!(res
            .symbols
            .iter()
            .any(|s| s.name == "start_ai_edit_job" && s.kind == "tauri_command"));
        assert!(res
            .symbols
            .iter()
            .any(|s| s.name == "RepoIndex" && s.kind == "struct"));
    }

    #[test]
    fn extracts_tsx_components_interfaces_and_imports() {
        let code = r#"
import { api } from '@/lib/tauri';
export interface RunDrawerProps { open: boolean; }
export function RunDrawer(props: RunDrawerProps) { return <aside />; }
"#;
        let res = extract_file_ast(code, "tsx");
        assert!(res.imports.contains(&"@/lib/tauri".to_string()));
        assert!(res
            .symbols
            .iter()
            .any(|s| s.name == "RunDrawer" && s.kind == "component" && s.is_public));
        assert!(res
            .symbols
            .iter()
            .any(|s| s.name == "RunDrawerProps" && s.kind == "interface"));
    }

    #[test]
    fn extracts_python_go_and_sql() {
        let py = "import os\nfrom app.db import Session\nclass UserService:\n    pass\ndef get_users(limit: int):\n    return []\n";
        let py_res = extract_file_ast(py, "python");
        assert!(py_res.symbols.iter().any(|s| s.name == "UserService"));
        assert!(py_res.symbols.iter().any(|s| s.name == "get_users"));
        assert!(py_res.imports.iter().any(|i| i.contains("app.db")));

        let go = "package main\nimport \"fmt\"\ntype Config struct{}\nfunc ServeHTTP() {}\n";
        let go_res = extract_file_ast(go, "go");
        assert!(go_res
            .symbols
            .iter()
            .any(|s| s.name == "ServeHTTP" && s.is_public));
        assert!(go_res
            .symbols
            .iter()
            .any(|s| s.name == "Config" && s.is_public));

        let sql = "CREATE TABLE IF NOT EXISTS doc_runs (id TEXT PRIMARY KEY);\n";
        let sql_res = extract_file_ast(sql, "sql");
        assert!(sql_res
            .symbols
            .iter()
            .any(|s| s.name == "doc_runs" && s.kind == "table"));
    }
}
