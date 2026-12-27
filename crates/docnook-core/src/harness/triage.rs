use std::collections::HashMap;
use std::path::Path;

use nooki_core::models::{SpaceEntry, SpaceKind};
use serde::{Deserialize, Serialize};
use tokio_util::sync::CancellationToken;

use crate::harness::packer::ContextPack;
use crate::harness::runtime::{noop_sink, ExecutionBudgets, RunContext};
use crate::harness::{invoke_provider_once, resolve_provider_model, ProviderCall};
use crate::index::{IndexStats, RepoIndex};
use crate::models::{AiConfig, AiRole};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DumpTriageSuggestion {
    pub suggested_title: String,
    pub suggested_category: String,
    pub suggested_action: String, // "grimoire_note" | "project_doc" | "project_task" | "archive"
    pub target_space_id: Option<String>,
    pub target_section: Option<String>,
    pub extracted_tasks: Vec<String>,
    pub cleaned_markdown: String,
    pub model_used: String,
}

#[derive(Debug, Deserialize)]
struct RawTriage {
    suggested_title: Option<String>,
    suggested_category: Option<String>,
    suggested_action: Option<String>,
    target_space_id: Option<String>,
    target_section: Option<String>,
    #[serde(default)]
    extracted_tasks: Vec<String>,
    cleaned_markdown: Option<String>,
}

pub async fn suggest_dump_triage(
    content: &str,
    spaces: &[SpaceEntry],
    ai: &AiConfig,
    locale: &str,
) -> Result<DumpTriageSuggestion, String> {
    let trimmed = content.trim();
    if trimmed.is_empty() {
        return Err("La pensée est vide".to_string());
    }

    let spaces_desc = spaces
        .iter()
        .filter(|s| s.kind != SpaceKind::Sanctuary)
        .map(|s| {
            let kind = match s.kind {
                SpaceKind::Project => "project",
                SpaceKind::Grimoire => "grimoire",
                SpaceKind::Sanctuary => "sanctuary",
            };
            format!("- id=\"{}\" kind={} name=\"{}\"", s.id, kind, s.name)
        })
        .collect::<Vec<_>>()
        .join("\n");

    let lang = if locale == "en" { "English" } else { "French" };
    let system_prefix = format!(
        "You are Nooki, a calm personal knowledge assistant helping triage a late-night Mental Dump thought.\n\
         Respond ONLY with valid JSON in {lang}:\n\
         {{\"suggested_title\": \"...\", \"suggested_category\": \"...\", \"suggested_action\": \"grimoire_note|project_doc|project_task|archive\", \"target_space_id\": \"id or null\", \"target_section\": \"docs/04-decisions or docs/01-overview or null\", \"extracted_tasks\": [\"...\"], \"cleaned_markdown\": \"...\"}}"
    );
    let user_prompt = format!("Available Nooki Spaces:\n{spaces_desc}\n\nRaw thought:\n{trimmed}");

    let pack = ContextPack {
        system_prefix,
        user_prompt,
        selected_files: Vec::new(),
        index_stats: IndexStats::default(),
    };
    let model = resolve_provider_model(ai, AiRole::Fast).await;
    let empty_index = RepoIndex {
        indexed_at: 0,
        files: Vec::new(),
        edges: Vec::new(),
        ranks: HashMap::new(),
        stats: IndexStats::default(),
    };
    let ctx = RunContext {
        run_id: uuid::Uuid::new_v4().to_string(),
        task_id: "sanctuary-triage".to_string(),
        cancel: CancellationToken::new(),
        sink: noop_sink(),
        budgets: ExecutionBudgets::from_config(ai),
    };

    let repo_root = spaces
        .first()
        .map(|s| Path::new(&s.path))
        .unwrap_or_else(|| Path::new("."));

    let call = ProviderCall {
        ai,
        role: AiRole::Fast,
        model: &model,
        pack: &pack,
        index: &empty_index,
        repo_root,
        allow_tools: false,
    };

    let out = invoke_provider_once(&call, &ctx)
        .await
        .map_err(|e| e.message())?;
    let raw = out.text.trim();
    let json_slice = raw
        .find('{')
        .and_then(|s| raw.rfind('}').map(|e| &raw[s..=e]))
        .unwrap_or(raw);

    let parsed: RawTriage = serde_json::from_str(json_slice)
        .map_err(|e| format!("Réponse IA triage illisible : {e}"))?;

    Ok(DumpTriageSuggestion {
        suggested_title: parsed
            .suggested_title
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                trimmed
                    .lines()
                    .next()
                    .unwrap_or("Pensée")
                    .chars()
                    .take(48)
                    .collect()
            }),
        suggested_category: parsed
            .suggested_category
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "idée".to_string()),
        suggested_action: parsed
            .suggested_action
            .unwrap_or_else(|| "grimoire_note".to_string()),
        target_space_id: parsed.target_space_id,
        target_section: parsed.target_section,
        extracted_tasks: parsed.extracted_tasks,
        cleaned_markdown: parsed
            .cleaned_markdown
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| trimmed.to_string()),
        model_used: model,
    })
}
