use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::time::{sleep_until, Instant as TokioInstant};
use tokio_util::sync::CancellationToken;

use crate::fsutil::write_atomic;
use crate::git::enriched_path;
use crate::harness::toolbelt::StructuredDocOutput;
use crate::models::{AiConfig, AiProvider, AiRole, HarnessEvent};

pub type EventSink = Arc<dyn Fn(HarnessEvent) + Send + Sync>;

pub fn noop_sink() -> EventSink {
    Arc::new(|_| {})
}

#[derive(Debug, Clone)]
pub struct StreamingOutput {
    pub text: String,
    pub structured: Option<StructuredDocOutput>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

#[derive(Debug, Clone)]
pub enum HarnessError {
    IdleTimeout { secs: u64 },
    HardTimeout { secs: u64 },
    Cancelled,
    MaxTurns,
    Provider(String),
}

impl HarnessError {
    pub fn should_try_zero_tool_fallback(&self) -> bool {
        matches!(
            self,
            Self::IdleTimeout { .. } | Self::HardTimeout { .. } | Self::MaxTurns
        )
    }

    pub fn is_retryable(&self) -> bool {
        !matches!(self, Self::Cancelled)
    }

    pub fn message(&self) -> String {
        match self {
            Self::IdleTimeout { secs } => {
                format!("Aucune activité de l'agent pendant {secs}s (idle timeout)")
            }
            Self::HardTimeout { secs } => {
                format!("Délai maximal de {secs}s atteint pour cette tâche")
            }
            Self::Cancelled => "Exécution annulée par l'utilisateur".to_string(),
            Self::MaxTurns => "Nombre maximal de tours d'exploration atteint".to_string(),
            Self::Provider(msg) => msg.clone(),
        }
    }
}

impl From<HarnessError> for String {
    fn from(value: HarnessError) -> Self {
        value.message()
    }
}

#[derive(Debug, Clone, Copy)]
pub struct ExecutionBudgets {
    pub idle_timeout: Duration,
    pub hard_timeout: Duration,
    pub max_turns: u32,
}

impl ExecutionBudgets {
    pub fn from_config(ai: &AiConfig) -> Self {
        let idle = ai.idle_timeout_secs.clamp(10, 600);
        let hard = ai.hard_timeout_secs.clamp(idle.max(30), 1800);
        let turns = ai.max_turns.clamp(1, 20);
        Self {
            idle_timeout: Duration::from_secs(idle),
            hard_timeout: Duration::from_secs(hard),
            max_turns: turns,
        }
    }
}

#[derive(Clone)]
pub struct RunContext {
    pub run_id: String,
    pub task_id: String,
    pub budgets: ExecutionBudgets,
    pub cancel: CancellationToken,
    pub sink: EventSink,
}

impl RunContext {
    pub fn emit(&self, event: HarnessEvent) {
        (self.sink)(event);
    }
}

pub fn find_binary(name: &str) -> Option<String> {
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

pub fn provider_label(p: &AiProvider) -> &'static str {
    match p {
        AiProvider::Agy => "Antigravity (agy)",
        AiProvider::Claude => "Claude CLI",
        AiProvider::Vibe => "Mistral Vibe",
        AiProvider::GeminiApi => "Gemini API",
        AiProvider::AnthropicApi => "Anthropic API",
        AiProvider::OpenAiApi => "OpenAI API",
        AiProvider::MistralApi => "Mistral API",
        AiProvider::LocalOpenAi => "Local (Ollama / OpenAI)",
    }
}

pub fn is_cli_provider(p: &AiProvider) -> bool {
    matches!(p, AiProvider::Agy | AiProvider::Claude | AiProvider::Vibe)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedAgyModelsFile {
    fetched_at_secs: u64,
    models: Vec<String>,
}

const AGY_MODEL_CACHE_TTL_SECS: u64 = 24 * 60 * 60;
const AGY_MODEL_DISCOVERY_TIMEOUT: Duration = Duration::from_secs(15);

fn agy_models_memory_cache() -> &'static Mutex<Option<CachedAgyModelsFile>> {
    static CACHE: OnceLock<Mutex<Option<CachedAgyModelsFile>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn agy_models_cache_path() -> Option<PathBuf> {
    let base = dirs::cache_dir().or_else(dirs::config_dir)?;
    Some(base.join("docnook").join("cli-models.json"))
}

fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn is_cache_fresh(entry: &CachedAgyModelsFile) -> bool {
    !entry.models.is_empty()
        && now_unix_secs().saturating_sub(entry.fetched_at_secs) < AGY_MODEL_CACHE_TTL_SECS
}

fn load_cached_agy_models() -> Option<Vec<String>> {
    if let Ok(guard) = agy_models_memory_cache().lock() {
        if let Some(entry) = guard.as_ref() {
            if is_cache_fresh(entry) {
                return Some(entry.models.clone());
            }
        }
    }

    let path = agy_models_cache_path()?;
    let raw = fs::read_to_string(&path).ok()?;
    let parsed = serde_json::from_str::<CachedAgyModelsFile>(&raw).ok()?;
    if !is_cache_fresh(&parsed) {
        return None;
    }

    if let Ok(mut guard) = agy_models_memory_cache().lock() {
        *guard = Some(parsed.clone());
    }
    Some(parsed.models)
}

fn store_cached_agy_models(models: &[String]) {
    let entry = CachedAgyModelsFile {
        fetched_at_secs: now_unix_secs(),
        models: models.to_vec(),
    };
    if let Ok(mut guard) = agy_models_memory_cache().lock() {
        *guard = Some(entry.clone());
    }
    if let Some(path) = agy_models_cache_path() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string_pretty(&entry) {
            let _ = write_atomic(&path, json.as_bytes(), Some(0o600));
        }
    }
}

pub fn parse_agy_models_output(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("Fetching"))
        .map(|l| l.split('\t').next().unwrap_or(l).trim().to_string())
        .filter(|id| !id.is_empty())
        .collect()
}

fn fast_model_score(model_name: &str) -> i32 {
    let lower = model_name.to_lowercase();
    let mut score = 500;
    if lower.contains("flash") && !lower.contains("lite") {
        score = 15;
    } else if lower.contains("carbon") {
        score = 20;
    } else if lower.contains("hydrogen") {
        score = 25;
    } else if lower.contains("flash-lite") || lower.contains("flash_lite") {
        score = 30;
    } else if lower.contains("haiku") || lower.contains("mini") {
        score = 35;
    } else if lower.contains("sonnet") {
        score = 45;
    } else if lower.contains("neon") {
        score = 65;
    } else if lower.contains("opus") || lower.contains("pro") {
        score = 90;
    }

    if lower.contains("-low") || lower.contains("(low)") {
        score -= 8;
    } else if lower.contains("-high") || lower.contains("-xhigh") {
        score += 18;
    }
    score
}

fn reasoning_model_score(model_name: &str) -> i32 {
    let lower = model_name.to_lowercase();
    let mut score = 500;
    if lower.contains("sonnet") {
        score = 15;
    } else if lower.contains("carbon") {
        score = 20;
    } else if lower.contains("hydrogen") {
        score = 28;
    } else if lower.contains("neon") {
        score = 32;
    } else if lower.contains("flash") && !lower.contains("lite") {
        score = 35;
    } else if lower.contains("opus") || lower.contains("pro") {
        score = 45;
    }

    if lower.contains("-medium") {
        score -= 6;
    } else if lower.contains("-low") {
        score -= 2;
    } else if lower.contains("-xhigh") {
        score += 15;
    }
    score
}

pub fn pick_agy_model_for_role(models: &[String], role: AiRole) -> String {
    let fallback = match role {
        AiRole::Fast => "gemini-4-carbon-low",
        AiRole::Reasoning => "gemini-4-carbon-medium",
    };
    models
        .iter()
        .map(|m| m.trim())
        .filter(|m| !m.is_empty())
        .min_by_key(|m| match role {
            AiRole::Fast => fast_model_score(m),
            AiRole::Reasoning => reasoning_model_score(m),
        })
        .map(String::from)
        .unwrap_or_else(|| fallback.to_string())
}

pub async fn detect_agy_models(force_refresh: bool) -> Vec<String> {
    if !force_refresh {
        if let Some(cached) = load_cached_agy_models() {
            return cached;
        }
    }

    let Some(bin) = find_binary("agy") else {
        return Vec::new();
    };
    let home = std::env::var("HOME").unwrap_or_default();
    let mut command = Command::new(bin);
    command
        .arg("models")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .env("HOME", &home)
        .env("PATH", enriched_path());

    #[cfg(unix)]
    command.process_group(0);

    let output = tokio::time::timeout(AGY_MODEL_DISCOVERY_TIMEOUT, command.output()).await;
    if let Ok(Ok(out)) = output {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            let list = parse_agy_models_output(&text);
            if !list.is_empty() {
                store_cached_agy_models(&list);
                return list;
            }
        }
    }
    Vec::new()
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

pub fn resolve_model_for_role(
    ai: &AiConfig,
    role: AiRole,
    agy_models: &[String],
    vibe_default: &str,
) -> String {
    let role_override = match role {
        AiRole::Fast => ai.fast_model.trim(),
        AiRole::Reasoning => ai.reasoning_model.trim(),
    };
    if !role_override.is_empty() {
        return role_override
            .split('\t')
            .next()
            .unwrap_or(role_override)
            .trim()
            .to_string();
    }

    let legacy_override = ai.model.split('\t').next().unwrap_or(&ai.model).trim();
    if !legacy_override.is_empty() {
        return legacy_override.to_string();
    }

    match (ai.provider.clone(), role) {
        (AiProvider::Agy, role) => pick_agy_model_for_role(agy_models, role),
        (AiProvider::Claude, AiRole::Fast) => "haiku".to_string(),
        (AiProvider::Claude, AiRole::Reasoning) => "sonnet".to_string(),
        (AiProvider::Vibe, _) => vibe_default.trim().to_string(),
        (AiProvider::GeminiApi, AiRole::Fast) => "gemini-2.5-flash".to_string(),
        (AiProvider::GeminiApi, AiRole::Reasoning) => "gemini-2.5-flash".to_string(),
        (AiProvider::AnthropicApi, AiRole::Fast) => "claude-haiku-4-5".to_string(),
        (AiProvider::AnthropicApi, AiRole::Reasoning) => "claude-sonnet-4-5".to_string(),
        (AiProvider::OpenAiApi, AiRole::Fast) => "gpt-4.1-mini".to_string(),
        (AiProvider::OpenAiApi, AiRole::Reasoning) => "gpt-4.1".to_string(),
        (AiProvider::MistralApi, AiRole::Fast) => "mistral-small-latest".to_string(),
        (AiProvider::MistralApi, AiRole::Reasoning) => "mistral-medium-latest".to_string(),
        (AiProvider::LocalOpenAi, _) => "qwen2.5-coder:14b".to_string(),
    }
}

/// Kills a child and its entire Unix process group to ensure zero zombie processes survive.
pub(crate) async fn terminate_process_tree(child: &mut tokio::process::Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        unsafe {
            libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
        }
    }
    let _ = child.kill().await;
    let _ = child.wait().await;
}

pub struct ProcessStreamOutcome {
    pub exit_status: std::process::ExitStatus,
    pub stderr_tail: String,
    pub elapsed_ms: u64,
}

/// Spawns a managed streaming CLI child process with:
/// - Unix process group isolation + `kill_on_drop(true)`
/// - Optional stdin payload (written & closed cleanly, preventing stdin hangs & ARG_MAX)
/// - Line-by-line stdout callback that resets the idle heartbeat timer
/// - Hard upper deadline & `CancellationToken` support
pub async fn run_managed_streaming_process<F>(
    mut command: Command,
    label: &str,
    stdin_payload: Option<&str>,
    budgets: ExecutionBudgets,
    cancel: CancellationToken,
    mut on_stdout_line: F,
) -> Result<ProcessStreamOutcome, HarnessError>
where
    F: FnMut(&str),
{
    let started = Instant::now();
    command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    if stdin_payload.is_some() {
        command.stdin(Stdio::piped());
    } else {
        command.stdin(Stdio::null());
    }

    #[cfg(unix)]
    command.process_group(0);

    let mut child = command
        .spawn()
        .map_err(|e| HarnessError::Provider(format!("Impossible de lancer {label}: {e}")))?;

    if let Some(payload) = stdin_payload {
        if let Some(mut stdin) = child.stdin.take() {
            let bytes = payload.as_bytes().to_vec();
            tokio::spawn(async move {
                let _ = stdin.write_all(&bytes).await;
                let _ = stdin.shutdown().await;
            });
        }
    }

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| HarnessError::Provider(format!("Flux stdout indisponible pour {label}")))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| HarnessError::Provider(format!("Flux stderr indisponible pour {label}")))?;

    let mut stdout_lines = BufReader::new(stdout).lines();
    let mut stderr_lines = BufReader::new(stderr).lines();
    let mut stderr_buf = String::new();
    let mut stdout_closed = false;
    let mut stderr_closed = false;

    let hard_deadline = TokioInstant::now() + budgets.hard_timeout;
    let mut idle_deadline = TokioInstant::now() + budgets.idle_timeout;

    while !stdout_closed || !stderr_closed {
        tokio::select! {
            biased;
            _ = cancel.cancelled() => {
                terminate_process_tree(&mut child).await;
                return Err(HarnessError::Cancelled);
            }
            _ = sleep_until(hard_deadline) => {
                terminate_process_tree(&mut child).await;
                return Err(HarnessError::HardTimeout { secs: budgets.hard_timeout.as_secs() });
            }
            _ = sleep_until(idle_deadline) => {
                terminate_process_tree(&mut child).await;
                return Err(HarnessError::IdleTimeout { secs: budgets.idle_timeout.as_secs() });
            }
            line = stdout_lines.next_line(), if !stdout_closed => {
                match line {
                    Ok(Some(text)) => {
                        idle_deadline = TokioInstant::now() + budgets.idle_timeout;
                        on_stdout_line(&text);
                    }
                    Ok(None) => stdout_closed = true,
                    Err(e) => {
                        terminate_process_tree(&mut child).await;
                        return Err(HarnessError::Provider(format!("Erreur lecture stdout {label}: {e}")));
                    }
                }
            }
            line = stderr_lines.next_line(), if !stderr_closed => {
                match line {
                    Ok(Some(text)) => {
                        if stderr_buf.len() < 8_000 {
                            if !stderr_buf.is_empty() {
                                stderr_buf.push('\n');
                            }
                            stderr_buf.push_str(&text);
                        }
                    }
                    Ok(None) => stderr_closed = true,
                    Err(_) => stderr_closed = true,
                }
            }
        }
    }

    let exit_status = tokio::select! {
        biased;
        _ = cancel.cancelled() => {
            terminate_process_tree(&mut child).await;
            return Err(HarnessError::Cancelled);
        }
        _ = sleep_until(hard_deadline) => {
            terminate_process_tree(&mut child).await;
            return Err(HarnessError::HardTimeout { secs: budgets.hard_timeout.as_secs() });
        }
        status = child.wait() => {
            status.map_err(|e| HarnessError::Provider(format!("Erreur attente {label}: {e}")))?
        }
    };

    Ok(ProcessStreamOutcome {
        exit_status,
        stderr_tail: stderr_buf,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_models_per_role() {
        let models = vec![
            "gemini-4-neon-high".to_string(),
            "gemini-4-carbon-medium".to_string(),
            "gemini-4-carbon-low".to_string(),
            "gemini-4-hydrogen-low".to_string(),
        ];
        assert_eq!(
            pick_agy_model_for_role(&models, AiRole::Fast),
            "gemini-4-carbon-low"
        );
        assert_eq!(
            pick_agy_model_for_role(&models, AiRole::Reasoning),
            "gemini-4-carbon-medium"
        );
    }

    #[test]
    fn resolves_role_and_legacy_overrides() {
        let mut cfg = AiConfig {
            provider: AiProvider::AnthropicApi,
            ..Default::default()
        };
        assert_eq!(
            resolve_model_for_role(&cfg, AiRole::Fast, &[], "v"),
            "claude-haiku-4-5"
        );
        assert_eq!(
            resolve_model_for_role(&cfg, AiRole::Reasoning, &[], "v"),
            "claude-sonnet-4-5"
        );

        cfg.model = "claude-custom".to_string();
        assert_eq!(
            resolve_model_for_role(&cfg, AiRole::Fast, &[], "v"),
            "claude-custom"
        );

        cfg.fast_model = "claude-fast-override".to_string();
        assert_eq!(
            resolve_model_for_role(&cfg, AiRole::Fast, &[], "v"),
            "claude-fast-override"
        );
        assert_eq!(
            resolve_model_for_role(&cfg, AiRole::Reasoning, &[], "v"),
            "claude-custom"
        );
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn streaming_process_enforces_idle_timeout_and_kills_child() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "echo ready; sleep 30"]);
        let budgets = ExecutionBudgets {
            idle_timeout: Duration::from_millis(120),
            hard_timeout: Duration::from_secs(5),
            max_turns: 1,
        };
        let mut seen = Vec::new();
        let started = Instant::now();
        let res = run_managed_streaming_process(
            cmd,
            "idle-test",
            None,
            budgets,
            CancellationToken::new(),
            |line| seen.push(line.to_string()),
        )
        .await;
        assert!(matches!(res, Err(HarnessError::IdleTimeout { .. })));
        assert_eq!(seen, vec!["ready".to_string()]);
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn streaming_process_resets_idle_timeout_on_activity() {
        let mut cmd = Command::new("sh");
        cmd.args([
            "-c",
            "echo tick1; sleep 0.08; echo tick2; sleep 0.08; echo tick3",
        ]);
        let budgets = ExecutionBudgets {
            idle_timeout: Duration::from_millis(200),
            hard_timeout: Duration::from_secs(5),
            max_turns: 1,
        };
        let mut seen = Vec::new();
        let res = run_managed_streaming_process(
            cmd,
            "heartbeat-test",
            None,
            budgets,
            CancellationToken::new(),
            |line| seen.push(line.to_string()),
        )
        .await;
        assert!(res.is_ok());
        assert_eq!(seen, vec!["tick1", "tick2", "tick3"]);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn streaming_process_cancels_immediately() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 30"]);
        let cancel = CancellationToken::new();
        let cancel_trigger = cancel.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(80)).await;
            cancel_trigger.cancel();
        });
        let budgets = ExecutionBudgets {
            idle_timeout: Duration::from_secs(10),
            hard_timeout: Duration::from_secs(20),
            max_turns: 1,
        };
        let started = Instant::now();
        let res =
            run_managed_streaming_process(cmd, "cancel-test", None, budgets, cancel, |_| {}).await;
        assert!(matches!(res, Err(HarnessError::Cancelled)));
        assert!(started.elapsed() < Duration::from_secs(2));
    }
}
