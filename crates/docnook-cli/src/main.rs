use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::{Arc, Mutex};

use clap::{Parser, Subcommand};
use serde::Serialize;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use docnook_core::config::load_config;
use docnook_core::docs::{is_root_doc_file, load_manifest, read_doc_page};
use docnook_core::harness::drift::compute_doc_health_with_index;
use docnook_core::harness::orchestrator::{
    apply_page_proposals, execute_multi_page_run, propose_bootstrap_blueprint,
    specs_from_blueprint, specs_from_drift, MultiPageRunRequest,
};
use docnook_core::harness::sensors::{run_all_sensors, SensorContext};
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
}
