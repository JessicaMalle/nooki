use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, Mutex};

use clap::{Parser, Subcommand};
use serde::Serialize;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use docnook_core::config::load_config;
use docnook_core::docs::{is_root_doc_file, load_manifest, parse_frontmatter, read_doc_page};
use docnook_core::harness::drift::compute_doc_health_with_index;
use docnook_core::harness::orchestrator::{
    apply_page_proposals, execute_multi_page_run, propose_bootstrap_blueprint,
    specs_from_blueprint, specs_from_drift, MultiPageRunRequest,
};
use docnook_core::harness::packer::{build_context_pack, PackRequest};
use docnook_core::harness::prompts::{extract_markdown_output, strip_outer_markdown_fence};
use docnook_core::harness::sensors::{build_repair_prompt, run_all_sensors, SensorContext};
use docnook_core::index::index_repository;
use docnook_core::mcp::serve_mcp_stdio;
use docnook_core::models::{
    ApplyProposalItem, DocHealthReport, DriftSeverity, HarnessEvent, PageProposal, RunKind,
    SensorSeverity, VerificationReport,
};

#[derive(Parser, Debug)]
#[command(
    name = "docnook",
    version,
    about = "DocNook AI Documentation Harness CLI & MCP Server"
)]
struct Cli {
    /// Path to the target Git repository (defaults to current working directory)
    #[arg(long, short = 'p', global = true)]
    path: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// Use the operator-provided NOOKI_AGENT_SERVER and NOOKI_AGENT_TOKEN mandate
    SharedTicket {
        #[arg(value_parser=["claim","report"])]
        op: String,
        #[arg(long)]
        text: Option<String>,
    },
    /// Run all 4 deterministic documentation sensors + drift checks (0 LLM calls, CI-ready)
    Check {
        /// Output machine-readable JSON
        #[arg(long)]
        json: bool,
        /// Treat sensor warnings as errors
        #[arg(long)]
        strict: bool,
        /// Do not fail the exit code on critical code↔doc drift
        #[arg(long)]
        ignore_drift: bool,
    },
    /// Inspect page-level code↔doc drift and documentation health score (0 LLM calls)
    Drift {
        /// Output machine-readable JSON
        #[arg(long)]
        json: bool,
    },
    /// Synchronize drifted documentation pages headlessly using the configured AI Harness
    Sync {
        /// Automatically write verified proposals directly to disk
        #[arg(long)]
        auto: bool,
        /// Optional comma-separated list of doc rel_paths to synchronize
        #[arg(long, value_delimiter = ',')]
        pages: Vec<String>,
        /// Output NDJSON events / JSON summary
        #[arg(long)]
        json: bool,
    },
    /// Generate a project documentation Blueprint and execute it headlessly
    Bootstrap {
        /// Automatically write verified proposals directly to disk
        #[arg(long)]
        auto: bool,
        /// Output NDJSON events / JSON summary
        #[arg(long)]
        json: bool,
    },
    /// Start the DocNook MCP server over stdio (JSON-RPC 2.0)
    Mcp,
    /// Export an exact Harness ContextPack (or Blueprint prompt) as JSON for ML dataset & eval pipelines
    ExportPack {
        /// Target documentation rel_path for edit/sync tasks (omit for new page generation)
        #[arg(long)]
        target: Option<String>,
        /// Target section directory for page generation (e.g. docs/02-architecture)
        #[arg(long)]
        section_dir: Option<String>,
        /// Instruction sent to the documentation writer
        #[arg(long, default_value = "")]
        instruction: String,
        /// Optional path to a file containing the instruction
        #[arg(long)]
        instruction_file: Option<PathBuf>,
        /// Locale (`fr` or `en`)
        #[arg(long, default_value = "fr")]
        locale: String,
        /// Include tool-use guidance in the system prefix
        #[arg(long)]
        allow_tools: bool,
        /// Use rich context budget instead of compact budget
        #[arg(long)]
        rich_mode: bool,
        /// Optional comma-separated explicit source file paths
        #[arg(long, value_delimiter = ',')]
        sources: Vec<String>,
        /// Optional file containing a custom current page body (overrides reading --target from disk)
        #[arg(long)]
        current_body_file: Option<PathBuf>,
        /// Export the Bootstrap Blueprint prompt instead of a page ContextPack
        #[arg(long)]
        blueprint_pack: bool,
    },
    /// Verify candidate Markdown against all 4 deterministic DocNook sensors (reads --file or stdin)
    VerifyMarkdown {
        /// Path to candidate Markdown file (reads stdin when omitted)
        #[arg(long)]
        file: Option<PathBuf>,
        /// Documentation rel_path (e.g. docs/02-architecture/index.md or README.md)
        #[arg(long)]
        target: Option<String>,
        /// Override root-file detection (forbids YAML frontmatter)
        #[arg(long)]
        is_root_file: Option<bool>,
        /// Expect a valid YAML frontmatter header (for newly generated docs/ pages)
        #[arg(long)]
        expect_frontmatter: bool,
        /// Optional original Markdown body file (enables manual-block & deletion guard)
        #[arg(long)]
        original_body_file: Option<PathBuf>,
        /// Original instruction (used by the deletion guard to detect explicit condensation requests)
        #[arg(long, default_value = "")]
        instruction: String,
        /// Optional comma-separated planned doc paths allowed as link/reference targets
        #[arg(long, value_delimiter = ',')]
        planned_paths: Vec<String>,
        /// Include exact self-repair prompt when sensor errors are found
        #[arg(long)]
        emit_repair_prompt: bool,
        /// Locale for repair prompt (`fr` or `en`)
        #[arg(long, default_value = "fr")]
        locale: String,
    },
    /// Drop a quick thought into Nooki's Mental Dump Sanctuary
    Dump {
        /// Thought text
        text: String,
        /// Optional category tag
        #[arg(long, short = 'c')]
        category: Option<String>,
    },
    /// List Markdown tasks (`- [ ]`) in this project (or across all Nooki spaces with --all)
    Tasks {
        /// Aggregate tasks across all Nooki Projects and Grimoires
        #[arg(long)]
        all: bool,
        /// Output machine-readable JSON
        #[arg(long)]
        json: bool,
    },
    /// Plan (and optionally execute) AI commits for the current Git repository
    Commit {
        /// Execute the planned commits immediately instead of dry-run preview
        #[arg(long)]
        apply: bool,
        /// Commit language (`en` or `fr`)
        #[arg(long, default_value = "en")]
        lang: String,
    },
    /// Manage Nooki's Jira-style Kanban tickets & Agent Skills
    Tickets {
        #[command(subcommand)]
        action: TicketCommands,
    },
}

#[derive(Subcommand, Debug)]
enum TicketCommands {
    /// List tickets on this project's Kanban board
    List {
        /// Filter by column status id
        #[arg(long)]
        status: Option<String>,
        /// Show only unblocked, unlocked tickets ready to implement
        #[arg(long)]
        only_ready: bool,
        /// Output machine-readable JSON
        #[arg(long)]
        json: bool,
    },
    /// Show a single ticket in detail
    Show {
        /// Ticket key (e.g. NOOKI-001)
        id: String,
        /// Output machine-readable JSON
        #[arg(long)]
        json: bool,
    },
    /// Create a new ticket in the project's Backlog column
    Create {
        #[arg(long)]
        title: String,
        #[arg(long = "type", default_value = "task")]
        ticket_type: String,
        #[arg(long, default_value = "medium")]
        priority: String,
        #[arg(long)]
        description: Option<String>,
        /// Acceptance criterion (can be passed multiple times)
        #[arg(long = "criterion")]
        criteria: Vec<String>,
        #[arg(long)]
        json: bool,
    },
    /// Claim (lock) a ticket for an AI agent and move it to In Progress
    Claim {
        id: String,
        #[arg(long)]
        agent: String,
        #[arg(long)]
        branch: Option<String>,
        #[arg(long)]
        force: bool,
        #[arg(long)]
        json: bool,
    },
    /// Move a ticket to a different column status
    Move {
        id: String,
        #[arg(long)]
        status: String,
        #[arg(long)]
        comment: Option<String>,
        #[arg(long)]
        json: bool,
    },
    /// Complete a ticket with an implementation report (defaults to `in_review`)
    Complete {
        id: String,
        #[arg(long)]
        summary: String,
        #[arg(long)]
        agent: Option<String>,
        #[arg(long, default_value = "in_review")]
        status: String,
        #[arg(long, value_delimiter = ',')]
        files: Vec<String>,
        #[arg(long, value_delimiter = ',')]
        commits: Vec<String>,
        #[arg(long)]
        tests: Option<String>,
        #[arg(long)]
        check_all: bool,
        #[arg(long)]
        json: bool,
    },
    /// Install the `nooki-tickets` Agent Skill in this repository
    InstallSkill {
        /// Target agent convention: agents | claude | cursor
        #[arg(long, default_value = "agents")]
        target: String,
    },
}

#[derive(Debug, Serialize)]
struct CheckedPageReport {
    rel_path: String,
    title: String,
    drift_severity: DriftSeverity,
    verification: VerificationReport,
}

#[derive(Debug, Serialize)]
struct CheckCommandReport {
    ok: bool,
    error_count: usize,
    warning_count: usize,
    critical_drift_pages: usize,
    health: DocHealthReport,
    pages: Vec<CheckedPageReport>,
}

#[derive(Debug, Serialize)]
struct ExportPackReport {
    repo_root: String,
    repo_name: String,
    task_kind: String,
    target_rel_path: Option<String>,
    section_dir: Option<String>,
    is_root_file: bool,
    locale: String,
    system_prefix: String,
    user_prompt: String,
    selected_files: Vec<String>,
    indexed_files: Vec<String>,
    existing_raw_content: Option<String>,
    existing_body: Option<String>,
}

#[derive(Debug, Serialize)]
struct VerifyMarkdownReport {
    passed: bool,
    frontmatter_valid: bool,
    unexpected_frontmatter: bool,
    had_outer_fence: bool,
    had_preamble: bool,
    parsed_title: Option<String>,
    parsed_icon: Option<String>,
    parsed_tags: Vec<String>,
    report: VerificationReport,
    repair_system_prefix: Option<String>,
    repair_user_prompt: Option<String>,
}

struct ExportPackOptions {
    target: Option<String>,
    section_dir: Option<String>,
    instruction: String,
    locale: String,
    allow_tools: bool,
    rich_mode: bool,
    sources: Vec<String>,
    current_body_override: Option<String>,
    blueprint_pack: bool,
}

fn run_export_pack(repo_root: &Path, opts: ExportPackOptions) -> Result<ExportPackReport, String> {
    let index = index_repository(repo_root)?;
    let manifest = load_manifest(repo_root);
    let repo_name = repo_root
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("repo")
        .to_string();
    let indexed_files: Vec<String> = index.files.iter().map(|f| f.rel_path.clone()).collect();

    if opts.blueprint_pack {
        let repo_map = index.render_map(&[], 10_000);
        let manifest_info = manifest
            .as_ref()
            .and_then(|m| serde_json::to_string_pretty(m).ok())
            .unwrap_or_else(|| "Not initialized".to_string());
        let lang = if opts.locale == "en" {
            "English"
        } else {
            "French"
        };
        let user_prompt = format!(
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
        return Ok(ExportPackReport {
            repo_root: repo_root.to_string_lossy().to_string(),
            repo_name,
            task_kind: "blueprint".to_string(),
            target_rel_path: None,
            section_dir: None,
            is_root_file: false,
            locale: opts.locale,
            system_prefix: "You design structured JSON documentation blueprints strictly grounded in the provided repository map.".to_string(),
            user_prompt,
            selected_files: Vec::new(),
            indexed_files,
            existing_raw_content: None,
            existing_body: None,
        });
    }

    let is_root = opts
        .target
        .as_deref()
        .map(|t| is_root_doc_file(t, manifest.as_ref()))
        .unwrap_or(false);

    let existing_page = opts
        .target
        .as_deref()
        .and_then(|t| read_doc_page(repo_root, t).ok());
    let existing_raw_content = existing_page.as_ref().map(|p| p.raw_content.clone());
    let existing_body = existing_page.as_ref().map(|p| p.body.clone());

    let effective_body = opts
        .current_body_override
        .as_deref()
        .or(existing_body.as_deref());

    let pack = build_context_pack(&PackRequest {
        repo_root,
        index: &index,
        target_rel_path: opts.target.as_deref(),
        section_dir: opts.section_dir.as_deref(),
        current_body: effective_body,
        is_root_file: is_root,
        instruction: &opts.instruction,
        locale: &opts.locale,
        allow_tools: opts.allow_tools,
        rich_mode: opts.rich_mode,
        explicit_sources: &opts.sources,
        targeted_diff: None,
        blueprint_context: None,
    });

    let task_kind = if opts.target.is_some() {
        if is_root {
            "root_edit"
        } else {
            "edit"
        }
    } else {
        "generate"
    };

    Ok(ExportPackReport {
        repo_root: repo_root.to_string_lossy().to_string(),
        repo_name,
        task_kind: task_kind.to_string(),
        target_rel_path: opts.target,
        section_dir: opts.section_dir,
        is_root_file: is_root,
        locale: opts.locale,
        system_prefix: pack.system_prefix,
        user_prompt: pack.user_prompt,
        selected_files: pack.selected_files,
        indexed_files,
        existing_raw_content,
        existing_body,
    })
}

struct VerifyMarkdownOptions<'a> {
    raw_markdown: &'a str,
    target_rel_path: Option<&'a str>,
    is_root_override: Option<bool>,
    expect_frontmatter: bool,
    original_body: Option<&'a str>,
    instruction: &'a str,
    planned_paths: &'a [String],
    emit_repair_prompt: bool,
    locale: &'a str,
}

fn run_verify_markdown(
    repo_root: &Path,
    opts: VerifyMarkdownOptions<'_>,
) -> Result<VerifyMarkdownReport, String> {
    let index = index_repository(repo_root)?;
    let manifest = load_manifest(repo_root);
    let is_root = opts.is_root_override.unwrap_or_else(|| {
        opts.target_rel_path
            .map(|t| is_root_doc_file(t, manifest.as_ref()))
            .unwrap_or(false)
    });

    let trimmed = opts.raw_markdown.trim();
    let stripped = strip_outer_markdown_fence(trimmed);
    let had_outer_fence = stripped != trimmed;
    let extracted = extract_markdown_output(trimmed, opts.expect_frontmatter);
    let had_preamble = extracted != stripped;

    let (fm, body_for_sensors) = if opts.expect_frontmatter {
        parse_frontmatter(&extracted)
    } else {
        (None, extracted.clone())
    };

    let frontmatter_valid = if opts.expect_frontmatter {
        fm.as_ref()
            .map(|m| !m.title.trim().is_empty())
            .unwrap_or(false)
    } else {
        true
    };

    let unexpected_frontmatter = if opts.expect_frontmatter {
        false
    } else {
        let s = body_for_sensors.trim_start();
        s.starts_with("---\n") || s.starts_with("---\r\n")
    };

    let planned_set: HashSet<String> = opts.planned_paths.iter().cloned().collect();
    let report = run_all_sensors(
        &body_for_sensors,
        &SensorContext {
            repo_root,
            index: &index,
            target_rel_path: opts.target_rel_path,
            is_root_file: is_root,
            original_body: opts.original_body,
            instruction: opts.instruction,
            planned_doc_paths: &planned_set,
        },
    );

    let (repair_system_prefix, repair_user_prompt) = if opts.emit_repair_prompt && !report.passed {
        (
            Some(
                "You fix deterministic documentation verification issues cleanly and concisely."
                    .to_string(),
            ),
            Some(build_repair_prompt(
                &body_for_sensors,
                &report,
                is_root,
                opts.locale,
            )),
        )
    } else {
        (None, None)
    };

    let passed = report.passed
        && frontmatter_valid
        && !unexpected_frontmatter
        && !had_outer_fence
        && !had_preamble;

    Ok(VerifyMarkdownReport {
        passed,
        frontmatter_valid,
        unexpected_frontmatter,
        had_outer_fence,
        had_preamble,
        parsed_title: fm
            .as_ref()
            .map(|m| m.title.clone())
            .filter(|s| !s.is_empty()),
        parsed_icon: fm
            .as_ref()
            .map(|m| m.icon.clone())
            .filter(|s| !s.is_empty()),
        parsed_tags: fm.map(|m| m.tags).unwrap_or_default(),
        report,
        repair_system_prefix,
        repair_user_prompt,
    })
}

fn resolve_repo_root(path: Option<PathBuf>) -> Result<PathBuf, String> {
    let dir = match path {
        Some(p) => p,
        None => std::env::current_dir().map_err(|e| format!("Cannot read cwd: {e}"))?,
    };
    dir.canonicalize()
        .map_err(|e| format!("Invalid repository path `{}`: {e}", dir.display()))
}

fn run_check(
    repo_root: &Path,
    strict: bool,
    ignore_drift: bool,
) -> Result<CheckCommandReport, String> {
    let index = index_repository(repo_root)?;
    let health = compute_doc_health_with_index(repo_root, &index);
    let manifest = load_manifest(repo_root);
    let planned = HashSet::new();

    let mut pages = Vec::new();
    let mut error_count = 0usize;
    let mut warning_count = 0usize;

    for info in &health.pages {
        let Ok(doc) = read_doc_page(repo_root, &info.rel_path) else {
            continue;
        };
        let is_root = is_root_doc_file(&info.rel_path, manifest.as_ref());
        let report = run_all_sensors(
            &doc.body,
            &SensorContext {
                repo_root,
                index: &index,
                target_rel_path: Some(&info.rel_path),
                is_root_file: is_root,
                original_body: None,
                instruction: "",
                planned_doc_paths: &planned,
            },
        );
        for issue in &report.issues {
            match issue.severity {
                SensorSeverity::Error => error_count += 1,
                SensorSeverity::Warning => warning_count += 1,
            }
        }
        pages.push(CheckedPageReport {
            rel_path: info.rel_path.clone(),
            title: info.title.clone(),
            drift_severity: info.severity,
            verification: report,
        });
    }

    let drift_failed = !ignore_drift && health.critical_drift_pages > 0;
    let strict_failed = strict && warning_count > 0;
    let ok = error_count == 0 && !drift_failed && !strict_failed;

    Ok(CheckCommandReport {
        ok,
        error_count,
        warning_count,
        critical_drift_pages: health.critical_drift_pages,
        health,
        pages,
    })
}

fn print_check_human(report: &CheckCommandReport) {
    println!(
        "DocNook Check — Health: {}% (Freshness {}% · Integrity {}% · Coverage {}%)",
        report.health.overall_score,
        report.health.freshness_score,
        report.health.integrity_score,
        report.health.coverage_score
    );
    println!(
        "Pages checked: {} | Errors: {} | Warnings: {} | Critical drift: {}",
        report.pages.len(),
        report.error_count,
        report.warning_count,
        report.critical_drift_pages
    );
    for page in &report.pages {
        let status = if page.verification.passed {
            "OK"
        } else {
            "FAIL"
        };
        println!(
            "  [{status}] {} (grounding {}%, drift {:?})",
            page.rel_path, page.verification.grounding_score, page.drift_severity
        );
        for issue in &page.verification.issues {
            let sev = match issue.severity {
                SensorSeverity::Error => "ERROR",
                SensorSeverity::Warning => "WARN ",
            };
            println!("        {sev} [{}] {}", issue.sensor, issue.message);
        }
    }
}

fn print_drift_human(health: &DocHealthReport) {
    println!(
        "DocNook Drift — Health: {}% | Drifted pages: {}/{} (Critical: {})",
        health.overall_score, health.drifted_pages, health.total_pages, health.critical_drift_pages
    );
    for page in &health.pages {
        if page.severity == DriftSeverity::None {
            continue;
        }
        println!(
            "  [{:?}] {} — changed: {} | broken refs: {} | broken links: {}",
            page.severity,
            page.rel_path,
            page.changed_files.len(),
            page.broken_refs.len(),
            page.broken_links.len()
        );
    }
    if health.drifted_pages == 0 {
        println!("  All documented pages are aligned with the codebase.");
    }
}

async fn run_headless_multi(
    repo_root: &Path,
    kind: RunKind,
    auto: bool,
    json_mode: bool,
    target_pages: Vec<String>,
) -> Result<bool, String> {
    let cfg = load_config()?;
    let run_id = Uuid::new_v4().to_string();
    let cancel = CancellationToken::new();

    let specs = match kind {
        RunKind::DriftSync => specs_from_drift(repo_root, &run_id, &target_pages, &cfg.locale)?,
        RunKind::Bootstrap => {
            if !json_mode {
                eprintln!("Proposing documentation Blueprint...");
            }
            let plan = propose_bootstrap_blueprint(repo_root, &cfg.locale, &cfg.ai, cancel.clone())
                .await
                .map_err(String::from)?;
            if !json_mode {
                eprintln!(
                    "Blueprint ready ({} pages): {}",
                    plan.pages.len(),
                    plan.summary
                );
            }
            specs_from_blueprint(&run_id, &plan.pages, &cfg.locale)
        }
        _ => return Err("Unsupported headless run kind".to_string()),
    };

    if specs.is_empty() {
        if json_mode {
            println!(
                "{}",
                serde_json::json!({ "ok": true, "message": "Nothing to process" })
            );
        } else {
            println!("Nothing to process — documentation is already up to date.");
        }
        return Ok(true);
    }

    let collected: Arc<Mutex<Vec<PageProposal>>> = Arc::new(Mutex::new(Vec::new()));
    let collected_sink = Arc::clone(&collected);
    let sink = Arc::new(move |ev: HarnessEvent| {
        if let HarnessEvent::TaskCompleted { ref proposal, .. } = ev {
            if let Ok(mut guard) = collected_sink.lock() {
                guard.push((**proposal).clone());
            }
        }
        if json_mode {
            if let Ok(line) = serde_json::to_string(&ev) {
                println!("{line}");
            }
        } else {
            match ev {
                HarnessEvent::TaskStateChanged { label, state, .. } => {
                    eprintln!("  [{state:?}] {label}");
                }
                HarnessEvent::TaskFailed { task_id, error, .. } => {
                    eprintln!("  [FAILED] {task_id}: {error}");
                }
                HarnessEvent::RunFinished {
                    status, elapsed_ms, ..
                } => {
                    eprintln!("Run finished ({status:?}) in {elapsed_ms} ms");
                }
                _ => {}
            }
        }
    });

    let status = execute_multi_page_run(MultiPageRunRequest {
        repo_root,
        run_id: &run_id,
        kind,
        specs,
        locale: &cfg.locale,
        ai: &cfg.ai,
        auto_apply_auto_pages: false,
        cancel,
        sink,
    })
    .await?;

    let proposals = collected.lock().map(|g| g.clone()).unwrap_or_default();
    if auto {
        let items: Vec<ApplyProposalItem> = proposals
            .iter()
            .filter(|p| p.verification.as_ref().map(|v| v.passed).unwrap_or(true))
            .map(|p| ApplyProposalItem {
                rel_path: p.rel_path.clone(),
                section_dir: p.section_dir.clone(),
                title: p
                    .result
                    .title
                    .clone()
                    .unwrap_or_else(|| "Documentation".to_string()),
                icon: p.result.icon.clone().unwrap_or_else(|| "📄".to_string()),
                tags: p.result.tags.clone(),
                markdown_body: p.result.markdown_body.clone(),
                provenance: p.provenance.clone(),
            })
            .collect();
        if !items.is_empty() {
            let kind_label = match kind {
                RunKind::DriftSync => "sync documentation drift",
                _ => "bootstrap documentation",
            };
            let applied = apply_page_proposals(repo_root, &items, kind_label)?;
            if json_mode {
                println!("{}", serde_json::to_string(&applied).unwrap_or_default());
            } else {
                println!(
                    "Applied {} page(s): {}",
                    applied.applied_paths.len(),
                    applied.applied_paths.join(", ")
                );
            }
        }
    } else if !json_mode {
        println!(
            "Dry run complete: {} proposal(s) ready. Re-run with --auto to write to disk.",
            proposals.len()
        );
    }

    Ok(matches!(status, docnook_core::models::RunStatus::Completed))
}

#[tokio::main]
async fn main() -> ExitCode {
    let cli = Cli::parse();
    let repo_root = match resolve_repo_root(cli.path) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("Error: {e}");
            return ExitCode::from(2);
        }
    };

    match cli.command {
        Commands::SharedTicket { op, text } => {
            match docnook_core::mcp::shared_ticket_operation(&op, text.as_deref()).await {
                Ok(value) => {
                    println!("{value}");
                    ExitCode::SUCCESS
                }
                Err(message) => {
                    eprintln!("{message}");
                    ExitCode::FAILURE
                }
            }
        }
        Commands::Check {
            json,
            strict,
            ignore_drift,
        } => match run_check(&repo_root, strict, ignore_drift) {
            Ok(report) => {
                if json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_string())
                    );
                } else {
                    print_check_human(&report);
                }
                if report.ok {
                    ExitCode::SUCCESS
                } else {
                    ExitCode::from(1)
                }
            }
            Err(e) => {
                eprintln!("Error: {e}");
                ExitCode::from(2)
            }
        },
        Commands::Drift { json } => {
            let res = index_repository(&repo_root)
                .map(|idx| compute_doc_health_with_index(&repo_root, &idx));
            match res {
                Ok(health) => {
                    if json {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&health)
                                .unwrap_or_else(|_| "{}".to_string())
                        );
                    } else {
                        print_drift_human(&health);
                    }
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    ExitCode::from(2)
                }
            }
        }
        Commands::Sync { auto, pages, json } => {
            match run_headless_multi(&repo_root, RunKind::DriftSync, auto, json, pages).await {
                Ok(true) => ExitCode::SUCCESS,
                Ok(false) => ExitCode::from(1),
                Err(e) => {
                    eprintln!("Error: {e}");
                    ExitCode::from(2)
                }
            }
        }
        Commands::Bootstrap { auto, json } => {
            match run_headless_multi(&repo_root, RunKind::Bootstrap, auto, json, Vec::new()).await {
                Ok(true) => ExitCode::SUCCESS,
                Ok(false) => ExitCode::from(1),
                Err(e) => {
                    eprintln!("Error: {e}");
                    ExitCode::from(2)
                }
            }
        }
        Commands::Mcp => match serve_mcp_stdio(&repo_root) {
            Ok(()) => ExitCode::SUCCESS,
            Err(e) => {
                eprintln!("MCP server error: {e}");
                ExitCode::from(2)
            }
        },
        Commands::ExportPack {
            target,
            section_dir,
            instruction,
            instruction_file,
            locale,
            allow_tools,
            rich_mode,
            sources,
            current_body_file,
            blueprint_pack,
        } => {
            let final_instruction = match instruction_file {
                Some(path) => match fs::read_to_string(&path) {
                    Ok(s) => s,
                    Err(e) => {
                        eprintln!("Error reading instruction file {}: {e}", path.display());
                        return ExitCode::from(2);
                    }
                },
                None => instruction,
            };
            let current_body_override = match current_body_file {
                Some(path) => match fs::read_to_string(&path) {
                    Ok(s) => Some(s),
                    Err(e) => {
                        eprintln!("Error reading current body file {}: {e}", path.display());
                        return ExitCode::from(2);
                    }
                },
                None => None,
            };
            match run_export_pack(
                &repo_root,
                ExportPackOptions {
                    target,
                    section_dir,
                    instruction: final_instruction,
                    locale,
                    allow_tools,
                    rich_mode,
                    sources,
                    current_body_override,
                    blueprint_pack,
                },
            ) {
                Ok(out) => {
                    println!(
                        "{}",
                        serde_json::to_string(&out).unwrap_or_else(|_| "{}".to_string())
                    );
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    ExitCode::from(2)
                }
            }
        }
        Commands::VerifyMarkdown {
            file,
            target,
            is_root_file,
            expect_frontmatter,
            original_body_file,
            instruction,
            planned_paths,
            emit_repair_prompt,
            locale,
        } => {
            let raw_markdown = match file {
                Some(path) => match fs::read_to_string(&path) {
                    Ok(s) => s,
                    Err(e) => {
                        eprintln!("Error reading markdown file {}: {e}", path.display());
                        return ExitCode::from(2);
                    }
                },
                None => {
                    let mut buf = String::new();
                    if let Err(e) = std::io::stdin().read_to_string(&mut buf) {
                        eprintln!("Error reading stdin: {e}");
                        return ExitCode::from(2);
                    }
                    buf
                }
            };
            let original_body = match original_body_file {
                Some(path) => match fs::read_to_string(&path) {
                    Ok(s) => Some(s),
                    Err(e) => {
                        eprintln!("Error reading original body file {}: {e}", path.display());
                        return ExitCode::from(2);
                    }
                },
                None => None,
            };
            match run_verify_markdown(
                &repo_root,
                VerifyMarkdownOptions {
                    raw_markdown: &raw_markdown,
                    target_rel_path: target.as_deref(),
                    is_root_override: is_root_file,
                    expect_frontmatter,
                    original_body: original_body.as_deref(),
                    instruction: &instruction,
                    planned_paths: &planned_paths,
                    emit_repair_prompt,
                    locale: &locale,
                },
            ) {
                Ok(report) => {
                    println!(
                        "{}",
                        serde_json::to_string(&report).unwrap_or_else(|_| "{}".to_string())
                    );
                    if report.passed {
                        ExitCode::SUCCESS
                    } else {
                        ExitCode::from(1)
                    }
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    ExitCode::from(2)
                }
            }
        }
        Commands::Dump { text, category } => {
            let mut cfg = match nooki_core::config::load_nooki_config() {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Error loading Nooki config: {e}");
                    return ExitCode::from(2);
                }
            };
            let sid = match nooki_notes::ensure_default_sanctuary(&mut cfg) {
                Ok(id) => id,
                Err(e) => {
                    eprintln!("Error initializing Sanctuary: {e}");
                    return ExitCode::from(2);
                }
            };
            let _ = nooki_core::config::save_nooki_config(&cfg);
            let Some(space) = cfg.spaces.iter().find(|s| s.id == sid) else {
                eprintln!("Sanctuary space not found");
                return ExitCode::from(2);
            };
            match nooki_notes::add_dump_entry(Path::new(&space.path), &text, category) {
                Ok(entry) => {
                    println!("🔮 Thought saved to Sanctuary ({})", entry.file_path);
                    ExitCode::SUCCESS
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    ExitCode::from(2)
                }
            }
        }
        Commands::Tasks { all, json } => {
            if all {
                let cfg = match nooki_core::config::load_nooki_config() {
                    Ok(c) => c,
                    Err(e) => {
                        eprintln!("Error loading Nooki config: {e}");
                        return ExitCode::from(2);
                    }
                };
                let tasks = nooki_notes::list_global_tasks(&cfg.spaces);
                if json {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&tasks).unwrap_or_else(|_| "[]".to_string())
                    );
                } else {
                    for t in tasks {
                        let mark = if t.item.completed { "x" } else { " " };
                        println!(
                            "[{mark}] ({}) {} — {}",
                            t.space_name, t.item.text, t.item.path
                        );
                    }
                }
                ExitCode::SUCCESS
            } else {
                match nooki_notes::list_project_tasks(&repo_root) {
                    Ok(tasks) => {
                        if json {
                            println!(
                                "{}",
                                serde_json::to_string_pretty(&tasks)
                                    .unwrap_or_else(|_| "[]".to_string())
                            );
                        } else {
                            for t in tasks {
                                let mark = if t.completed { "x" } else { " " };
                                println!("[{mark}] {} ({}:{})", t.text, t.path, t.line_number);
                            }
                        }
                        ExitCode::SUCCESS
                    }
                    Err(e) => {
                        eprintln!("Error: {e}");
                        ExitCode::from(2)
                    }
                }
            }
        }
        Commands::Commit { apply, lang } => {
            let cfg = match load_config() {
                Ok(c) => c,
                Err(e) => {
                    eprintln!("Error loading AI config: {e}");
                    return ExitCode::from(2);
                }
            };
            let repo_str = repo_root.to_string_lossy().to_string();
            match docnook_core::harness::commits::plan_ai_commits_with_drift(
                &repo_str, &cfg.ai, &lang,
            )
            .await
            {
                Ok(plan) => {
                    println!(
                        "Model: {} | Planned commits: {} | Impacted docs: {}",
                        plan.model_used,
                        plan.commits.len(),
                        plan.impacted_doc_pages.len()
                    );
                    for c in &plan.commits {
                        println!("  • {} ({} files)", c.message, c.files.len());
                    }
                    if apply {
                        match nooki_git::execute_commit_plan(
                            &repo_str,
                            &plan.commits,
                            nooki_git::CommitPolicy::FullProject,
                        ) {
                            Ok(done) => {
                                println!("✅ Created {} commit(s).", done.len());
                                ExitCode::SUCCESS
                            }
                            Err(e) => {
                                eprintln!("Commit execution failed: {e}");
                                ExitCode::from(1)
                            }
                        }
                    } else {
                        ExitCode::SUCCESS
                    }
                }
                Err(e) => {
                    eprintln!("AI Commit planning failed: {e}");
                    ExitCode::from(1)
                }
            }
        }
        Commands::Tickets { action } => {
            let (board_dir, mode, project_name) =
                match nooki_tickets::resolve_project_board_location(&repo_root) {
                    Ok(v) => v,
                    Err(e) => {
                        eprintln!("Ticket board error: {e}");
                        return ExitCode::from(1);
                    }
                };
            match action {
                TicketCommands::List {
                    status,
                    only_ready,
                    json,
                } => {
                    let filter = nooki_tickets::TicketFilter {
                        status,
                        only_ready: if only_ready { Some(true) } else { None },
                        ..Default::default()
                    };
                    match nooki_tickets::load_board_snapshot(
                        &board_dir,
                        mode,
                        &project_name,
                        Some(&filter),
                    ) {
                        Ok(snap) => {
                            if json {
                                println!("{}", serde_json::to_string_pretty(&snap).unwrap());
                            } else {
                                println!(
                                    "Tickets — {} ({} total, {} ready, {} locked, {} blocked)",
                                    snap.config.project_key,
                                    snap.stats.total,
                                    snap.stats.ready_count,
                                    snap.stats.locked_count,
                                    snap.stats.blocked_count
                                );
                                for t in &snap.tickets {
                                    let lock = t
                                        .agent_lock
                                        .as_ref()
                                        .map(|l| format!(" [lock:{}]", l.agent))
                                        .unwrap_or_default();
                                    println!("  {}  [{}] {}{lock}", t.id, t.status, t.title);
                                }
                            }
                            ExitCode::SUCCESS
                        }
                        Err(e) => {
                            eprintln!("Failed to list tickets: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
                TicketCommands::Show { id, json } => {
                    match nooki_tickets::get_ticket_detail(&board_dir, &project_name, &id) {
                        Ok(detail) => {
                            if json {
                                println!("{}", serde_json::to_string_pretty(&detail).unwrap());
                            } else {
                                println!(
                                    "{} — {} [{}]",
                                    detail.ticket.id, detail.ticket.title, detail.ticket.status
                                );
                                if !detail.ticket.description.is_empty() {
                                    println!("\n{}", detail.ticket.description);
                                }
                            }
                            ExitCode::SUCCESS
                        }
                        Err(e) => {
                            eprintln!("Failed to load ticket {id}: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
                TicketCommands::Create {
                    title,
                    ticket_type,
                    priority,
                    description,
                    criteria,
                    json,
                } => {
                    let parsed_type =
                        serde_json::from_value(serde_json::Value::String(ticket_type)).ok();
                    let parsed_priority =
                        serde_json::from_value(serde_json::Value::String(priority)).ok();
                    let acc = if criteria.is_empty() {
                        None
                    } else {
                        Some(
                            criteria
                                .into_iter()
                                .map(|text| nooki_tickets::AcceptanceCriterion {
                                    text,
                                    done: false,
                                })
                                .collect(),
                        )
                    };
                    let input = nooki_tickets::CreateTicketInput {
                        title,
                        ticket_type: parsed_type,
                        priority: parsed_priority,
                        status: None,
                        description,
                        acceptance_criteria: acc,
                        ..Default::default()
                    };
                    match nooki_tickets::create_ticket(&board_dir, &project_name, input) {
                        Ok(t) => {
                            if json {
                                println!("{}", serde_json::to_string_pretty(&t).unwrap());
                            } else {
                                println!("Created {} — {}", t.id, t.title);
                            }
                            ExitCode::SUCCESS
                        }
                        Err(e) => {
                            eprintln!("Failed to create ticket: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
                TicketCommands::Claim {
                    id,
                    agent,
                    branch,
                    force,
                    json,
                } => match nooki_tickets::claim_ticket(
                    &board_dir,
                    &project_name,
                    &id,
                    &agent,
                    branch,
                    force,
                ) {
                    Ok(t) => {
                        if json {
                            println!("{}", serde_json::to_string_pretty(&t).unwrap());
                        } else {
                            println!("Claimed {} for `{}` → {}", t.id, agent, t.status);
                        }
                        ExitCode::SUCCESS
                    }
                    Err(e) => {
                        eprintln!("Failed to claim {id}: {e}");
                        ExitCode::from(1)
                    }
                },
                TicketCommands::Move {
                    id,
                    status,
                    comment,
                    json,
                } => match nooki_tickets::move_ticket(
                    &board_dir,
                    &project_name,
                    &id,
                    &status,
                    None,
                    comment,
                    Some("cli".to_string()),
                ) {
                    Ok(res) => {
                        if json {
                            println!("{}", serde_json::to_string_pretty(&res).unwrap());
                        } else {
                            println!("Moved {} → {}", res.ticket.id, res.ticket.status);
                            if let Some(w) = res.wip_warning {
                                eprintln!("Warning: {w}");
                            }
                        }
                        ExitCode::SUCCESS
                    }
                    Err(e) => {
                        eprintln!("Failed to move {id}: {e}");
                        ExitCode::from(1)
                    }
                },
                TicketCommands::Complete {
                    id,
                    summary,
                    agent,
                    status,
                    files,
                    commits,
                    tests,
                    check_all,
                    json,
                } => {
                    let input = nooki_tickets::CompleteTicketInput {
                        summary,
                        agent_name: agent,
                        target_status: Some(status),
                        files_changed: Some(files),
                        commits: Some(commits),
                        tests_run: tests,
                        check_all_criteria: Some(check_all),
                    };
                    match nooki_tickets::complete_ticket(&board_dir, &project_name, &id, input) {
                        Ok(t) => {
                            if json {
                                println!("{}", serde_json::to_string_pretty(&t).unwrap());
                            } else {
                                println!("Completed {} → {}", t.id, t.status);
                            }
                            ExitCode::SUCCESS
                        }
                        Err(e) => {
                            eprintln!("Failed to complete {id}: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
                TicketCommands::InstallSkill { target } => {
                    match nooki_tickets::install_skill_in_repo(&repo_root, &target) {
                        Ok(rel) => {
                            println!("Installed nooki-tickets skill → {rel}");
                            ExitCode::SUCCESS
                        }
                        Err(e) => {
                            eprintln!("Failed to install skill: {e}");
                            ExitCode::from(1)
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use tempfile::TempDir;

    use super::*;

    #[test]
    fn check_fails_on_broken_reference_and_passes_on_clean_grounded_doc() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs/01-overview")).unwrap();
        fs::write(dir.path().join("src/lib.rs"), "pub fn init_app() {}\n").unwrap();

        // 1. Hallucinated path fails check
        fs::write(
            dir.path().join("docs/01-overview/index.md"),
            "---\ntitle: Overview\nicon: ✨\nstatus: done\norder: 1\n---\n\nSee `src/missing_module.rs`.\n",
        )
        .unwrap();
        let bad = run_check(dir.path(), false, false).unwrap();
        assert!(!bad.ok);
        assert!(bad.error_count >= 1);

        // 2. Grounded path passes check
        fs::write(
            dir.path().join("docs/01-overview/index.md"),
            "---\ntitle: Overview\nicon: ✨\nstatus: done\norder: 1\ndocnook:\n  managed: hybrid\n  sources:\n    - \"src/lib.rs\"\n---\n\nSee `src/lib.rs` and `init_app`.\n",
        )
        .unwrap();
        let good = run_check(dir.path(), false, false).unwrap();
        assert!(good.ok);
        assert_eq!(good.error_count, 0);
    }

    #[test]
    fn export_pack_and_verify_markdown_work_end_to_end() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("docs/02-architecture")).unwrap();
        fs::write(
            dir.path().join("src/engine.rs"),
            "pub fn run_engine() -> bool { true }\n",
        )
        .unwrap();

        let pack = run_export_pack(
            dir.path(),
            ExportPackOptions {
                target: None,
                section_dir: Some("docs/02-architecture".to_string()),
                instruction: "Document the engine module".to_string(),
                locale: "en".to_string(),
                allow_tools: false,
                rich_mode: false,
                sources: vec!["src/engine.rs".to_string()],
                current_body_override: None,
                blueprint_pack: false,
            },
        )
        .unwrap();
        assert_eq!(pack.task_kind, "generate");
        assert!(pack.system_prefix.contains("DocNook"));
        assert!(pack.user_prompt.contains("src/engine.rs"));

        let good_md = "---\ntitle: Engine Architecture\nicon: ⚙️\nstatus: draft\norder: 20\ntags:\n  - engine\n  - rust\n---\n\n## Overview\n\nThe core engine lives in `src/engine.rs` (`run_engine`).\n";
        let ok_res = run_verify_markdown(
            dir.path(),
            VerifyMarkdownOptions {
                raw_markdown: good_md,
                target_rel_path: Some("docs/02-architecture/engine.md"),
                is_root_override: Some(false),
                expect_frontmatter: true,
                original_body: None,
                instruction: "Document the engine module",
                planned_paths: &[],
                emit_repair_prompt: true,
                locale: "en",
            },
        )
        .unwrap();
        assert!(ok_res.passed);
        assert!(ok_res.frontmatter_valid);
        assert_eq!(ok_res.parsed_title.as_deref(), Some("Engine Architecture"));
        assert!(ok_res.repair_user_prompt.is_none());

        let bad_md = "## Overview\n\nSee `src/nonexistent.rs`.\n\n```mermaid\nflowchart TD\n  A[Node (bad)] --> B\n```\n";
        let bad_res = run_verify_markdown(
            dir.path(),
            VerifyMarkdownOptions {
                raw_markdown: bad_md,
                target_rel_path: Some("docs/02-architecture/engine.md"),
                is_root_override: Some(false),
                expect_frontmatter: false,
                original_body: None,
                instruction: "update",
                planned_paths: &[],
                emit_repair_prompt: true,
                locale: "en",
            },
        )
        .unwrap();
        assert!(!bad_res.passed);
        assert!(bad_res.repair_user_prompt.is_some());
        assert!(bad_res
            .repair_user_prompt
            .as_deref()
            .unwrap()
            .contains("src/nonexistent.rs"));
    }
}
