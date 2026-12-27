use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::time::UNIX_EPOCH;

use base64::{engine::general_purpose, Engine as _};
use chrono::Local;
use nooki_core::fsutil::{resolve_safe_path, write_atomic};
use regex::Regex;
use walkdir::WalkDir;

use crate::models::{BacklinkItem, FileTreeNode, NoteIndexItem, NoteSearchResult};

fn should_skip_name(name: &str, assets_dir: &str) -> bool {
    name == ".git"
        || name == "node_modules"
        || name == "target"
        || name == ".DS_Store"
        || name == ".notenook.json"
        || name == assets_dir
        || name.starts_with('.')
}

pub fn list_file_tree(repo_path: &Path, assets_dir: &str) -> Result<Vec<FileTreeNode>, String> {
    if !repo_path.exists() {
        return Err("Dossier du grimoire introuvable".to_string());
    }
    build_tree_level(repo_path, repo_path, assets_dir)
}

fn build_tree_level(
    root: &Path,
    dir: &Path,
    assets_dir: &str,
) -> Result<Vec<FileTreeNode>, String> {
    let mut dirs = Vec::new();
    let mut files = Vec::new();

    let entries = fs::read_dir(dir).map_err(|e| format!("Erreur lecture dossier : {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if should_skip_name(&name, assets_dir) {
            continue;
        }
        let rel = path
            .strip_prefix(root)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");

        if path.is_dir() {
            let children = build_tree_level(root, &path, assets_dir)?;
            dirs.push(FileTreeNode {
                name,
                path: rel,
                is_dir: true,
                children,
            });
        } else if path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| e.eq_ignore_ascii_case("md"))
            .unwrap_or(false)
        {
            files.push(FileTreeNode {
                name,
                path: rel,
                is_dir: false,
                children: Vec::new(),
            });
        }
    }

    dirs.sort_by_key(|a| a.name.to_lowercase());
    files.sort_by_key(|a| a.name.to_lowercase());
    dirs.extend(files);
    Ok(dirs)
}

pub fn read_note(repo_path: &Path, rel_path: &str) -> Result<String, String> {
    let abs = resolve_safe_path(repo_path, rel_path)?;
    fs::read_to_string(&abs).map_err(|e| format!("Impossible de lire la note : {e}"))
}

pub fn write_note(repo_path: &Path, rel_path: &str, content: &str) -> Result<(), String> {
    let abs = resolve_safe_path(repo_path, rel_path)?;
    write_atomic(&abs, content.as_bytes(), None)
}

pub fn create_note(
    repo_path: &Path,
    rel_path: &str,
    initial_content: &str,
) -> Result<String, String> {
    let normalized = if rel_path.ends_with(".md") {
        rel_path.to_string()
    } else {
        format!("{rel_path}.md")
    };
    let abs = resolve_safe_path(repo_path, &normalized)?;
    if abs.exists() {
        return Err("Une note existe déjà à cet emplacement".to_string());
    }
    let content = if initial_content.trim().is_empty() {
        let stem = Path::new(&normalized)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Nouvelle note");
        format!("# {stem}\n\n")
    } else {
        initial_content.to_string()
    };
    write_note(repo_path, &normalized, &content)?;
    Ok(normalized)
}

pub fn create_folder(repo_path: &Path, rel_path: &str) -> Result<(), String> {
    let abs = resolve_safe_path(repo_path, rel_path)?;
    fs::create_dir_all(&abs).map_err(|e| format!("Erreur création dossier : {e}"))
}

pub fn rename_note(repo_path: &Path, old_rel: &str, new_rel: &str) -> Result<String, String> {
    let trimmed_new = new_rel.trim().trim_matches('/');
    if trimmed_new.is_empty() {
        return Err("Le nouveau nom ne peut pas être vide.".to_string());
    }
    for segment in trimmed_new.split('/') {
        nooki_core::rename::validate_folder_name(segment)?;
    }

    let normalized_new = if old_rel.ends_with(".md") && !trimmed_new.ends_with(".md") {
        format!("{trimmed_new}.md")
    } else {
        trimmed_new.to_string()
    };
    let src = resolve_safe_path(repo_path, old_rel)?;
    let dst = resolve_safe_path(repo_path, &normalized_new)?;
    if !src.exists() {
        return Err("L'élément source est introuvable sur le disque.".to_string());
    }
    if src == dst {
        return Ok(normalized_new);
    }
    if src.is_dir() && dst.starts_with(&src) {
        return Err("Impossible de déplacer un dossier à l'intérieur de lui-même.".to_string());
    }

    #[cfg(unix)]
    let same_inode = {
        use std::os::unix::fs::MetadataExt;
        match (fs::symlink_metadata(&src), fs::symlink_metadata(&dst)) {
            (Ok(ma), Ok(mb)) => ma.dev() == mb.dev() && ma.ino() == mb.ino(),
            _ => false,
        }
    };
    #[cfg(not(unix))]
    let same_inode = false;

    let case_only = same_inode
        && old_rel.to_lowercase() == normalized_new.to_lowercase()
        && old_rel != normalized_new;

    if !case_only && fs::symlink_metadata(&dst).is_ok() {
        return Err(format!(
            "Un fichier ou dossier nommé « {normalized_new} » existe déjà."
        ));
    }
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Erreur création dossier parent : {e}"))?;
    }
    if case_only {
        let parent = dst
            .parent()
            .ok_or_else(|| "Dossier parent introuvable.".to_string())?;
        let tmp = parent.join(format!(".nooki-note-rename-{}", uuid::Uuid::new_v4()));
        fs::rename(&src, &tmp).map_err(|e| format!("Erreur renommage : {e}"))?;
        if let Err(e) = fs::rename(&tmp, &dst) {
            let _ = fs::rename(&tmp, &src);
            return Err(format!("Erreur renommage : {e}"));
        }
    } else {
        fs::rename(&src, &dst).map_err(|e| format!("Erreur renommage : {e}"))?;
    }
    Ok(normalized_new)
}

pub fn delete_note(repo_path: &Path, rel_path: &str) -> Result<(), String> {
    let abs = resolve_safe_path(repo_path, rel_path)?;
    if !abs.exists() {
        return Err("Élément introuvable".to_string());
    }
    if abs.is_dir() {
        fs::remove_dir_all(&abs).map_err(|e| format!("Erreur suppression dossier : {e}"))
    } else {
        fs::remove_file(&abs).map_err(|e| format!("Erreur suppression note : {e}"))
    }
}

pub fn extract_frontmatter_and_body(content: &str) -> (Option<String>, &str) {
    let normalized = content.strip_prefix('\u{feff}').unwrap_or(content);
    if let Some(rest) = normalized.strip_prefix("---\n") {
        if let Some(end) = rest.find("\n---\n") {
            let fm = rest[..end].to_string();
            let body = &rest[end + 5..];
            return (Some(fm), body);
        }
        if let Some(end) = rest.find("\n---") {
            let after = &rest[end + 4..];
            if after.is_empty() || after.starts_with('\n') {
                let fm = rest[..end].to_string();
                let body = after.strip_prefix('\n').unwrap_or(after);
                return (Some(fm), body);
            }
        }
    }
    (None, normalized)
}

pub fn parse_note_metadata(
    rel_path: &str,
    content: &str,
) -> (String, Vec<String>, Vec<String>, String) {
    let (fm, body) = extract_frontmatter_and_body(content);
    let mut tags = BTreeSet::new();
    let mut fm_title: Option<String> = None;

    if let Some(ref yaml) = fm {
        let mut in_tags_list = false;
        for line in yaml.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("title:") {
                in_tags_list = false;
                let val = rest.trim().trim_matches('"').trim_matches('\'').to_string();
                if !val.is_empty() {
                    fm_title = Some(val);
                }
            } else if let Some(rest_raw) = trimmed.strip_prefix("tags:") {
                let rest = rest_raw.trim();
                if rest.starts_with('[') && rest.ends_with(']') {
                    for item in rest[1..rest.len() - 1].split(',') {
                        let t = item
                            .trim()
                            .trim_matches('"')
                            .trim_matches('\'')
                            .trim_start_matches('#');
                        if !t.is_empty() {
                            tags.insert(t.to_string());
                        }
                    }
                    in_tags_list = false;
                } else if rest.is_empty() {
                    in_tags_list = true;
                } else {
                    for item in rest.split(',') {
                        let t = item
                            .trim()
                            .trim_matches('"')
                            .trim_matches('\'')
                            .trim_start_matches('#');
                        if !t.is_empty() {
                            tags.insert(t.to_string());
                        }
                    }
                    in_tags_list = false;
                }
            } else if in_tags_list {
                if let Some(item) = trimmed.strip_prefix("- ") {
                    let t = item
                        .trim()
                        .trim_matches('"')
                        .trim_matches('\'')
                        .trim_start_matches('#');
                    if !t.is_empty() {
                        tags.insert(t.to_string());
                    }
                } else if !trimmed.is_empty() && !trimmed.starts_with('#') {
                    in_tags_list = false;
                }
            }
        }
    }

    let tag_re = Regex::new(r"(?:^|[\s(])#([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]+)").unwrap();
    let wiki_re = Regex::new(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]").unwrap();

    let mut wikilinks = BTreeSet::new();
    let mut heading_title: Option<String> = None;
    let mut excerpt = String::new();
    let mut in_code_fence = false;

    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_code_fence = !in_code_fence;
            continue;
        }
        if in_code_fence {
            continue;
        }

        if heading_title.is_none() {
            if let Some(h) = trimmed.strip_prefix("# ") {
                let h = h.trim().to_string();
                if !h.is_empty() {
                    heading_title = Some(h);
                }
            }
        }
        if excerpt.is_empty() && !trimmed.is_empty() && !trimmed.starts_with('#') {
            excerpt = trimmed.chars().take(140).collect();
        }

        if !trimmed.starts_with('#') {
            for cap in tag_re.captures_iter(line) {
                if let Some(m) = cap.get(1) {
                    tags.insert(m.as_str().to_string());
                }
            }
        }

        for cap in wiki_re.captures_iter(line) {
            if let Some(m) = cap.get(1) {
                let target = m.as_str().trim();
                if !target.is_empty() {
                    wikilinks.insert(target.to_string());
                }
            }
        }
    }

    let fallback_title = Path::new(rel_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Sans titre")
        .to_string();

    let title = heading_title.or(fm_title).unwrap_or(fallback_title);
    (
        title,
        tags.into_iter().collect(),
        wikilinks.into_iter().collect(),
        excerpt,
    )
}

pub fn index_grimoire(repo_path: &Path, assets_dir: &str) -> Result<Vec<NoteIndexItem>, String> {
    if !repo_path.exists() {
        return Ok(Vec::new());
    }
    let mut items = Vec::new();
    let walker = WalkDir::new(repo_path).into_iter().filter_entry(|e| {
        if e.depth() == 0 {
            return true;
        }
        let name = e.file_name().to_string_lossy();
        !should_skip_name(&name, assets_dir)
    });

    for entry in walker.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let is_md = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|e| e.eq_ignore_ascii_case("md"))
            .unwrap_or(false);
        if !is_md {
            continue;
        }
        let rel = path
            .strip_prefix(repo_path)
            .unwrap_or(path)
            .to_string_lossy()
            .replace('\\', "/");
        let content = fs::read_to_string(path).unwrap_or_default();
        let (title, tags, wikilinks, excerpt) = parse_note_metadata(&rel, &content);
        let updated_at = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        items.push(NoteIndexItem {
            path: rel,
            title,
            tags,
            wikilinks,
            updated_at,
            excerpt,
        });
    }

    items.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then(a.path.cmp(&b.path)));
    Ok(items)
}

fn target_matches_note(link_target: &str, target_rel_path: &str) -> bool {
    let norm_link = link_target.trim().trim_end_matches(".md").to_lowercase();
    let norm_rel = target_rel_path
        .trim()
        .trim_end_matches(".md")
        .to_lowercase();
    if norm_link == norm_rel {
        return true;
    }
    let stem = Path::new(target_rel_path)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_lowercase();
    !stem.is_empty() && norm_link == stem
}

pub fn get_backlinks(
    repo_path: &Path,
    target_rel_path: &str,
    assets_dir: &str,
) -> Result<Vec<BacklinkItem>, String> {
    let wiki_re = Regex::new(r"\[\[([^\]|]+)(?:\|[^\]]+)?\]\]").unwrap();
    let mut results = Vec::new();
    let indexed = index_grimoire(repo_path, assets_dir)?;

    for item in indexed {
        if item.path == target_rel_path {
            continue;
        }
        let abs = repo_path.join(&item.path);
        let Ok(content) = fs::read_to_string(&abs) else {
            continue;
        };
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
            let matched = wiki_re.captures_iter(line).any(|cap| {
                cap.get(1)
                    .map(|m| target_matches_note(m.as_str(), target_rel_path))
                    .unwrap_or(false)
            });
            if matched {
                results.push(BacklinkItem {
                    source_path: item.path.clone(),
                    source_title: item.title.clone(),
                    snippet: trimmed.chars().take(160).collect(),
                    line_number: idx + 1,
                });
            }
        }
    }

    Ok(results)
}

pub fn search_notes(
    repo_path: &Path,
    query: &str,
    assets_dir: &str,
) -> Result<Vec<NoteSearchResult>, String> {
    let q = query.trim().to_lowercase();
    let indexed = index_grimoire(repo_path, assets_dir)?;
    if q.is_empty() {
        return Ok(indexed
            .into_iter()
            .take(30)
            .map(|n| NoteSearchResult {
                path: n.path,
                title: n.title,
                line_number: 1,
                snippet: n.excerpt,
                score: 1,
            })
            .collect());
    }

    let mut results = Vec::new();
    for item in indexed {
        let mut score = 0i32;
        let title_low = item.title.to_lowercase();
        let path_low = item.path.to_lowercase();

        if title_low == q {
            score += 120;
        } else if title_low.contains(&q) {
            score += 80;
        }
        if path_low.contains(&q) {
            score += 40;
        }
        if item
            .tags
            .iter()
            .any(|t| t.to_lowercase().contains(q.trim_start_matches('#')))
        {
            score += 50;
        }

        let abs = repo_path.join(&item.path);
        let content = fs::read_to_string(&abs).unwrap_or_default();
        let mut best_line = 1usize;
        let mut best_snippet = item.excerpt.clone();

        for (idx, line) in content.lines().enumerate() {
            if line.to_lowercase().contains(&q) {
                score += 20;
                if best_line == 1 {
                    best_line = idx + 1;
                    best_snippet = line.trim().chars().take(160).collect();
                }
                break;
            }
        }

        if score > 0 {
            results.push(NoteSearchResult {
                path: item.path,
                title: item.title,
                line_number: best_line,
                snippet: best_snippet,
                score,
            });
        }
    }

    results.sort_by(|a, b| b.score.cmp(&a.score).then(a.title.cmp(&b.title)));
    results.truncate(40);
    Ok(results)
}

pub fn save_pasted_image(
    repo_path: &Path,
    assets_dir: &str,
    filename_hint: &str,
    base64_data: &str,
) -> Result<String, String> {
    let payload = base64_data
        .split_once(',')
        .map(|(_, b)| b)
        .unwrap_or(base64_data)
        .trim();
    let bytes = general_purpose::STANDARD
        .decode(payload)
        .map_err(|e| format!("Image base64 invalide : {e}"))?;

    let clean_assets = assets_dir.trim().trim_matches('/');
    let folder = if clean_assets.is_empty() {
        "assets"
    } else {
        clean_assets
    };

    let ext = Path::new(filename_hint)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_lowercase())
        .filter(|e| matches!(e.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg"))
        .unwrap_or_else(|| "png".to_string());

    let raw_stem = Path::new(filename_hint)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("image");
    let slug: String = raw_stem
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect::<String>()
        .trim_matches('-')
        .chars()
        .take(32)
        .collect();
    let slug = if slug.is_empty() {
        "image".to_string()
    } else {
        slug
    };

    let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let rel_path = format!("{folder}/{stamp}-{slug}.{ext}");
    let abs = resolve_safe_path(repo_path, &rel_path)?;
    write_atomic(&abs, &bytes, None)?;
    Ok(rel_path)
}

pub fn append_quick_capture(
    repo_path: &Path,
    content: &str,
    tags: &[String],
    mode: &str,
    journal_dir: &str,
    inbox_file: &str,
) -> Result<String, String> {
    let now = Local::now();
    let date_str = now.format("%Y-%m-%d").to_string();
    let time_str = now.format("%H:%M").to_string();

    let rel_path = if mode == "inbox" {
        inbox_file.trim().trim_start_matches('/').to_string()
    } else {
        let dir = journal_dir.trim().trim_matches('/');
        let dir = if dir.is_empty() { "journal" } else { dir };
        format!("{dir}/{date_str}.md")
    };

    let abs = resolve_safe_path(repo_path, &rel_path)?;
    let existing = if abs.exists() {
        fs::read_to_string(&abs).unwrap_or_default()
    } else if mode == "inbox" {
        "# Inbox — Idées tardives\n\n".to_string()
    } else {
        format!("# Journal du {date_str}\n\n")
    };

    let tag_line = if tags.is_empty() {
        String::new()
    } else {
        let formatted: Vec<String> = tags
            .iter()
            .map(|t| format!("#{}", t.trim().trim_start_matches('#')))
            .filter(|t| t.len() > 1)
            .collect();
        if formatted.is_empty() {
            String::new()
        } else {
            format!("{}\n", formatted.join(" "))
        }
    };

    let heading = if mode == "inbox" {
        format!("## {date_str} · {time_str}")
    } else {
        format!("## {time_str}")
    };

    let sep = if existing.ends_with("\n\n") || existing.is_empty() {
        ""
    } else if existing.ends_with('\n') {
        "\n"
    } else {
        "\n\n"
    };

    let updated = format!("{existing}{sep}{heading}\n{tag_line}{}\n", content.trim());
    write_note(repo_path, &rel_path, &updated)?;
    Ok(rel_path)
}
