use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use base64::Engine;
use chrono::Utc;
use uuid::Uuid;
use walkdir::WalkDir;

use crate::fsutil::{write_atomic, write_new};
use crate::models::{
    default_assets_dir, default_docs_dir, default_root_files, DocManagedMode, DocNookManifest,
    DocPageContent, DocPageMeta, DocProvenance, DocTreeNode, ManifestSection, RepoEntry,
    RepoSummary, RepoWorkspaceData, ScannedRepoCandidate, SearchHit,
};

pub fn canonical_sections() -> Vec<ManifestSection> {
    vec![
        ManifestSection {
            id: "01-overview".to_string(),
            title: "Overview".to_string(),
            icon: "✨".to_string(),
        },
        ManifestSection {
            id: "02-architecture".to_string(),
            title: "Architecture".to_string(),
            icon: "🏗️".to_string(),
        },
        ManifestSection {
            id: "03-guides".to_string(),
            title: "Guides".to_string(),
            icon: "🧭".to_string(),
        },
        ManifestSection {
            id: "04-decisions".to_string(),
            title: "Decisions (ADR)".to_string(),
            icon: "⚖️".to_string(),
        },
        ManifestSection {
            id: "05-reference".to_string(),
            title: "Reference".to_string(),
            icon: "📖".to_string(),
        },
    ]
}

fn normalize_relative_path(value: &str) -> Option<String> {
    let value = value.trim().replace('\\', "/");
    if value.is_empty() {
        return None;
    }
    let path = Path::new(&value);
    if path.is_absolute() {
        return None;
    }

    let mut parts = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(part) => parts.push(part.to_string_lossy().to_string()),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("/"))
    }
}

fn safe_directory_within(value: &str, root: &str) -> Option<String> {
    let normalized = normalize_relative_path(value)?;
    if normalized != root && !normalized.starts_with(&format!("{root}/")) {
        return None;
    }
    if normalized.split('/').any(|part| part == ".git") {
        return None;
    }
    Some(normalized)
}

fn safe_root_file(value: &str) -> Option<String> {
    let normalized = normalize_relative_path(value)?;
    if normalized.contains('/') || !normalized.to_ascii_lowercase().ends_with(".md") {
        return None;
    }
    Some(normalized)
}

/// Strictly resolves a relative path inside a repository root, blocking traversal and symlink escapes.
pub fn resolve_safe_path(repo_root: &Path, rel_path: &str) -> Result<PathBuf, String> {
    let normalized = normalize_relative_path(rel_path)
        .ok_or_else(|| "Chemin relatif invalide ou traversée interdite".to_string())?;
    let rel = Path::new(&normalized);
    let canon_root =
        fs::canonicalize(repo_root).map_err(|e| format!("Racine du dépôt inaccessible: {e}"))?;
    let target = canon_root.join(rel);

    if target.exists() {
        let canon_target =
            fs::canonicalize(&target).map_err(|e| format!("Chemin cible invalide: {e}"))?;
        if !canon_target.starts_with(&canon_root) {
            return Err("Échappement hors du dépôt interdit".to_string());
        }
        return Ok(canon_target);
    }

    // Walk up until we find an existing ancestor and verify it stays inside canon_root
    let mut ancestor = target.parent();
    while let Some(a) = ancestor {
        if a.exists() {
            let canon_anc =
                fs::canonicalize(a).map_err(|e| format!("Dossier parent invalide: {e}"))?;
            if !canon_anc.starts_with(&canon_root) {
                return Err("Échappement hors du dépôt interdit".to_string());
            }
            break;
        }
        ancestor = a.parent();
    }

    Ok(target)
}

pub fn load_manifest(repo_root: &Path) -> Option<DocNookManifest> {
    let manifest_path = repo_root.join("docs").join("docnook.json");
    if !manifest_path.is_file() {
        return None;
    }
    let raw = fs::read_to_string(&manifest_path).ok()?;
    serde_json::from_str::<DocNookManifest>(&raw).ok()
}

pub fn effective_root_files(manifest: Option<&DocNookManifest>) -> Vec<String> {
    let files = manifest
        .map(|m| {
            m.root_files
                .iter()
                .filter_map(|file| safe_root_file(file))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    if files.is_empty() {
        default_root_files()
    } else {
        files
    }
}

pub fn effective_docs_dir(manifest: Option<&DocNookManifest>) -> String {
    manifest
        .and_then(|m| safe_directory_within(&m.docs_dir, "docs"))
        .unwrap_or_else(default_docs_dir)
}

pub fn effective_assets_dir(manifest: Option<&DocNookManifest>) -> String {
    manifest
        .and_then(|m| safe_directory_within(&m.assets_dir, "docs"))
        .unwrap_or_else(default_assets_dir)
}

pub fn is_doc_path(rel_path: &str, manifest: Option<&DocNookManifest>) -> bool {
    let Some(norm) = normalize_relative_path(rel_path) else {
        return false;
    };
    let docs_dir = effective_docs_dir(manifest);
    if norm == docs_dir || norm.starts_with(&format!("{docs_dir}/")) {
        return true;
    }
    let root_files = effective_root_files(manifest);
    root_files.iter().any(|rf| rf == &norm)
}

pub fn is_root_doc_file(rel_path: &str, manifest: Option<&DocNookManifest>) -> bool {
    let Some(norm) = normalize_relative_path(rel_path) else {
        return false;
    };
    if norm.contains('/') {
        return false;
    }
    let root_files = effective_root_files(manifest);
    root_files.iter().any(|rf| rf == &norm)
}

pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in input.trim().chars() {
        let c = match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'À' | 'Á' | 'Â' | 'Ã' | 'Ä' => 'a',
            'ç' | 'Ç' => 'c',
            'è' | 'é' | 'ê' | 'ë' | 'È' | 'É' | 'Ê' | 'Ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' | 'Ì' | 'Í' | 'Î' | 'Ï' => 'i',
            'ñ' | 'Ñ' => 'n',
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'Ò' | 'Ó' | 'Ô' | 'Õ' | 'Ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' | 'Ù' | 'Ú' | 'Û' | 'Ü' => 'u',
            'ý' | 'ÿ' | 'Ý' => 'y',
            other => other.to_ascii_lowercase(),
        };
        if c.is_ascii_alphanumeric() {
            out.push(c);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed
    }
}

pub fn humanize_filename(stem: &str) -> String {
    let stripped = stem.trim_start_matches(|c: char| c.is_ascii_digit() || c == '-' || c == '_');
    let base = if stripped.is_empty() { stem } else { stripped };
    let words: Vec<String> = base
        .split(['-', '_'])
        .filter(|w| !w.is_empty())
        .map(|w| {
            let mut chars = w.chars();
            match chars.next() {
                None => String::new(),
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
            }
        })
        .collect();
    if words.is_empty() {
        stem.to_string()
    } else {
        words.join(" ")
    }
}

fn split_frontmatter(raw: &str) -> Option<(String, String)> {
    let normalized = raw.replace("\r\n", "\n");
    let content = normalized.strip_prefix('\u{feff}').unwrap_or(&normalized);
    let rest = content.strip_prefix("---\n")?;
    let mut offset = 0;
    for segment in rest.split_inclusive('\n') {
        let line = segment.strip_suffix('\n').unwrap_or(segment);
        if line.trim_end() == "---" {
            let frontmatter = rest[..offset].to_string();
            let body = rest[offset + segment.len()..]
                .trim_start_matches('\n')
                .to_string();
            return Some((frontmatter, body));
        }
        offset += segment.len();
    }
    None
}

fn strip_yaml_comment(raw: &str) -> &str {
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for (index, character) in raw.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if character == '\\' && quote == Some('"') {
            escaped = true;
            continue;
        }
        if let Some(active_quote) = quote {
            if character == active_quote {
                quote = None;
            }
            continue;
        }
        match character {
            '"' | '\'' => quote = Some(character),
            '#' => {
                let preceded_by_space = raw[..index]
                    .chars()
                    .last()
                    .map(|previous| previous.is_whitespace())
                    .unwrap_or(false);
                if index == 0 || preceded_by_space {
                    return &raw[..index];
                }
            }
            _ => {}
        }
    }
    raw
}

fn parse_yaml_scalar(raw: &str) -> String {
    let input = strip_yaml_comment(raw).trim();
    if let Some(inner) = input.strip_prefix('"') {
        let chars: Vec<char> = inner.chars().collect();
        let mut output = String::new();
        let mut index = 0;
        while index < chars.len() {
            match chars[index] {
                '"' => break,
                '\\' if index + 1 < chars.len() => {
                    index += 1;
                    match chars[index] {
                        'n' => output.push('\n'),
                        'r' => output.push('\r'),
                        't' => output.push('\t'),
                        '\\' => output.push('\\'),
                        '"' => output.push('"'),
                        'u' if index + 4 < chars.len() => {
                            let hex: String = chars[index + 1..=index + 4].iter().collect();
                            if let Ok(code) = u32::from_str_radix(&hex, 16) {
                                if let Some(decoded) = char::from_u32(code) {
                                    output.push(decoded);
                                }
                            }
                            index += 4;
                        }
                        other => output.push(other),
                    }
                }
                other => output.push(other),
            }
            index += 1;
        }
        return output;
    }
    if let Some(inner) = input.strip_prefix('\'') {
        let chars: Vec<char> = inner.chars().collect();
        let mut output = String::new();
        let mut index = 0;
        while index < chars.len() {
            if chars[index] == '\'' {
                if index + 1 < chars.len() && chars[index + 1] == '\'' {
                    output.push('\'');
                    index += 2;
                    continue;
                }
                break;
            }
            output.push(chars[index]);
            index += 1;
        }
        return output;
    }

    input.to_string()
}

fn parse_yaml_list(raw: &str) -> Vec<String> {
    let inner = raw.trim();
    let inner = inner
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(inner);
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut quote: Option<char> = None;
    let mut escaped = false;
    for character in inner.chars() {
        if escaped {
            current.push(character);
            escaped = false;
            continue;
        }
        if character == '\\' && quote == Some('"') {
            current.push(character);
            escaped = true;
            continue;
        }
        if let Some(active_quote) = quote {
            current.push(character);
            if character == active_quote {
                quote = None;
            }
            continue;
        }
        match character {
            '"' | '\'' => {
                quote = Some(character);
                current.push(character);
            }
            ',' => {
                parts.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(character),
        }
    }
    parts.push(current.trim().to_string());
    parts
        .into_iter()
        .map(|part| parse_yaml_scalar(&part))
        .filter(|part| !part.is_empty())
        .collect()
}

pub fn parse_frontmatter(raw: &str) -> (Option<DocPageMeta>, String) {
    let normalized = raw.replace("\r\n", "\n");
    let content = normalized.strip_prefix('\u{feff}').unwrap_or(&normalized);
    let Some((fm_block, body)) = split_frontmatter(content) else {
        return (None, content.to_string());
    };

    let mut title = String::new();
    let mut icon = "📄".to_string();
    let mut status = "draft".to_string();
    let mut order: i32 = 100;
    let mut tags: Vec<String> = Vec::new();
    let mut in_tags = false;
    let mut in_docnook = false;
    let mut in_docnook_sources = false;
    let mut has_docnook = false;
    let mut provenance = DocProvenance::default();

    for line in fm_block.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let is_indented = line.starts_with(' ') || line.starts_with('\t');

        if in_docnook {
            if is_indented {
                if in_docnook_sources {
                    if let Some(item) = trimmed.strip_prefix("- ") {
                        let src = parse_yaml_scalar(item);
                        if !src.is_empty() {
                            provenance.sources.push(src);
                        }
                        continue;
                    }
                    in_docnook_sources = false;
                }
                if let Some((sub_key, sub_val)) = trimmed.split_once(':') {
                    let sub_key = sub_key.trim();
                    let sub_val = sub_val.trim();
                    match sub_key {
                        "managed" => {
                            if let Some(mode) = DocManagedMode::parse(&parse_yaml_scalar(sub_val)) {
                                provenance.managed = mode;
                            }
                        }
                        "synced_commit" => {
                            let parsed = parse_yaml_scalar(sub_val);
                            if !parsed.is_empty() {
                                provenance.synced_commit = Some(parsed);
                            }
                        }
                        "sources" => {
                            let val_clean = strip_yaml_comment(sub_val).trim();
                            if val_clean.starts_with('[') && val_clean.ends_with(']') {
                                provenance.sources = parse_yaml_list(val_clean);
                            } else if val_clean.is_empty() {
                                in_docnook_sources = true;
                            }
                        }
                        _ => {}
                    }
                    continue;
                }
            } else {
                in_docnook = false;
                in_docnook_sources = false;
            }
        }

        if in_tags {
            if let Some(item) = trimmed.strip_prefix("- ") {
                let tag = parse_yaml_scalar(item);
                if !tag.is_empty() {
                    tags.push(tag);
                }
                continue;
            }
            in_tags = false;
        }

        if let Some((key, value)) = trimmed.split_once(':') {
            let key = key.trim();
            let value = value.trim();
            match key {
                "title" => title = parse_yaml_scalar(value),
                "icon" => {
                    let parsed = parse_yaml_scalar(value);
                    if !parsed.is_empty() {
                        icon = parsed;
                    }
                }
                "status" => {
                    let parsed = parse_yaml_scalar(value);
                    if matches!(parsed.as_str(), "draft" | "review" | "done") {
                        status = parsed;
                    }
                }
                "order" => {
                    if let Ok(parsed) = parse_yaml_scalar(value).parse::<i32>() {
                        order = parsed;
                    }
                }
                "tags" => {
                    let tags_value = strip_yaml_comment(value).trim();
                    if tags_value.starts_with('[') && tags_value.ends_with(']') {
                        tags = parse_yaml_list(tags_value);
                    } else if tags_value.is_empty() {
                        in_tags = true;
                    }
                }
                "docnook" => {
                    has_docnook = true;
                    in_docnook = true;
                    in_docnook_sources = false;
                }
                _ => {}
            }
        }
    }

    (
        Some(DocPageMeta {
            title,
            icon,
            status,
            order,
            tags,
            docnook: has_docnook.then_some(provenance),
        }),
        body,
    )
}

fn yaml_scalar(value: &str) -> String {
    let mut escaped = String::new();
    for character in value.chars() {
        match character {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' => escaped.push_str("\\n"),
            '\r' => escaped.push_str("\\r"),
            '\t' => escaped.push_str("\\t"),
            character if character.is_control() => {
                escaped.push_str(&format!("\\u{:04X}", character as u32));
            }
            character => escaped.push(character),
        }
    }
    format!("\"{escaped}\"")
}

fn frontmatter_lines(meta: &DocPageMeta) -> Vec<String> {
    let mut lines = vec!["---".to_string()];
    lines.push(format!("title: {}", yaml_scalar(&meta.title)));
    if !meta.icon.trim().is_empty() {
        lines.push(format!("icon: {}", yaml_scalar(meta.icon.trim())));
    }
    let status = match meta.status.as_str() {
        "draft" | "review" | "done" => meta.status.as_str(),
        _ => "draft",
    };
    lines.push(format!("status: {status}"));
    lines.push(format!("order: {}", meta.order));
    let tags: Vec<&str> = meta
        .tags
        .iter()
        .map(|tag| tag.trim())
        .filter(|tag| !tag.is_empty())
        .collect();
    if !tags.is_empty() {
        lines.push("tags:".to_string());
        for tag in tags {
            lines.push(format!("  - {}", yaml_scalar(tag)));
        }
    }
    if let Some(prov) = meta.docnook.as_ref() {
        lines.push("docnook:".to_string());
        lines.push(format!("  managed: {}", prov.managed.as_str()));
        let sources: Vec<&str> = prov
            .sources
            .iter()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .collect();
        if !sources.is_empty() {
            lines.push("  sources:".to_string());
            for src in sources {
                lines.push(format!("    - {}", yaml_scalar(src)));
            }
        }
        if let Some(commit) = prov
            .synced_commit
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            lines.push(format!("  synced_commit: {}", yaml_scalar(commit)));
        }
    }
    lines.push("---".to_string());
    lines
}

fn serialize_frontmatter_lines(lines: &[String], body: &str) -> String {
    let clean_body = body.trim_start_matches('\n');
    if clean_body.is_empty() {
        format!("{}\n", lines.join("\n"))
    } else if clean_body.ends_with('\n') {
        format!("{}\n\n{}", lines.join("\n"), clean_body)
    } else {
        format!("{}\n\n{}\n", lines.join("\n"), clean_body)
    }
}

pub fn serialize_frontmatter(meta: &DocPageMeta, body: &str) -> String {
    serialize_frontmatter_lines(&frontmatter_lines(meta), body)
}

fn merge_frontmatter(existing: &str, meta: &DocPageMeta, body: &str) -> String {
    let Some((existing_block, _)) = split_frontmatter(existing) else {
        return serialize_frontmatter(meta, body);
    };
    let generated = frontmatter_lines(meta);
    let known_lines = &generated[1..generated.len() - 1];
    let mut merged = Vec::new();
    let mut inserted = false;
    let mut skip_indented_value = false;

    for line in existing_block.lines() {
        let top_level = !line.starts_with(' ') && !line.starts_with('\t');
        let key = if top_level {
            line.split_once(':').map(|(key, _)| key.trim())
        } else {
            None
        };
        if let Some(key) = key {
            if matches!(
                key,
                "title" | "icon" | "status" | "order" | "tags" | "docnook"
            ) {
                if !inserted {
                    merged.extend(known_lines.iter().cloned());
                    inserted = true;
                }
                skip_indented_value = true;
                continue;
            }
        }
        if top_level {
            skip_indented_value = false;
        }
        if skip_indented_value && !top_level {
            if line.trim().is_empty() || line.trim_start().starts_with('#') {
                merged.push(line.to_string());
            }
            continue;
        }
        merged.push(line.to_string());
    }
    if !inserted {
        merged.extend(known_lines.iter().cloned());
    }

    let mut lines = vec!["---".to_string()];
    lines.extend(merged);
    lines.push("---".to_string());
    serialize_frontmatter_lines(&lines, body)
}

fn extract_first_h1(body: &str) -> Option<String> {
    for line in body.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("# ") {
            let cleaned = rest.trim();
            if !cleaned.is_empty() {
                return Some(cleaned.to_string());
            }
        }
    }
    None
}

pub fn count_docs(repo_root: &Path, manifest: Option<&DocNookManifest>) -> usize {
    let mut count = 0usize;
    for rf in effective_root_files(manifest) {
        if repo_root.join(&rf).is_file() {
            count += 1;
        }
    }
    let docs_path = repo_root.join(effective_docs_dir(manifest));
    if docs_path.is_dir() {
        for entry in WalkDir::new(&docs_path)
            .into_iter()
            .filter_entry(|e| {
                let name = e.file_name().to_string_lossy();
                name != ".git" && name != "node_modules" && name != "assets"
            })
            .flatten()
        {
            if entry.file_type().is_file()
                && entry
                    .path()
                    .extension()
                    .and_then(|s| s.to_str())
                    .map(|s| s.eq_ignore_ascii_case("md"))
                    .unwrap_or(false)
            {
                count += 1;
            }
        }
    }
    count
}

fn build_dir_nodes(
    repo_root: &Path,
    dir: &Path,
    manifest_sections: &HashMap<String, (usize, &ManifestSection)>,
    is_top_level: bool,
) -> Vec<DocTreeNode> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };

    let mut nodes: Vec<DocTreeNode> = Vec::new();

    for entry in entries.flatten() {
        let path = entry.path();
        let file_name = entry.file_name().to_string_lossy().to_string();
        if file_name.starts_with('.')
            || file_name == "assets"
            || file_name == "node_modules"
            || file_name == "docnook.json"
        {
            continue;
        }

        if path.is_dir() {
            let rel_dir = path
                .strip_prefix(repo_root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();

            let index_path = path.join("index.md");
            let mut children = build_dir_nodes(repo_root, &path, manifest_sections, false);

            let (mut title, mut icon, status, mut order, tags, rel_path) = if index_path.is_file() {
                let raw = fs::read_to_string(&index_path).unwrap_or_default();
                let (fm, body) = parse_frontmatter(&raw);
                let idx_rel = index_path
                    .strip_prefix(repo_root)
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_default();
                let t = fm
                    .as_ref()
                    .filter(|m| !m.title.is_empty())
                    .map(|m| m.title.clone())
                    .or_else(|| extract_first_h1(&body))
                    .unwrap_or_else(|| humanize_filename(&file_name));
                let ic = fm
                    .as_ref()
                    .map(|m| m.icon.clone())
                    .unwrap_or_else(|| "📁".to_string());
                let st = fm.as_ref().map(|m| m.status.clone());
                let ord = fm.as_ref().map(|m| m.order).unwrap_or(100);
                let tg = fm.as_ref().map(|m| m.tags.clone()).unwrap_or_default();
                (t, ic, st, ord, tg, Some(idx_rel))
            } else {
                (
                    humanize_filename(&file_name),
                    "📁".to_string(),
                    None,
                    100,
                    Vec::new(),
                    None,
                )
            };

            if is_top_level {
                if let Some((sec_idx, sec)) = manifest_sections.get(&file_name) {
                    title = sec.title.clone();
                    icon = sec.icon.clone();
                    order = *sec_idx as i32;
                } else if let Some(prefix_num) = parse_numeric_prefix(&file_name) {
                    order = prefix_num;
                }
            } else if let Some(prefix_num) = parse_numeric_prefix(&file_name) {
                if order == 100 {
                    order = prefix_num;
                }
            }

            // Keep empty top-level sections if declared in manifest; skip empty random folders otherwise
            if rel_path.is_none()
                && children.is_empty()
                && !(is_top_level && manifest_sections.contains_key(&file_name))
            {
                continue;
            }

            children.sort_by(|a, b| {
                a.order
                    .cmp(&b.order)
                    .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
            });

            nodes.push(DocTreeNode {
                id: rel_dir.clone(),
                title,
                icon,
                rel_path,
                dir_path: Some(rel_dir),
                is_root_file: false,
                is_section: is_top_level,
                status,
                order,
                tags,
                children,
            });
        } else if path.is_file() {
            if !file_name.to_ascii_lowercase().ends_with(".md") {
                continue;
            }
            // index.md is attached to its parent directory node (except if it sits directly at docs/index.md)
            if !is_top_level && file_name.eq_ignore_ascii_case("index.md") {
                continue;
            }
            let rel_file = path
                .strip_prefix(repo_root)
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .unwrap_or_default();
            let stem = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&file_name);
            let raw = fs::read_to_string(&path).unwrap_or_default();
            let (fm, body) = parse_frontmatter(&raw);

            let title = fm
                .as_ref()
                .filter(|m| !m.title.is_empty())
                .map(|m| m.title.clone())
                .or_else(|| extract_first_h1(&body))
                .unwrap_or_else(|| humanize_filename(stem));
            let icon = fm
                .as_ref()
                .map(|m| m.icon.clone())
                .unwrap_or_else(|| "📄".to_string());
            let status = fm.as_ref().map(|m| m.status.clone());
            let mut order = fm.as_ref().map(|m| m.order).unwrap_or(100);
            if order == 100 {
                if let Some(prefix_num) = parse_numeric_prefix(stem) {
                    order = prefix_num;
                }
            }
            let tags = fm.as_ref().map(|m| m.tags.clone()).unwrap_or_default();

            nodes.push(DocTreeNode {
                id: rel_file.clone(),
                title,
                icon,
                rel_path: Some(rel_file),
                dir_path: None,
                is_root_file: false,
                is_section: false,
                status,
                order,
                tags,
                children: Vec::new(),
            });
        }
    }

    nodes.sort_by(|a, b| {
        a.order
            .cmp(&b.order)
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    nodes
}

fn parse_numeric_prefix(name: &str) -> Option<i32> {
    let digits: String = name.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<i32>().ok()
    }
}

pub fn build_repo_workspace(
    repo: &RepoEntry,
    summary: RepoSummary,
) -> Result<RepoWorkspaceData, String> {
    let repo_root = Path::new(&repo.path);
    if !repo_root.is_dir() {
        return Err(format!("Dossier du dépôt introuvable: {}", repo.path));
    }

    let manifest = load_manifest(repo_root);
    let root_list = effective_root_files(manifest.as_ref());

    let mut root_files = Vec::new();
    for (idx, rf) in root_list.iter().enumerate() {
        let full = repo_root.join(rf);
        if full.is_file() {
            let icon = match rf.to_ascii_uppercase().as_str() {
                "README.MD" => "🏠",
                "CHANGELOG.MD" => "📜",
                "SECURITY.MD" => "🛡️",
                _ => "📄",
            };
            root_files.push(DocTreeNode {
                id: rf.clone(),
                title: rf.trim_end_matches(".md").to_string(),
                icon: icon.to_string(),
                rel_path: Some(rf.clone()),
                dir_path: None,
                is_root_file: true,
                is_section: false,
                status: None,
                order: idx as i32,
                tags: Vec::new(),
                children: Vec::new(),
            });
        }
    }

    let docs_dir = repo_root.join(effective_docs_dir(manifest.as_ref()));
    let mut section_map: HashMap<String, (usize, &ManifestSection)> = HashMap::new();
    if let Some(m) = manifest.as_ref() {
        for (idx, sec) in m.sections.iter().enumerate() {
            section_map.insert(sec.id.clone(), (idx, sec));
        }
    }

    let sections = if docs_dir.is_dir() {
        build_dir_nodes(repo_root, &docs_dir, &section_map, true)
    } else {
        Vec::new()
    };

    Ok(RepoWorkspaceData {
        repo: summary,
        manifest,
        root_files,
        sections,
    })
}

pub fn init_docnook_repo(
    repo_root: &Path,
    name: &str,
    icon: &str,
    description: &str,
    section_ids: &[String],
) -> Result<DocNookManifest, String> {
    if !repo_root.is_dir() {
        return Err("Dossier du dépôt introuvable".to_string());
    }
    if let Some(existing) = load_manifest(repo_root) {
        return Ok(existing);
    }
    let manifest_path = repo_root.join("docs").join("docnook.json");
    if manifest_path.exists() {
        return Err("Le manifeste DocNook existant est illisible".to_string());
    }
    if section_ids.is_empty() {
        return Err("Sélectionnez au moins une section DocNook".to_string());
    }

    let docs_dir = repo_root.join("docs");
    let assets_dir = docs_dir.join("assets");
    fs::create_dir_all(&assets_dir).map_err(|e| format!("Impossible de créer docs/assets: {e}"))?;

    let all_canonical = canonical_sections();
    let wanted: HashSet<&str> = section_ids.iter().map(String::as_str).collect();
    let selected: Vec<ManifestSection> = all_canonical
        .into_iter()
        .filter(|section| wanted.contains(section.id.as_str()))
        .collect();
    if selected.len() != wanted.len() {
        return Err("Une ou plusieurs sections DocNook sont inconnues".to_string());
    }

    for sec in &selected {
        let sec_dir = docs_dir.join(&sec.id);
        fs::create_dir_all(&sec_dir)
            .map_err(|e| format!("Impossible de créer docs/{}: {e}", sec.id))?;

        let idx_file = sec_dir.join("index.md");
        if !idx_file.exists() {
            let meta = DocPageMeta {
                title: sec.title.clone(),
                icon: sec.icon.clone(),
                status: "draft".to_string(),
                order: 1,
                tags: Vec::new(),
                docnook: None,
            };
            let starter = format!(
                "Section **{}** pour **{}**.\n\n> [!TIP]\n> Tape `/` dans l'éditeur DocNook pour ajouter des titres, callouts, tableaux ou blocs de code.\n",
                sec.title, name
            );
            let content = serialize_frontmatter(&meta, &starter);
            write_new(&idx_file, content.as_bytes())
                .map_err(|e| format!("Impossible de créer {}/index.md: {e}", sec.id))?;
        }
    }

    let manifest = DocNookManifest {
        version: 1,
        name: name.trim().to_string(),
        icon: if icon.trim().is_empty() {
            "📚".to_string()
        } else {
            icon.trim().to_string()
        },
        description: description.trim().to_string(),
        root_files: default_root_files(),
        docs_dir: default_docs_dir(),
        assets_dir: default_assets_dir(),
        sections: selected,
        harness: None,
    };

    let json = serde_json::to_string_pretty(&manifest)
        .map_err(|e| format!("Sérialisation manifeste impossible: {e}"))?;
    write_new(&manifest_path, format!("{json}\n").as_bytes())
        .map_err(|e| format!("Impossible d'écrire docs/docnook.json: {e}"))?;

    Ok(manifest)
}

pub fn read_doc_page(repo_root: &Path, rel_path: &str) -> Result<DocPageContent, String> {
    let manifest = load_manifest(repo_root);
    if !is_doc_path(rel_path, manifest.as_ref()) {
        return Err("Lecture autorisée uniquement sur les fichiers de documentation".to_string());
    }
    let full = resolve_safe_path(repo_root, rel_path)?;
    if !full.is_file() {
        return Err(format!("Page introuvable: {rel_path}"));
    }
    let root_file = is_root_doc_file(rel_path, manifest.as_ref());
    let raw = fs::read_to_string(&full).map_err(|e| format!("Lecture impossible: {e}"))?;
    let updated_at = fs::metadata(&full)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    if root_file {
        return Ok(DocPageContent {
            rel_path: rel_path.to_string(),
            is_root_file: true,
            raw_content: raw.clone(),
            frontmatter: None,
            body: raw,
            updated_at,
        });
    }

    let (frontmatter, body) = parse_frontmatter(&raw);
    Ok(DocPageContent {
        rel_path: rel_path.to_string(),
        is_root_file: false,
        raw_content: raw,
        frontmatter,
        body,
        updated_at,
    })
}

pub fn save_doc_page(
    repo_root: &Path,
    rel_path: &str,
    body: &str,
    frontmatter: Option<&DocPageMeta>,
) -> Result<i64, String> {
    let manifest = load_manifest(repo_root);
    if !is_doc_path(rel_path, manifest.as_ref()) {
        return Err("Écriture autorisée uniquement sur les fichiers de documentation".to_string());
    }
    let full = resolve_safe_path(repo_root, rel_path)?;
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Création dossier impossible: {e}"))?;
    }
    let root_file = is_root_doc_file(rel_path, manifest.as_ref());
    let existing = fs::read_to_string(&full).ok();

    let content = if root_file {
        // Never inject YAML frontmatter into root files (README.md, CHANGELOG.md, SECURITY.md)
        let normalized = body.replace("\r\n", "\n");
        if normalized.ends_with('\n') || normalized.is_empty() {
            normalized
        } else {
            format!("{normalized}\n")
        }
    } else if let Some(meta) = frontmatter {
        if let Some(existing_raw) = existing.as_deref() {
            merge_frontmatter(existing_raw, meta, body)
        } else {
            serialize_frontmatter(meta, body)
        }
    } else {
        let normalized = body.replace("\r\n", "\n");
        if normalized.ends_with('\n') || normalized.is_empty() {
            normalized
        } else {
            format!("{normalized}\n")
        }
    };

    write_atomic(&full, content.as_bytes(), None)
        .map_err(|e| format!("Écriture impossible: {e}"))?;
    Ok(Utc::now().timestamp())
}

fn prepare_doc_page(
    repo_root: &Path,
    parent_dir: &str,
    title: &str,
    as_folder_index: bool,
) -> Result<(String, PathBuf), String> {
    let slug = slugify(title);
    let clean_parent = parent_dir.trim().trim_matches('/').replace('\\', "/");
    let base_dir = if clean_parent.is_empty() {
        "docs".to_string()
    } else {
        clean_parent
    };
    let manifest = load_manifest(repo_root);
    if !is_doc_path(&base_dir, manifest.as_ref()) {
        return Err("Création autorisée uniquement dans les dossiers de documentation".to_string());
    }

    let rel_path = if as_folder_index {
        format!("{base_dir}/{slug}/index.md")
    } else {
        format!("{base_dir}/{slug}.md")
    };
    let full = resolve_safe_path(repo_root, &rel_path)?;
    if full.exists() {
        return Err(format!(
            "Une page existe déjà à cet emplacement: {rel_path}"
        ));
    }
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Création dossier impossible: {e}"))?;
    }
    Ok((rel_path, full))
}

fn new_page_meta(title: &str, icon: &str, order: i32) -> DocPageMeta {
    DocPageMeta {
        title: title.trim().to_string(),
        icon: if icon.trim().is_empty() {
            "📄".to_string()
        } else {
            icon.trim().to_string()
        },
        status: "draft".to_string(),
        order,
        tags: Vec::new(),
        docnook: None,
    }
}

pub fn create_doc_page(
    repo_root: &Path,
    parent_dir: &str,
    title: &str,
    icon: &str,
    as_folder_index: bool,
) -> Result<String, String> {
    let (rel_path, full) = prepare_doc_page(repo_root, parent_dir, title, as_folder_index)?;
    let meta = new_page_meta(title, icon, 50);
    let content = serialize_frontmatter(&meta, "");
    write_new(&full, content.as_bytes())
        .map_err(|e| format!("Impossible de créer la page: {e}"))?;
    Ok(rel_path)
}

pub fn create_doc_page_with_content(
    repo_root: &Path,
    parent_dir: &str,
    title: &str,
    icon: &str,
    body: &str,
    frontmatter: Option<&DocPageMeta>,
) -> Result<String, String> {
    let (rel_path, full) = prepare_doc_page(repo_root, parent_dir, title, false)?;
    let meta = frontmatter
        .cloned()
        .unwrap_or_else(|| new_page_meta(title, icon, 20));
    let content = serialize_frontmatter(&meta, body);
    write_new(&full, content.as_bytes())
        .map_err(|e| format!("Impossible de créer la page: {e}"))?;
    Ok(rel_path)
}

pub fn delete_doc_page(repo_root: &Path, rel_path: &str) -> Result<(), String> {
    let manifest = load_manifest(repo_root);
    if !is_doc_path(rel_path, manifest.as_ref()) {
        return Err(
            "Suppression autorisée uniquement sur les fichiers de documentation".to_string(),
        );
    }
    let full = resolve_safe_path(repo_root, rel_path)?;
    if !full.is_file() {
        return Err("Fichier introuvable".to_string());
    }
    fs::remove_file(&full).map_err(|e| format!("Suppression impossible: {e}"))?;
    Ok(())
}

/// Saves a pasted image into docs/assets/ and returns the relative path from `page_rel_path` to the asset.
pub fn save_doc_asset(
    repo_root: &Path,
    page_rel_path: &str,
    filename: &str,
    base64_data: &str,
) -> Result<String, String> {
    let manifest = load_manifest(repo_root);
    if !is_doc_path(page_rel_path, manifest.as_ref()) {
        return Err("Image associée à une page de documentation invalide".to_string());
    }
    let assets_dir_rel = effective_assets_dir(manifest.as_ref());
    let assets_dir = resolve_safe_path(repo_root, &assets_dir_rel)?;
    fs::create_dir_all(&assets_dir).map_err(|e| format!("Création docs/assets impossible: {e}"))?;

    let raw_bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|e| format!("Image base64 invalide: {e}"))?;

    let ext = Path::new(filename)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg"))
        .unwrap_or_else(|| "png".to_string());
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .map(slugify)
        .unwrap_or_else(|| "image".to_string());

    let ts = Utc::now().format("%Y%m%d-%H%M%S");
    let unique_name = format!("{ts}-{stem}-{}.{ext}", Uuid::new_v4().simple());
    let target = assets_dir.join(&unique_name);
    write_new(&target, &raw_bytes).map_err(|e| format!("Écriture image impossible: {e}"))?;

    let asset_rel = format!("{assets_dir_rel}/{unique_name}");
    Ok(compute_relative_path(page_rel_path, &asset_rel))
}

pub fn compute_relative_path(from_file_rel: &str, to_file_rel: &str) -> String {
    let from_parts: Vec<&str> = from_file_rel
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();
    let to_parts: Vec<&str> = to_file_rel
        .trim_matches('/')
        .split('/')
        .filter(|s| !s.is_empty())
        .collect();

    // Parent directory of from_file_rel
    let from_dir = if from_parts.len() > 1 {
        &from_parts[..from_parts.len() - 1]
    } else {
        &[]
    };

    let mut common = 0usize;
    while common < from_dir.len() && common < to_parts.len() && from_dir[common] == to_parts[common]
    {
        common += 1;
    }

    let mut rel_parts: Vec<String> = Vec::new();
    for _ in common..from_dir.len() {
        rel_parts.push("..".to_string());
    }
    for part in &to_parts[common..] {
        rel_parts.push((*part).to_string());
    }
    rel_parts.join("/")
}

pub fn scan_parent_folder(
    parent_dir: &Path,
    existing_paths: &HashSet<String>,
) -> Result<Vec<ScannedRepoCandidate>, String> {
    if !parent_dir.is_dir() {
        return Err("Dossier parent introuvable".to_string());
    }

    let mut candidates = Vec::new();
    let entries =
        fs::read_dir(parent_dir).map_err(|e| format!("Lecture dossier impossible: {e}"))?;

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with('.') || name == "node_modules" {
            continue;
        }

        let is_git_repo = path.join(".git").exists();
        let manifest = load_manifest(&path);
        let has_docnook = manifest.is_some();
        let doc_count = count_docs(&path, manifest.as_ref());

        if !is_git_repo && doc_count == 0 {
            continue;
        }

        let canon = fs::canonicalize(&path)
            .unwrap_or(path)
            .to_string_lossy()
            .to_string();
        let already_added = existing_paths.contains(&canon);

        candidates.push(ScannedRepoCandidate {
            name,
            path: canon,
            is_git_repo,
            has_docnook,
            doc_count,
            already_added,
        });
    }

    candidates.sort_by_key(|a| a.name.to_lowercase());
    Ok(candidates)
}

pub fn search_across_repos(repos: &[RepoEntry], query: &str, limit: usize) -> Vec<SearchHit> {
    let q = query.trim().to_lowercase();
    if q.is_empty() {
        return Vec::new();
    }

    let mut hits = Vec::new();

    for repo in repos {
        let root = Path::new(&repo.path);
        if !root.is_dir() {
            continue;
        }
        let manifest = load_manifest(root);
        let repo_name = manifest
            .as_ref()
            .map(|m| m.name.clone())
            .unwrap_or_else(|| repo.name.clone());
        let repo_icon = manifest
            .as_ref()
            .map(|m| m.icon.clone())
            .unwrap_or_else(|| repo.icon.clone());

        let mut files_to_scan: Vec<(String, bool)> = Vec::new();
        for rf in effective_root_files(manifest.as_ref()) {
            if root.join(&rf).is_file() {
                files_to_scan.push((rf, true));
            }
        }
        let docs_dir = root.join(effective_docs_dir(manifest.as_ref()));
        if docs_dir.is_dir() {
            for entry in WalkDir::new(&docs_dir)
                .into_iter()
                .filter_entry(|e| {
                    let n = e.file_name().to_string_lossy();
                    n != ".git" && n != "node_modules" && n != "assets"
                })
                .flatten()
            {
                if entry.file_type().is_file()
                    && entry
                        .path()
                        .extension()
                        .and_then(|s| s.to_str())
                        .map(|s| s.eq_ignore_ascii_case("md"))
                        .unwrap_or(false)
                {
                    if let Ok(rel) = entry.path().strip_prefix(root) {
                        files_to_scan.push((rel.to_string_lossy().replace('\\', "/"), false));
                    }
                }
            }
        }

        for (rel_path, is_root) in files_to_scan {
            let full = root.join(&rel_path);
            let Ok(raw) = fs::read_to_string(&full) else {
                continue;
            };
            let (fm, body) = if is_root {
                (None, raw.clone())
            } else {
                parse_frontmatter(&raw)
            };

            let title = fm
                .as_ref()
                .filter(|m| !m.title.is_empty())
                .map(|m| m.title.clone())
                .or_else(|| extract_first_h1(&body))
                .unwrap_or_else(|| {
                    Path::new(&rel_path)
                        .file_stem()
                        .and_then(|s| s.to_str())
                        .map(humanize_filename)
                        .unwrap_or_else(|| rel_path.clone())
                });
            let icon = fm.as_ref().map(|m| m.icon.clone()).unwrap_or_else(|| {
                if is_root {
                    "🏠".to_string()
                } else {
                    "📄".to_string()
                }
            });

            let title_match = title.to_lowercase().contains(&q);
            let path_match = rel_path.to_lowercase().contains(&q);
            let tag_match = fm
                .as_ref()
                .map(|m| m.tags.iter().any(|t| t.to_lowercase().contains(&q)))
                .unwrap_or(false);
            let body_lower = body.to_lowercase();
            let body_pos = body_lower.find(&q);

            if title_match || path_match || tag_match || body_pos.is_some() {
                let snippet = if let Some(pos) = body_pos {
                    make_snippet(&body, pos, q.len())
                } else {
                    body.lines()
                        .map(str::trim)
                        .find(|l| !l.is_empty() && !l.starts_with('#'))
                        .unwrap_or("")
                        .chars()
                        .take(120)
                        .collect()
                };

                hits.push(SearchHit {
                    repo_id: repo.id.clone(),
                    repo_name: repo_name.clone(),
                    repo_icon: repo_icon.clone(),
                    rel_path,
                    title,
                    icon,
                    snippet,
                    is_root_file: is_root,
                });

                if hits.len() >= limit {
                    return hits;
                }
            }
        }
    }

    hits
}

fn make_snippet(text: &str, byte_pos: usize, match_len: usize) -> String {
    let start_byte = text
        .char_indices()
        .map(|(i, _)| i)
        .take_while(|&i| i <= byte_pos.saturating_sub(45))
        .last()
        .unwrap_or(0);
    let end_target = (byte_pos + match_len + 75).min(text.len());
    let end_byte = text
        .char_indices()
        .map(|(i, _)| i)
        .find(|&i| i >= end_target)
        .unwrap_or(text.len());

    let slice = text[start_byte..end_byte]
        .replace('\n', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    let mut res = String::new();
    if start_byte > 0 {
        res.push('…');
    }
    res.push_str(&slice);
    if end_byte < text.len() {
        res.push('…');
    }
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn roundtrips_frontmatter() {
        let meta = DocPageMeta {
            title: "Architecture: Vue globale".to_string(),
            icon: "🏗️".to_string(),
            status: "review".to_string(),
            order: 2,
            tags: vec!["rust".to_string(), "tauri".to_string()],
            docnook: Some(DocProvenance {
                managed: DocManagedMode::Hybrid,
                sources: vec!["src-tauri/src/lib.rs".to_string()],
                synced_commit: Some("0bde35e".to_string()),
            }),
        };
        let serialized = serialize_frontmatter(&meta, "## Hello\n\nBody text");
        let (parsed, body) = parse_frontmatter(&serialized);
        let parsed = parsed.expect("frontmatter should parse");
        assert_eq!(parsed.title, "Architecture: Vue globale");
        assert_eq!(parsed.icon, "🏗️");
        assert_eq!(parsed.status, "review");
        assert_eq!(parsed.order, 2);
        assert_eq!(parsed.tags, vec!["rust", "tauri"]);
        let prov = parsed.docnook.expect("docnook provenance should roundtrip");
        assert_eq!(prov.managed, DocManagedMode::Hybrid);
        assert_eq!(prov.sources, vec!["src-tauri/src/lib.rs"]);
        assert_eq!(prov.synced_commit.as_deref(), Some("0bde35e"));
        assert!(body.starts_with("## Hello"));
    }

    #[test]
    fn yaml_values_roundtrip_without_injection() {
        let meta = DocPageMeta {
            title: "Line 1\nLine 2: \"quoted\" \\ path".to_string(),
            icon: "📄".to_string(),
            status: "draft".to_string(),
            order: 7,
            tags: vec![
                "a,b".to_string(),
                "quote\"".to_string(),
                "line\nbreak".to_string(),
            ],
            docnook: None,
        };
        let serialized = serialize_frontmatter(&meta, "Body");
        let (parsed, body) = parse_frontmatter(&serialized);
        let parsed = parsed.expect("frontmatter should parse");
        assert_eq!(parsed.title, meta.title);
        assert_eq!(parsed.tags, meta.tags);
        assert_eq!(parsed.order, 7);
        assert_eq!(body.trim(), "Body");
        assert!(!serialized.contains("\ninjected:"));
    }

    #[test]
    fn yaml_comments_do_not_hide_quoted_values_or_inline_tags() {
        let raw = "---\ntitle: \"A # title\" # comment\ntags: [\"a,b\", 'c'] # comment\n---\nBody";
        let (parsed, body) = parse_frontmatter(raw);
        let parsed = parsed.expect("frontmatter should parse");
        assert_eq!(parsed.title, "A # title");
        assert_eq!(parsed.tags, vec!["a,b", "c"]);
        assert_eq!(body, "Body");
    }

    #[test]
    fn saving_metadata_preserves_unknown_yaml() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        let path = dir.path().join("docs/page.md");
        fs::write(
            &path,
            "---\n# keep this comment\ncustom_key: keep\ntitle: old\ntags:\n  - old\n---\nold body\n",
        )
        .unwrap();
        let meta = DocPageMeta {
            title: "New title".to_string(),
            icon: "📄".to_string(),
            status: "review".to_string(),
            order: 3,
            tags: vec!["new".to_string()],
            docnook: None,
        };
        save_doc_page(dir.path(), "docs/page.md", "new body", Some(&meta)).unwrap();
        let raw = fs::read_to_string(path).unwrap();
        assert!(raw.contains("# keep this comment"));
        assert!(raw.contains("custom_key: keep"));
        let (parsed, body) = parse_frontmatter(&raw);
        assert_eq!(parsed.expect("frontmatter should parse").title, "New title");
        assert_eq!(body.trim(), "new body");
    }

    #[test]
    fn creates_complete_pages_without_overwriting() {
        let dir = tempdir().unwrap();
        let meta = DocPageMeta {
            title: "Generated".to_string(),
            icon: "📄".to_string(),
            status: "draft".to_string(),
            order: 20,
            tags: vec!["ai".to_string()],
            docnook: None,
        };
        let rel_path = create_doc_page_with_content(
            dir.path(),
            "docs",
            "Generated",
            "📄",
            "# Generated body",
            Some(&meta),
        )
        .unwrap();
        let path = dir.path().join(&rel_path);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(raw.contains("# Generated body"));
        assert!(create_doc_page_with_content(
            dir.path(),
            "docs",
            "Generated",
            "📄",
            "replacement",
            Some(&meta),
        )
        .is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), raw);
    }

    #[test]
    fn asset_uploads_do_not_collide() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        let first = save_doc_asset(dir.path(), "docs/page.md", "photo.png", "Zmlyc3Q=").unwrap();
        let second = save_doc_asset(dir.path(), "docs/page.md", "photo.png", "c2Vjb25k").unwrap();
        assert_ne!(first, second);
        let assets = fs::read_dir(dir.path().join("docs/assets"))
            .unwrap()
            .count();
        assert_eq!(assets, 2);
    }

    #[test]
    fn init_preserves_existing_manifest_and_rejects_empty_sections() {
        let dir = tempdir().unwrap();
        assert!(init_docnook_repo(dir.path(), "Demo", "📚", "", &[]).is_err());
        let first = init_docnook_repo(
            dir.path(),
            "Demo",
            "📚",
            "first",
            &["01-overview".to_string()],
        )
        .unwrap();
        let manifest_path = dir.path().join("docs/docnook.json");
        let original = fs::read_to_string(&manifest_path).unwrap();
        let second = init_docnook_repo(
            dir.path(),
            "Changed",
            "🚀",
            "second",
            &["02-architecture".to_string()],
        )
        .unwrap();
        assert_eq!(second.name, first.name);
        assert_eq!(fs::read_to_string(manifest_path).unwrap(), original);
    }

    #[test]
    fn blocks_path_traversal() {
        let dir = tempdir().unwrap();
        assert!(resolve_safe_path(dir.path(), "../secret.md").is_err());
        assert!(resolve_safe_path(dir.path(), "/etc/passwd").is_err());
        assert!(resolve_safe_path(dir.path(), "docs/guide.md").is_ok());
    }

    #[test]
    fn documentation_boundaries_reject_source_and_manifest_escapes() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();

        assert!(!is_doc_path("docs/../src/main.rs", None));
        assert!(is_doc_path("./docs/guide.md", None));
        assert!(read_doc_page(dir.path(), "src/main.rs").is_err());
        assert!(save_doc_page(dir.path(), "src/main.rs", "bad", None).is_err());
        assert!(create_doc_page(dir.path(), "src", "Bad", "📄", false).is_err());
        assert_eq!(
            fs::read_to_string(dir.path().join("src/main.rs")).unwrap(),
            "fn main() {}\n"
        );

        let manifest: DocNookManifest = serde_json::from_str(
            r#"{"name":"Demo","docsDir":"src","rootFiles":["src/main.rs"],"assetsDir":".git"}"#,
        )
        .unwrap();
        assert!(!is_doc_path("src/main.rs", Some(&manifest)));
        assert!(is_doc_path("docs/guide.md", Some(&manifest)));
        assert_eq!(effective_docs_dir(Some(&manifest)), "docs");
        assert!(!is_doc_path(".git/config", Some(&manifest)));
    }

    #[test]
    fn relative_asset_paths_work_at_any_depth() {
        assert_eq!(
            compute_relative_path("README.md", "docs/assets/pic.png"),
            "docs/assets/pic.png"
        );
        assert_eq!(
            compute_relative_path("docs/01-overview/index.md", "docs/assets/pic.png"),
            "../assets/pic.png"
        );
        assert_eq!(
            compute_relative_path("docs/02-architecture/sub/api.md", "docs/assets/pic.png"),
            "../../assets/pic.png"
        );
    }

    #[test]
    fn init_is_non_destructive() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("docs/01-overview")).unwrap();
        fs::write(
            dir.path().join("docs/01-overview/index.md"),
            "Existing content",
        )
        .unwrap();

        let manifest = init_docnook_repo(
            dir.path(),
            "Demo",
            "📘",
            "Test project",
            &["01-overview".to_string(), "02-architecture".to_string()],
        )
        .unwrap();

        assert_eq!(manifest.sections.len(), 2);
        assert_eq!(
            fs::read_to_string(dir.path().join("docs/01-overview/index.md")).unwrap(),
            "Existing content"
        );
        assert!(dir.path().join("docs/02-architecture/index.md").is_file());
        assert!(dir.path().join("docs/docnook.json").is_file());
    }
}
