use std::collections::HashSet;
use std::fs;
use std::path::Path;

use crate::docs::{effective_docs_dir, effective_root_files, load_manifest};
use crate::git::{collect_recent_code_diff, quick_git_summary};
use crate::harness::prompts::truncate_utf8;
use crate::index::{IndexStats, IndexedFile, RepoIndex};

#[derive(Debug, Clone)]
pub struct ContextPack {
    /// Stable prefix shared across pages of the same repository (ideal for Prompt Caching).
    pub system_prefix: String,
    /// Dynamic task-specific context: selected source files, real git diff, current page, instruction.
    pub user_prompt: String,
    /// Exact source files packed verbatim/excerpted into `user_prompt`.
    pub selected_files: Vec<String>,
    pub index_stats: IndexStats,
}

impl ContextPack {
    /// Combined single-string prompt for CLI bridges (`agy`, `vibe`, `claude`).
    pub fn combined_prompt(&self) -> String {
        format!("{}\n\n{}", self.system_prefix, self.user_prompt)
    }
}

pub struct PackRequest<'a> {
    pub repo_root: &'a Path,
    pub index: &'a RepoIndex,
    pub target_rel_path: Option<&'a str>,
    pub section_dir: Option<&'a str>,
    pub current_body: Option<&'a str>,
    pub is_root_file: bool,
    pub instruction: &'a str,
    pub locale: &'a str,
    pub allow_tools: bool,
    pub rich_mode: bool,
    pub explicit_sources: &'a [String],
    pub targeted_diff: Option<&'a str>,
    pub blueprint_context: Option<&'a str>,
}

fn tokenize_keywords(text: &str) -> HashSet<String> {
    text.split(|c: char| !c.is_ascii_alphanumeric() && c != '_' && c != '-')
        .map(|s| s.to_ascii_lowercase())
        .filter(|s| s.len() >= 3)
        .filter(|s| {
            !matches!(
                s.as_str(),
                "the"
                    | "and"
                    | "for"
                    | "with"
                    | "this"
                    | "that"
                    | "from"
                    | "page"
                    | "docs"
                    | "les"
                    | "des"
                    | "une"
                    | "pour"
                    | "dans"
                    | "avec"
                    | "sur"
                    | "est"
                    | "cette"
                    | "projet"
                    | "project"
                    | "code"
                    | "documentation"
                    | "mermaid"
            )
        })
        .collect()
}

/// Deterministically ranks and selects the most relevant source files from `RepoIndex`
/// using explicit path mentions, keyword/symbol overlap, recent Git drift, and PageRank.
pub fn select_relevant_files(
    index: &RepoIndex,
    instruction: &str,
    current_body: Option<&str>,
    target_hint: Option<&str>,
    recent_code_files: &[String],
    max_files: usize,
) -> Vec<String> {
    let mut query_text = String::from(instruction);
    if let Some(hint) = target_hint {
        query_text.push(' ');
        query_text.push_str(hint);
    }
    if let Some(body) = current_body {
        let excerpt = if body.len() > 2_000 {
            let mut end = 2_000;
            while !body.is_char_boundary(end) && end > 0 {
                end -= 1;
            }
            &body[..end]
        } else {
            body
        };
        query_text.push(' ');
        query_text.push_str(excerpt);
    }

    let query_lower = query_text.to_ascii_lowercase();
    let keywords = tokenize_keywords(&query_text);
    let recent_set: HashSet<&str> = recent_code_files.iter().map(String::as_str).collect();
    let wants_drift = query_lower.contains("drift")
        || query_lower.contains("changement")
        || query_lower.contains("évolu")
        || query_lower.contains("recent")
        || query_lower.contains("sync")
        || query_lower.contains("modifi");

    let mut scored: Vec<(&IndexedFile, f64)> = index
        .files
        .iter()
        .filter(|f| {
            f.language != "markdown"
                && !f.rel_path.contains(".test.")
                && !f.rel_path.contains("__tests__")
                && !f.rel_path.starts_with("docs/")
        })
        .map(|f| {
            let mut score = index.ranks.get(&f.rel_path).copied().unwrap_or(0.0) * 10.0;
            let path_lower = f.rel_path.to_ascii_lowercase();

            // 1. Direct path or filename mention in instruction / existing doc
            if query_lower.contains(&path_lower) {
                score += 25.0;
            } else if let Some(fname) = Path::new(&path_lower).file_name().and_then(|s| s.to_str())
            {
                if fname.len() >= 5 && query_lower.contains(fname) {
                    score += 14.0;
                }
            }

            // 2. Keyword overlap against path segments and extracted AST symbol names
            let path_tokens = tokenize_keywords(&path_lower);
            let path_overlap = keywords.intersection(&path_tokens).count();
            score += (path_overlap as f64) * 3.5;

            let mut sym_hits = 0usize;
            for sym in &f.symbols {
                let sym_lower = sym.name.to_ascii_lowercase();
                if keywords.contains(&sym_lower) {
                    sym_hits += 1;
                }
            }
            score += (sym_hits.min(5) as f64) * 2.5;

            // 3. Recent Git drift boost
            if recent_set.contains(f.rel_path.as_str()) {
                score += if wants_drift { 12.0 } else { 2.5 };
            }

            // 4. Entrypoint baseline boost
            if f.is_entrypoint {
                score += 2.0;
            }

            (f, score)
        })
        .collect();

    scored.sort_by(|a, b| {
        b.1.partial_cmp(&a.1)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.0.rel_path.cmp(&b.0.rel_path))
    });

    scored
        .into_iter()
        .take(max_files)
        .map(|(f, _)| f.rel_path.clone())
        .collect()
}

fn collect_doc_topology(repo_root: &Path, index: &RepoIndex) -> String {
    let manifest = load_manifest(repo_root);
    let docs_dir = effective_docs_dir(manifest.as_ref());
    let root_files = effective_root_files(manifest.as_ref());

    let mut doc_lines = Vec::new();
    for rf in &root_files {
        if repo_root.join(rf).is_file() {
            doc_lines.push(format!("- {rf} (root file, no frontmatter)"));
        }
    }
    for f in &index.files {
        if f.language == "markdown"
            && (f.rel_path == docs_dir || f.rel_path.starts_with(&format!("{docs_dir}/")))
        {
            let headings: Vec<&str> = f.symbols.iter().take(4).map(|s| s.name.as_str()).collect();
            if headings.is_empty() {
                doc_lines.push(format!("- {}", f.rel_path));
            } else {
                doc_lines.push(format!("- {} [{}]", f.rel_path, headings.join(" | ")));
            }
        }
    }
    if doc_lines.is_empty() {
        "No existing documentation pages yet.".to_string()
    } else {
        doc_lines.join("\n")
    }
}

fn collect_project_manifests(repo_root: &Path) -> String {
    let key_files = [
        "docs/docnook.json",
        "Cargo.toml",
        "package.json",
        "src-tauri/Cargo.toml",
        "crates/docnook-core/Cargo.toml",
        "pyproject.toml",
        "go.mod",
        "docker-compose.yml",
    ];
    let mut parts = Vec::new();
    for kf in key_files {
        let path = repo_root.join(kf);
        if path.is_file() {
            if let Ok(content) = fs::read_to_string(&path) {
                let snippet = truncate_utf8(content, 2_200, "\n... [truncated]");
                parts.push(format!("--- MANIFEST: {kf} ---\n{snippet}"));
            }
        }
    }
    parts.join("\n\n")
}

pub fn build_context_pack(req: &PackRequest<'_>) -> ContextPack {
    let lang_hint = if req.locale == "en" {
        "Write in clear, concise English (unless the user explicitly asks for another language)."
    } else {
        "Rédige en français clair et structuré (sauf si l'utilisateur demande explicitement une autre langue)."
    };

    let manifest = load_manifest(req.repo_root);
    let git_sum = quick_git_summary(req.repo_root);
    let max_selected = if req.rich_mode { 10 } else { 6 };
    let target_hint = req.target_rel_path.or(req.section_dir);
    let mut selected_files: Vec<String> = Vec::new();
    for src in req.explicit_sources {
        if req.repo_root.join(src).is_file() && !selected_files.contains(src) {
            selected_files.push(src.clone());
        }
    }
    let ranked = select_relevant_files(
        req.index,
        req.instruction,
        req.current_body,
        target_hint,
        &git_sum.recent_code_files,
        max_selected,
    );
    for r in ranked {
        if selected_files.len() >= max_selected {
            break;
        }
        if !selected_files.contains(&r) {
            selected_files.push(r);
        }
    }

    // 1. Stable cacheable System Prefix: rules + manifests + PageRank RepoMap + Doc topology
    let repomap_budget = if req.rich_mode { 15_000 } else { 11_000 };
    let repo_map = req.index.render_map(&selected_files, repomap_budget);
    let manifests = collect_project_manifests(req.repo_root);
    let doc_topology = collect_doc_topology(req.repo_root, req.index);

    let tool_guidance = if req.allow_tools {
        "A ranked AST RepoMap, target source excerpts, and recent git diff are ALREADY packed below. Call read-only tools ONLY if a critical detail is missing (at most 1-3 targeted reads); NEVER explore the entire repository and NEVER modify files on disk."
    } else {
        "Ground every architectural detail strictly in the RepoMap, source excerpts, and git diff provided. Do NOT attempt any tool calls."
    };

    let system_prefix = format!(
        "You are DocNook's technical documentation harness architect.\n\
        {tool_guidance}\n\
        {lang_hint}\n\n\
        STRICT DOCNOOK FORMAT RULES:\n\
        - Use clean GitHub-Flavored Markdown (GFM): headings (## / ###), tables, fenced code blocks with language tags, concise Mermaid diagrams (```mermaid) where helpful, and GitHub-native callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`).\n\
        - Always quote Mermaid labels containing parentheses or brackets (e.g. `id[\"Label (Info)\"]`) and avoid HTML tags inside Mermaid diagrams.\n\
        - Cite real file paths and symbol names verbatim from the RepoMap or source files; never invent paths or APIs.\n\
        - Preserve any `<!-- docnook:manual -->...<!-- /docnook:manual -->` blocks intact if present.\n\n\
        PROJECT MANIFESTS:\n{manifests}\n\n\
        RANKED REPOSITORY MAP (AST symbols ordered by PageRank):\n{repo_map}\n\n\
        EXISTING DOCUMENTATION TOPOLOGY:\n{doc_topology}"
    );

    // 2. Dynamic Task Prompt: selected source excerpts + real git diff + target page + instruction
    let per_file_budget = if req.rich_mode { 4_200 } else { 2_800 };
    let total_files_budget = if req.rich_mode { 28_000 } else { 14_000 };
    let mut source_blocks = Vec::new();
    let mut used_chars = 0usize;

    for rel in &selected_files {
        let full = req.repo_root.join(rel);
        let Ok(content) = fs::read_to_string(&full) else {
            continue;
        };
        let snippet = truncate_utf8(content, per_file_budget, "\n... [file excerpt truncated]");
        let block = format!("--- SOURCE FILE: {rel} ---\n{snippet}");
        if used_chars + block.len() > total_files_budget && !source_blocks.is_empty() {
            break;
        }
        used_chars += block.len();
        source_blocks.push(block);
    }

    let diff_budget = if req.rich_mode { 8_000 } else { 5_500 };
    let diff_section = if let Some(td) = req.targeted_diff.filter(|s| !s.trim().is_empty()) {
        format!("\n\nTARGETED CODE DIFF FOR THIS PAGE:\n{td}")
    } else {
        collect_recent_code_diff(req.repo_root, manifest.as_ref(), diff_budget)
            .map(|d| format!("\n\nRECENT CODE DIFF:\n{d}"))
            .unwrap_or_default()
    };
    let blueprint_section = req
        .blueprint_context
        .filter(|s| !s.trim().is_empty())
        .map(|bp| {
            format!(
                "\n\nMULTI-PAGE BLUEPRINT (use these exact relative paths for cross-links):\n{bp}"
            )
        })
        .unwrap_or_default();

    let source_section = if source_blocks.is_empty() {
        String::new()
    } else {
        format!("\n\nSELECTED SOURCE FILES:\n{}", source_blocks.join("\n\n"))
    };

    let user_prompt = if let Some(rel_path) = req.target_rel_path {
        let frontmatter_rule = if req.is_root_file {
            "This is a root repository file (README.md / CHANGELOG.md / SECURITY.md): NEVER include YAML frontmatter (`---`)."
        } else {
            "Return ONLY the Markdown body (without YAML frontmatter `---` block; DocNook manages frontmatter separately). If using the `emit_doc_page` tool, pass the clean body there."
        };
        let body = req.current_body.unwrap_or("");
        format!(
            "TASK: Update the existing documentation page `{rel_path}`.\n\
            {frontmatter_rule}\n\
            Output ONLY the final updated Markdown body (no preamble, no explanation, no outer ```markdown fence).\n\n\
            USER INSTRUCTION:\n{}\n\n\
            CURRENT PAGE CONTENT:\n{body}{blueprint_section}{diff_section}{source_section}",
            req.instruction.trim()
        )
    } else {
        let section_dir = req.section_dir.unwrap_or("docs");
        format!(
            "TASK: Generate a complete, grounded DocNook documentation page inside folder `{section_dir}`.\n\
            Start immediately with a valid YAML frontmatter block (`---`) containing `title`, `icon` (single emoji), `status: draft`, `order: 20`, and `tags` (2-4 short lowercase tags), followed by clean Markdown body (do NOT repeat `title` as an `# H1`).\n\
            If using the `emit_doc_page` tool, provide `title`, `icon`, `tags`, and `markdown_body` directly.\n\
            Otherwise output ONLY the raw Markdown file starting with `---` (no preamble, no outer ```markdown fence).\n\n\
            USER INSTRUCTION:\n{}{blueprint_section}{diff_section}{source_section}",
            req.instruction.trim()
        )
    };

    ContextPack {
        system_prefix,
        user_prompt,
        selected_files,
        index_stats: req.index.stats.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::index_repository_with_store;
    use tempfile::tempdir;

    #[test]
    fn context_packer_selects_keyword_and_mentioned_files() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(
            dir.path().join("src/auth.rs"),
            "pub fn verify_jwt_token(token: &str) -> bool { !token.is_empty() }\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("src/billing.rs"),
            "pub fn charge_invoice(amount: u64) -> u64 { amount }\n",
        )
        .unwrap();

        let idx = index_repository_with_store(dir.path(), &[], None).unwrap();
        let pack = build_context_pack(&PackRequest {
            repo_root: dir.path(),
            index: &idx,
            target_rel_path: Some("docs/02-architecture/auth.md"),
            section_dir: None,
            current_body: Some("Explains `verify_jwt_token`"),
            is_root_file: false,
            instruction: "Document how JWT authentication works",
            locale: "en",
            allow_tools: false,
            rich_mode: true,
            explicit_sources: &[],
            targeted_diff: None,
            blueprint_context: None,
        });

        assert_eq!(
            pack.selected_files.first().map(String::as_str),
            Some("src/auth.rs")
        );
        assert!(pack.system_prefix.contains("verify_jwt_token"));
        assert!(pack
            .user_prompt
            .contains("--- SOURCE FILE: src/auth.rs ---"));
    }
}
