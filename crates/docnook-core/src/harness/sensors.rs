use std::collections::HashSet;
use std::path::Path;

use regex::Regex;

use crate::index::RepoIndex;
use crate::models::{SensorIssue, SensorSeverity, VerificationReport};

const MANUAL_START: &str = "<!-- docnook:manual -->";
const MANUAL_END: &str = "<!-- /docnook:manual -->";

const VALID_MERMAID_HEADERS: &[&str] = &[
    "flowchart",
    "graph",
    "sequenceDiagram",
    "stateDiagram",
    "stateDiagram-v2",
    "classDiagram",
    "erDiagram",
    "gantt",
    "pie",
    "mindmap",
    "xychart-beta",
    "journey",
    "gitGraph",
    "timeline",
];

pub struct SensorContext<'a> {
    pub repo_root: &'a Path,
    pub index: &'a RepoIndex,
    pub target_rel_path: Option<&'a str>,
    pub is_root_file: bool,
    pub original_body: Option<&'a str>,
    pub instruction: &'a str,
    pub planned_doc_paths: &'a HashSet<String>,
}

/// Extracts all `<!-- docnook:manual -->...<!-- /docnook:manual -->` blocks verbatim.
pub fn extract_manual_blocks(markdown: &str) -> Vec<String> {
    let mut blocks = Vec::new();
    let mut cursor = markdown;
    while let Some(start) = cursor.find(MANUAL_START) {
        let after_start = &cursor[start..];
        let Some(end_rel) = after_start.find(MANUAL_END) else {
            break;
        };
        let end = end_rel + MANUAL_END.len();
        blocks.push(after_start[..end].to_string());
        cursor = &after_start[end..];
    }
    blocks
}

/// Deterministically re-attaches any `<!-- docnook:manual -->` blocks that were dropped by an LLM.
pub fn restore_missing_manual_blocks(original: &str, candidate: &str) -> (String, usize) {
    let required = extract_manual_blocks(original);
    if required.is_empty() {
        return (candidate.to_string(), 0);
    }
    let mut out = candidate.trim_end().to_string();
    let mut restored = 0usize;
    for block in required {
        if !out.contains(&block) {
            out.push_str("\n\n");
            out.push_str(&block);
            restored += 1;
        }
    }
    (out, restored)
}

/// Extracts backticked candidate repository file paths from Markdown prose (ignoring fenced code blocks).
pub fn extract_referenced_file_paths(markdown: &str) -> Vec<String> {
    let re = Regex::new(r"`([A-Za-z0-9_.\-/]+\.[A-Za-z0-9]{1,8})`").unwrap();
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut in_fence = false;

    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        for caps in re.captures_iter(line) {
            let raw = caps[1].trim().trim_start_matches("./");
            if !raw.contains('/') {
                continue;
            }
            if raw.starts_with("http://")
                || raw.starts_with("https://")
                || raw.starts_with("docs/assets/")
                || raw.starts_with("~/")
                || raw.starts_with('/')
                || raw.starts_with("folder/")
                || raw.starts_with("dossier/")
                || raw.starts_with("path/to/")
                || raw.starts_with("example/")
                || raw.starts_with("your-")
                || raw.contains("...")
                || raw.contains('*')
                || raw.contains('<')
            {
                continue;
            }
            // Only inspect plausible repo code/config/doc paths
            let ext = Path::new(raw)
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            if matches!(
                ext.as_str(),
                "rs" | "ts"
                    | "tsx"
                    | "js"
                    | "jsx"
                    | "py"
                    | "go"
                    | "sql"
                    | "json"
                    | "toml"
                    | "yaml"
                    | "yml"
                    | "md"
                    | "css"
                    | "html"
                    | "sh"
            ) && seen.insert(raw.to_string())
            {
                out.push(raw.to_string());
            }
        }
    }
    out
}

/// Extracts all fenced ```mermaid (or ~~~mermaid) diagram bodies.
pub fn extract_mermaid_blocks(markdown: &str) -> Vec<String> {
    let mut blocks = Vec::new();
    let mut in_fence = false;
    let mut is_mermaid = false;
    let mut buf = Vec::new();

    for line in markdown.lines() {
        let trimmed = line.trim();
        if !in_fence {
            if let Some(rest) = trimmed
                .strip_prefix("```")
                .or_else(|| trimmed.strip_prefix("~~~"))
            {
                in_fence = true;
                let lang = rest.split_whitespace().next().unwrap_or("");
                is_mermaid = lang.eq_ignore_ascii_case("mermaid");
                buf.clear();
            }
        } else if trimmed == "```" || trimmed == "~~~" {
            if is_mermaid {
                blocks.push(buf.join("\n"));
            }
            in_fence = false;
            is_mermaid = false;
            buf.clear();
        } else if is_mermaid {
            buf.push(line);
        }
    }
    blocks
}

/// Extracts relative Markdown links `[label](target)` outside code fences.
pub fn extract_relative_markdown_links(markdown: &str) -> Vec<String> {
    let re = Regex::new(r"!?\[[^\]]*\]\(([^)\s]+)(?:\s+[^)]*)?\)").unwrap();
    let mut links = Vec::new();
    let mut in_fence = false;

    for line in markdown.lines() {
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_fence {
            continue;
        }
        for caps in re.captures_iter(line) {
            let raw = caps[1].trim().trim_matches(|c| c == '<' || c == '>');
            if raw.is_empty()
                || raw.starts_with('#')
                || raw.starts_with("http://")
                || raw.starts_with("https://")
                || raw.starts_with("mailto:")
                || raw.starts_with("data:")
            {
                continue;
            }
            let clean = raw
                .split('#')
                .next()
                .unwrap_or(raw)
                .split('?')
                .next()
                .unwrap_or(raw);
            if !clean.is_empty() {
                links.push(clean.to_string());
            }
        }
    }
    links
}

pub fn resolve_relative_link(from_doc_rel: &str, href: &str) -> String {
    resolve_relative_link_owned(from_doc_rel, href)
}

fn resolve_relative_link_owned(from_doc_rel: &str, href: &str) -> String {
    let mut parts: Vec<String> = if href.starts_with('/') {
        Vec::new()
    } else {
        Path::new(from_doc_rel)
            .parent()
            .map(|p| {
                p.to_string_lossy()
                    .split('/')
                    .filter(|s| !s.is_empty() && *s != ".")
                    .map(String::from)
                    .collect()
            })
            .unwrap_or_default()
    };

    for seg in href.trim_start_matches('/').split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other.to_string()),
        }
    }
    parts.join("/")
}

fn closest_indexed_path(missing: &str, index: &RepoIndex) -> Option<String> {
    let missing_file = Path::new(missing)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(missing)
        .to_ascii_lowercase();
    index
        .files
        .iter()
        .find(|f| {
            Path::new(&f.rel_path)
                .file_name()
                .and_then(|s| s.to_str())
                .map(|n| n.eq_ignore_ascii_case(&missing_file))
                .unwrap_or(false)
        })
        .map(|f| f.rel_path.clone())
}

fn validate_mermaid_block(block: &str, idx: usize, issues: &mut Vec<SensorIssue>) {
    let trimmed = block.trim();
    if trimmed.is_empty() {
        issues.push(SensorIssue {
            sensor: "mermaid".to_string(),
            severity: SensorSeverity::Error,
            message: format!("Bloc Mermaid #{idx} vide."),
            suggestion: Some("Supprime le bloc vide ou ajoute un diagramme valide.".to_string()),
        });
        return;
    }

    let first_non_comment = trimmed
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("%%"))
        .unwrap_or("");
    let header_token = first_non_comment.split_whitespace().next().unwrap_or("");
    if !VALID_MERMAID_HEADERS.contains(&header_token) {
        issues.push(SensorIssue {
            sensor: "mermaid".to_string(),
            severity: SensorSeverity::Error,
            message: format!(
                "Bloc Mermaid #{idx} commence par un type non supporté (`{header_token}`)."
            ),
            suggestion: Some(
                "Utilise un type supporté : `flowchart TD`, `flowchart LR`, `sequenceDiagram`, `stateDiagram-v2`, `classDiagram` ou `erDiagram`.".to_string(),
            ),
        });
    }

    let html_tag_re = Regex::new(r"(?i)<(?:br|div|span|script|img|b|i)\b[^>]*>").unwrap();
    if html_tag_re.is_match(trimmed) {
        issues.push(SensorIssue {
            sensor: "mermaid".to_string(),
            severity: SensorSeverity::Error,
            message: format!(
                "Bloc Mermaid #{idx} contient des balises HTML interdites (ex: `<br>`)."
            ),
            suggestion: Some(
                "Supprime toutes les balises HTML dans les labels Mermaid.".to_string(),
            ),
        });
    }

    // Detect unquoted parentheses inside flowchart square-bracket node labels like `A[Foo (bar)]`
    let unquoted_paren_re = Regex::new(r#"[A-Za-z0-9_-]+\[[^"\]]*\([^"\]]*\)[^"\]]*\]"#).unwrap();
    if unquoted_paren_re.is_match(trimmed) {
        issues.push(SensorIssue {
            sensor: "mermaid".to_string(),
            severity: SensorSeverity::Error,
            message: format!(
                "Bloc Mermaid #{idx} contient des parenthèses non quotées dans un label de nœud `[...]`."
            ),
            suggestion: Some(
                "Entoure les labels contenant des parenthèses par des guillemets doubles : `id[\"Label (Détail)\"]`.".to_string(),
            ),
        });
    }
}

/// Runs all 4 deterministic Harness Sensors in < 15 ms with zero LLM calls.
pub fn run_all_sensors(markdown: &str, ctx: &SensorContext<'_>) -> VerificationReport {
    let mut issues = Vec::new();
    let trimmed = markdown.trim();

    // Sensor 3a: Basic conventions
    if trimmed.is_empty() {
        issues.push(SensorIssue {
            sensor: "convention".to_string(),
            severity: SensorSeverity::Error,
            message: "Le corps Markdown généré est vide.".to_string(),
            suggestion: Some("Génère un contenu Markdown complet.".to_string()),
        });
    }

    if ctx.is_root_file && (trimmed.starts_with("---\n") || trimmed.starts_with("---\r\n")) {
        issues.push(SensorIssue {
            sensor: "convention".to_string(),
            severity: SensorSeverity::Error,
            message:
                "Frontmatter YAML interdit dans un fichier racine (README/CHANGELOG/SECURITY)."
                    .to_string(),
            suggestion: Some("Supprime le bloc `--- ... ---` en début de document.".to_string()),
        });
    }

    if !ctx.is_root_file
        && trimmed
            .lines()
            .next()
            .map(str::trim)
            .unwrap_or("")
            .starts_with("# ")
    {
        issues.push(SensorIssue {
            sensor: "convention".to_string(),
            severity: SensorSeverity::Warning,
            message: "Titre `# H1` redondant en début de page (DocNook affiche déjà `title` du frontmatter)."
                .to_string(),
            suggestion: Some("Commence par `##` au lieu de `#`.".to_string()),
        });
    }

    // Sensor 1: Grounding Verifier (check cited file paths against RepoIndex & disk)
    let indexed_set: HashSet<&str> = ctx
        .index
        .files
        .iter()
        .map(|f| f.rel_path.as_str())
        .collect();
    let refs = extract_referenced_file_paths(markdown);
    let mut valid_refs = 0usize;
    for path in &refs {
        let exists = indexed_set.contains(path.as_str())
            || ctx.planned_doc_paths.contains(path)
            || ctx.repo_root.join(path).exists();
        if exists {
            valid_refs += 1;
        } else {
            let suggestion = closest_indexed_path(path, ctx.index)
                .map(|c| format!("Remplacer `{path}` par `{c}` ou supprimer la référence."));
            issues.push(SensorIssue {
                sensor: "grounding".to_string(),
                severity: SensorSeverity::Error,
                message: format!("Chemin de fichier introuvable dans le dépôt : `{path}`."),
                suggestion,
            });
        }
    }
    let grounding_score = if refs.is_empty() {
        100u8
    } else {
        ((valid_refs * 100) / refs.len()).min(100) as u8
    };

    // Sensor 2: Mermaid Structural Validator
    let mermaid_blocks = extract_mermaid_blocks(markdown);
    for (idx, block) in mermaid_blocks.iter().enumerate() {
        validate_mermaid_block(block, idx + 1, &mut issues);
    }

    // Sensor 3b: Internal Relative Link Linter
    if let Some(doc_rel) = ctx.target_rel_path {
        for link in extract_relative_markdown_links(markdown) {
            let resolved = resolve_relative_link_owned(doc_rel, &link);
            let exists = ctx.repo_root.join(&resolved).exists()
                || ctx.planned_doc_paths.contains(&resolved)
                || indexed_set.contains(resolved.as_str());
            if !exists {
                issues.push(SensorIssue {
                    sensor: "links".to_string(),
                    severity: SensorSeverity::Error,
                    message: format!("Lien relatif cassé : `{link}` (résolu vers `{resolved}`)."),
                    suggestion: Some(
                        "Corrige le chemin relatif ou supprime le lien cassé.".to_string(),
                    ),
                });
            }
        }
    }

    // Sensor 4: Human-Content & Deletion Guard
    if let Some(orig) = ctx.original_body {
        for block in extract_manual_blocks(orig) {
            if !markdown.contains(&block) {
                issues.push(SensorIssue {
                    sensor: "manual_guard".to_string(),
                    severity: SensorSeverity::Error,
                    message: "Un bloc protégé `<!-- docnook:manual -->` a été supprimé ou altéré."
                        .to_string(),
                    suggestion: Some(
                        "Conserve tous les blocs `<!-- docnook:manual -->...<!-- /docnook:manual -->` à l'identique.".to_string(),
                    ),
                });
            }
        }

        let instr_lower = ctx.instruction.to_ascii_lowercase();
        let wants_condense = instr_lower.contains("condens")
            || instr_lower.contains("résum")
            || instr_lower.contains("distill")
            || instr_lower.contains("shorten");
        if !wants_condense && orig.len() > 400 && trimmed.len() * 2 < orig.len() {
            issues.push(SensorIssue {
                sensor: "manual_guard".to_string(),
                severity: SensorSeverity::Warning,
                message: format!(
                    "Réduction importante du volume de la page ({} → {} caractères).",
                    orig.len(),
                    trimmed.len()
                ),
                suggestion: Some("Vérifie qu'aucune section utile n'a été perdue.".to_string()),
            });
        }
    }

    let has_errors = issues.iter().any(|i| i.severity == SensorSeverity::Error);
    VerificationReport {
        passed: !has_errors,
        grounding_score,
        checked_refs: refs.len(),
        valid_refs,
        mermaid_blocks: mermaid_blocks.len(),
        issues,
        repair_attempts: 0,
    }
}

/// Builds a compact micro-repair prompt targeting ONLY the exact errors reported by the sensors.
pub fn build_repair_prompt(
    candidate_markdown: &str,
    report: &VerificationReport,
    is_root_file: bool,
    locale: &str,
) -> String {
    let lang = if locale == "en" {
        "Keep the document in English."
    } else {
        "Conserve le document en français."
    };
    let error_lines: Vec<String> = report
        .issues
        .iter()
        .filter(|i| i.severity == SensorSeverity::Error)
        .enumerate()
        .map(|(idx, issue)| {
            if let Some(ref sug) = issue.suggestion {
                format!(
                    "{}. [{}] {} → {}",
                    idx + 1,
                    issue.sensor,
                    issue.message,
                    sug
                )
            } else {
                format!("{}. [{}] {}", idx + 1, issue.sensor, issue.message)
            }
        })
        .collect();

    let fm_rule = if is_root_file {
        "NEVER include YAML frontmatter (`---`)."
    } else {
        "Return ONLY the clean Markdown body (without YAML frontmatter `---`)."
    };

    format!(
        "You are DocNook's deterministic self-repair pass.\n\
        Fix ONLY the verification errors listed below without rewriting unaffected sections.\n\
        {lang}\n\
        {fm_rule}\n\
        Output ONLY the repaired Markdown body — no preamble, no outer ```markdown fence.\n\n\
        VERIFICATION ERRORS TO FIX:\n{}\n\n\
        CURRENT CANDIDATE MARKDOWN:\n{candidate_markdown}",
        error_lines.join("\n")
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::index_repository_with_store;
    use std::fs;
    use tempfile::tempdir;

    #[test]
    fn sensors_catch_hallucinated_paths_broken_mermaid_and_missing_manual_block() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::write(dir.path().join("src/app.rs"), "pub fn main() {}\n").unwrap();
        let idx = index_repository_with_store(dir.path(), &[], None).unwrap();

        let original = "## Intro\n\n<!-- docnook:manual -->\nKeep me!\n<!-- /docnook:manual -->\n";
        let candidate = "## Intro\nSee `src/app.rs` and `src/fake_module.rs`.\n\n```mermaid\nflowchart TD\n  A[Start (bad)] --> B\n```\n";

        let report = run_all_sensors(
            candidate,
            &SensorContext {
                repo_root: dir.path(),
                index: &idx,
                target_rel_path: Some("docs/guide.md"),
                is_root_file: false,
                original_body: Some(original),
                instruction: "update",
                planned_doc_paths: &HashSet::new(),
            },
        );

        assert!(!report.passed);
        assert_eq!(report.checked_refs, 2);
        assert_eq!(report.valid_refs, 1);
        assert_eq!(report.grounding_score, 50);
        assert!(report.issues.iter().any(|i| i.sensor == "grounding"));
        assert!(report.issues.iter().any(|i| i.sensor == "mermaid"));
        assert!(report.issues.iter().any(|i| i.sensor == "manual_guard"));

        let (repaired, count) = restore_missing_manual_blocks(original, candidate);
        assert_eq!(count, 1);
        assert!(repaired.contains("Keep me!"));
    }
}
