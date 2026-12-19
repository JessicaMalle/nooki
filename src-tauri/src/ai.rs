use std::fs;
use std::path::Path;
use std::process::{Output, Stdio};
use std::time::Duration;

use tokio::process::Command;
use walkdir::WalkDir;

use crate::docs::{load_manifest, parse_frontmatter, read_doc_page};
use crate::git::{enriched_path, redact_secrets};
use crate::models::{AiConfig, AiDocResult, AiProvider, CliAvailability};

const HTTP_TIMEOUT: Duration = Duration::from_secs(30);
const CLI_TIMEOUT: Duration = Duration::from_secs(120);

async fn command_output(command: &mut Command, label: &str) -> Result<Output, String> {
    tokio::time::timeout(CLI_TIMEOUT, command.output())
        .await
        .map_err(|_| format!("Délai dépassé pour {label}"))?
        .map_err(|e| format!("Échec exécution {label}: {e}"))
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(HTTP_TIMEOUT)
        .build()
        .map_err(|e| format!("Impossible de configurer le client HTTP: {e}"))
}

fn find_binary(name: &str) -> Option<String> {
    let home = std::env::var("HOME").unwrap_or_default();
    let local_bin = Path::new(&home).join(".local").join("bin").join(name);
    if local_bin.is_file() {
        return Some(local_bin.to_string_lossy().to_string());
    }
    for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        let candidate = Path::new(dir).join(name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    let path_var = std::env::var("PATH").unwrap_or_default();
    for dir in std::env::split_paths(&path_var) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let candidate = dir.join(name);
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    None
}

fn parse_agy_models_output(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("Fetching"))
        .map(|l| l.split('\t').next().unwrap_or(l).trim().to_string())
        .filter(|id| !id.is_empty())
        .collect()
}

fn model_doc_preference_score(model_name: &str) -> i32 {
    let lower = model_name.to_lowercase();
    let mut score = 500;
    // Prefer capable yet responsive models for documentation writing
    if lower.contains("flash") && !lower.contains("lite") {
        score = 20;
    } else if lower.contains("carbon") {
        score = 25;
    } else if lower.contains("sonnet") {
        score = 30;
    } else if lower.contains("hydrogen") {
        score = 35;
    } else if lower.contains("flash-lite") || lower.contains("flash_lite") {
        score = 45;
    } else if lower.contains("haiku") {
        score = 50;
    } else if lower.contains("neon") {
        score = 60;
    } else if lower.contains("-mini") || lower.contains("_mini") {
        score = 55;
    } else if lower.contains("pro") || lower.contains("opus") {
        score = 90;
    }

    if lower.contains("-low") || lower.contains("(low)") {
        score -= 5;
    } else if lower.contains("-high") || lower.contains("(high)") {
        score += 10;
    }
    score
}

fn pick_best_doc_model(models: &[String]) -> String {
    models
        .iter()
        .map(|m| m.trim())
        .filter(|m| !m.is_empty())
        .min_by_key(|m| model_doc_preference_score(m))
        .map(String::from)
        .unwrap_or_else(|| "gemini-4-hydrogen-low".to_string())
}

pub async fn detect_agy_default_model() -> String {
    let Some(bin) = find_binary("agy") else {
        return "gemini-4-hydrogen-low".to_string();
    };
    let home = std::env::var("HOME").unwrap_or_default();
    let mut command = Command::new(bin);
    command
        .arg("models")
        .env("HOME", &home)
        .env("PATH", enriched_path());
    let out = command_output(&mut command, "agy models").await;

    if let Ok(output) = out {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout);
            let list = parse_agy_models_output(&text);
            if !list.is_empty() {
                return pick_best_doc_model(&list);
            }
        }
    }
    "gemini-4-hydrogen-low".to_string()
}

pub fn detect_vibe_active_model() -> String {
    let home = std::env::var("HOME").unwrap_or_default();
    let cfg_path = Path::new(&home).join(".vibe").join("config.toml");
    if let Ok(raw) = fs::read_to_string(&cfg_path) {
        for line in raw.lines() {
            let trimmed = line.trim();
            if let Some(rest) = trimmed.strip_prefix("active_model") {
                if let Some((_, val)) = rest.split_once('=') {
                    let model = val.trim().trim_matches(|c| c == '"' || c == '\'').trim();
                    if !model.is_empty() {
                        return model.to_string();
                    }
                }
            }
        }
    }
    "mistral-medium-3.5".to_string()
}

pub async fn check_cli_availability() -> CliAvailability {
    let agy_available = find_binary("agy").is_some();
    let claude_available = find_binary("claude").is_some();
    let vibe_available = find_binary("vibe").is_some();
    let agy_default_model = if agy_available {
        detect_agy_default_model().await
    } else {
        "gemini-4-hydrogen-low".to_string()
    };
    let vibe_default_model = detect_vibe_active_model();

    CliAvailability {
        agy_available,
        claude_available,
        vibe_available,
        agy_default_model,
        claude_default_model: "sonnet".to_string(),
        vibe_default_model,
        gemini_default_model: "gemini-2.5-flash".to_string(),
        anthropic_default_model: "claude-sonnet-4-5".to_string(),
        openai_default_model: "gpt-4.1-mini".to_string(),
        mistral_default_model: "mistral-medium-latest".to_string(),
    }
}

pub fn resolve_effective_model(ai: &AiConfig, agy_default: &str, vibe_default: &str) -> String {
    let custom = ai.model.split('\t').next().unwrap_or(&ai.model).trim();
    if !custom.is_empty() {
        return custom.to_string();
    }
    match ai.provider {
        AiProvider::Agy => agy_default.trim().to_string(),
        AiProvider::Claude => "sonnet".to_string(),
        AiProvider::Vibe => vibe_default.trim().to_string(),
        AiProvider::GeminiApi => "gemini-2.5-flash".to_string(),
        AiProvider::AnthropicApi => "claude-sonnet-4-5".to_string(),
        AiProvider::OpenAiApi => "gpt-4.1-mini".to_string(),
        AiProvider::MistralApi => "mistral-medium-latest".to_string(),
    }
}

fn provider_label(p: &AiProvider) -> &'static str {
    match p {
        AiProvider::Agy => "Antigravity (agy)",
        AiProvider::Claude => "Claude CLI",
        AiProvider::Vibe => "Mistral Vibe",
        AiProvider::GeminiApi => "Gemini API",
        AiProvider::AnthropicApi => "Anthropic API",
        AiProvider::OpenAiApi => "OpenAI API",
        AiProvider::MistralApi => "Mistral API",
    }
}

fn truncate_utf8(mut text: String, max_bytes: usize, suffix: &str) -> String {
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

/// Builds a concise, high-signal repository snapshot (tree + key config/manifest files)
/// so both CLI agents and API models can write grounded, accurate documentation.
pub fn collect_repo_context(repo_root: &Path) -> String {
    let mut parts: Vec<String> = Vec::new();

    // 1. Repository tree (bounded to 120 files, ignoring build/vendor dirs)
    let mut tree_lines: Vec<String> = Vec::new();
    for entry in WalkDir::new(repo_root)
        .max_depth(4)
        .into_iter()
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            !matches!(
                name.as_ref(),
                ".git"
                    | "node_modules"
                    | "target"
                    | "dist"
                    | "build"
                    | ".next"
                    | ".venv"
                    | "vendor"
            )
        })
        .flatten()
    {
        if entry.file_type().is_file() {
            if let Ok(rel) = entry.path().strip_prefix(repo_root) {
                tree_lines.push(rel.to_string_lossy().replace('\\', "/"));
                if tree_lines.len() >= 120 {
                    break;
                }
            }
        }
    }
    tree_lines.sort();
    parts.push(format!("REPOSITORY FILES:\n{}", tree_lines.join("\n")));

    // 2. Key project metadata files
    let key_files = [
        "docs/docnook.json",
        "README.md",
        "package.json",
        "Cargo.toml",
        "src-tauri/Cargo.toml",
        "pyproject.toml",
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

    truncate_utf8(parts.join("\n\n"), 20_000, "\n... [context truncated]")
}

fn build_edit_page_prompt(
    repo_root: &Path,
    rel_path: &str,
    current_body: &str,
    is_root_file: bool,
    instruction: &str,
    locale: &str,
    is_cli_agent: bool,
) -> String {
    let lang_hint = if locale == "en" {
        "Write in clear, concise English (unless the user explicitly asks for another language)."
    } else {
        "Rédige en français clair et structuré (sauf si l'utilisateur demande explicitement une autre langue)."
    };

    let repo_ctx = collect_repo_context(repo_root);
    let cli_hint = if is_cli_agent {
        "You are running inside the repository directory and may read source files if needed, BUT DO NOT modify any files on disk yourself. Only output the final Markdown content."
    } else {
        "Base your response strictly on the provided repository context and current page content."
    };

    let frontmatter_rule = if is_root_file {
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
        2. Use clean GitHub-Flavored Markdown (GFM): headings (## / ###), tables, fenced code blocks with language tags, and GitHub-native callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`).\n\
        3. Output ONLY the updated Markdown document body — no preamble, no explanation, no wrapping ```markdown fence.\n\n\
        TARGET FILE: {rel_path}\n\
        USER INSTRUCTION:\n{instruction}\n\n\
        CURRENT PAGE CONTENT:\n{current_body}\n\n\
        {repo_ctx}"
    )
}

fn build_generate_page_prompt(
    repo_root: &Path,
    section_dir: &str,
    instruction: &str,
    locale: &str,
    is_cli_agent: bool,
) -> String {
    let lang_hint = if locale == "en" {
        "Write in clear, concise English (unless the user explicitly asks for another language)."
    } else {
        "Rédige en français clair et structuré (sauf si l'utilisateur demande explicitement une autre langue)."
    };

    let manifest_info = load_manifest(repo_root)
        .and_then(|m| serde_json::to_string_pretty(&m).ok())
        .unwrap_or_else(|| "Not initialized yet".to_string());

    let repo_ctx = collect_repo_context(repo_root);
    let cli_hint = if is_cli_agent {
        "You are running inside the repository directory and may inspect source files to ground the documentation, BUT DO NOT write or edit any files on disk yourself. Only return the Markdown document in stdout."
    } else {
        "Ground all details in the provided repository snapshot."
    };

    format!(
        "You are DocNook's technical documentation architect.\n\
        {cli_hint}\n\
        {lang_hint}\n\n\
        TASK: Generate a complete, well-structured DocNook documentation page for folder `{section_dir}`.\n\n\
        STRICT DOCNOOK FORMAT:\n\
        1. Start with a valid YAML frontmatter block containing `title`, `icon` (single emoji), `status: draft`, `order: 20`, and `tags` (2-4 short lowercase tags).\n\
        2. Follow immediately with clean GitHub-Flavored Markdown: headings (## / ###), GFM tables, fenced code blocks with language tags, and GitHub-native callouts (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]`).\n\
        3. Do NOT repeat the page title as an `# H1` heading since DocNook renders the frontmatter `title` as the page header.\n\
        4. Output ONLY the raw Markdown file (starting with `---`) — no preamble, no explanation, no outer ```markdown fence.\n\n\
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

async fn invoke_agy(prompt: &str, model: &str, repo_path: &Path) -> Result<String, String> {
    let bin = find_binary("agy")
        .ok_or_else(|| "CLI `agy` introuvable dans ~/.local/bin ou PATH".to_string())?;
    let home = std::env::var("HOME").unwrap_or_default();

    let mut command = Command::new(bin);
    command
        .current_dir(repo_path)
        .args(["--model", model, "-p", prompt])
        .env("HOME", home)
        .env("PATH", enriched_path());
    let output = command_output(&mut command, "agy").await?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() && !stdout.is_empty() {
        Ok(stdout)
    } else {
        Err(redact_secrets(&format!(
            "agy a échoué ({}): {}",
            output.status,
            if !stderr.is_empty() { stderr } else { stdout }
        )))
    }
}

async fn invoke_claude(prompt: &str, model: &str, repo_path: &Path) -> Result<String, String> {
    let bin = find_binary("claude")
        .ok_or_else(|| "CLI `claude` introuvable dans ~/.local/bin ou PATH".to_string())?;
    let home = std::env::var("HOME").unwrap_or_default();

    let mut command = Command::new(bin);
    command
        .current_dir(repo_path)
        .args(["--model", model, "-p", prompt])
        .env("HOME", home)
        .env("PATH", enriched_path());
    let output = command_output(&mut command, "claude").await?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() && !stdout.is_empty() {
        Ok(stdout)
    } else {
        Err(redact_secrets(&format!(
            "claude a échoué ({}): {}",
            output.status,
            if !stderr.is_empty() { stderr } else { stdout }
        )))
    }
}

async fn invoke_gemini_api(prompt: &str, model: &str, api_key: &str) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("Clé API Gemini manquante dans les réglages".to_string());
    }
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent",
        model
    );
    let body = serde_json::json!({
        "contents": [{ "parts": [{ "text": prompt }] }],
        "generationConfig": { "temperature": 0.25 }
    });
    let client = http_client()?;
    let res = client
        .post(&url)
        .header("x-goog-api-key", api_key.trim())
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Erreur réseau Gemini API: {}",
                redact_secrets(&e.to_string())
            )
        })?;
    let status = res.status();
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse Gemini illisible: {e}"))?;
    if !status.is_success() {
        return Err(format!("Gemini API ({status}): {val}"));
    }
    val["candidates"][0]["content"]["parts"][0]["text"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| format!("Format réponse Gemini inattendu: {val}"))
}

async fn invoke_anthropic_api(prompt: &str, model: &str, api_key: &str) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("Clé API Anthropic manquante dans les réglages".to_string());
    }
    let body = serde_json::json!({
        "model": model,
        "max_tokens": 4096,
        "temperature": 0.25,
        "messages": [{ "role": "user", "content": prompt }]
    });
    let client = http_client()?;
    let res = client
        .post("https://api.anthropic.com/v1/messages")
        .header("x-api-key", api_key.trim())
        .header("anthropic-version", "2023-06-01")
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Erreur réseau Anthropic API: {}",
                redact_secrets(&e.to_string())
            )
        })?;
    let status = res.status();
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse Anthropic illisible: {e}"))?;
    if !status.is_success() {
        return Err(format!("Anthropic API ({status}): {val}"));
    }
    val["content"][0]["text"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| format!("Format réponse Anthropic inattendu: {val}"))
}

async fn invoke_openai_api(prompt: &str, model: &str, api_key: &str) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("Clé API OpenAI manquante dans les réglages".to_string());
    }
    let body = serde_json::json!({
        "model": model,
        "temperature": 0.25,
        "messages": [{ "role": "user", "content": prompt }]
    });
    let client = http_client()?;
    let res = client
        .post("https://api.openai.com/v1/chat/completions")
        .bearer_auth(api_key.trim())
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Erreur réseau OpenAI API: {}",
                redact_secrets(&e.to_string())
            )
        })?;
    let status = res.status();
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse OpenAI illisible: {e}"))?;
    if !status.is_success() {
        return Err(format!("OpenAI API ({status}): {val}"));
    }
    val["choices"][0]["message"]["content"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| format!("Format réponse OpenAI inattendu: {val}"))
}

async fn invoke_vibe(
    prompt: &str,
    custom_model: Option<&str>,
    repo_path: &Path,
) -> Result<String, String> {
    let bin = find_binary("vibe").ok_or_else(|| {
        "CLI `vibe` (Mistral Vibe) introuvable dans ~/.local/bin ou PATH".to_string()
    })?;
    let home = std::env::var("HOME").unwrap_or_default();

    let mut cmd = Command::new(bin);
    cmd.current_dir(repo_path)
        .stdin(Stdio::null())
        .args([
            "--trust",
            "--agent",
            "ask",
            "--output",
            "text",
            "--disabled-tools",
            "write_file",
            "--disabled-tools",
            "edit",
            "--disabled-tools",
            "bash",
            "-p",
            prompt,
        ])
        .env("HOME", home)
        .env("PATH", enriched_path());

    if let Some(m) = custom_model {
        let trimmed = m.trim();
        if !trimmed.is_empty() {
            cmd.env("VIBE_ACTIVE_MODEL", trimmed);
        }
    }

    let output = command_output(&mut cmd, "vibe").await?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() && !stdout.is_empty() {
        Ok(stdout)
    } else {
        Err(redact_secrets(&format!(
            "vibe a échoué ({}): {}",
            output.status,
            if !stderr.is_empty() { stderr } else { stdout }
        )))
    }
}

async fn invoke_mistral_api(prompt: &str, model: &str, api_key: &str) -> Result<String, String> {
    if api_key.trim().is_empty() {
        return Err("Clé API Mistral manquante dans les réglages".to_string());
    }
    let body = serde_json::json!({
        "model": model,
        "temperature": 0.25,
        "messages": [{ "role": "user", "content": prompt }]
    });
    let client = http_client()?;
    let res = client
        .post("https://api.mistral.ai/v1/chat/completions")
        .bearer_auth(api_key.trim())
        .json(&body)
        .send()
        .await
        .map_err(|e| {
            format!(
                "Erreur réseau Mistral API: {}",
                redact_secrets(&e.to_string())
            )
        })?;
    let status = res.status();
    let val: serde_json::Value = res
        .json()
        .await
        .map_err(|e| format!("Réponse Mistral illisible: {e}"))?;
    if !status.is_success() {
        return Err(format!("Mistral API ({status}): {val}"));
    }
    val["choices"][0]["message"]["content"]
        .as_str()
        .map(String::from)
        .ok_or_else(|| format!("Format réponse Mistral inattendu: {val}"))
}

async fn dispatch_provider(
    ai: &AiConfig,
    prompt: &str,
    repo_root: &Path,
) -> Result<(String, String), String> {
    let agy_default = if ai.provider == AiProvider::Agy && ai.model.trim().is_empty() {
        detect_agy_default_model().await
    } else {
        "gemini-4-hydrogen-low".to_string()
    };
    let vibe_default = detect_vibe_active_model();
    let model = resolve_effective_model(ai, &agy_default, &vibe_default);

    let raw = match ai.provider {
        AiProvider::Agy => invoke_agy(prompt, &model, repo_root).await?,
        AiProvider::Claude => invoke_claude(prompt, &model, repo_root).await?,
        AiProvider::Vibe => {
            let custom = if ai.model.trim().is_empty() {
                None
            } else {
                Some(ai.model.trim())
            };
            invoke_vibe(prompt, custom, repo_root).await?
        }
        AiProvider::GeminiApi => invoke_gemini_api(prompt, &model, &ai.api_key).await?,
        AiProvider::AnthropicApi => invoke_anthropic_api(prompt, &model, &ai.api_key).await?,
        AiProvider::OpenAiApi => invoke_openai_api(prompt, &model, &ai.api_key).await?,
        AiProvider::MistralApi => invoke_mistral_api(prompt, &model, &ai.api_key).await?,
    };
    Ok((model, raw))
}

pub async fn ai_edit_page(
    repo_root: &Path,
    rel_path: &str,
    current_body: Option<&str>,
    instruction: &str,
    locale: &str,
    ai: &AiConfig,
) -> Result<AiDocResult, String> {
    if instruction.trim().is_empty() {
        return Err("Instruction IA vide".to_string());
    }
    let page = read_doc_page(repo_root, rel_path)?;
    let body_src = current_body.unwrap_or(&page.body);
    let is_cli = matches!(
        ai.provider,
        AiProvider::Agy | AiProvider::Claude | AiProvider::Vibe
    );

    let prompt = build_edit_page_prompt(
        repo_root,
        rel_path,
        body_src,
        page.is_root_file,
        instruction.trim(),
        locale,
        is_cli,
    );

    let (model, raw) = dispatch_provider(ai, &prompt, repo_root).await?;
    let cleaned = strip_outer_markdown_fence(&raw);

    // If the model still wrapped frontmatter, strip it cleanly for body-only edits
    let (maybe_fm, body) = parse_frontmatter(&cleaned);
    let final_body = if body.trim().is_empty() {
        cleaned.clone()
    } else {
        body
    };

    Ok(AiDocResult {
        model_used: model,
        provider_used: provider_label(&ai.provider).to_string(),
        title: maybe_fm
            .as_ref()
            .map(|m| m.title.clone())
            .filter(|s| !s.is_empty()),
        icon: maybe_fm
            .as_ref()
            .map(|m| m.icon.clone())
            .filter(|s| !s.is_empty()),
        tags: maybe_fm.map(|m| m.tags).unwrap_or_default(),
        markdown_body: final_body,
        summary: format!(
            "Page `{rel_path}` mise à jour par {}",
            provider_label(&ai.provider)
        ),
    })
}

pub async fn ai_generate_page(
    repo_root: &Path,
    section_dir: &str,
    instruction: &str,
    locale: &str,
    ai: &AiConfig,
) -> Result<AiDocResult, String> {
    if instruction.trim().is_empty() {
        return Err("Instruction IA vide".to_string());
    }
    let is_cli = matches!(
        ai.provider,
        AiProvider::Agy | AiProvider::Claude | AiProvider::Vibe
    );
    let prompt =
        build_generate_page_prompt(repo_root, section_dir, instruction.trim(), locale, is_cli);

    let (model, raw) = dispatch_provider(ai, &prompt, repo_root).await?;
    let cleaned = strip_outer_markdown_fence(&raw);
    let (fm, body) = parse_frontmatter(&cleaned);

    let title = fm
        .as_ref()
        .map(|m| m.title.clone())
        .filter(|s| !s.is_empty())
        .or_else(|| Some("Documentation".to_string()));
    let icon = fm
        .as_ref()
        .map(|m| m.icon.clone())
        .filter(|s| !s.is_empty())
        .or_else(|| Some("📄".to_string()));
    let tags = fm.map(|m| m.tags).unwrap_or_default();

    Ok(AiDocResult {
        model_used: model,
        provider_used: provider_label(&ai.provider).to_string(),
        title,
        icon,
        tags,
        markdown_body: if body.trim().is_empty() {
            cleaned
        } else {
            body
        },
        summary: format!(
            "Nouvelle page générée pour `{section_dir}` par {}",
            provider_label(&ai.provider)
        ),
    })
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
    fn picks_sensible_default_model() {
        let cfg = AiConfig::default();
        assert_eq!(
            resolve_effective_model(&cfg, "gemini-4-hydrogen-low", "mistral-medium-3.5"),
            "gemini-4-hydrogen-low"
        );
        let vibe_cfg = AiConfig {
            provider: AiProvider::Vibe,
            model: String::new(),
            api_key: String::new(),
        };
        assert_eq!(
            resolve_effective_model(&vibe_cfg, "x", "mistral-medium-3.5"),
            "mistral-medium-3.5"
        );
        let custom = AiConfig {
            provider: AiProvider::Claude,
            model: "opus".to_string(),
            api_key: String::new(),
        };
        assert_eq!(resolve_effective_model(&custom, "x", "y"), "opus");
    }
}
