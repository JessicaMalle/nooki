use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use globset::{Glob, GlobSet, GlobSetBuilder};
use ignore::WalkBuilder;

const MAX_INDEXABLE_FILE_BYTES: u64 = 512 * 1024;
const MAX_SCANNED_FILES: usize = 4_000;

#[derive(Debug, Clone)]
pub struct ScannedFile {
    pub abs_path: PathBuf,
    pub rel_path: String,
    pub language: String,
    pub size_bytes: u64,
    pub mtime_secs: i64,
    pub is_entrypoint: bool,
}

fn is_ignored_dir_name(name: &str) -> bool {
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
            | ".nuxt"
            | ".svelte-kit"
            | ".venv"
            | "venv"
            | "vendor"
            | "__pycache__"
            | ".turbo"
            | ".cache"
            | ".idea"
            | ".vscode"
    )
}

fn is_noisy_filename(name: &str) -> bool {
    matches!(
        name,
        "package-lock.json"
            | "Cargo.lock"
            | "pnpm-lock.yaml"
            | "yarn.lock"
            | "bun.lockb"
            | "poetry.lock"
            | "uv.lock"
            | "go.sum"
            | ".DS_Store"
    )
}

pub fn is_sensitive_path(rel_path: &str) -> bool {
    let lower = rel_path.to_ascii_lowercase();
    let file_name = Path::new(&lower)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    file_name == ".env"
        || (file_name.starts_with(".env.")
            && !file_name.ends_with(".example")
            && !file_name.ends_with(".sample"))
        || file_name.ends_with(".pem")
        || file_name.ends_with(".key")
        || file_name.ends_with(".p12")
        || file_name.starts_with("id_rsa")
        || file_name.starts_with("id_ed25519")
        || file_name == ".npmrc"
        || file_name == ".netrc"
        || lower.starts_with(".git/")
}

pub fn detect_language(rel_path: &str) -> Option<&'static str> {
    let file_name = Path::new(rel_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let lower_name = file_name.to_ascii_lowercase();
    if lower_name == "dockerfile" || lower_name.starts_with("dockerfile.") {
        return Some("dockerfile");
    }
    if lower_name == "makefile" {
        return Some("makefile");
    }

    let ext = Path::new(rel_path)
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.to_ascii_lowercase())?;

    match ext.as_str() {
        "rs" => Some("rust"),
        "ts" | "mts" | "cts" => Some("typescript"),
        "tsx" => Some("tsx"),
        "js" | "mjs" | "cjs" => Some("javascript"),
        "jsx" => Some("jsx"),
        "py" | "pyi" => Some("python"),
        "go" => Some("go"),
        "sql" => Some("sql"),
        "md" | "mdx" => Some("markdown"),
        "json" | "jsonc" => Some("json"),
        "toml" => Some("toml"),
        "yaml" | "yml" => Some("yaml"),
        "swift" => Some("swift"),
        "java" => Some("java"),
        "kt" | "kts" => Some("kotlin"),
        "c" | "h" => Some("c"),
        "cc" | "cpp" | "cxx" | "hpp" => Some("cpp"),
        "cs" => Some("csharp"),
        "rb" => Some("ruby"),
        "php" => Some("php"),
        "sh" | "bash" | "zsh" => Some("shell"),
        "css" | "scss" => Some("css"),
        "html" | "htm" => Some("html"),
        "graphql" | "gql" => Some("graphql"),
        "proto" => Some("protobuf"),
        _ => None,
    }
}

pub fn is_entrypoint_path(rel_path: &str) -> bool {
    let norm = rel_path.replace('\\', "/");
    let file_name = Path::new(&norm)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    matches!(
        file_name,
        "main.rs"
            | "lib.rs"
            | "App.tsx"
            | "App.jsx"
            | "main.tsx"
            | "main.ts"
            | "index.ts"
            | "index.tsx"
            | "server.ts"
            | "server.js"
            | "app.py"
            | "main.py"
            | "__init__.py"
            | "main.go"
            | "Cargo.toml"
            | "package.json"
            | "pyproject.toml"
            | "go.mod"
            | "Dockerfile"
            | "docker-compose.yml"
            | "docker-compose.yaml"
            | "docnook.json"
            | "README.md"
    )
}

fn build_custom_ignore_set(patterns: &[String]) -> Option<GlobSet> {
    if patterns.is_empty() {
        return None;
    }
    let mut builder = GlobSetBuilder::new();
    let mut added = false;
    for pat in patterns {
        let trimmed = pat.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Ok(glob) = Glob::new(trimmed) {
            builder.add(glob);
            added = true;
        }
    }
    if added {
        builder.build().ok()
    } else {
        None
    }
}

pub fn scan_repo_files(repo_root: &Path, extra_ignore_globs: &[String]) -> Vec<ScannedFile> {
    let custom_ignore = build_custom_ignore_set(extra_ignore_globs);
    let mut files = Vec::new();

    let mut builder = WalkBuilder::new(repo_root);
    builder
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .ignore(true)
        .parents(false)
        .max_depth(Some(10))
        .filter_entry(|entry| {
            let name = entry.file_name().to_string_lossy();
            if entry.file_type().map(|ft| ft.is_dir()).unwrap_or(false) {
                !is_ignored_dir_name(&name)
            } else {
                !is_noisy_filename(&name)
            }
        });

    for entry in builder.build().flatten() {
        if !entry.file_type().map(|ft| ft.is_file()).unwrap_or(false) {
            continue;
        }
        let abs_path = entry.into_path();
        let Ok(rel) = abs_path.strip_prefix(repo_root) else {
            continue;
        };
        let rel_path = rel.to_string_lossy().replace('\\', "/");
        if rel_path.is_empty() || is_sensitive_path(&rel_path) {
            continue;
        }
        if let Some(ref set) = custom_ignore {
            if set.is_match(&rel_path) {
                continue;
            }
        }
        let Some(language) = detect_language(&rel_path) else {
            continue;
        };

        let Ok(meta) = fs::metadata(&abs_path) else {
            continue;
        };
        let size_bytes = meta.len();
        if size_bytes == 0 || size_bytes > MAX_INDEXABLE_FILE_BYTES {
            continue;
        }
        let mtime_secs = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);

        files.push(ScannedFile {
            abs_path,
            is_entrypoint: is_entrypoint_path(&rel_path),
            rel_path,
            language: language.to_string(),
            size_bytes,
            mtime_secs,
        });

        if files.len() >= MAX_SCANNED_FILES {
            break;
        }
    }

    files.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
    files
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn respects_gitignore_and_filters_secrets() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".git")).unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("ignored_dir")).unwrap();
        fs::write(
            dir.path().join(".gitignore"),
            "ignored_dir/\n*.generated.ts\n",
        )
        .unwrap();
        fs::write(dir.path().join("src/app.ts"), "export const ok = 1;\n").unwrap();
        fs::write(
            dir.path().join("src/foo.generated.ts"),
            "export const x = 2;\n",
        )
        .unwrap();
        fs::write(
            dir.path().join("ignored_dir/skip.ts"),
            "export const y = 3;\n",
        )
        .unwrap();
        fs::write(dir.path().join(".env"), "SECRET=123\n").unwrap();
        fs::write(dir.path().join("package-lock.json"), "{}\n").unwrap();

        let scanned = scan_repo_files(dir.path(), &[]);
        let paths: Vec<&str> = scanned.iter().map(|f| f.rel_path.as_str()).collect();
        assert!(paths.contains(&"src/app.ts"));
        assert!(!paths.contains(&"src/foo.generated.ts"));
        assert!(!paths.contains(&"ignored_dir/skip.ts"));
        assert!(!paths.contains(&".env"));
        assert!(!paths.contains(&"package-lock.json"));
    }
}
