use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::time::Instant;

use chrono::Utc;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use tokio_util::sync::CancellationToken;

use crate::docs::{
    is_doc_path, is_root_doc_file, load_manifest, parse_frontmatter, read_doc_page,
    resolve_safe_path, save_doc_page, slugify,
};
use crate::git::{collect_diff_for_paths, current_head_short_hash, invalidate_git_cache};
use crate::harness::drift::compute_doc_health_with_index;
use crate::harness::packer::{build_context_pack, ContextPack, PackRequest};
use crate::harness::prompts::extract_markdown_output;
use crate::harness::runtime::{
    is_cli_provider, noop_sink, provider_label, EventSink, ExecutionBudgets, HarnessError,
    RunContext,
};
use crate::harness::sensors::{
    build_repair_prompt, extract_referenced_file_paths, restore_missing_manual_blocks,
    run_all_sensors, SensorContext,
};
use crate::harness::{invoke_provider_once, resolve_provider_model, ProviderCall};
use crate::index::store::repo_cache_dir;
use crate::index::{index_repository, RepoIndex};
use crate::models::{
    AiConfig, AiDocResult, AiRole, ApplyProposalItem, ApplyProposalsResult, BlueprintPageSpec,
    BootstrapPlan, DocManagedMode, DocPageMeta, DocProvenance, HarnessEvent, PageProposal,
    PersistedRunSnapshot, PersistedTaskRecord, RunHistoryItem, RunKind, RunStatus, TaskState,
    VerificationReport,
};

const MAX_REPAIR_ATTEMPTS: u8 = 2;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MultiPageTaskSpec {
    pub task_id: String,
    pub rel_path: String,
    pub section_dir: String,
    pub title: String,
    pub icon: String,
    pub instruction: String,
    pub sources: Vec<String>,
    pub managed: DocManagedMode,
    pub is_edit: bool,
    pub synced_commit: Option<String>,
}

pub struct RunStore {
    conn: Connection,
}

impl RunStore {
    pub fn open(repo_root: &Path) -> Result<Self, String> {
        let dir = repo_cache_dir(repo_root)?;
        Self::open_at(&dir.join("state.db"))
    }

    pub fn open_at(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Impossible de créer le dossier SQLite runs: {e}"))?;
        }
        let conn = Connection::open(db_path)
            .map_err(|e| format!("Impossible d'ouvrir SQLite runs: {e}"))?;
        let _ = conn.pragma_update(None, "journal_mode", "WAL");
        let _ = conn.pragma_update(None, "synchronous", "NORMAL");

        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS harness_runs (
                run_id TEXT PRIMARY KEY,
                kind_json TEXT NOT NULL,
                status_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS harness_tasks (
                task_id TEXT PRIMARY KEY,
                run_id TEXT NOT NULL,
                label TEXT NOT NULL,
                rel_path TEXT,
                section_dir TEXT,
                state_json TEXT NOT NULL,
                spec_json TEXT NOT NULL,
                proposal_json TEXT,
                error TEXT,
                updated_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS harness_run_history (
                run_id TEXT PRIMARY KEY,
                created_at INTEGER NOT NULL,
                item_json TEXT NOT NULL
            );",
        )
        .map_err(|e| format!("Initialisation tables runs impossible: {e}"))?;

        Ok(Self { conn })
    }

    pub fn create_run(
        &self,
        run_id: &str,
        kind: RunKind,
        specs: &[MultiPageTaskSpec],
    ) -> Result<(), String> {
        let now = Utc::now().timestamp();
        let kind_json =
            serde_json::to_string(&kind).unwrap_or_else(|_| "\"bootstrap\"".to_string());
        let status_json = serde_json::to_string(&RunStatus::Running)
            .unwrap_or_else(|_| "\"running\"".to_string());
        self.conn
            .execute(
                "INSERT OR REPLACE INTO harness_runs (run_id, kind_json, status_json, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                params![run_id, kind_json, status_json, now],
            )
            .map_err(|e| format!("Enregistrement run impossible: {e}"))?;

        let queued_json =
            serde_json::to_string(&TaskState::Queued).unwrap_or_else(|_| "\"queued\"".to_string());
        for spec in specs {
            let spec_json = serde_json::to_string(spec).unwrap_or_else(|_| "{}".to_string());
            self.conn
                .execute(
                    "INSERT OR REPLACE INTO harness_tasks
                     (task_id, run_id, label, rel_path, section_dir, state_json, spec_json, proposal_json, error, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, NULL, ?8)",
                    params![
                        spec.task_id,
                        run_id,
                        spec.title,
                        spec.rel_path,
                        spec.section_dir,
                        queued_json,
                        spec_json,
                        now
                    ],
                )
                .map_err(|e| format!("Enregistrement task impossible: {e}"))?;
        }
        Ok(())
    }

    pub fn update_task(
        &self,
        task_id: &str,
        state: TaskState,
        proposal: Option<&PageProposal>,
        error: Option<&str>,
    ) {
        let now = Utc::now().timestamp();
        let state_json =
            serde_json::to_string(&state).unwrap_or_else(|_| "\"running\"".to_string());
        let proposal_json = proposal.and_then(|p| serde_json::to_string(p).ok());
        let _ = self.conn.execute(
            "UPDATE harness_tasks
             SET state_json = ?2, proposal_json = COALESCE(?3, proposal_json), error = ?4, updated_at = ?5
             WHERE task_id = ?1",
            params![task_id, state_json, proposal_json, error, now],
        );
    }

    pub fn update_run_status(&self, run_id: &str, status: RunStatus) {
        let status_json =
            serde_json::to_string(&status).unwrap_or_else(|_| "\"completed\"".to_string());
        let _ = self.conn.execute(
            "UPDATE harness_runs SET status_json = ?2 WHERE run_id = ?1",
            params![run_id, status_json],
        );
    }

    pub fn record_run_history(&self, item: &RunHistoryItem) {
        let Ok(item_json) = serde_json::to_string(item) else {
            return;
        };
        let _ = self.conn.execute(
            "INSERT OR REPLACE INTO harness_run_history (run_id, created_at, item_json)
             VALUES (?1, ?2, ?3)",
            params![item.run_id, item.created_at, item_json],
        );
        // Keep lightweight history capped to the 50 most recent runs
        let _ = self.conn.execute(
            "DELETE FROM harness_run_history WHERE run_id NOT IN (
                SELECT run_id FROM harness_run_history ORDER BY created_at DESC LIMIT 50
            )",
            [],
        );
    }

    pub fn list_run_history(&self, limit: usize) -> Result<Vec<RunHistoryItem>, String> {
        let cap = limit.clamp(1, 100) as i64;
        let mut stmt = self
            .conn
            .prepare("SELECT item_json FROM harness_run_history ORDER BY created_at DESC LIMIT ?1")
            .map_err(|e| format!("Lecture historique runs impossible: {e}"))?;
        let rows = stmt
            .query_map(params![cap], |r| r.get::<_, String>(0))
            .map_err(|e| format!("Itération historique runs impossible: {e}"))?;
        let mut items = Vec::new();
        for raw in rows.flatten() {
            if let Ok(item) = serde_json::from_str::<RunHistoryItem>(&raw) {
                items.push(item);
            }
        }
        Ok(items)
    }

    pub fn load_run(&self, run_id: &str) -> Result<Option<PersistedRunSnapshot>, String> {
        let row = self
            .conn
            .query_row(
                "SELECT run_id, kind_json, status_json, created_at FROM harness_runs WHERE run_id = ?1",
                params![run_id],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, i64>(3)?,
                    ))
                },
            )
            .ok();
        let Some((id, kind_json, status_json, created_at)) = row else {
            return Ok(None);
        };

        let mut stmt = self
            .conn
            .prepare(
                "SELECT task_id, label, rel_path, section_dir, state_json, proposal_json, error
                 FROM harness_tasks WHERE run_id = ?1 ORDER BY task_id ASC",
            )
            .map_err(|e| format!("Lecture tasks impossible: {e}"))?;

        let rows = stmt
            .query_map(params![run_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, String>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, Option<String>>(6)?,
                ))
            })
            .map_err(|e| format!("Itération tasks impossible: {e}"))?;

        let mut tasks = Vec::new();
        for item in rows.flatten() {
            let state: TaskState = serde_json::from_str(&item.4).unwrap_or(TaskState::Failed);
            let proposal: Option<PageProposal> =
                item.5.as_deref().and_then(|j| serde_json::from_str(j).ok());
            tasks.push(PersistedTaskRecord {
                task_id: item.0,
                label: item.1,
                rel_path: item.2,
                section_dir: item.3,
                state,
                proposal,
                error: item.6,
            });
        }

        Ok(Some(PersistedRunSnapshot {
            run_id: id,
            kind: serde_json::from_str(&kind_json).unwrap_or(RunKind::Bootstrap),
            status: serde_json::from_str(&status_json).unwrap_or(RunStatus::Failed),
            created_at,
            tasks,
        }))
    }

    pub fn load_latest_run(&self) -> Result<Option<PersistedRunSnapshot>, String> {
        let latest_id: Option<String> = self
            .conn
            .query_row(
                "SELECT run_id FROM harness_runs ORDER BY created_at DESC LIMIT 1",
                [],
                |r| r.get(0),
            )
            .ok();
        match latest_id {
            Some(id) => self.load_run(&id),
            None => Ok(None),
        }
    }

    pub fn load_failed_specs(&self, run_id: &str) -> Result<Vec<MultiPageTaskSpec>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT state_json, spec_json FROM harness_tasks WHERE run_id = ?1 ORDER BY task_id ASC",
            )
            .map_err(|e| format!("Lecture failed specs impossible: {e}"))?;
        let rows = stmt
            .query_map(params![run_id], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(|e| format!("Itération failed specs impossible: {e}"))?;

        let mut specs = Vec::new();
        for (state_json, spec_json) in rows.flatten() {
            let state: TaskState = serde_json::from_str(&state_json).unwrap_or(TaskState::Failed);
            if matches!(
                state,
                TaskState::Failed | TaskState::Cancelled | TaskState::Queued
            ) {
                if let Ok(spec) = serde_json::from_str::<MultiPageTaskSpec>(&spec_json) {
                    specs.push(spec);
                }
            }
        }
        Ok(specs)
    }
}

pub struct RepairLoopInput<'a> {
    pub repo_root: &'a Path,
    pub index: &'a RepoIndex,
    pub ai: &'a AiConfig,
    pub locale: &'a str,
    pub target_rel_path: Option<&'a str>,
    pub is_root_file: bool,
    pub original_body: Option<&'a str>,
    pub instruction: &'a str,
    pub planned_doc_paths: &'a HashSet<String>,
}

/// Runs all 4 deterministic Sensors and, if errors remain, runs up to 2 bounded fast self-repair
/// micro-turns (0-tool mode on `AiRole::Fast`).
pub async fn verify_and_repair_markdown(
    initial_body: String,
    input: &RepairLoopInput<'_>,
    ctx: &RunContext,
) -> (String, VerificationReport) {
    let label = input.target_rel_path.unwrap_or("page").to_string();
    ctx.emit(HarnessEvent::TaskStateChanged {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        label: label.clone(),
        state: TaskState::Verifying,
    });

    // 1. Deterministic manual-block restoration before first sensor pass
    let mut current = if let Some(orig) = input.original_body {
        let (fixed, restored) = restore_missing_manual_blocks(orig, &initial_body);
        if restored > 0 {
            ctx.emit(HarnessEvent::Activity {
                run_id: ctx.run_id.clone(),
                task_id: ctx.task_id.clone(),
                label: format!("Protection manuelle : {restored} bloc(s) restauré(s)"),
                detail: None,
            });
        }
        fixed
    } else {
        initial_body
    };

    let sensor_ctx = SensorContext {
        repo_root: input.repo_root,
        index: input.index,
        target_rel_path: input.target_rel_path,
        is_root_file: input.is_root_file,
        original_body: input.original_body,
        instruction: input.instruction,
        planned_doc_paths: input.planned_doc_paths,
    };

    let mut report = run_all_sensors(&current, &sensor_ctx);
    ctx.emit(HarnessEvent::SensorReport {
        run_id: ctx.run_id.clone(),
        task_id: ctx.task_id.clone(),
        report: report.clone(),
    });

    let mut attempts = 0u8;
    while !report.passed && attempts < MAX_REPAIR_ATTEMPTS && !ctx.cancel.is_cancelled() {
        attempts += 1;
        ctx.emit(HarnessEvent::TaskStateChanged {
            run_id: ctx.run_id.clone(),
            task_id: ctx.task_id.clone(),
            label: label.clone(),
            state: TaskState::Repairing,
        });
        ctx.emit(HarnessEvent::Activity {
            run_id: ctx.run_id.clone(),
            task_id: ctx.task_id.clone(),
            label: format!("Auto-réparation ({attempts}/{MAX_REPAIR_ATTEMPTS})…"),
            detail: Some(format!("{} erreur(s) capteur", report.issues.len())),
        });

        let repair_prompt =
            build_repair_prompt(&current, &report, input.is_root_file, input.locale);
        let repair_pack = ContextPack {
            system_prefix:
                "You fix deterministic documentation verification issues cleanly and concisely."
                    .to_string(),
            user_prompt: repair_prompt,
            selected_files: Vec::new(),
            index_stats: input.index.stats.clone(),
        };
        let fast_model = resolve_provider_model(input.ai, AiRole::Fast).await;

        let repair_res = invoke_provider_once(
            &ProviderCall {
                ai: input.ai,
                role: AiRole::Fast,
                model: &fast_model,
                pack: &repair_pack,
                index: input.index,
                repo_root: input.repo_root,
                allow_tools: false,
            },
            ctx,
        )
        .await;

        match repair_res {
            Ok(out) => {
                let candidate = if let Some(structured) = out.structured {
                    structured.markdown_body
                } else {
                    let cleaned = extract_markdown_output(&out.text, false);
                    let (_, body) = parse_frontmatter(&cleaned);
                    if body.trim().is_empty() {
                        cleaned
                    } else {
                        body
                    }
                };
                if !candidate.trim().is_empty() {
                    current = if let Some(orig) = input.original_body {
                        restore_missing_manual_blocks(orig, &candidate).0
                    } else {
                        candidate
                    };
                }
                report = run_all_sensors(&current, &sensor_ctx);
                report.repair_attempts = attempts;
                ctx.emit(HarnessEvent::SensorReport {
                    run_id: ctx.run_id.clone(),
                    task_id: ctx.task_id.clone(),
                    report: report.clone(),
                });
            }
            Err(_) => {
                report.repair_attempts = attempts;
                break;
            }
        }
    }

    (current, report)
}

fn extract_json_object(raw: &str) -> Option<String> {
    let cleaned = extract_markdown_output(raw, false);
    let start = cleaned.find('{')?;
    let end = cleaned.rfind('}')?;
    if end > start {
        Some(cleaned[start..=end].to_string())
    } else {
        None
    }
}

fn build_deterministic_fallback_plan(
    repo_root: &Path,
    index: &RepoIndex,
    locale: &str,
    model: &str,
    provider: &str,
) -> BootstrapPlan {
    let top_files = index.summary().top_files;
    let pick = |start: usize, count: usize| -> Vec<String> {
        top_files.iter().skip(start).take(count).cloned().collect()
    };

    let is_en = locale == "en";
    let templates = vec![
        (
            "01-overview",
            "index.md",
            if is_en {
                "Project Overview"
            } else {
                "Vue d'ensemble du projet"
            },
            "✨",
            if is_en {
                "Explain the project's purpose, main features, and end-to-end user workflow with a concise Mermaid diagram."
            } else {
                "Explique l'objectif du projet, ses fonctionnalités clés et le parcours principal avec un schéma Mermaid concis."
            },
            pick(0, 4),
            true,
            DocManagedMode::Hybrid,
        ),
        (
            "02-architecture",
            "index.md",
            if is_en {
                "Technical Architecture"
            } else {
                "Architecture technique"
            },
            "🏗️",
            if is_en {
                "Map the real technical stack, core modules, data flows with a Mermaid diagram, and module boundaries."
            } else {
                "Cartographie la stack réelle, les modules majeurs, les flux de données (schéma Mermaid) et les responsabilités."
            },
            pick(0, 6),
            true,
            DocManagedMode::Hybrid,
        ),
        (
            "03-guides",
            "getting-started.md",
            if is_en {
                "Getting Started & Dev Guide"
            } else {
                "Démarrage rapide & Développement"
            },
            "🚀",
            if is_en {
                "Provide exact setup prerequisites, install/dev/test/build commands, and troubleshooting tips grounded in repo manifests."
            } else {
                "Fournis les prérequis exacts, commandes d'installation/dev/test/build et bonnes pratiques ancrées dans les manifests du dépôt."
            },
            pick(0, 3),
            false,
            DocManagedMode::Hybrid,
        ),
        (
            "05-reference",
            "modules.md",
            if is_en {
                "Core Modules & API Reference"
            } else {
                "Référence des modules & APIs"
            },
            "📖",
            if is_en {
                "Document the primary exported symbols, IPC/HTTP commands, data models, and configuration keys."
            } else {
                "Documente les principaux symboles exportés, commandes IPC/HTTP, modèles de données et clés de configuration."
            },
            pick(2, 6),
            false,
            DocManagedMode::Auto,
        ),
    ];

    let pages = templates
        .into_iter()
        .enumerate()
        .map(
            |(idx, (sec, file, title, icon, goal, sources, mermaid, managed))| {
                let rel_path = format!("docs/{sec}/{file}");
                let already_exists = repo_root.join(&rel_path).is_file();
                BlueprintPageSpec {
                    id: format!("bp-{}", idx + 1),
                    section_dir: format!("docs/{sec}"),
                    rel_path,
                    title: title.to_string(),
                    icon: icon.to_string(),
                    goal: goal.to_string(),
                    sources,
                    include_mermaid: mermaid,
                    managed,
                    selected: true,
                    already_exists,
                }
            },
        )
        .collect();

    BootstrapPlan {
        summary: if is_en {
            "Canonical 4-page DocNook documentation blueprint grounded in the repository AST index."
                .to_string()
        } else {
            "Plan de documentation canonique DocNook (4 pages) basé sur l'index AST du dépôt."
                .to_string()
        },
        pages,
        model_used: model.to_string(),
        provider_used: provider.to_string(),
    }
}

/// Phase 1 of Bootstrap: generates a structured, user-editable multi-page documentation Blueprint
/// in a single fast call on the Reasoning model (with deterministic fallback if JSON fails).
pub async fn propose_bootstrap_blueprint(
    repo_root: &Path,
    locale: &str,
    ai: &AiConfig,
    cancel: CancellationToken,
) -> Result<BootstrapPlan, HarnessError> {
    let root_owned = repo_root.to_path_buf();
    let index = tokio::task::spawn_blocking(move || index_repository(&root_owned))
        .await
        .map_err(|e| HarnessError::Provider(format!("Indexation interrompue: {e}")))?
        .map_err(HarnessError::Provider)?;

    let model = resolve_provider_model(ai, AiRole::Reasoning).await;
    let provider = provider_label(&ai.provider);
    let repo_map = index.render_map(&[], 12_000);
    let manifest_info = load_manifest(repo_root)
        .and_then(|m| serde_json::to_string_pretty(&m).ok())
        .unwrap_or_else(|| "Not initialized".to_string());

    let lang = if locale == "en" { "English" } else { "French" };
    let prompt = format!(
        "You are DocNook's Documentation Blueprint Architect.\n\
        Design a concise, high-impact documentation plan of 4 to 7 pages tailored to this exact repository.\n\
        Write titles, summary, and goals in {lang}.\n\
        Return ONLY valid JSON matching this exact schema (no prose, no markdown fence):\n\
        {{\n\
          \"summary\": \"1-2 sentence plan summary\",\n\
          \"pages\": [\n\
            {{\n\
              \"section_dir\": \"docs/01-overview\",\n\
              \"slug\": \"index\",\n\
              \"title\": \"Page Title\",\n\
              \"icon\": \"✨\",\n\
              \"goal\": \"Precise scope of what this page covers\",\n\
              \"sources\": [\"real/path/from/repomap.rs\"],\n\
              \"include_mermaid\": true,\n\
              \"managed\": \"hybrid\"\n\
            }}\n\
          ]\n\
        }}\n\
        Allowed `section_dir` values: `docs/01-overview`, `docs/02-architecture`, `docs/03-guides`, `docs/04-decisions`, `docs/05-reference`.\n\
        Allowed `managed` values: `auto`, `hybrid`, `manual`.\n\
        Every path in `sources` MUST exist in the REPOSITORY MAP below.\n\n\
        CURRENT MANIFEST:\n{manifest_info}\n\n\
        RANKED REPOSITORY MAP:\n{repo_map}"
    );

    let pack = ContextPack {
        system_prefix: "You design structured JSON documentation blueprints strictly grounded in the provided repository map.".to_string(),
        user_prompt: prompt,
        selected_files: Vec::new(),
        index_stats: index.stats.clone(),
    };
    let ctx = RunContext {
        run_id: "blueprint".to_string(),
        task_id: "blueprint:1".to_string(),
        budgets: ExecutionBudgets::from_config(ai),
        cancel,
        sink: noop_sink(),
    };

    let raw = match invoke_provider_once(
        &ProviderCall {
            ai,
            role: AiRole::Reasoning,
            model: &model,
            pack: &pack,
            index: &index,
            repo_root,
            allow_tools: false,
        },
        &ctx,
    )
    .await
    {
        Ok(out) => out.text,
        Err(HarnessError::Cancelled) => return Err(HarnessError::Cancelled),
        Err(_) => {
            return Ok(build_deterministic_fallback_plan(
                repo_root, &index, locale, &model, provider,
            ));
        }
    };

    let indexed_set: HashSet<&str> = index.files.iter().map(|f| f.rel_path.as_str()).collect();
    if let Some(json_str) = extract_json_object(&raw) {
        if let Ok(val) = serde_json::from_str::<serde_json::Value>(&json_str) {
            if let Some(arr) = val["pages"].as_array() {
                let mut pages = Vec::new();
                let mut seen_paths = HashSet::new();
                for (i, item) in arr.iter().take(10).enumerate() {
                    let raw_sec = item["section_dir"]
                        .as_str()
                        .unwrap_or("docs/01-overview")
                        .trim();
                    let section_dir = if raw_sec.starts_with("docs/") {
                        raw_sec.trim_end_matches('/').to_string()
                    } else {
                        format!("docs/{}", raw_sec.trim_matches('/'))
                    };
                    let title = item["title"].as_str().unwrap_or("").trim();
                    if title.is_empty() {
                        continue;
                    }
                    let raw_slug = item["slug"]
                        .as_str()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| s.trim_end_matches(".md").to_string())
                        .unwrap_or_else(|| slugify(title));
                    let slug = if raw_slug == "index" {
                        "index".to_string()
                    } else {
                        slugify(&raw_slug)
                    };
                    let rel_path = format!("{section_dir}/{slug}.md");
                    if !is_doc_path(&rel_path, None) || !seen_paths.insert(rel_path.clone()) {
                        continue;
                    }
                    let sources: Vec<String> = item["sources"]
                        .as_array()
                        .map(|s| {
                            s.iter()
                                .filter_map(|v| v.as_str())
                                .map(|p| p.trim().trim_start_matches("./").to_string())
                                .filter(|p| {
                                    indexed_set.contains(p.as_str()) || repo_root.join(p).exists()
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    let managed = item["managed"]
                        .as_str()
                        .and_then(DocManagedMode::parse)
                        .unwrap_or(DocManagedMode::Hybrid);

                    pages.push(BlueprintPageSpec {
                        id: format!("bp-{}", i + 1),
                        section_dir,
                        already_exists: repo_root.join(&rel_path).is_file(),
                        rel_path,
                        title: title.to_string(),
                        icon: item["icon"].as_str().unwrap_or("📄").trim().to_string(),
                        goal: item["goal"].as_str().unwrap_or(title).trim().to_string(),
                        sources,
                        include_mermaid: item["include_mermaid"].as_bool().unwrap_or(false),
                        managed,
                        selected: true,
                    });
                }

                if !pages.is_empty() {
                    return Ok(BootstrapPlan {
                        summary: val["summary"]
                            .as_str()
                            .unwrap_or("Documentation Blueprint")
                            .to_string(),
                        pages,
                        model_used: model,
                        provider_used: provider.to_string(),
                    });
                }
            }
        }
    }

    Ok(build_deterministic_fallback_plan(
        repo_root, &index, locale, &model, provider,
    ))
}

fn write_proposal_to_disk(
    repo_root: &Path,
    item: &ApplyProposalItem,
    head_commit: Option<&str>,
) -> Result<String, String> {
    let manifest = load_manifest(repo_root);
    let rel_path = if let Some(ref p) = item.rel_path {
        p.trim().to_string()
    } else {
        let dir = item
            .section_dir
            .as_deref()
            .unwrap_or("docs")
            .trim()
            .trim_matches('/');
        format!("{dir}/{}.md", slugify(&item.title))
    };

    if !is_doc_path(&rel_path, manifest.as_ref()) {
        return Err(format!("Chemin hors documentation refusé : {rel_path}"));
    }
    resolve_safe_path(repo_root, &rel_path)?;

    let is_root = is_root_doc_file(&rel_path, manifest.as_ref());
    if is_root {
        save_doc_page(repo_root, &rel_path, &item.markdown_body, None)?;
        return Ok(rel_path);
    }

    let existing_meta = read_doc_page(repo_root, &rel_path)
        .ok()
        .and_then(|p| p.frontmatter);

    let mut prov = item
        .provenance
        .clone()
        .or_else(|| existing_meta.as_ref().and_then(|m| m.docnook.clone()))
        .unwrap_or_default();
    if prov.sources.is_empty() {
        prov.sources = extract_referenced_file_paths(&item.markdown_body)
            .into_iter()
            .filter(|p| repo_root.join(p).exists())
            .take(12)
            .collect();
    }
    if let Some(hash) = head_commit {
        prov.synced_commit = Some(hash.to_string());
    }

    let meta = DocPageMeta {
        title: if !item.title.trim().is_empty() {
            item.title.trim().to_string()
        } else {
            existing_meta
                .as_ref()
                .map(|m| m.title.clone())
                .unwrap_or_else(|| "Documentation".to_string())
        },
        icon: if !item.icon.trim().is_empty() {
            item.icon.trim().to_string()
        } else {
            existing_meta
                .as_ref()
                .map(|m| m.icon.clone())
                .unwrap_or_else(|| "📄".to_string())
        },
        status: existing_meta
            .as_ref()
            .map(|m| m.status.clone())
            .unwrap_or_else(|| "draft".to_string()),
        order: existing_meta.as_ref().map(|m| m.order).unwrap_or(20),
        tags: if !item.tags.is_empty() {
            item.tags.clone()
        } else {
            existing_meta
                .as_ref()
                .map(|m| m.tags.clone())
                .unwrap_or_default()
        },
        docnook: Some(prov),
    };

    save_doc_page(repo_root, &rel_path, &item.markdown_body, Some(&meta))?;
    Ok(rel_path)
}

pub fn apply_page_proposals(
    repo_root: &Path,
    items: &[ApplyProposalItem],
    kind_label: &str,
) -> Result<ApplyProposalsResult, String> {
    if items.is_empty() {
        return Err("Aucune page sélectionnée à appliquer".to_string());
    }
    let head = current_head_short_hash(repo_root);
    let mut applied_paths = Vec::new();
    for item in items {
        let written = write_proposal_to_disk(repo_root, item, head.as_deref())?;
        applied_paths.push(written);
    }
    invalidate_git_cache(repo_root);
    let count = applied_paths.len();
    let suggested_commit_message = format!(
        "docs: {kind_label} ({count} page{})",
        if count > 1 { "s" } else { "" }
    );
    Ok(ApplyProposalsResult {
        applied_paths,
        suggested_commit_message,
    })
}

pub struct MultiPageRunRequest<'a> {
    pub repo_root: &'a Path,
    pub run_id: &'a str,
    pub kind: RunKind,
    pub specs: Vec<MultiPageTaskSpec>,
    pub locale: &'a str,
    pub ai: &'a AiConfig,
    pub auto_apply_auto_pages: bool,
    pub cancel: CancellationToken,
    pub sink: EventSink,
}

/// Executes a parallel multi-page DAG run with bounded concurrency, SQLite checkpointing,
/// deterministic 4-sensor verification + bounded self-repair, and optional auto-apply on `auto` pages.
pub async fn execute_multi_page_run(req: MultiPageRunRequest<'_>) -> Result<RunStatus, String> {
    let started = Instant::now();
    let total = req.specs.len();
    if total == 0 {
        return Err("Aucune page à traiter dans ce run".to_string());
    }

    (req.sink)(HarnessEvent::RunStarted {
        run_id: req.run_id.to_string(),
        kind: req.kind,
        total_tasks: total,
    });

    let store = RunStore::open(req.repo_root).ok();
    if let Some(ref s) = store {
        let _ = s.create_run(req.run_id, req.kind, &req.specs);
    }

    let root_owned = req.repo_root.to_path_buf();
    let index = Arc::new(
        tokio::task::spawn_blocking(move || index_repository(&root_owned))
            .await
            .map_err(|e| format!("Indexation interrompue: {e}"))??,
    );
    let head_commit = current_head_short_hash(req.repo_root);

    let planned_paths: Arc<HashSet<String>> =
        Arc::new(req.specs.iter().map(|s| s.rel_path.clone()).collect());
    let blueprint_summary = Arc::new(
        req.specs
            .iter()
            .map(|s| format!("- `{}` — {}", s.rel_path, s.title))
            .collect::<Vec<_>>()
            .join("\n"),
    );

    let is_cli = is_cli_provider(&req.ai.provider);
    let max_conc = if is_cli {
        req.ai.concurrency.clamp(1, 2)
    } else {
        req.ai.concurrency.clamp(1, 6)
    };
    let sem = Arc::new(Semaphore::new(max_conc));
    let mut set: JoinSet<(String, bool, bool)> = JoinSet::new();

    for spec in req.specs {
        let sem_clone = Arc::clone(&sem);
        let idx_clone = Arc::clone(&index);
        let planned_clone = Arc::clone(&planned_paths);
        let bp_clone = Arc::clone(&blueprint_summary);
        let repo_root = req.repo_root.to_path_buf();
        let run_id = req.run_id.to_string();
        let locale = req.locale.to_string();
        let ai = req.ai.clone();
        let cancel = req.cancel.clone();
        let sink = Arc::clone(&req.sink);
        let head_clone = head_commit.clone();
        let auto_apply = req.auto_apply_auto_pages;

        set.spawn(async move {
            let task_id = spec.task_id.clone();
            let permit = tokio::select! {
                biased;
                _ = cancel.cancelled() => return (task_id, false, true),
                p = sem_clone.acquire_owned() => match p {
                    Ok(p) => p,
                    Err(_) => return (task_id, false, true),
                }
            };
            let _permit = permit;
            if cancel.is_cancelled() {
                return (task_id, false, true);
            }

            let task_started = Instant::now();
            let task_store = RunStore::open(&repo_root).ok();
            let ctx = RunContext {
                run_id: run_id.clone(),
                task_id: task_id.clone(),
                budgets: ExecutionBudgets::from_config(&ai),
                cancel: cancel.clone(),
                sink: sink.clone(),
            };

            ctx.emit(HarnessEvent::TaskStateChanged {
                run_id: run_id.clone(),
                task_id: task_id.clone(),
                label: spec.title.clone(),
                state: TaskState::Running,
            });
            if let Some(ref s) = task_store {
                s.update_task(&task_id, TaskState::Running, None, None);
            }

            let existing_page = if spec.is_edit && repo_root.join(&spec.rel_path).is_file() {
                read_doc_page(&repo_root, &spec.rel_path).ok()
            } else {
                None
            };
            let is_root = is_root_doc_file(&spec.rel_path, load_manifest(&repo_root).as_ref());
            let orig_body = existing_page.as_ref().map(|p| p.body.as_str());
            let targeted_diff = if spec.is_edit && !spec.sources.is_empty() {
                collect_diff_for_paths(
                    &repo_root,
                    spec.synced_commit.as_deref(),
                    &spec.sources,
                    7_000,
                )
            } else {
                None
            };

            let role = if spec.is_edit {
                AiRole::Fast
            } else {
                AiRole::Reasoning
            };
            let model = resolve_provider_model(&ai, role).await;
            let pack = build_context_pack(&PackRequest {
                repo_root: &repo_root,
                index: &idx_clone,
                target_rel_path: if spec.is_edit {
                    Some(&spec.rel_path)
                } else {
                    None
                },
                section_dir: Some(&spec.section_dir),
                current_body: orig_body,
                is_root_file: is_root,
                instruction: &spec.instruction,
                locale: &locale,
                allow_tools: is_cli,
                rich_mode: !is_cli,
                explicit_sources: &spec.sources,
                targeted_diff: targeted_diff.as_deref(),
                blueprint_context: Some(&bp_clone),
            });

            ctx.emit(HarnessEvent::Activity {
                run_id: run_id.clone(),
                task_id: task_id.clone(),
                label: format!(
                    "{} ({} · {model})",
                    spec.title,
                    provider_label(&ai.provider)
                ),
                detail: Some(spec.rel_path.clone()),
            });

            let mut used_fallback = false;
            let primary = invoke_provider_once(
                &ProviderCall {
                    ai: &ai,
                    role,
                    model: &model,
                    pack: &pack,
                    index: &idx_clone,
                    repo_root: &repo_root,
                    allow_tools: is_cli,
                },
                &ctx,
            )
            .await;

            let output = match primary {
                Ok(out) => Ok(out),
                Err(err) if is_cli && err.should_try_zero_tool_fallback() => {
                    used_fallback = true;
                    ctx.emit(HarnessEvent::FallbackTriggered {
                        run_id: run_id.clone(),
                        task_id: task_id.clone(),
                        reason: format!("{} — bascule 0-outil", err.message()),
                    });
                    let fast_model = resolve_provider_model(&ai, AiRole::Fast).await;
                    let fb_pack = build_context_pack(&PackRequest {
                        repo_root: &repo_root,
                        index: &idx_clone,
                        target_rel_path: if spec.is_edit {
                            Some(&spec.rel_path)
                        } else {
                            None
                        },
                        section_dir: Some(&spec.section_dir),
                        current_body: orig_body,
                        is_root_file: is_root,
                        instruction: &spec.instruction,
                        locale: &locale,
                        allow_tools: false,
                        rich_mode: true,
                        explicit_sources: &spec.sources,
                        targeted_diff: targeted_diff.as_deref(),
                        blueprint_context: Some(&bp_clone),
                    });
                    invoke_provider_once(
                        &ProviderCall {
                            ai: &ai,
                            role: AiRole::Fast,
                            model: &fast_model,
                            pack: &fb_pack,
                            index: &idx_clone,
                            repo_root: &repo_root,
                            allow_tools: false,
                        },
                        &ctx,
                    )
                    .await
                }
                Err(err) => Err(err),
            };

            let output = match output {
                Ok(o) => o,
                Err(err) => {
                    let cancelled = matches!(err, HarnessError::Cancelled);
                    if cancelled {
                        ctx.emit(HarnessEvent::TaskStateChanged {
                            run_id: run_id.clone(),
                            task_id: task_id.clone(),
                            label: spec.title.clone(),
                            state: TaskState::Cancelled,
                        });
                        if let Some(ref s) = task_store {
                            s.update_task(&task_id, TaskState::Cancelled, None, None);
                        }
                    } else {
                        ctx.emit(HarnessEvent::TaskFailed {
                            run_id: run_id.clone(),
                            task_id: task_id.clone(),
                            error: err.message(),
                            retryable: err.is_retryable(),
                        });
                        if let Some(ref s) = task_store {
                            s.update_task(&task_id, TaskState::Failed, None, Some(&err.message()));
                        }
                    }
                    return (task_id, false, cancelled);
                }
            };

            let (title, icon, tags, raw_body) = if let Some(structured) = output.structured {
                (
                    structured.title.unwrap_or_else(|| spec.title.clone()),
                    structured.icon.unwrap_or_else(|| spec.icon.clone()),
                    structured.tags,
                    structured.markdown_body,
                )
            } else {
                let cleaned = extract_markdown_output(&output.text, !spec.is_edit);
                let (fm, body) = parse_frontmatter(&cleaned);
                (
                    fm.as_ref()
                        .map(|m| m.title.clone())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| spec.title.clone()),
                    fm.as_ref()
                        .map(|m| m.icon.clone())
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| spec.icon.clone()),
                    fm.map(|m| m.tags).unwrap_or_default(),
                    if body.trim().is_empty() {
                        cleaned
                    } else {
                        body
                    },
                )
            };

            // 4 deterministic Sensors + bounded self-repair (max 2 fast micro-turns)
            let (verified_body, report) = verify_and_repair_markdown(
                raw_body,
                &RepairLoopInput {
                    repo_root: &repo_root,
                    index: &idx_clone,
                    ai: &ai,
                    locale: &locale,
                    target_rel_path: Some(&spec.rel_path),
                    is_root_file: is_root,
                    original_body: orig_body,
                    instruction: &spec.instruction,
                    planned_doc_paths: &planned_clone,
                },
                &ctx,
            )
            .await;

            let mut final_sources = spec.sources.clone();
            if final_sources.is_empty() {
                final_sources = extract_referenced_file_paths(&verified_body)
                    .into_iter()
                    .filter(|p| repo_root.join(p).exists())
                    .take(12)
                    .collect();
            }
            let provenance = DocProvenance {
                managed: spec.managed,
                sources: final_sources,
                synced_commit: head_clone.clone(),
            };

            let elapsed_ms = task_started.elapsed().as_millis() as u64;
            let result = AiDocResult {
                model_used: model,
                provider_used: provider_label(&ai.provider).to_string(),
                title: Some(title.clone()),
                icon: Some(icon.clone()),
                tags: tags.clone(),
                markdown_body: verified_body.clone(),
                summary: format!("{} ({})", spec.rel_path, provider_label(&ai.provider)),
                used_fallback,
                elapsed_ms,
                input_tokens: output.input_tokens,
                output_tokens: output.output_tokens,
            };

            let mut auto_applied = false;
            if auto_apply && spec.managed == DocManagedMode::Auto && report.passed {
                let apply_item = ApplyProposalItem {
                    rel_path: Some(spec.rel_path.clone()),
                    section_dir: Some(spec.section_dir.clone()),
                    title,
                    icon,
                    tags,
                    markdown_body: verified_body,
                    provenance: Some(provenance.clone()),
                };
                if write_proposal_to_disk(&repo_root, &apply_item, head_clone.as_deref()).is_ok() {
                    auto_applied = true;
                }
            }

            let final_state = if auto_applied {
                TaskState::Applied
            } else {
                TaskState::ReadyForReview
            };
            let proposal = PageProposal {
                rel_path: Some(spec.rel_path.clone()),
                section_dir: Some(spec.section_dir.clone()),
                result,
                verification: Some(report),
                provenance: Some(provenance),
                auto_applied,
            };

            if let Some(ref s) = task_store {
                s.update_task(&task_id, final_state, Some(&proposal), None);
            }
            ctx.emit(HarnessEvent::TaskStateChanged {
                run_id: run_id.clone(),
                task_id: task_id.clone(),
                label: spec.title.clone(),
                state: final_state,
            });
            ctx.emit(HarnessEvent::TaskCompleted {
                run_id,
                task_id: task_id.clone(),
                proposal: Box::new(proposal),
            });

            (task_id, true, false)
        });
    }

    let mut ok_count = 0usize;
    let mut fail_count = 0usize;
    let mut cancelled_any = false;

    while let Some(joined) = set.join_next().await {
        match joined {
            Ok((_, true, _)) => ok_count += 1,
            Ok((_, false, true)) => cancelled_any = true,
            Ok((_, false, false)) | Err(_) => fail_count += 1,
        }
    }

    let status = if req.cancel.is_cancelled() || (cancelled_any && ok_count == 0) {
        RunStatus::Cancelled
    } else if fail_count == 0 {
        RunStatus::Completed
    } else if ok_count > 0 {
        RunStatus::PartialFailure
    } else {
        RunStatus::Failed
    };

    let elapsed_ms = started.elapsed().as_millis() as u64;
    if let Some(ref s) = store {
        s.update_run_status(req.run_id, status);
        // Aggregate lightweight observability telemetry from persisted tasks
        if let Ok(Some(snap)) = s.load_run(req.run_id) {
            let mut grounding_sum: u64 = 0;
            let mut grounding_count: u64 = 0;
            let mut input_sum: u64 = 0;
            let mut output_sum: u64 = 0;
            let mut has_input = false;
            let mut has_output = false;
            let mut used_fallback = false;
            let mut provider_used: Option<String> = None;
            let mut model_used: Option<String> = None;

            for tk in &snap.tasks {
                if let Some(ref prop) = tk.proposal {
                    if provider_used.is_none() {
                        provider_used = Some(prop.result.provider_used.clone());
                    }
                    if model_used.is_none() {
                        model_used = Some(prop.result.model_used.clone());
                    }
                    if prop.result.used_fallback {
                        used_fallback = true;
                    }
                    if let Some(inp) = prop.result.input_tokens {
                        input_sum += inp;
                        has_input = true;
                    }
                    if let Some(out) = prop.result.output_tokens {
                        output_sum += out;
                        has_output = true;
                    }
                    if let Some(ref v) = prop.verification {
                        grounding_sum += v.grounding_score as u64;
                        grounding_count += 1;
                    }
                }
            }
            let avg_grounding_score = grounding_sum
                .checked_div(grounding_count)
                .map(|v| v.min(100) as u8);
            let label = match req.kind {
                RunKind::Bootstrap => "Bootstrap",
                RunKind::DriftSync => "Drift Sync",
                RunKind::EditPage => "Edit",
                RunKind::GeneratePage => "Generate",
            };
            s.record_run_history(&RunHistoryItem {
                run_id: req.run_id.to_string(),
                kind: req.kind,
                status,
                created_at: Utc::now().timestamp(),
                elapsed_ms,
                provider_used: provider_used
                    .or_else(|| Some(provider_label(&req.ai.provider).to_string())),
                model_used,
                total_tasks: total,
                succeeded_tasks: ok_count,
                failed_tasks: fail_count,
                avg_grounding_score,
                input_tokens: if has_input { Some(input_sum) } else { None },
                output_tokens: if has_output { Some(output_sum) } else { None },
                used_fallback,
                summary: format!("{label} ({ok_count}/{total})"),
            });
        }
    }
    if req.auto_apply_auto_pages && ok_count > 0 {
        invalidate_git_cache(req.repo_root);
    }
    (req.sink)(HarnessEvent::RunFinished {
        run_id: req.run_id.to_string(),
        status,
        elapsed_ms,
    });

    Ok(status)
}

/// Converts selected Blueprint specs into DAG tasks.
pub fn specs_from_blueprint(
    run_id: &str,
    pages: &[BlueprintPageSpec],
    locale: &str,
) -> Vec<MultiPageTaskSpec> {
    pages
        .iter()
        .filter(|p| p.selected)
        .enumerate()
        .map(|(i, p)| {
            let mermaid_hint = if p.include_mermaid {
                if locale == "en" {
                    " Include a clean Mermaid diagram (```mermaid) illustrating the architecture or main flow."
                } else {
                    " Inclus un schéma Mermaid clair (```mermaid) illustrant l'architecture ou le flux principal."
                }
            } else {
                ""
            };
            MultiPageTaskSpec {
                task_id: format!("{run_id}:{}", i + 1),
                rel_path: p.rel_path.clone(),
                section_dir: p.section_dir.clone(),
                title: p.title.clone(),
                icon: p.icon.clone(),
                instruction: format!("Page `{}` — {}.{}", p.title, p.goal, mermaid_hint),
                sources: p.sources.clone(),
                managed: p.managed,
                is_edit: p.already_exists,
                synced_commit: None,
            }
        })
        .collect()
}

/// Builds surgical Drift Sync tasks strictly for the requested drifted documentation pages.
pub fn specs_from_drift(
    repo_root: &Path,
    run_id: &str,
    target_rel_paths: &[String],
    locale: &str,
) -> Result<Vec<MultiPageTaskSpec>, String> {
    let index = index_repository(repo_root)?;
    let health = compute_doc_health_with_index(repo_root, &index);
    let wanted: HashSet<&str> = target_rel_paths.iter().map(String::as_str).collect();

    let mut specs = Vec::new();
    for (idx, page) in health
        .pages
        .into_iter()
        .filter(|p| wanted.is_empty() || wanted.contains(p.rel_path.as_str()))
        .enumerate()
    {
        if wanted.is_empty() && page.changed_files.is_empty() && page.broken_refs.is_empty() {
            continue;
        }
        let section_dir = Path::new(&page.rel_path)
            .parent()
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "docs".to_string());

        let changed_desc = if page.changed_files.is_empty() {
            page.sources.join(", ")
        } else {
            page.changed_files.join(", ")
        };
        let broken_desc = if page.broken_refs.is_empty() {
            String::new()
        } else {
            format!(
                " Broken/deleted file refs to fix: {}.",
                page.broken_refs.join(", ")
            )
        };
        let instruction = if locale == "en" {
            format!(
                "Synchronize `{}` strictly with the code changes in: {changed_desc}.{broken_desc} Apply surgical updates while preserving all accurate sections and `<!-- docnook:manual -->` blocks.",
                page.rel_path
            )
        } else {
            format!(
                "Synchronise `{}` avec les changements de code dans : {changed_desc}.{broken_desc} Mets à jour chirurgicalement les sections impactées tout en préservant le reste et tous les blocs `<!-- docnook:manual -->`.",
                page.rel_path
            )
        };

        specs.push(MultiPageTaskSpec {
            task_id: format!("{run_id}:{}", idx + 1),
            rel_path: page.rel_path,
            section_dir,
            title: page.title,
            icon: "📄".to_string(),
            instruction,
            sources: if !page.changed_files.is_empty() {
                page.changed_files
            } else {
                page.sources
            },
            managed: page.managed,
            is_edit: true,
            synced_commit: page.synced_commit,
        });
    }

    Ok(specs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn run_store_checkpoints_and_extracts_failed_specs_for_resume() {
        let dir = tempdir().unwrap();
        let store = RunStore::open_at(&dir.path().join("state.db")).unwrap();

        let specs = vec![
            MultiPageTaskSpec {
                task_id: "r1:1".to_string(),
                rel_path: "docs/01-overview/index.md".to_string(),
                section_dir: "docs/01-overview".to_string(),
                title: "Overview".to_string(),
                icon: "✨".to_string(),
                instruction: "Write overview".to_string(),
                sources: vec!["src/main.rs".to_string()],
                managed: DocManagedMode::Hybrid,
                is_edit: false,
                synced_commit: None,
            },
            MultiPageTaskSpec {
                task_id: "r1:2".to_string(),
                rel_path: "docs/02-architecture/index.md".to_string(),
                section_dir: "docs/02-architecture".to_string(),
                title: "Architecture".to_string(),
                icon: "🏗️".to_string(),
                instruction: "Write arch".to_string(),
                sources: vec!["src/lib.rs".to_string()],
                managed: DocManagedMode::Auto,
                is_edit: false,
                synced_commit: None,
            },
        ];

        store.create_run("r1", RunKind::Bootstrap, &specs).unwrap();
        store.update_task("r1:1", TaskState::ReadyForReview, None, None);
        store.update_task("r1:2", TaskState::Failed, None, Some("rate limit"));
        store.update_run_status("r1", RunStatus::PartialFailure);

        let snap = store.load_latest_run().unwrap().unwrap();
        assert_eq!(snap.status, RunStatus::PartialFailure);
        assert_eq!(snap.tasks.len(), 2);

        let retry = store.load_failed_specs("r1").unwrap();
        assert_eq!(retry.len(), 1);
        assert_eq!(retry[0].rel_path, "docs/02-architecture/index.md");
    }

    #[test]
    fn apply_page_proposals_writes_frontmatter_provenance_atomically() {
        let dir = tempdir().unwrap();
        fs::create_dir_all(dir.path().join("docs/02-architecture")).unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/engine.rs"), "pub fn run() {}\n").unwrap();

        let applied = apply_page_proposals(
            dir.path(),
            &[ApplyProposalItem {
                rel_path: Some("docs/02-architecture/engine.md".to_string()),
                section_dir: Some("docs/02-architecture".to_string()),
                title: "Engine".to_string(),
                icon: "⚙️".to_string(),
                tags: vec!["rust".to_string()],
                markdown_body: "## Core\nUses `src/engine.rs`.\n".to_string(),
                provenance: Some(DocProvenance {
                    managed: DocManagedMode::Auto,
                    sources: vec!["src/engine.rs".to_string()],
                    synced_commit: None,
                }),
            }],
            "bootstrap",
        )
        .unwrap();

        assert_eq!(
            applied.applied_paths,
            vec!["docs/02-architecture/engine.md"]
        );
        let saved = read_doc_page(dir.path(), "docs/02-architecture/engine.md").unwrap();
        let prov = saved.frontmatter.unwrap().docnook.unwrap();
        assert_eq!(prov.managed, DocManagedMode::Auto);
        assert_eq!(prov.sources, vec!["src/engine.rs"]);
    }
}
