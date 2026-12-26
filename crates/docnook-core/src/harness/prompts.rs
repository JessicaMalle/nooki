use std::fs;
use std::path::Path;

use walkdir::WalkDir;

use crate::docs::load_manifest;
use crate::git::collect_recent_code_diff;

pub fn truncate_utf8(mut text: String, max_bytes: usize, suffix: &str) -> String {
    if text.len() > max_bytes {
        let mut end = max_bytes;
        while !text.is_char_boundary(end) && end > 0 {
            end -= 1;
        }
        text.truncate(end);
        text.push_str(suffix);
    }
    text
}

fn is_ignored_dir(name: &str) -> bool {
    matches!(
        name,
        ".git"
            | "node_modules"
            | "target"
            | "dist"
            | "dist-ssr"
            | "build"
            | "coverage"
            | ".next"
            | ".venv"
            | "vendor"
            | "__pycache__"
            | ".turbo"
    )
}

fn is_noisy_file(name: &str) -> bool {
    matches!(
        name,
        "package-lock.json"
            | "Cargo.lock"
            | "pnpm-lock.yaml"
            | "yarn.lock"
            | "bun.lockb"
            | ".DS_Store"
    )
}

/// Builds a high-signal repository snapshot (tree + key config/manifests + recent git diff +
/// optional entrypoint source excerpts in `rich_mode`) so both streaming CLI agents (with minimal
/// turns) and direct API / 0-tool synthesis models stay fast and grounded.
pub fn collect_repo_context_with_options(repo_root: &Path, rich_mode: bool) -> String {
    let mut parts: Vec<String> = Vec::new();
    let max_files = if rich_mode { 240 } else { 180 };
    let max_depth = if rich_mode { 6 } else { 5 };

    // 1. Repository tree (bounded, skipping noisy build/vendor/lock files)
    let mut tree_lines: Vec<String> = Vec::new();
    for entry in WalkDir::new(repo_root)
        .max_depth(max_depth)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            if e.file_type().is_dir() {
                !is_ignored_dir(&name)
            } else {
                !is_noisy_file(&name)
            }
        })
        .flatten()
    {
        if entry.file_type().is_file() {
            if let Ok(rel) = entry.path().strip_prefix(repo_root) {
                tree_lines.push(rel.to_string_lossy().replace('\\', "/"));
                if tree_lines.len() >= max_files {
                    break;
                }
            }
        }
    }
    tree_lines.sort();
    parts.push(format!("REPOSITORY FILES:\n{}", tree_lines.join("\n")));

    // 2. Key project metadata & architecture files
    let manifest = load_manifest(repo_root);
    let key_files = [
        "docs/docnook.json",
        "README.md",
        "Cargo.toml",
        "package.json",
        "src-tauri/Cargo.toml",
        "crates/docnook-core/Cargo.toml",
        "pyproject.toml",
        "go.mod",
        "docker-compose.yml",
    ];
    for kf in key_files {
        let p = repo_root.join(kf);
        if p.is_file() {
            if let Ok(content) = fs::read_to_string(&p) {
                let snippet = truncate_utf8(content, 3_500, "\n... [truncated]");
                parts.push(format!("--- FILE: {kf} ---\n{snippet}"));
            }
        }
    }

    // 3. Recent real git diff so drift updates don't have to guess or wander
    let diff_budget = if rich_mode { 10_000 } else { 6_500 };
    if let Some(diff) = collect_recent_code_diff(repo_root, manifest.as_ref(), diff_budget) {
        parts.push(diff);
    }

    // 4. In rich/0-tool mode, include key source entrypoints directly
    if rich_mode {
        let entrypoints = [
            "src/App.tsx",
            "src/main.tsx",
            "src/main.ts",
            "src/index.ts",
            "src/lib.rs",
            "src/main.rs",
            "src-tauri/src/lib.rs",
            "crates/docnook-core/src/lib.rs",
            "crates/docnook-core/src/models.rs",
            "src/types/index.ts",
            "main.py",
            "app.py",
            "main.go",
        ];
        for ep in entrypoints {
            let p = repo_root.join(ep);
            if p.is_file() {
                if let Ok(content) = fs::read_to_string(&p) {
                    let snippet = truncate_utf8(content, 4_500, "\n... [truncated]");
                    parts.push(format!("--- SOURCE ENTRYPOINT: {ep} ---\n{snippet}"));
                }
            }
        }
    }

    let total_budget = if rich_mode { 46_000 } else { 28_000 };
    truncate_utf8(
        parts.join("\n\n"),
        total_budget,
        "\n... [context truncated]",
    )
}

pub fn collect_repo_context(repo_root: &Path) -> String {
    collect_repo_context_with_options(repo_root, false)
}

pub struct EditPromptInput<'a> {
    pub repo_root: &'a Path,
    pub rel_path: &'a str,
    pub current_body: &'a str,
    pub is_root_file: bool,
    pub instruction: &'a str,
    pub locale: &'a str,
    pub allow_tools: bool,
    pub rich_context: bool,
}

pub fn build_edit_page_prompt(input: &EditPromptInput<'_>) -> String {
    let lang_hint = if input.locale == "en" {
        "Write in clear, concise English (unless the user explicitly asks for another language)."
    } else {
        "Rédige en français clair et structuré (sauf si l'utilisateur demande explicitement une autre langue)."
    };

    let repo_ctx = collect_repo_context_with_options(input.repo_root, input.rich_context);
    let cli_hint = if input.allow_tools {
        "You are running inside the repository directory. A snapshot and recent git diff are ALREADY provided below. Read AT MOST 1 to 3 targeted source files if strictly necessary; DO NOT explore the whole repository and NEVER modify files on disk. Output the final Markdown promptly."
    } else {
        "Base your response strictly on the provided repository context, git diff, and current page content. Do NOT attempt any tool calls."
    };

    let frontmatter_rule = if input.is_root_file {
        "This is a root repository file (README.md / CHANGELOG.md / SECURITY.md): NEVER include YAML frontmatter (`---`)."
    } else {
        "Return ONLY the Markdown body (without YAML frontmatter `---` block; DocNook manages frontmatter separately)."
    };

    format!(
        "You are DocNook's technical documentation writer for the Nook suite.\n\
        {cli_hint}\n\
        {lang_hint}\n\n\
        STRICT OUTPUT RULES:\n\
        1. {frontmatter_rule}\n\
        2. Use clean GitHub-Flavored Markdown (GFM): headings (## / ###), tables, fenced code blocks with language tags, concise Mermaid diagrams (```mermaid) where helpful, and GitHub-native callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`).\n\
        3. Quote Mermaid labels containing parentheses or brackets (e.g. `id[\"Label (Info)\"]`) and avoid HTML tags inside Mermaid diagrams.\n\
        4. Output ONLY the updated Markdown document body — no preamble, no explanation, no wrapping ```markdown fence.\n\n\
        TARGET FILE: {}\n\
        USER INSTRUCTION:\n{}\n\n\
        CURRENT PAGE CONTENT:\n{}\n\n\
        {repo_ctx}",
        input.rel_path, input.instruction, input.current_body
    )
}

pub fn build_generate_page_prompt(
    repo_root: &Path,
    section_dir: &str,
    instruction: &str,
    locale: &str,
    allow_tools: bool,
    rich_context: bool,
) -> String {
    let lang_hint = if locale == "en" {
        "Write in clear, concise English (unless the user explicitly asks for another language)."
    } else {
        "Rédige en français clair et structuré (sauf si l'utilisateur demande explicitement une autre langue)."
    };

    let manifest_info = load_manifest(repo_root)
        .and_then(|m| serde_json::to_string_pretty(&m).ok())
        .unwrap_or_else(|| "Not initialized yet".to_string());

    let repo_ctx = collect_repo_context_with_options(repo_root, rich_context);
    let cli_hint = if allow_tools {
        "You are running inside the repository directory. A snapshot and recent git diff are ALREADY provided below. Read AT MOST 1 to 3 targeted source files if strictly necessary; DO NOT explore the whole repository and NEVER write or edit files on disk. Output the final Markdown document promptly."
    } else {
        "Ground all details strictly in the provided repository snapshot and entrypoints. Do NOT attempt any tool calls."
    };

    format!(
        "You are DocNook's technical documentation architect.\n\
        {cli_hint}\n\
        {lang_hint}\n\n\
        TASK: Generate a complete, well-structured DocNook documentation page for folder `{section_dir}`.\n\n\
        STRICT DOCNOOK FORMAT:\n\
        1. Start immediately with a valid YAML frontmatter block (`---`) containing `title`, `icon` (single emoji), `status: draft`, `order: 20`, and `tags` (2-4 short lowercase tags).\n\
        2. Follow immediately with clean GitHub-Flavored Markdown: headings (## / ###), GFM tables, fenced code blocks with language tags, concise Mermaid diagrams (```mermaid) where helpful, and GitHub-native callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`).\n\
        3. Quote Mermaid labels containing parentheses or brackets and avoid HTML tags inside Mermaid diagrams.\n\
        4. Do NOT repeat the page title as an `# H1` heading since DocNook renders the frontmatter `title` as the page header.\n\
        5. Output ONLY the raw Markdown file (starting with `---`) — no preamble, no explanation, no outer ```markdown fence.\n\n\
        DOCNOOK MANIFEST:\n{manifest_info}\n\n\
        USER INSTRUCTION:\n{instruction}\n\n\
        {repo_ctx}"
    )
}

pub fn strip_outer_markdown_fence(raw: &str) -> String {
    let trimmed = raw.trim();
    let mut lines = trimmed.lines();
    let Some(opening) = lines.next().map(str::trim) else {
        return String::new();
    };
    let Some(language) = opening.strip_prefix("```") else {
        return trimmed.to_string();
    };
    if language.starts_with('`') || language.contains('`') {
        return trimmed.to_string();
    }

    let content: Vec<&str> = lines.collect();
    if content.last().map(|line| line.trim()) != Some("```") {
        return trimmed.to_string();
    }
    content[..content.len() - 1].join("\n").trim().to_string()
}

/// Cleans CLI/API raw output: strips outer markdown fences and removes conversational preamble
/// that CLI agents occasionally emit before YAML frontmatter (`---`).
pub fn extract_markdown_output(raw: &str, expect_frontmatter: bool) -> String {
    let stripped = strip_outer_markdown_fence(raw);
    if !expect_frontmatter || stripped.starts_with("---\n") || stripped.starts_with("---\r\n") {
        return stripped;
    }

    // If a CLI agent prefixed prose like "Here is the documentation:\n\n```markdown\n---\n..."
    if let Some(fence_pos) = stripped.find("```markdown\n") {
        let candidate = strip_outer_markdown_fence(&stripped[fence_pos..]);
        if candidate.starts_with("---\n") || candidate.starts_with("---\r\n") {
            return candidate;
        }
    }
    if let Some(fence_pos) = stripped.find("```md\n") {
        let candidate = strip_outer_markdown_fence(&stripped[fence_pos..]);
        if candidate.starts_with("---\n") || candidate.starts_with("---\r\n") {
            return candidate;
        }
    }

    // Or plain preamble directly before `---\ntitle:`
    let normalized = stripped.replace("\r\n", "\n");
    if let Some(fm_start) = normalized.find("\n---\ntitle:") {
        return normalized[fm_start + 1..].trim().to_string();
    }

    stripped
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_outer_markdown_code_fence() {
        let fenced = "```markdown\n## Title\n\nHello\n```";
        assert_eq!(strip_outer_markdown_fence(fenced), "## Title\n\nHello");
        assert_eq!(
            strip_outer_markdown_fence("```typescript\nconst x = 1;\n```"),
            "const x = 1;"
        );
        assert_eq!(
            strip_outer_markdown_fence("``` md\n# Title\n```"),
            "# Title"
        );
        assert_eq!(strip_outer_markdown_fence("## Plain"), "## Plain");
        assert_eq!(
            strip_outer_markdown_fence("```markdown\n# Title"),
            "```markdown\n# Title"
        );
    }

    #[test]
    fn extracts_markdown_past_cli_preamble() {
        let raw = "I have read the repository files. Here is your page:\n\n---\ntitle: Architecture\nicon: 🏗️\n---\n\n## Overview\nHello";
        let extracted = extract_markdown_output(raw, true);
        assert!(extracted.starts_with("---\ntitle: Architecture"));
        assert!(extracted.contains("## Overview"));
    }
}
