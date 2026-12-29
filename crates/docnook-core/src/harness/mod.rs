pub mod acp;
pub mod cli_bridge;
pub mod commits;
pub mod drift;
pub mod native;
pub mod orchestrator;
pub mod packer;
pub mod prompts;
pub mod runtime;
pub mod sensors;
pub mod toolbelt;
pub mod triage;

use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

use tokio_util::sync::CancellationToken;

use crate::docs::{parse_frontmatter, read_doc_page};
use crate::git::current_head_short_hash;
use crate::harness::cli_bridge::{
    invoke_agy_streaming, invoke_claude_streaming, invoke_vibe_streaming,
};
use crate::harness::native::{
    invoke_anthropic_harness, invoke_gemini_harness, invoke_openai_harness, NativeHarnessParams,
    OpenAiEndpoint,
};
use crate::harness::orchestrator::{verify_and_repair_markdown, RepairLoopInput, RunStore};
use crate::harness::packer::{build_context_pack, ContextPack, PackRequest};
use crate::harness::prompts::extract_markdown_output;
use crate::harness::runtime::{
    detect_agy_models, detect_vibe_active_model, find_binary, is_cli_provider, noop_sink,
    pick_agy_model_for_role, provider_label, resolve_model_for_role, ExecutionBudgets,
    HarnessError, RunContext, StreamingOutput,
};
use crate::harness::sensors::extract_referenced_file_paths;
use crate::index::{index_repository, RepoIndex};
use crate::models::{
    AiConfig, AiDocResult, AiProvider, AiRole, CliAvailability, DocManagedMode, DocProvenance,
    HarnessEvent, PageProposal, RunHistoryItem, RunKind, RunStatus, TaskState,
};

pub use crate::harness::prompts::{collect_repo_context, strip_outer_markdown_fence};

#[derive(Default)]
pub struct HarnessManager {
    active_runs: Mutex<HashMap<String, CancellationToken>>,
}

impl HarnessManager {
    pub fn register_run(&self, run_id: &str) -> CancellationToken {
        let token = CancellationToken::new();
        if let Ok(mut guard) = self.active_runs.lock() {
            guard.insert(run_id.to_string(), token.clone());
        }
        token
    }

    pub fn cancel_run(&self, run_id: &str) -> bool {
        if let Ok(mut guard) = self.active_runs.lock() {
            if let Some(token) = guard.remove(run_id) {
                token.cancel();
                return true;
            }
        }
        false
    }

    pub fn finish_run(&self, run_id: &str) {
        if let Ok(mut guard) = self.active_runs.lock() {
            guard.remove(run_id);
        }
    }
}

pub struct EditPageRequest<'a> {
    pub repo_root: &'a Path,
    pub rel_path: &'a str,
    pub current_body: Option<&'a str>,
    pub instruction: &'a str,
    pub locale: &'a str,
    pub ai: &'a AiConfig,
    pub role: AiRole,
}

pub struct GeneratePageRequest<'a> {
    pub repo_root: &'a Path,
    pub section_dir: &'a str,
    pub instruction: &'a str,
    pub locale: &'a str,
    pub ai: &'a AiConfig,
    pub role: AiRole,
}

pub async fn check_cli_availability_with_refresh(force_refresh: bool) -> CliAvailability {
    let agy_available = find_binary("agy").is_some();
    let claude_available = find_binary("claude").is_some();
    let vibe_available = find_binary("vibe").is_some();
    let agy_models = if agy_available {
        detect_agy_models(force_refresh).await
    } else {
        Vec::new()
    };
    let agy_fast_model = pick_agy_model_for_role(&agy_models, AiRole::Fast);
    let agy_reasoning_model = pick_agy_model_for_role(&agy_models, AiRole::Reasoning);
    let vibe_default_model = detect_vibe_active_model();

    CliAvailability {
        agy_available,
        claude_available,
        vibe_available,
        agy_default_model: agy_fast_model.clone(),
        agy_fast_model,
        agy_reasoning_model,
        agy_models,
        claude_default_model: "sonnet".to_string(),
        vibe_default_model,
        gemini_default_model: "gemini-2.5-flash".to_string(),
        anthropic_default_model: "claude-sonnet-4-5".to_string(),
        openai_default_model: "gpt-4.1-mini".to_string(),
        mistral_default_model: "mistral-medium-latest".to_string(),
        local_default_model: "qwen2.5-coder:14b".to_string(),
    }
}

pub async fn check_cli_availability() -> CliAvailability {
    check_cli_availability_with_refresh(false).await
}

fn normalized_local_chat_url(base_url: &str) -> Result<String, HarnessError> {
    let trimmed = base_url.trim().trim_end_matches('/');
    let base = if trimmed.is_empty() {
        "http://localhost:11434/v1"
    } else {
        trimmed
    };
    let denied =
        || HarnessError::Provider("URL IA invalide. HTTPS requis hors de la boucle locale.".into());
    let url = reqwest::Url::parse(base).map_err(|_| denied())?;
    let host = url.host_str().ok_or_else(denied)?;
    let local = host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if !(url.scheme() == "https" || (url.scheme() == "http" && local))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(denied());
    }
    Ok(if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    })
}

pub(crate) struct ProviderCall<'a> {
    pub(crate) ai: &'a AiConfig,
    pub(crate) role: AiRole,
    pub(crate) model: &'a str,
    pub(crate) pack: &'a ContextPack,
    pub(crate) index: &'a RepoIndex,
    pub(crate) repo_root: &'a Path,
    pub(crate) allow_tools: bool,
}

pub(crate) async fn invoke_provider_once(
    call: &ProviderCall<'_>,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    let native_params = NativeHarnessParams {
        allow_tools: call.allow_tools,
        repo_root: call.repo_root,
        index: call.index,
        pack: call.pack,
        model: call.model,
        api_key: &call.ai.api_key,
    };

    match call.ai.provider {
        AiProvider::Agy => {
            let combined = call.pack.combined_prompt();
            invoke_agy_streaming(
                &combined,
                call.model,
                call.role,
                call.repo_root,
                call.allow_tools,
                ctx,
            )
            .await
        }
        AiProvider::Claude => {
            let combined = call.pack.combined_prompt();
            invoke_claude_streaming(&combined, call.model, call.repo_root, call.allow_tools, ctx)
                .await
        }
        AiProvider::Vibe => {
            let combined = call.pack.combined_prompt();
            let custom = if !call.model.trim().is_empty() {
                Some(call.model)
            } else {
                None
            };
            invoke_vibe_streaming(&combined, custom, call.repo_root, call.allow_tools, ctx).await
        }
        AiProvider::GeminiApi => invoke_gemini_harness(&native_params, ctx).await,
        AiProvider::AnthropicApi => invoke_anthropic_harness(&native_params, ctx).await,
        AiProvider::OpenAiApi => {
            let endpoint = OpenAiEndpoint {
                url: "https://api.openai.com/v1/chat/completions",
                label: "OpenAI API",
                api_key: &call.ai.api_key,
                require_api_key: true,
                enable_tools: true,
            };
            invoke_openai_harness(&endpoint, &native_params, ctx).await
        }
        AiProvider::MistralApi => {
            let endpoint = OpenAiEndpoint {
                url: "https://api.mistral.ai/v1/chat/completions",
                label: "Mistral API",
                api_key: &call.ai.api_key,
                require_api_key: true,
                enable_tools: true,
            };
            invoke_openai_harness(&endpoint, &native_params, ctx).await
        }
        AiProvider::LocalOpenAi => {
            let url = normalized_local_chat_url(&call.ai.base_url)?;
            let endpoint = OpenAiEndpoint {
                url: &url,
                label: "Local OpenAI",
                api_key: "",
                require_api_key: false,
                enable_tools: true,
            };
            invoke_openai_harness(&endpoint, &native_params, ctx).await
        }
    }
}

pub(crate) async fn resolve_provider_model(ai: &AiConfig, role: AiRole) -> String {
    let agy_models = if ai.provider == AiProvider::Agy
        && ai.model.trim().is_empty()
        && ((role == AiRole::Fast && ai.fast_model.trim().is_empty())
            || (role == AiRole::Reasoning && ai.reasoning_model.trim().is_empty()))
    {
        detect_agy_models(false).await
    } else {
        Vec::new()
    };
    let vibe_default = detect_vibe_active_model();
    resolve_model_for_role(ai, role, &agy_models, &vibe_default)
}

async fn build_repo_index_async(
    repo_root: &Path,
    ctx: &RunContext,
) -> Result<RepoIndex, HarnessError> {
    let root_owned = repo_root.to_path_buf();
    let index = tokio::task::spawn_blocking(move || index_repository(&root_owned))
        .await
        .map_err(|e| HarnessError::Provider(format!("Indexation interrompue: {e}")))?
        .map_err(HarnessError::Provider)?;

    ctx.emit(HarnessEvent::Activity {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: format!(
            "Index AST prêt ({} fichiers, {} symboles, {} ms)",
            index.stats.total_files, index.stats.total_symbols, index.stats.elapsed_ms
        ),
        detail: Some(format!(
            "{} en cache, {} analysés",
            index.stats.cached_files, index.stats.parsed_files
        )),
    });
    Ok(index)
}

fn emit_failure_and_finish(ctx: &RunContext, label: &str, err: &HarnessError, elapsed_ms: u64) {
    let status = if matches!(err, HarnessError::Cancelled) {
        ctx.emit(HarnessEvent::TaskStateChanged {
            run_id: ctx.run_id.clone(),
            task_id: ctx.task_id.clone(),
            label: label.to_string(),
            state: TaskState::Cancelled,
        });
        RunStatus::Cancelled
    } else {
        ctx.emit(HarnessEvent::TaskFailed {
            run_id: ctx.run_id.clone(),
            task_id: ctx.task_id.clone(),
            error: err.message(),
            retryable: err.is_retryable(),
        });
        RunStatus::Failed
    };
    ctx.emit(HarnessEvent::RunFinished {
        run_id: ctx.run_id.clone(),
        status,
        elapsed_ms,
    });
}

pub async fn ai_edit_page_streamed(
    req: &EditPageRequest<'_>,
    ctx: &RunContext,
) -> Result<AiDocResult, HarnessError> {
    let started = Instant::now();
    if req.instruction.trim().is_empty() {
        return Err(HarnessError::Provider("Instruction IA vide".to_string()));
    }
    let page = read_doc_page(req.repo_root, req.rel_path).map_err(HarnessError::Provider)?;
    let body_src = req.current_body.unwrap_or(&page.body);
    let is_cli = is_cli_provider(&req.ai.provider);

    ctx.emit(HarnessEvent::RunStarted {
        run_id: ctx.run_id.clone(),
        kind: RunKind::EditPage,
        total_tasks: 1,
    });
    ctx.emit(HarnessEvent::TaskStateChanged {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: req.rel_path.to_string(),
        state: TaskState::Running,
    });

    let index = match build_repo_index_async(req.repo_root, ctx).await {
        Ok(idx) => idx,
        Err(err) => {
            emit_failure_and_finish(
                ctx,
                req.rel_path,
                &err,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let existing_sources = page
        .frontmatter
        .as_ref()
        .and_then(|m| m.docnook.as_ref())
        .map(|d| d.sources.clone())
        .unwrap_or_default();

    let pack = build_context_pack(&PackRequest {
        repo_root: req.repo_root,
        index: &index,
        target_rel_path: Some(req.rel_path),
        section_dir: None,
        current_body: Some(body_src),
        is_root_file: page.is_root_file,
        instruction: req.instruction.trim(),
        locale: req.locale,
        allow_tools: true,
        rich_mode: !is_cli,
        explicit_sources: &existing_sources,
        targeted_diff: None,
        blueprint_context: None,
    });

    ctx.emit(HarnessEvent::Activity {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: format!(
            "Context Pack : {} fichiers ciblés + RepoMap",
            pack.selected_files.len()
        ),
        detail: if pack.selected_files.is_empty() {
            None
        } else {
            Some(pack.selected_files.join(", "))
        },
    });

    let model = resolve_provider_model(req.ai, req.role).await;
    ctx.emit(HarnessEvent::Activity {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: format!("Exécution ({} · {model})", provider_label(&req.ai.provider)),
        detail: None,
    });

    let mut used_fallback = false;
    let primary = invoke_provider_once(
        &ProviderCall {
            ai: req.ai,
            role: req.role,
            model: &model,
            pack: &pack,
            index: &index,
            repo_root: req.repo_root,
            allow_tools: true,
        },
        ctx,
    )
    .await;

    let output = match primary {
        Ok(out) => Ok(out),
        Err(err) if is_cli && err.should_try_zero_tool_fallback() => {
            used_fallback = true;
            ctx.emit(HarnessEvent::FallbackTriggered {
                run_id: ctx.run_id.clone(),
                task_id: ctx.task_id.clone(),
                reason: format!(
                    "{} — bascule automatique en synthèse directe sans outils",
                    err.message()
                ),
            });
            let fast_model = resolve_provider_model(req.ai, AiRole::Fast).await;
            let fallback_pack = build_context_pack(&PackRequest {
                repo_root: req.repo_root,
                index: &index,
                target_rel_path: Some(req.rel_path),
                section_dir: None,
                current_body: Some(body_src),
                is_root_file: page.is_root_file,
                instruction: req.instruction.trim(),
                locale: req.locale,
                allow_tools: false,
                rich_mode: true,
                explicit_sources: &existing_sources,
                targeted_diff: None,
                blueprint_context: None,
            });
            invoke_provider_once(
                &ProviderCall {
                    ai: req.ai,
                    role: AiRole::Fast,
                    model: &fast_model,
                    pack: &fallback_pack,
                    index: &index,
                    repo_root: req.repo_root,
                    allow_tools: false,
                },
                ctx,
            )
            .await
        }
        Err(err) => Err(err),
    };

    let output = match output {
        Ok(out) => out,
        Err(err) => {
            emit_failure_and_finish(
                ctx,
                req.rel_path,
                &err,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let (title, icon, tags, raw_body) = if let Some(structured) = output.structured {
        (
            structured.title,
            structured.icon,
            structured.tags,
            structured.markdown_body,
        )
    } else {
        let cleaned = extract_markdown_output(&output.text, false);
        let (maybe_fm, body) = parse_frontmatter(&cleaned);
        let final_body = if body.trim().is_empty() {
            cleaned.clone()
        } else {
            body
        };
        (
            maybe_fm
                .as_ref()
                .map(|m| m.title.clone())
                .filter(|s| !s.is_empty()),
            maybe_fm
                .as_ref()
                .map(|m| m.icon.clone())
                .filter(|s| !s.is_empty()),
            maybe_fm.map(|m| m.tags).unwrap_or_default(),
            final_body,
        )
    };

    let planned = HashSet::new();
    let (final_body, verification) = verify_and_repair_markdown(
        raw_body,
        &RepairLoopInput {
            repo_root: req.repo_root,
            index: &index,
            ai: req.ai,
            locale: req.locale,
            target_rel_path: Some(req.rel_path),
            is_root_file: page.is_root_file,
            original_body: Some(body_src),
            instruction: req.instruction.trim(),
            planned_doc_paths: &planned,
        },
        ctx,
    )
    .await;

    let mut sources = existing_sources;
    if sources.is_empty() {
        sources = extract_referenced_file_paths(&final_body)
            .into_iter()
            .filter(|p| req.repo_root.join(p).exists())
            .take(12)
            .collect();
    }
    let provenance = DocProvenance {
        managed: page
            .frontmatter
            .as_ref()
            .and_then(|m| m.docnook.as_ref())
            .map(|d| d.managed)
            .unwrap_or(DocManagedMode::Hybrid),
        sources,
        synced_commit: current_head_short_hash(req.repo_root),
    };

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let result = AiDocResult {
        model_used: model,
        provider_used: provider_label(&req.ai.provider).to_string(),
        title,
        icon,
        tags,
        markdown_body: final_body,
        summary: format!(
            "Page `{}` mise à jour par {}",
            req.rel_path,
            provider_label(&req.ai.provider)
        ),
        used_fallback,
        elapsed_ms,
        input_tokens: output.input_tokens,
        output_tokens: output.output_tokens,
    };

    if let Ok(store) = RunStore::open(req.repo_root) {
        store.record_run_history(&RunHistoryItem {
            run_id: ctx.run_id.clone(),
            kind: RunKind::EditPage,
            status: RunStatus::Completed,
            created_at: chrono::Utc::now().timestamp(),
            elapsed_ms,
            provider_used: Some(result.provider_used.clone()),
            model_used: Some(result.model_used.clone()),
            total_tasks: 1,
            succeeded_tasks: 1,
            failed_tasks: 0,
            avg_grounding_score: Some(verification.grounding_score),
            input_tokens: result.input_tokens,
            output_tokens: result.output_tokens,
            used_fallback,
            summary: req.rel_path.to_string(),
        });
    }

    ctx.emit(HarnessEvent::TaskCompleted {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        proposal: Box::new(PageProposal {
            rel_path: Some(req.rel_path.to_string()),
            section_dir: None,
            result: result.clone(),
            verification: Some(verification),
            provenance: Some(provenance),
            auto_applied: false,
        }),
    });
    ctx.emit(HarnessEvent::RunFinished {
        run_id: ctx.run_id.clone(),
        status: RunStatus::Completed,
        elapsed_ms,
    });

    Ok(result)
}

pub async fn ai_generate_page_streamed(
    req: &GeneratePageRequest<'_>,
    ctx: &RunContext,
) -> Result<AiDocResult, HarnessError> {
    let started = Instant::now();
    if req.instruction.trim().is_empty() {
        return Err(HarnessError::Provider("Instruction IA vide".to_string()));
    }
    let is_cli = is_cli_provider(&req.ai.provider);

    ctx.emit(HarnessEvent::RunStarted {
        run_id: ctx.run_id.clone(),
        kind: RunKind::GeneratePage,
        total_tasks: 1,
    });
    ctx.emit(HarnessEvent::TaskStateChanged {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: req.section_dir.to_string(),
        state: TaskState::Running,
    });

    let index = match build_repo_index_async(req.repo_root, ctx).await {
        Ok(idx) => idx,
        Err(err) => {
            emit_failure_and_finish(
                ctx,
                req.section_dir,
                &err,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let pack = build_context_pack(&PackRequest {
        repo_root: req.repo_root,
        index: &index,
        target_rel_path: None,
        section_dir: Some(req.section_dir),
        current_body: None,
        is_root_file: false,
        instruction: req.instruction.trim(),
        locale: req.locale,
        allow_tools: true,
        rich_mode: !is_cli,
        explicit_sources: &[],
        targeted_diff: None,
        blueprint_context: None,
    });

    ctx.emit(HarnessEvent::Activity {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: format!(
            "Context Pack : {} fichiers ciblés + RepoMap",
            pack.selected_files.len()
        ),
        detail: if pack.selected_files.is_empty() {
            None
        } else {
            Some(pack.selected_files.join(", "))
        },
    });

    let model = resolve_provider_model(req.ai, req.role).await;
    ctx.emit(HarnessEvent::Activity {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: format!(
            "Génération ({} · {model})",
            provider_label(&req.ai.provider)
        ),
        detail: None,
    });

    let mut used_fallback = false;
    let primary = invoke_provider_once(
        &ProviderCall {
            ai: req.ai,
            role: req.role,
            model: &model,
            pack: &pack,
            index: &index,
            repo_root: req.repo_root,
            allow_tools: true,
        },
        ctx,
    )
    .await;

    let output = match primary {
        Ok(out) => Ok(out),
        Err(err) if is_cli && err.should_try_zero_tool_fallback() => {
            used_fallback = true;
            ctx.emit(HarnessEvent::FallbackTriggered {
                run_id: ctx.run_id.clone(),
                task_id: ctx.task_id.clone(),
                reason: format!(
                    "{} — bascule automatique en synthèse directe sans outils",
                    err.message()
                ),
            });
            let fast_model = resolve_provider_model(req.ai, AiRole::Fast).await;
            let fallback_pack = build_context_pack(&PackRequest {
                repo_root: req.repo_root,
                index: &index,
                target_rel_path: None,
                section_dir: Some(req.section_dir),
                current_body: None,
                is_root_file: false,
                instruction: req.instruction.trim(),
                locale: req.locale,
                allow_tools: false,
                rich_mode: true,
                explicit_sources: &[],
                targeted_diff: None,
                blueprint_context: None,
            });
            invoke_provider_once(
                &ProviderCall {
                    ai: req.ai,
                    role: AiRole::Fast,
                    model: &fast_model,
                    pack: &fallback_pack,
                    index: &index,
                    repo_root: req.repo_root,
                    allow_tools: false,
                },
                ctx,
            )
            .await
        }
        Err(err) => Err(err),
    };

    let output = match output {
        Ok(out) => out,
        Err(err) => {
            emit_failure_and_finish(
                ctx,
                req.section_dir,
                &err,
                started.elapsed().as_millis() as u64,
            );
            return Err(err);
        }
    };

    let (title, icon, tags, raw_body) = if let Some(structured) = output.structured {
        (
            structured
                .title
                .or_else(|| Some("Documentation".to_string())),
            structured.icon.or_else(|| Some("📄".to_string())),
            structured.tags,
            structured.markdown_body,
        )
    } else {
        let cleaned = extract_markdown_output(&output.text, true);
        let (fm, body) = parse_frontmatter(&cleaned);
        (
            fm.as_ref()
                .map(|m| m.title.clone())
                .filter(|s| !s.is_empty())
                .or_else(|| Some("Documentation".to_string())),
            fm.as_ref()
                .map(|m| m.icon.clone())
                .filter(|s| !s.is_empty())
                .or_else(|| Some("📄".to_string())),
            fm.map(|m| m.tags).unwrap_or_default(),
            if body.trim().is_empty() {
                cleaned
            } else {
                body
            },
        )
    };

    let planned = HashSet::new();
    let (final_body, verification) = verify_and_repair_markdown(
        raw_body,
        &RepairLoopInput {
            repo_root: req.repo_root,
            index: &index,
            ai: req.ai,
            locale: req.locale,
            target_rel_path: None,
            is_root_file: false,
            original_body: None,
            instruction: req.instruction.trim(),
            planned_doc_paths: &planned,
        },
        ctx,
    )
    .await;

    let sources = extract_referenced_file_paths(&final_body)
        .into_iter()
        .filter(|p| req.repo_root.join(p).exists())
        .take(12)
        .collect();
    let provenance = DocProvenance {
        managed: DocManagedMode::Hybrid,
        sources,
        synced_commit: current_head_short_hash(req.repo_root),
    };

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let result = AiDocResult {
        model_used: model,
        provider_used: provider_label(&req.ai.provider).to_string(),
        title,
        icon,
        tags,
        markdown_body: final_body,
        summary: format!(
            "Nouvelle page générée pour `{}` par {}",
            req.section_dir,
            provider_label(&req.ai.provider)
        ),
        used_fallback,
        elapsed_ms,
        input_tokens: output.input_tokens,
        output_tokens: output.output_tokens,
    };

    if let Ok(store) = RunStore::open(req.repo_root) {
        store.record_run_history(&RunHistoryItem {
            run_id: ctx.run_id.clone(),
            kind: RunKind::GeneratePage,
            status: RunStatus::Completed,
            created_at: chrono::Utc::now().timestamp(),
            elapsed_ms,
            provider_used: Some(result.provider_used.clone()),
            model_used: Some(result.model_used.clone()),
            total_tasks: 1,
            succeeded_tasks: 1,
            failed_tasks: 0,
            avg_grounding_score: Some(verification.grounding_score),
            input_tokens: result.input_tokens,
            output_tokens: result.output_tokens,
            used_fallback,
            summary: result
                .title
                .clone()
                .unwrap_or_else(|| req.section_dir.to_string()),
        });
    }

    ctx.emit(HarnessEvent::TaskCompleted {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        proposal: Box::new(PageProposal {
            rel_path: None,
            section_dir: Some(req.section_dir.to_string()),
            result: result.clone(),
            verification: Some(verification),
            provenance: Some(provenance),
            auto_applied: false,
        }),
    });
    ctx.emit(HarnessEvent::RunFinished {
        run_id: ctx.run_id.clone(),
        status: RunStatus::Completed,
        elapsed_ms,
    });

    Ok(result)
}

pub async fn ai_edit_page(
    repo_root: &Path,
    rel_path: &str,
    current_body: Option<&str>,
    instruction: &str,
    locale: &str,
    ai: &AiConfig,
) -> Result<AiDocResult, String> {
    let ctx = RunContext {
        run_id: "sync-edit".to_string(),
        task_id: "task-1".to_string(),
        budgets: ExecutionBudgets::from_config(ai),
        cancel: CancellationToken::new(),
        sink: noop_sink(),
    };
    ai_edit_page_streamed(
        &EditPageRequest {
            repo_root,
            rel_path,
            current_body,
            instruction,
            locale,
            ai,
            role: AiRole::Fast,
        },
        &ctx,
    )
    .await
    .map_err(String::from)
}

pub async fn ai_generate_page(
    repo_root: &Path,
    section_dir: &str,
    instruction: &str,
    locale: &str,
    ai: &AiConfig,
) -> Result<AiDocResult, String> {
    let ctx = RunContext {
        run_id: "sync-gen".to_string(),
        task_id: "task-1".to_string(),
        budgets: ExecutionBudgets::from_config(ai),
        cancel: CancellationToken::new(),
        sink: noop_sink(),
    };
    ai_generate_page_streamed(
        &GeneratePageRequest {
            repo_root,
            section_dir,
            instruction,
            locale,
            ai,
            role: AiRole::Reasoning,
        },
        &ctx,
    )
    .await
    .map_err(String::from)
}

#[test]
fn local_api_plain_http_only_on_loopback() {
    assert!(normalized_local_chat_url("http://[::1]:11434").is_ok());
    assert!(normalized_local_chat_url("http://localhost.example.org").is_err());
    assert!(normalized_local_chat_url("https://user:pass@example.org").is_err());
}
