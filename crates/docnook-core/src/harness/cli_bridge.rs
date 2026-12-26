use std::path::Path;

use tokio::process::Command;

use crate::git::{enriched_path, redact_secrets};
use crate::harness::acp::invoke_agy_acp;
use crate::harness::runtime::{
    find_binary, run_managed_streaming_process, EventSink, HarnessError, RunContext,
    StreamingOutput,
};
use crate::models::{AiRole, HarnessEvent};

#[derive(Debug, Default)]
pub struct AgyStreamState {
    pub streamed_text: String,
    pub final_response: Option<String>,
    pub error_message: Option<String>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

pub fn parse_agy_ndjson_line(
    line: &str,
    state: &mut AgyStreamState,
    run_id: &str,
    task_id: &str,
    sink: &EventSink,
) {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return;
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return;
    };

    match val["event"].as_str().unwrap_or("") {
        "init" => {
            let model = val["init"]["model"].as_str().map(String::from);
            sink(HarnessEvent::Activity {
                run_id: run_id.to_string(),
                task_id: task_id.to_string(),
                label: "Session Antigravity prête".to_string(),
                detail: model,
            });
        }
        "step_update" => {
            let su = &val["step_update"];
            let step_type = su["step_type"].as_str().unwrap_or("");
            if let Some(delta) = su["text_delta"].as_str() {
                if !delta.is_empty() {
                    state.streamed_text.push_str(delta);
                    sink(HarnessEvent::TokenDelta {
                        run_id: run_id.to_string(),
                        task_id: task_id.to_string(),
                        delta: delta.to_string(),
                    });
                }
            } else if !step_type.is_empty() && step_type != "user_input" {
                let detail = su["tool_name"]
                    .as_str()
                    .or_else(|| su["state"].as_str())
                    .map(String::from);
                sink(HarnessEvent::Activity {
                    run_id: run_id.to_string(),
                    task_id: task_id.to_string(),
                    label: format!("Étape: {step_type}"),
                    detail,
                });
            }
            if let Some(inp) = su["usage"]["input_tokens"].as_u64() {
                state.input_tokens = Some(inp);
            }
            if let Some(out) = su["usage"]["output_tokens"].as_u64() {
                state.output_tokens = Some(out);
            }
        }
        "result" => {
            let res = &val["result"];
            if let Some(resp) = res["response"].as_str() {
                if !resp.trim().is_empty() {
                    state.final_response = Some(resp.trim().to_string());
                }
            }
            if res["status"].as_str() == Some("ERROR") {
                if let Some(err) = res["error"].as_str() {
                    state.error_message = Some(err.to_string());
                }
            }
            if let Some(inp) = res["usage"]["input_tokens"].as_u64() {
                state.input_tokens = Some(inp);
            }
            if let Some(out) = res["usage"]["output_tokens"].as_u64() {
                state.output_tokens = Some(out);
            }
        }
        _ => {}
    }
}

pub async fn invoke_agy_streaming(
    prompt: &str,
    model: &str,
    role: AiRole,
    repo_path: &Path,
    allow_tools: bool,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    // Prefer persistent JSON-RPC ACP transport (zero cold-start, stdin transport, read-only permissions).
    // If ACP fails to initialize or isn't supported by an older `agy` binary, seamlessly fall back
    // to `agy --output-format stream-json`.
    if std::env::var("DOCNOOK_DISABLE_ACP").as_deref() != Ok("1") {
        match invoke_agy_acp(prompt, model, repo_path, allow_tools, ctx).await {
            Ok(out) => return Ok(out),
            Err(
                err @ (HarnessError::Cancelled
                | HarnessError::IdleTimeout { .. }
                | HarnessError::HardTimeout { .. }),
            ) => {
                return Err(err);
            }
            Err(err) => {
                ctx.emit(HarnessEvent::Activity {
                    run_id: ctx.run_id.clone(),
                    task_id: ctx.task_id.clone(),
                    label: "Bascule ACP → CLI stream-json".to_string(),
                    detail: Some(err.message()),
                });
            }
        }
    }

    let bin = find_binary("agy").ok_or_else(|| {
        HarnessError::Provider("CLI `agy` introuvable dans ~/.local/bin ou PATH".to_string())
    })?;
    let home = std::env::var("HOME").unwrap_or_default();
    let effort = match role {
        AiRole::Fast => "low",
        AiRole::Reasoning => "medium",
    };

    let mut command = Command::new(bin);
    command.current_dir(repo_path);
    if allow_tools {
        command.args([
            "--mode",
            "plan",
            "--effort",
            effort,
            "--output-format",
            "stream-json",
            "--model",
            model,
            "-p",
            prompt,
        ]);
    } else {
        command.args([
            "--effort",
            "low",
            "--disable-slash-commands",
            "--output-format",
            "stream-json",
            "--model",
            model,
            "-p",
            prompt,
        ]);
    }
    command.env("HOME", home).env("PATH", enriched_path());

    let mut state = AgyStreamState::default();
    let mut raw_fallback_lines = Vec::new();
    let outcome = run_managed_streaming_process(
        command,
        "agy",
        None,
        ctx.budgets,
        ctx.cancel.clone(),
        |line| {
            if line.trim_start().starts_with('{') {
                parse_agy_ndjson_line(line, &mut state, &ctx.run_id, &ctx.task_id, &ctx.sink);
            } else if !line.trim().is_empty() && !line.trim_start().starts_with("warning:") {
                raw_fallback_lines.push(line.to_string());
            }
        },
    )
    .await?;

    if let Some(err) = state.error_message {
        return Err(HarnessError::Provider(redact_secrets(&format!(
            "agy a échoué: {err}"
        ))));
    }

    let text = state
        .final_response
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let s = state.streamed_text.trim().to_string();
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        })
        .or_else(|| {
            let s = raw_fallback_lines.join("\n").trim().to_string();
            if s.is_empty() {
                None
            } else {
                Some(s)
            }
        });

    if outcome.exit_status.success() {
        if let Some(text) = text {
            return Ok(StreamingOutput {
                text,
                structured: None,
                input_tokens: state.input_tokens,
                output_tokens: state.output_tokens,
            });
        }
    }

    Err(HarnessError::Provider(redact_secrets(&format!(
        "agy a échoué ({}): {}",
        outcome.exit_status,
        if !outcome.stderr_tail.is_empty() {
            outcome.stderr_tail
        } else {
            text.unwrap_or_else(|| "réponse vide".to_string())
        }
    ))))
}

#[derive(Debug, Default)]
pub struct VibeStreamState {
    pub latest_assistant_text: String,
    pub hit_max_turns: bool,
    pub error_message: Option<String>,
}

fn extract_vibe_content_text(val: &serde_json::Value) -> String {
    if let Some(s) = val.as_str() {
        return s.to_string();
    }
    if let Some(arr) = val.as_array() {
        let mut out = String::new();
        for item in arr {
            if item["type"].as_str() == Some("text") {
                if let Some(t) = item["text"].as_str() {
                    out.push_str(t);
                }
            }
        }
        return out;
    }
    String::new()
}

pub fn parse_vibe_ndjson_line(
    line: &str,
    state: &mut VibeStreamState,
    run_id: &str,
    task_id: &str,
    sink: &EventSink,
) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return;
    }
    if !trimmed.starts_with('{') {
        if trimmed.to_lowercase().contains("max turns")
            || trimmed.to_lowercase().contains("maximum number of turns")
        {
            state.hit_max_turns = true;
        } else if trimmed.starts_with("Error:") {
            state.error_message = Some(trimmed.to_string());
        }
        return;
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return;
    };

    let role = val["role"].as_str().unwrap_or("");
    let msg_type = val["type"].as_str().unwrap_or("");

    if role == "assistant" {
        let text = extract_vibe_content_text(&val["content"]);
        if !text.is_empty() {
            let delta = if let Some(rest) = text.strip_prefix(&state.latest_assistant_text) {
                rest.to_string()
            } else {
                text.clone()
            };
            state.latest_assistant_text = text;
            if !delta.is_empty() {
                sink(HarnessEvent::TokenDelta {
                    run_id: run_id.to_string(),
                    task_id: task_id.to_string(),
                    delta,
                });
            }
        }
        if let Some(calls) = val["tool_calls"].as_array() {
            for call in calls {
                let name = call["function"]["name"]
                    .as_str()
                    .or_else(|| call["name"].as_str())
                    .unwrap_or("tool");
                sink(HarnessEvent::Activity {
                    run_id: run_id.to_string(),
                    task_id: task_id.to_string(),
                    label: format!("Outil Vibe: {name}"),
                    detail: None,
                });
            }
        }
    } else if role == "tool" || msg_type == "tool_call" {
        let name = val["name"]
            .as_str()
            .or_else(|| val["toolName"].as_str())
            .unwrap_or("lecture");
        sink(HarnessEvent::Activity {
            run_id: run_id.to_string(),
            task_id: task_id.to_string(),
            label: format!("Lecture dépôt ({name})"),
            detail: None,
        });
    } else if msg_type == "error" {
        if let Some(err) = val["error"].as_str().or_else(|| val["message"].as_str()) {
            state.error_message = Some(err.to_string());
        }
    }
}

pub async fn invoke_vibe_streaming(
    prompt: &str,
    custom_model: Option<&str>,
    repo_path: &Path,
    allow_tools: bool,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    let bin = find_binary("vibe").ok_or_else(|| {
        HarnessError::Provider(
            "CLI `vibe` (Mistral Vibe) introuvable dans ~/.local/bin ou PATH".to_string(),
        )
    })?;
    let home = std::env::var("HOME").unwrap_or_default();

    let max_turns = if allow_tools {
        ctx.budgets.max_turns
    } else {
        1
    };
    let max_turns_str = max_turns.to_string();

    let mut cmd = Command::new(bin);
    cmd.current_dir(repo_path).args([
        "--trust",
        "--agent",
        "ask",
        "--output",
        "streaming",
        "--max-turns",
        &max_turns_str,
        "--max-tokens",
        "32000",
    ]);

    if allow_tools {
        cmd.args([
            "--enabled-tools",
            "read_file",
            "--enabled-tools",
            "grep",
            "--enabled-tools",
            "search",
        ]);
    } else {
        cmd.args(["--disabled-tools", "*"]);
    }

    cmd.arg("-p").env("HOME", home).env("PATH", enriched_path());

    if let Some(m) = custom_model {
        let trimmed = m.trim();
        if !trimmed.is_empty() {
            cmd.env("VIBE_ACTIVE_MODEL", trimmed);
        }
    }

    let mut state = VibeStreamState::default();
    let outcome = run_managed_streaming_process(
        cmd,
        "vibe",
        Some(prompt),
        ctx.budgets,
        ctx.cancel.clone(),
        |line| {
            parse_vibe_ndjson_line(line, &mut state, &ctx.run_id, &ctx.task_id, &ctx.sink);
        },
    )
    .await?;

    if state.hit_max_turns && state.latest_assistant_text.trim().is_empty() {
        return Err(HarnessError::MaxTurns);
    }

    if let Some(err) = state.error_message {
        return Err(HarnessError::Provider(redact_secrets(&format!(
            "vibe a échoué: {err}"
        ))));
    }

    let text = state.latest_assistant_text.trim().to_string();
    if outcome.exit_status.success() && !text.is_empty() {
        return Ok(StreamingOutput {
            text,
            structured: None,
            input_tokens: None,
            output_tokens: None,
        });
    }

    let stderr_lower = outcome.stderr_tail.to_lowercase();
    if stderr_lower.contains("max turns") || stderr_lower.contains("max-turns") {
        return Err(HarnessError::MaxTurns);
    }

    Err(HarnessError::Provider(redact_secrets(&format!(
        "vibe a échoué ({}): {}",
        outcome.exit_status,
        if !outcome.stderr_tail.is_empty() {
            outcome.stderr_tail
        } else {
            "réponse vide".to_string()
        }
    ))))
}

#[derive(Debug, Default)]
pub struct ClaudeStreamState {
    pub streamed_text: String,
    pub final_result: Option<String>,
    pub hit_max_turns: bool,
    pub error_message: Option<String>,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

pub fn parse_claude_ndjson_line(
    line: &str,
    state: &mut ClaudeStreamState,
    run_id: &str,
    task_id: &str,
    sink: &EventSink,
) {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return;
    }
    let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) else {
        return;
    };

    match val["type"].as_str().unwrap_or("") {
        "system" => {
            sink(HarnessEvent::Activity {
                run_id: run_id.to_string(),
                task_id: task_id.to_string(),
                label: "Session Claude prête".to_string(),
                detail: val["model"].as_str().map(String::from),
            });
        }
        "assistant" => {
            if let Some(blocks) = val["message"]["content"].as_array() {
                for block in blocks {
                    match block["type"].as_str().unwrap_or("") {
                        "text" => {
                            if let Some(text) = block["text"].as_str() {
                                if !text.is_empty() {
                                    state.streamed_text.push_str(text);
                                    sink(HarnessEvent::TokenDelta {
                                        run_id: run_id.to_string(),
                                        task_id: task_id.to_string(),
                                        delta: text.to_string(),
                                    });
                                }
                            }
                        }
                        "tool_use" => {
                            let tool_name = block["name"].as_str().unwrap_or("Read");
                            sink(HarnessEvent::Activity {
                                run_id: run_id.to_string(),
                                task_id: task_id.to_string(),
                                label: format!("Outil Claude: {tool_name}"),
                                detail: None,
                            });
                        }
                        _ => {}
                    }
                }
            }
        }
        "stream_event" => {
            if let Some(delta) = val["event"]["delta"]["text"].as_str() {
                if !delta.is_empty() {
                    state.streamed_text.push_str(delta);
                    sink(HarnessEvent::TokenDelta {
                        run_id: run_id.to_string(),
                        task_id: task_id.to_string(),
                        delta: delta.to_string(),
                    });
                }
            }
        }
        "result" => {
            if val["subtype"].as_str() == Some("error_max_turns") {
                state.hit_max_turns = true;
            }
            if val["is_error"].as_bool() == Some(true) {
                state.error_message = val["result"]
                    .as_str()
                    .or_else(|| val["error"].as_str())
                    .map(String::from);
            } else if let Some(res) = val["result"].as_str() {
                if !res.trim().is_empty() {
                    state.final_result = Some(res.trim().to_string());
                }
            }
            if let Some(inp) = val["usage"]["input_tokens"].as_u64() {
                state.input_tokens = Some(inp);
            }
            if let Some(out) = val["usage"]["output_tokens"].as_u64() {
                state.output_tokens = Some(out);
            }
        }
        _ => {}
    }
}

pub async fn invoke_claude_streaming(
    prompt: &str,
    model: &str,
    repo_path: &Path,
    allow_tools: bool,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    let bin = find_binary("claude").ok_or_else(|| {
        HarnessError::Provider("CLI `claude` introuvable dans ~/.local/bin ou PATH".to_string())
    })?;
    let home = std::env::var("HOME").unwrap_or_default();
    let max_turns = if allow_tools {
        ctx.budgets.max_turns
    } else {
        1
    };
    let max_turns_str = max_turns.to_string();

    let mut command = Command::new(bin);
    command.current_dir(repo_path).args([
        "--output-format",
        "stream-json",
        "--verbose",
        "--permission-mode",
        "plan",
        "--max-turns",
        &max_turns_str,
        "--model",
        model,
    ]);

    if allow_tools {
        command.args(["--allowedTools", "Read,Glob,Grep"]);
    } else {
        command.args(["--disallowedTools", "Bash,Edit,Write,Read,Glob,Grep"]);
    }

    command
        .arg("-p")
        .env("HOME", home)
        .env("PATH", enriched_path());

    let mut state = ClaudeStreamState::default();
    let outcome = run_managed_streaming_process(
        command,
        "claude",
        Some(prompt),
        ctx.budgets,
        ctx.cancel.clone(),
        |line| {
            parse_claude_ndjson_line(line, &mut state, &ctx.run_id, &ctx.task_id, &ctx.sink);
        },
    )
    .await?;

    if state.hit_max_turns {
        return Err(HarnessError::MaxTurns);
    }
    if let Some(err) = state.error_message {
        return Err(HarnessError::Provider(redact_secrets(&format!(
            "claude a échoué: {err}"
        ))));
    }

    let text = state.final_result.filter(|s| !s.is_empty()).or_else(|| {
        let s = state.streamed_text.trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    });

    if outcome.exit_status.success() {
        if let Some(text) = text {
            return Ok(StreamingOutput {
                text,
                structured: None,
                input_tokens: state.input_tokens,
                output_tokens: state.output_tokens,
            });
        }
    }

    Err(HarnessError::Provider(redact_secrets(&format!(
        "claude a échoué ({}): {}",
        outcome.exit_status,
        if !outcome.stderr_tail.is_empty() {
            outcome.stderr_tail
        } else {
            text.unwrap_or_else(|| "réponse vide".to_string())
        }
    ))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::harness::runtime::noop_sink;
    use std::sync::{Arc, Mutex};

    #[test]
    fn parses_agy_stream_json_events() {
        let events = Arc::new(Mutex::new(Vec::<HarnessEvent>::new()));
        let captured = events.clone();
        let sink: EventSink = Arc::new(move |ev| {
            captured.lock().unwrap().push(ev);
        });

        let mut state = AgyStreamState::default();
        parse_agy_ndjson_line(
            r#"{"event":"init","init":{"model":"gemini-4-carbon-low"}}"#,
            &mut state,
            "r1",
            "t1",
            &sink,
        );
        parse_agy_ndjson_line(
            r###"{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"## Hello"}}"###,
            &mut state,
            "r1",
            "t1",
            &sink,
        );
        parse_agy_ndjson_line(
            r###"{"event":"result","result":{"status":"SUCCESS","response":"## Hello\nWorld","usage":{"input_tokens":120,"output_tokens":15}}}"###,
            &mut state,
            "r1",
            "t1",
            &sink,
        );

        assert_eq!(state.final_response.as_deref(), Some("## Hello\nWorld"));
        assert_eq!(state.input_tokens, Some(120));
        assert_eq!(state.output_tokens, Some(15));
        assert_eq!(events.lock().unwrap().len(), 2);
    }

    #[test]
    fn parses_vibe_streaming_ndjson_messages() {
        let mut state = VibeStreamState::default();
        let sink = noop_sink();
        parse_vibe_ndjson_line(
            r#"{"type":"message","role":"user","content":[{"type":"text","text":"Hi"}]}"#,
            &mut state,
            "r1",
            "t1",
            &sink,
        );
        parse_vibe_ndjson_line(
            r###"{"type":"message","role":"assistant","content":[{"type":"text","text":"## Doc"}]}"###,
            &mut state,
            "r1",
            "t1",
            &sink,
        );
        assert_eq!(state.latest_assistant_text, "## Doc");
    }

    #[test]
    fn parses_claude_stream_json_and_max_turns() {
        let mut state = ClaudeStreamState::default();
        let sink = noop_sink();
        parse_claude_ndjson_line(
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Part 1"}]}}"#,
            &mut state,
            "r1",
            "t1",
            &sink,
        );
        parse_claude_ndjson_line(
            r#"{"type":"result","subtype":"error_max_turns","is_error":true}"#,
            &mut state,
            "r1",
            "t1",
            &sink,
        );
        assert!(state.hit_max_turns);
        assert_eq!(state.streamed_text, "Part 1");
    }
}
