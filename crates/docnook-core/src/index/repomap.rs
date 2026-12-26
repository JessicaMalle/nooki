use std::collections::{HashMap, HashSet};
use std::path::Path;

use crate::index::IndexedFile;

fn resolve_import_to_path(
    from_file: &str,
    import_spec: &str,
    path_set: &HashSet<&str>,
    stem_lookup: &HashMap<String, Vec<&str>>,
) -> Option<String> {
    let from_dir = Path::new(from_file)
        .parent()
        .unwrap_or_else(|| Path::new(""));

    // 1. TS/JS alias `@/foo/bar` -> `src/foo/bar.*`
    if let Some(rest) = import_spec.strip_prefix("@/") {
        for candidate in expand_module_candidates(&format!("src/{rest}")) {
            if path_set.contains(candidate.as_str()) {
                return Some(candidate);
            }
        }
    }

    // 2. Relative imports (`./foo`, `../bar`)
    if import_spec.starts_with("./") || import_spec.starts_with("../") {
        let from_dir_str = from_dir.to_string_lossy();
        let mut parts: Vec<&str> = from_dir_str
            .split('/')
            .filter(|s| !s.is_empty() && *s != ".")
            .collect();
        for seg in import_spec.split('/') {
            match seg {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                other => parts.push(other),
            }
        }
        let joined = parts.join("/");
        for candidate in expand_module_candidates(&joined) {
            if path_set.contains(candidate.as_str()) {
                return Some(candidate);
            }
        }
    }

    // 3. Rust `mod::foo` sibling lookup
    if let Some(mod_name) = import_spec.strip_prefix("mod::") {
        let base = if from_dir.as_os_str().is_empty() {
            mod_name.to_string()
        } else {
            format!(
                "{}/{mod_name}",
                from_dir.to_string_lossy().replace('\\', "/")
            )
        };
        for candidate in [format!("{base}.rs"), format!("{base}/mod.rs")] {
            if path_set.contains(candidate.as_str()) {
                return Some(candidate);
            }
        }
    }

    // 4. Rust `crate::a::b` or `docnook_core::a::b` -> look up module segment
    if import_spec.contains("::") {
        let parts: Vec<&str> = import_spec
            .split("::")
            .map(|s| s.trim_matches(|c| c == '{' || c == '}' || c == '*'))
            .filter(|s| !s.is_empty() && !matches!(*s, "crate" | "self" | "super" | "std"))
            .collect();
        for seg in parts.iter().take(3) {
            if let Some(matches) = stem_lookup.get(&seg.to_ascii_lowercase()) {
                if let Some(best) = matches
                    .iter()
                    .find(|p| p.ends_with(".rs") && **p != from_file)
                {
                    return Some((*best).to_string());
                }
            }
        }
    }

    // 5. Python dotted import `a.b.c`
    if import_spec.contains('.') && !import_spec.contains('/') {
        let as_path = import_spec.trim_start_matches('.').replace('.', "/");
        for candidate in [format!("{as_path}.py"), format!("{as_path}/__init__.py")] {
            if path_set.contains(candidate.as_str()) {
                return Some(candidate);
            }
        }
    }

    None
}

fn expand_module_candidates(base: &str) -> Vec<String> {
    let clean = base.trim_end_matches('/');
    vec![
        clean.to_string(),
        format!("{clean}.ts"),
        format!("{clean}.tsx"),
        format!("{clean}.js"),
        format!("{clean}.jsx"),
        format!("{clean}.rs"),
        format!("{clean}.py"),
        format!("{clean}/index.ts"),
        format!("{clean}/index.tsx"),
        format!("{clean}/index.js"),
        format!("{clean}/mod.rs"),
    ]
}

pub fn build_dependency_graph(files: &[IndexedFile]) -> Vec<(String, String)> {
    let path_set: HashSet<&str> = files.iter().map(|f| f.rel_path.as_str()).collect();
    let mut stem_lookup: HashMap<String, Vec<&str>> = HashMap::new();
    for f in files {
        if let Some(stem) = Path::new(&f.rel_path).file_stem().and_then(|s| s.to_str()) {
            stem_lookup
                .entry(stem.to_ascii_lowercase())
                .or_default()
                .push(f.rel_path.as_str());
        }
        if let Some(parent_name) = Path::new(&f.rel_path)
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|s| s.to_str())
        {
            if f.rel_path.ends_with("/mod.rs")
                || f.rel_path.ends_with("/index.ts")
                || f.rel_path.ends_with("/index.tsx")
            {
                stem_lookup
                    .entry(parent_name.to_ascii_lowercase())
                    .or_default()
                    .push(f.rel_path.as_str());
            }
        }
    }

    let mut edges = Vec::new();
    let mut seen: HashSet<(String, String)> = HashSet::new();

    for f in files {
        for imp in &f.imports {
            if let Some(target) = resolve_import_to_path(&f.rel_path, imp, &path_set, &stem_lookup)
            {
                if target != f.rel_path && seen.insert((f.rel_path.clone(), target.clone())) {
                    edges.push((f.rel_path.clone(), target));
                }
            }
        }
    }

    edges
}

/// Computes Personalized PageRank over the file dependency graph, boosted by entrypoints
/// and recently changed code files.
pub fn compute_pagerank(
    files: &[IndexedFile],
    edges: &[(String, String)],
    recent_code_files: &[String],
) -> HashMap<String, f64> {
    let n = files.len();
    if n == 0 {
        return HashMap::new();
    }

    let recent_set: HashSet<&str> = recent_code_files.iter().map(String::as_str).collect();
    let idx_map: HashMap<&str, usize> = files
        .iter()
        .enumerate()
        .map(|(i, f)| (f.rel_path.as_str(), i))
        .collect();

    let mut outgoing: Vec<Vec<usize>> = vec![Vec::new(); n];
    for (from, to) in edges {
        if let (Some(&u), Some(&v)) = (idx_map.get(from.as_str()), idx_map.get(to.as_str())) {
            outgoing[u].push(v);
        }
    }

    // Personalization vector favors entrypoints, code hubs, and recently changed files
    let mut personal = vec![1.0_f64; n];
    for (i, f) in files.iter().enumerate() {
        let mut weight = 1.0_f64;
        if f.is_entrypoint {
            weight += 2.5;
        }
        if recent_set.contains(f.rel_path.as_str()) {
            weight += 2.0;
        }
        if !f.symbols.is_empty() {
            weight += (f.symbols.len().min(20) as f64) * 0.1;
        }
        if f.language == "markdown"
            || f.rel_path.contains(".test.")
            || f.rel_path.contains("__tests__")
        {
            weight *= 0.35;
        }
        personal[i] = weight;
    }
    let total_p: f64 = personal.iter().sum();
    for p in &mut personal {
        *p /= total_p.max(1e-9);
    }

    let mut ranks = personal.clone();
    let damping = 0.85_f64;

    for _ in 0..20 {
        let mut next = vec![0.0_f64; n];
        let mut dangling_sum = 0.0_f64;

        for i in 0..n {
            if outgoing[i].is_empty() {
                dangling_sum += ranks[i];
            } else {
                let share = damping * ranks[i] / (outgoing[i].len() as f64);
                for &target in &outgoing[i] {
                    next[target] += share;
                }
            }
        }

        for i in 0..n {
            next[i] += (1.0 - damping + damping * dangling_sum) * personal[i];
        }
        ranks = next;
    }

    files
        .iter()
        .enumerate()
        .map(|(i, f)| (f.rel_path.clone(), ranks[i]))
        .collect()
}

/// Renders a token-budgeted RepoMap ordered by PageRank (with optional focus paths boosted first).
pub fn render_repo_map(
    files: &[IndexedFile],
    ranks: &HashMap<String, f64>,
    focus_paths: &[String],
    max_chars: usize,
) -> String {
    let focus_set: HashSet<&str> = focus_paths.iter().map(String::as_str).collect();
    let mut ordered: Vec<&IndexedFile> =
        files.iter().filter(|f| f.language != "markdown").collect();

    ordered.sort_by(|a, b| {
        let a_boost = if focus_set.contains(a.rel_path.as_str()) {
            10.0
        } else {
            0.0
        };
        let b_boost = if focus_set.contains(b.rel_path.as_str()) {
            10.0
        } else {
            0.0
        };
        let sa = ranks.get(&a.rel_path).copied().unwrap_or(0.0) + a_boost;
        let sb = ranks.get(&b.rel_path).copied().unwrap_or(0.0) + b_boost;
        sb.partial_cmp(&sa)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| a.rel_path.cmp(&b.rel_path))
    });

    let mut out = String::new();
    for file in ordered {
        let mut block = format!(
            "{} ({}, {}L{})",
            file.rel_path,
            file.language,
            file.line_count,
            if file.is_entrypoint {
                ", entrypoint"
            } else {
                ""
            }
        );

        let public_syms: Vec<_> = file
            .symbols
            .iter()
            .filter(|s| s.is_public)
            .take(10)
            .collect();
        let display_syms = if !public_syms.is_empty() {
            public_syms
        } else {
            file.symbols.iter().take(6).collect()
        };

        for sym in display_syms {
            block.push_str(&format!(
                "\n  L{}: [{}] {}",
                sym.line, sym.kind, sym.signature
            ));
        }
        block.push('\n');

        if out.len() + block.len() > max_chars {
            if out.len() + 60 <= max_chars {
                out.push_str("... [remaining files omitted for token budget]\n");
            }
            break;
        }
        out.push_str(&block);
    }

    out.trim_end().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::index::ast::IndexedSymbol;

    #[test]
    fn pagerank_elevates_shared_hub_modules() {
        let files = vec![
            IndexedFile {
                rel_path: "src/core.ts".to_string(),
                language: "typescript".to_string(),
                size_bytes: 100,
                mtime_secs: 1,
                content_hash: "h1".to_string(),
                line_count: 40,
                is_entrypoint: false,
                symbols: vec![IndexedSymbol {
                    name: "runCore".to_string(),
                    kind: "function".to_string(),
                    signature: "export function runCore()".to_string(),
                    line: 1,
                    is_public: true,
                }],
                imports: vec![],
            },
            IndexedFile {
                rel_path: "src/a.ts".to_string(),
                language: "typescript".to_string(),
                size_bytes: 50,
                mtime_secs: 1,
                content_hash: "h2".to_string(),
                line_count: 10,
                is_entrypoint: false,
                symbols: vec![],
                imports: vec!["./core".to_string()],
            },
            IndexedFile {
                rel_path: "src/b.ts".to_string(),
                language: "typescript".to_string(),
                size_bytes: 50,
                mtime_secs: 1,
                content_hash: "h3".to_string(),
                line_count: 10,
                is_entrypoint: false,
                symbols: vec![],
                imports: vec!["./core".to_string()],
            },
        ];

        let edges = build_dependency_graph(&files);
        assert_eq!(edges.len(), 2);
        let ranks = compute_pagerank(&files, &edges, &[]);
        assert!(ranks["src/core.ts"] > ranks["src/a.ts"]);
        assert!(ranks["src/core.ts"] > ranks["src/b.ts"]);

        let map = render_repo_map(&files, &ranks, &[], 2000);
        assert!(map.starts_with("src/core.ts"));
        assert!(map.contains("export function runCore()"));
    }
}
