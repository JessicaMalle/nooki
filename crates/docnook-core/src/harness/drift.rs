use std::collections::HashSet;
use std::fs;
use std::path::Path;

use globset::{Glob, GlobSet, GlobSetBuilder};
use walkdir::WalkDir;

use crate::docs::{effective_docs_dir, effective_root_files, load_manifest, parse_frontmatter};
use crate::git::{changed_files_since_commit, quick_git_summary};
use crate::harness::sensors::{
    extract_referenced_file_paths, extract_relative_markdown_links, resolve_relative_link,
};
use crate::index::{index_repository, RepoIndex};
use crate::models::{DocHealthReport, DocManagedMode, DriftSeverity, PageDriftInfo};

pub fn source_matches_path(pattern: &str, path: &str) -> bool {
    let clean_pat = pattern.trim().trim_start_matches("./").replace('\\', "/");
    let clean_path = path.trim().trim_start_matches("./").replace('\\', "/");
    if clean_pat.is_empty() || clean_path.is_empty() {
        return false;
    }
    if clean_pat == clean_path {
        return true;
    }
    let dir_prefix = clean_pat.trim_end_matches('/');
    if clean_path.starts_with(&format!("{dir_prefix}/")) {
        return true;
    }
    if let Ok(g) = Glob::new(&clean_pat) {
        return g.compile_matcher().is_match(&clean_path);
    }
    false
}

fn build_source_matcher(patterns: &[String]) -> Option<GlobSet> {
    if patterns.is_empty() {
        return None;
    }
    let mut builder = GlobSetBuilder::new();
    let mut added = false;
    for pat in patterns {
        let trimmed = pat.trim().trim_start_matches("./");
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(g) = Glob::new(trimmed) {
            builder.add(g);
            added = true;
        }
    }
    if added {
        builder.build().ok()
    } else {
        None
    }
}

fn collect_all_doc_files(repo_root: &Path) -> Vec<(String, bool)> {
    let manifest = load_manifest(repo_root);
    let mut files = Vec::new();
    for rf in effective_root_files(manifest.as_ref()) {
        if repo_root.join(&rf).is_file() {
            files.push((rf, true));
        }
    }
    let docs_dir = repo_root.join(effective_docs_dir(manifest.as_ref()));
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
                if let Ok(rel) = entry.path().strip_prefix(repo_root) {
                    files.push((rel.to_string_lossy().replace('\\', "/"), false));
                }
            }
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

/// Computes deterministic per-page drift and overall Documentation Health Score
/// (Coverage, Freshness, Integrity) with zero LLM calls.
pub fn compute_doc_health_with_index(repo_root: &Path, index: &RepoIndex) -> DocHealthReport {
    let doc_files = collect_all_doc_files(repo_root);
    let indexed_set: HashSet<&str> = index.files.iter().map(|f| f.rel_path.as_str()).collect();
    let repo_git = quick_git_summary(repo_root);

    let mut pages = Vec::new();
    let mut covered_code_files: HashSet<String> = HashSet::new();

    for (rel_path, is_root) in doc_files {
        let Ok(raw) = fs::read_to_string(repo_root.join(&rel_path)) else {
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
            .unwrap_or_else(|| rel_path.clone());

        let prov = fm.as_ref().and_then(|m| m.docnook.as_ref());
        let managed = prov.map(|p| p.managed).unwrap_or_else(|| {
            if rel_path.contains("04-decisions/") {
                DocManagedMode::Manual
            } else {
                DocManagedMode::Hybrid
            }
        });
        let synced_commit = prov.and_then(|p| p.synced_commit.clone());

        // Check referenced paths & links
        let cited_paths = extract_referenced_file_paths(&body);
        let mut valid_cited = Vec::new();
        let mut broken_refs = Vec::new();
        for p in &cited_paths {
            if indexed_set.contains(p.as_str()) || repo_root.join(p).exists() {
                valid_cited.push(p.clone());
            } else {
                broken_refs.push(p.clone());
            }
        }

        let mut broken_links = Vec::new();
        for link in extract_relative_markdown_links(&body) {
            let resolved = resolve_relative_link(&rel_path, &link);
            if !repo_root.join(&resolved).exists() && !indexed_set.contains(resolved.as_str()) {
                broken_links.push(link);
            }
        }

        // Explicit `docnook.sources` or inferred from valid cited source files
        let (sources, inferred_sources) = match prov.filter(|p| !p.sources.is_empty()) {
            Some(p) => (p.sources.clone(), false),
            None => (valid_cited.clone(), true),
        };

        // Mark covered code files for coverage score
        if let Some(matcher) = build_source_matcher(&sources) {
            for f in &index.files {
                if f.language != "markdown" && matcher.is_match(&f.rel_path) {
                    covered_code_files.insert(f.rel_path.clone());
                }
            }
        }

        // Compute page-specific drift
        let (commits_behind, changed_files) = if managed == DocManagedMode::Manual {
            (0, Vec::new())
        } else if let Some(matcher) = build_source_matcher(&sources) {
            let (commits, all_changed) = if let Some(ref commit) = synced_commit {
                changed_files_since_commit(repo_root, commit)
            } else {
                (
                    repo_git.code_commits_since_doc,
                    repo_git.recent_code_files.clone(),
                )
            };
            let matched: Vec<String> = all_changed
                .into_iter()
                .filter(|f| matcher.is_match(f))
                .collect();
            let effective_commits = if matched.is_empty() { 0 } else { commits };
            (effective_commits, matched)
        } else {
            (0, Vec::new())
        };

        let severity = if managed == DocManagedMode::Manual {
            if !broken_refs.is_empty() || !broken_links.is_empty() {
                DriftSeverity::Low
            } else {
                DriftSeverity::None
            }
        } else if !broken_refs.is_empty() || changed_files.len() >= 3 || commits_behind >= 5 {
            DriftSeverity::Critical
        } else if !changed_files.is_empty() {
            DriftSeverity::Moderate
        } else if !broken_links.is_empty() {
            DriftSeverity::Low
        } else {
            DriftSeverity::None
        };

        pages.push(PageDriftInfo {
            rel_path,
            title,
            managed,
            sources,
            inferred_sources,
            synced_commit,
            severity,
            changed_files,
            commits_behind,
            broken_refs,
            broken_links,
        });
    }

    let total_pages = pages.len();
    let drifted_pages = pages
        .iter()
        .filter(|p| {
            matches!(
                p.severity,
                DriftSeverity::Moderate | DriftSeverity::Critical
            )
        })
        .count();
    let critical_drift_pages = pages
        .iter()
        .filter(|p| p.severity == DriftSeverity::Critical)
        .count();

    // Coverage score: fraction of top-25 PageRank code files covered by docs
    let mut ranked_code: Vec<(&str, f64)> = index
        .files
        .iter()
        .filter(|f| {
            f.language != "markdown"
                && !f.rel_path.contains(".test.")
                && !f.rel_path.contains("__tests__")
                && !f.rel_path.starts_with("docs/")
        })
        .map(|f| {
            (
                f.rel_path.as_str(),
                index.ranks.get(&f.rel_path).copied().unwrap_or(0.0),
            )
        })
        .collect();
    ranked_code.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let top_code: Vec<&str> = ranked_code.into_iter().take(25).map(|(p, _)| p).collect();
    let coverage_score = if top_code.is_empty() {
        100u8
    } else {
        let hits = top_code
            .iter()
            .filter(|p| covered_code_files.contains(**p))
            .count();
        ((hits * 100) / top_code.len()).min(100) as u8
    };

    let freshness_score = ((total_pages - drifted_pages) * 100)
        .checked_div(total_pages)
        .map_or(0u8, |v| v.min(100) as u8);

    let healthy_integrity = pages
        .iter()
        .filter(|p| p.broken_refs.is_empty() && p.broken_links.is_empty())
        .count();
    let integrity_score = (healthy_integrity * 100)
        .checked_div(total_pages)
        .map_or(100u8, |v| v.min(100) as u8);

    let overall_score = if total_pages == 0 {
        0u8
    } else {
        ((freshness_score as u16 * 45 + integrity_score as u16 * 35 + coverage_score as u16 * 20)
            / 100) as u8
    };

    DocHealthReport {
        overall_score,
        coverage_score,
        freshness_score,
        integrity_score,
        total_pages,
        drifted_pages,
        critical_drift_pages,
        pages,
    }
}

pub fn compute_doc_health(repo_root: &Path) -> Result<DocHealthReport, String> {
    let index = index_repository(repo_root)?;
    Ok(compute_doc_health_with_index(repo_root, &index))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::index_repository_with_store;
    use std::process::Command;
    use tempfile::tempdir;

    #[test]
    fn detects_page_level_drift_strictly_for_mapped_sources() {
        let dir = tempdir().unwrap();
        let root = dir.path();

        let git = |args: &[&str]| {
            Command::new("git")
                .args(args)
                .current_dir(root)
                .status()
                .unwrap();
        };
        git(&["init"]);
        git(&["config", "user.email", "t@docnook.dev"]);
        git(&["config", "user.name", "Tester"]);

        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("docs/02-architecture")).unwrap();
        fs::write(root.join("src/auth.rs"), "pub fn login() {}\n").unwrap();
        fs::write(root.join("src/ui.rs"), "pub fn render() {}\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-m", "initial"]);

        let head = crate::git::current_head_short_hash(root).unwrap();
        fs::write(
            root.join("docs/02-architecture/auth.md"),
            format!(
                "---\ntitle: Auth\nicon: 🔐\nstatus: done\norder: 1\ndocnook:\n  managed: hybrid\n  sources:\n    - \"src/auth.rs\"\n  synced_commit: \"{head}\"\n---\n\nUses `src/auth.rs`.\n"
            ),
        )
        .unwrap();
        fs::write(
            root.join("docs/02-architecture/ui.md"),
            format!(
                "---\ntitle: UI\nicon: 🎨\nstatus: done\norder: 2\ndocnook:\n  managed: hybrid\n  sources:\n    - \"src/ui.rs\"\n  synced_commit: \"{head}\"\n---\n\nUses `src/ui.rs`.\n"
            ),
        )
        .unwrap();
        git(&["add", "."]);
        git(&["commit", "-m", "docs: add pages"]);

        // Modify ONLY src/auth.rs
        fs::write(root.join("src/auth.rs"), "pub fn login_v2() {}\n").unwrap();

        let idx = index_repository_with_store(root, &[], None).unwrap();
        let report = compute_doc_health_with_index(root, &idx);

        let auth_page = report
            .pages
            .iter()
            .find(|p| p.rel_path == "docs/02-architecture/auth.md")
            .unwrap();
        let ui_page = report
            .pages
            .iter()
            .find(|p| p.rel_path == "docs/02-architecture/ui.md")
            .unwrap();

        assert_eq!(auth_page.severity, DriftSeverity::Moderate);
        assert_eq!(auth_page.changed_files, vec!["src/auth.rs"]);
        assert_eq!(ui_page.severity, DriftSeverity::None);
        assert_eq!(report.drifted_pages, 1);
    }
}
