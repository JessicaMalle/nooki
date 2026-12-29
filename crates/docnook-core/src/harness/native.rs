use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

use futures_util::StreamExt;
use serde_json::{json, Value};
use sse_stream::SseByteStream;
use tokio::time::{sleep_until, Instant as TokioInstant};

use crate::git::redact_secrets;
use crate::harness::packer::ContextPack;
use crate::harness::runtime::{HarnessError, RunContext, StreamingOutput};
use crate::harness::toolbelt::{
    anthropic_tool_defs, execute_readonly_tool, gemini_tool_defs, openai_tool_defs,
    ToolExecutionOutcome,
};
use crate::index::RepoIndex;
use crate::models::HarnessEvent;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_OUTPUT_TOKENS: u32 = 8192;

fn streaming_http_client() -> Result<reqwest::Client, HarnessError> {
    reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
        .build()
        .map_err(|e| {
            HarnessError::Provider(format!("Impossible de configurer le client HTTP: {e}"))
        })
}

#[derive(Debug, Default)]
pub struct SseAccumulator {
    pub text: String,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
}

#[derive(Debug, Clone)]
pub struct PendingToolCall {
    pub id: String,
    pub name: String,
    pub args_json: String,
}

#[derive(Debug, Default)]
pub struct AnthropicTurnState {
    pub text: String,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub cache_read_tokens: Option<u64>,
    pub stop_reason: Option<String>,
    pub tool_calls: BTreeMap<usize, PendingToolCall>,
}

pub fn parse_anthropic_turn_sse(data: &str, state: &mut AnthropicTurnState) -> Option<String> {
    let val: Value = serde_json::from_str(data).ok()?;
    match val["type"].as_str().unwrap_or("") {
        "message_start" => {
            if let Some(inp) = val["message"]["usage"]["input_tokens"].as_u64() {
                state.input_tokens = Some(inp);
            }
            if let Some(cr) = val["message"]["usage"]["cache_read_input_tokens"].as_u64() {
                state.cache_read_tokens = Some(cr);
            }
            None
        }
        "content_block_start" => {
            let idx = val["index"].as_u64().unwrap_or(0) as usize;
            if val["content_block"]["type"].as_str() == Some("tool_use") {
                let id = val["content_block"]["id"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                let name = val["content_block"]["name"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                state.tool_calls.insert(
                    idx,
                    PendingToolCall {
                        id,
                        name,
                        args_json: String::new(),
                    },
                );
            }
            None
        }
        "content_block_delta" => {
            let idx = val["index"].as_u64().unwrap_or(0) as usize;
            match val["delta"]["type"].as_str().unwrap_or("") {
                "text_delta" => {
                    let delta = val["delta"]["text"].as_str()?;
                    if delta.is_empty() {
                        return None;
                    }
                    state.text.push_str(delta);
                    Some(delta.to_string())
                }
                "input_json_delta" => {
                    if let Some(partial) = val["delta"]["partial_json"].as_str() {
                        if let Some(tc) = state.tool_calls.get_mut(&idx) {
                            tc.args_json.push_str(partial);
                        }
                    }
                    None
                }
                _ => None,
            }
        }
        "message_delta" => {
            if let Some(sr) = val["delta"]["stop_reason"].as_str() {
                state.stop_reason = Some(sr.to_string());
            }
            if let Some(out) = val["usage"]["output_tokens"].as_u64() {
                state.output_tokens = Some(out);
            }
            None
        }
        _ => None,
    }
}

#[derive(Debug, Default)]
pub struct OpenAiTurnState {
    pub text: String,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub finish_reason: Option<String>,
    pub tool_calls: BTreeMap<usize, PendingToolCall>,
}

pub fn parse_openai_turn_sse(data: &str, state: &mut OpenAiTurnState) -> Option<String> {
    if data.trim() == "[DONE]" {
        return None;
    }
    let val: Value = serde_json::from_str(data).ok()?;
    if let Some(inp) = val["usage"]["prompt_tokens"].as_u64() {
        state.input_tokens = Some(inp);
    }
    if let Some(out) = val["usage"]["completion_tokens"].as_u64() {
        state.output_tokens = Some(out);
    }
    let choice = &val["choices"][0];
    if let Some(fr) = choice["finish_reason"].as_str() {
        state.finish_reason = Some(fr.to_string());
    }
    if let Some(tcs) = choice["delta"]["tool_calls"].as_array() {
        for tc in tcs {
            let idx = tc["index"].as_u64().unwrap_or(0) as usize;
            let entry = state
                .tool_calls
                .entry(idx)
                .or_insert_with(|| PendingToolCall {
                    id: String::new(),
                    name: String::new(),
                    args_json: String::new(),
                });
            if let Some(id) = tc["id"].as_str() {
                if !id.is_empty() {
                    entry.id = id.to_string();
                }
            }
            if let Some(name) = tc["function"]["name"].as_str() {
                if !name.is_empty() {
                    entry.name.push_str(name);
                }
            }
            if let Some(args) = tc["function"]["arguments"].as_str() {
                entry.args_json.push_str(args);
            }
        }
    }
    let delta = choice["delta"]["content"].as_str()?;
    if delta.is_empty() {
        return None;
    }
    state.text.push_str(delta);
    Some(delta.to_string())
}

#[derive(Debug, Default)]
pub struct GeminiTurnState {
    pub text: String,
    pub input_tokens: Option<u64>,
    pub output_tokens: Option<u64>,
    pub function_calls: Vec<(String, Value)>,
}

pub fn parse_gemini_turn_sse(data: &str, state: &mut GeminiTurnState) -> Option<String> {
    let val: Value = serde_json::from_str(data).ok()?;
    if let Some(inp) = val["usageMetadata"]["promptTokenCount"].as_u64() {
        state.input_tokens = Some(inp);
    }
    if let Some(out) = val["usageMetadata"]["candidatesTokenCount"].as_u64() {
        state.output_tokens = Some(out);
    }
    let parts = val["candidates"][0]["content"]["parts"].as_array()?;
    let mut delta = String::new();
    for part in parts {
        if let Some(t) = part["text"].as_str() {
            delta.push_str(t);
        }
        if let Some(fc) = part.get("functionCall") {
            if let Some(name) = fc["name"].as_str() {
                let args = fc.get("args").cloned().unwrap_or_else(|| json!({}));
                state.function_calls.push((name.to_string(), args));
            }
        }
    }
    if delta.is_empty() {
        None
    } else {
        state.text.push_str(&delta);
        Some(delta)
    }
}

pub fn parse_gemini_sse_data(data: &str, acc: &mut SseAccumulator) -> Option<String> {
    let mut st = GeminiTurnState::default();
    let d = parse_gemini_turn_sse(data, &mut st);
    if let Some(t) = &d {
        acc.text.push_str(t);
    }
    if st.input_tokens.is_some() {
        acc.input_tokens = st.input_tokens;
    }
    if st.output_tokens.is_some() {
        acc.output_tokens = st.output_tokens;
    }
    d
}

pub fn parse_anthropic_sse_data(data: &str, acc: &mut SseAccumulator) -> Option<String> {
    let mut st = AnthropicTurnState::default();
    let d = parse_anthropic_turn_sse(data, &mut st);
    if let Some(t) = &d {
        acc.text.push_str(t);
    }
    if st.input_tokens.is_some() {
        acc.input_tokens = st.input_tokens;
    }
    if st.output_tokens.is_some() {
        acc.output_tokens = st.output_tokens;
    }
    d
}

pub fn parse_openai_sse_data(data: &str, acc: &mut SseAccumulator) -> Option<String> {
    let mut st = OpenAiTurnState::default();
    let d = parse_openai_turn_sse(data, &mut st);
    if let Some(t) = &d {
        acc.text.push_str(t);
    }
    if st.input_tokens.is_some() {
        acc.input_tokens = st.input_tokens;
    }
    if st.output_tokens.is_some() {
        acc.output_tokens = st.output_tokens;
    }
    d
}

async fn send_request_cancellable(
    request: reqwest::RequestBuilder,
    label: &str,
    ctx: &RunContext,
) -> Result<reqwest::Response, HarnessError> {
    let deadline = TokioInstant::now() + ctx.budgets.idle_timeout;
    tokio::select! {
        biased;
        _ = ctx.cancel.cancelled() => Err(HarnessError::Cancelled),
        _ = sleep_until(deadline) => Err(HarnessError::IdleTimeout { secs: ctx.budgets.idle_timeout.as_secs() }),
        res = request.send() => res.map_err(|e| {
            HarnessError::Provider(format!(
                "Erreur réseau {label}: {}",
                redact_secrets(&e.to_string())
            ))
        })
    }
}

async fn stream_sse_events<F>(
    response: reqwest::Response,
    label: &str,
    ctx: &RunContext,
    hard_deadline: TokioInstant,
    mut on_data: F,
) -> Result<(), HarnessError>
where
    F: FnMut(&str) -> Option<String>,
{
    let mut stream = SseByteStream::new(response.bytes_stream());
    let mut idle_deadline = TokioInstant::now() + ctx.budgets.idle_timeout;

    loop {
        tokio::select! {
            biased;
            _ = ctx.cancel.cancelled() => return Err(HarnessError::Cancelled),
            _ = sleep_until(hard_deadline) => {
                return Err(HarnessError::HardTimeout { secs: ctx.budgets.hard_timeout.as_secs() });
            }
            _ = sleep_until(idle_deadline) => {
                return Err(HarnessError::IdleTimeout { secs: ctx.budgets.idle_timeout.as_secs() });
            }
            item = stream.next() => {
                match item {
                    Some(Ok(event)) => {
                        // Metadata-only blocks are not provider activity.
                        let Some(data) = event.data else { continue };
                        idle_deadline = TokioInstant::now() + ctx.budgets.idle_timeout;
                        if let Some(delta) = on_data(&data) {
                            ctx.emit(HarnessEvent::TokenDelta {
                                run_id: ctx.run_id.clone(),
                                task_id: ctx.task_id.clone(),
                                delta,
                            });
                        }
                    }
                    Some(Err(e)) => {
                        return Err(HarnessError::Provider(redact_secrets(&format!(
                            "Flux SSE interrompu ({label}): {e}"
                        ))));
                    }
                    None => break,
                }
            }
        }
    }
    Ok(())
}

pub struct NativeHarnessParams<'a> {
    pub allow_tools: bool,
    pub repo_root: &'a Path,
    pub index: &'a RepoIndex,
    pub pack: &'a ContextPack,
    pub model: &'a str,
    pub api_key: &'a str,
}

/// Anthropic Native Harness loop with ephemeral Prompt Caching on `system_prefix` +
/// bounded read-only Rust toolbelt + structured `emit_doc_page` completion.
pub async fn invoke_anthropic_harness(
    params: &NativeHarnessParams<'_>,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    if params.api_key.trim().is_empty() {
        return Err(HarnessError::Provider(
            "Clé API Anthropic manquante dans les réglages".to_string(),
        ));
    }
    let client = streaming_http_client()?;
    let hard_deadline = TokioInstant::now() + ctx.budgets.hard_timeout;
    let max_turns = ctx.budgets.max_turns.max(1);
    let mut messages = vec![json!({ "role": "user", "content": params.pack.user_prompt })];
    let mut total_in = 0u64;
    let mut total_out = 0u64;
    let mut last_text = String::new();

    for turn in 0..max_turns {
        let allow_explore = params.allow_tools && turn + 1 < max_turns;
        let body = json!({
            "model": params.model,
            "max_tokens": MAX_OUTPUT_TOKENS,
            "temperature": 0.25,
            "stream": true,
            "system": [{
                "type": "text",
                "text": params.pack.system_prefix,
                "cache_control": { "type": "ephemeral" }
            }],
            "tools": anthropic_tool_defs(allow_explore),
            "messages": messages,
        });

        let req = client
            .post("https://api.anthropic.com/v1/messages")
            .header("x-api-key", params.api_key.trim())
            .header("anthropic-version", "2023-06-01")
            .json(&body);
        let res = send_request_cancellable(req, "Anthropic API", ctx).await?;
        let status = res.status();
        if !status.is_success() {
            let err_body = res.text().await.unwrap_or_default();
            return Err(HarnessError::Provider(redact_secrets(&format!(
                "Anthropic API ({status}): {err_body}"
            ))));
        }

        let mut turn_state = AnthropicTurnState::default();
        stream_sse_events(res, "Anthropic API", ctx, hard_deadline, |data| {
            parse_anthropic_turn_sse(data, &mut turn_state)
        })
        .await?;

        total_in += turn_state.input_tokens.unwrap_or(0);
        total_out += turn_state.output_tokens.unwrap_or(0);
        if !turn_state.text.trim().is_empty() {
            last_text = turn_state.text.clone();
        }

        if turn_state.tool_calls.is_empty() {
            let text = last_text.trim().to_string();
            if text.is_empty() {
                return Err(HarnessError::Provider(
                    "Anthropic API a retourné une réponse vide".to_string(),
                ));
            }
            return Ok(StreamingOutput {
                text,
                structured: None,
                input_tokens: (total_in > 0).then_some(total_in),
                output_tokens: (total_out > 0).then_some(total_out),
            });
        }

        let mut assistant_blocks = Vec::new();
        if !turn_state.text.is_empty() {
            assistant_blocks.push(json!({ "type": "text", "text": turn_state.text }));
        }
        let mut tool_results = Vec::new();

        for tc in turn_state.tool_calls.values() {
            let args: Value = serde_json::from_str(&tc.args_json).unwrap_or_else(|_| json!({}));
            assistant_blocks.push(json!({
                "type": "tool_use",
                "id": tc.id,
                "name": tc.name,
                "input": args
            }));

            match execute_readonly_tool(
                allow_explore,
                params.repo_root,
                params.index,
                &tc.name,
                &args,
            ) {
                ToolExecutionOutcome::EmitDoc(doc) => {
                    return Ok(StreamingOutput {
                        text: doc.markdown_body.clone(),
                        structured: Some(doc),
                        input_tokens: (total_in > 0).then_some(total_in),
                        output_tokens: (total_out > 0).then_some(total_out),
                    });
                }
                ToolExecutionOutcome::TextResult { output, detail } => {
                    ctx.emit(HarnessEvent::Activity {
                        run_id: ctx.run_id.clone(),
                        task_id: ctx.task_id.clone(),
                        label: format!("Outil: {}", tc.name),
                        detail,
                    });
                    tool_results.push(json!({
                        "type": "tool_result",
                        "tool_use_id": tc.id,
                        "content": output
                    }));
                }
            }
        }

        messages.push(json!({ "role": "assistant", "content": assistant_blocks }));
        messages.push(json!({ "role": "user", "content": tool_results }));
    }

    if !last_text.trim().is_empty() {
        return Ok(StreamingOutput {
            text: last_text.trim().to_string(),
            structured: None,
            input_tokens: (total_in > 0).then_some(total_in),
            output_tokens: (total_out > 0).then_some(total_out),
        });
    }
    Err(HarnessError::MaxTurns)
}

pub struct OpenAiEndpoint<'a> {
    pub url: &'a str,
    pub label: &'a str,
    pub api_key: &'a str,
    pub require_api_key: bool,
    pub enable_tools: bool,
}

/// OpenAI / Mistral / Local Ollama Native Harness loop with prefix-cacheable system prompt,
/// bounded read-only Rust toolbelt, and graceful HTTP 400 fallback for tool-less local models.
pub async fn invoke_openai_harness(
    endpoint: &OpenAiEndpoint<'_>,
    params: &NativeHarnessParams<'_>,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    if endpoint.require_api_key && endpoint.api_key.trim().is_empty() {
        return Err(HarnessError::Provider(format!(
            "Clé API {} manquante dans les réglages",
            endpoint.label
        )));
    }
    let client = streaming_http_client()?;
    let hard_deadline = TokioInstant::now() + ctx.budgets.hard_timeout;
    let max_turns = ctx.budgets.max_turns.max(1);
    let mut tools_enabled = endpoint.enable_tools;

    let mut messages = vec![
        json!({ "role": "system", "content": params.pack.system_prefix }),
        json!({ "role": "user", "content": params.pack.user_prompt }),
    ];
    let mut total_in = 0u64;
    let mut total_out = 0u64;
    let mut last_text = String::new();

    for turn in 0..max_turns {
        let allow_explore = params.allow_tools && turn + 1 < max_turns;
        let mut body = json!({
            "model": params.model,
            "temperature": 0.25,
            "max_tokens": MAX_OUTPUT_TOKENS,
            "stream": true,
            "messages": messages,
        });
        if tools_enabled {
            body["tools"] = json!(openai_tool_defs(allow_explore));
        }

        let mut req = client.post(endpoint.url).json(&body);
        if !endpoint.api_key.trim().is_empty() {
            req = req.bearer_auth(endpoint.api_key.trim());
        }
        let res = send_request_cancellable(req, endpoint.label, ctx).await?;
        let status = res.status();
        if !status.is_success() {
            let err_body = res.text().await.unwrap_or_default();
            // Local Ollama / small models may reject `tools` with 400 -> retry once cleanly without tools
            if tools_enabled && turn == 0 && status.as_u16() == 400 {
                tools_enabled = false;
                ctx.emit(HarnessEvent::Activity {
                    run_id: ctx.run_id.clone(),
                    task_id: ctx.task_id.clone(),
                    label: "Modèle sans tool-calling — synthèse directe".to_string(),
                    detail: None,
                });
                continue;
            }
            return Err(HarnessError::Provider(redact_secrets(&format!(
                "{} ({status}): {err_body}",
                endpoint.label
            ))));
        }

        let mut turn_state = OpenAiTurnState::default();
        stream_sse_events(res, endpoint.label, ctx, hard_deadline, |data| {
            parse_openai_turn_sse(data, &mut turn_state)
        })
        .await?;

        total_in += turn_state.input_tokens.unwrap_or(0);
        total_out += turn_state.output_tokens.unwrap_or(0);
        if !turn_state.text.trim().is_empty() {
            last_text = turn_state.text.clone();
        }

        if turn_state.tool_calls.is_empty() {
            let text = last_text.trim().to_string();
            if text.is_empty() {
                return Err(HarnessError::Provider(format!(
                    "{} a retourné une réponse vide",
                    endpoint.label
                )));
            }
            return Ok(StreamingOutput {
                text,
                structured: None,
                input_tokens: (total_in > 0).then_some(total_in),
                output_tokens: (total_out > 0).then_some(total_out),
            });
        }

        let assistant_tool_calls: Vec<Value> = turn_state
            .tool_calls
            .values()
            .enumerate()
            .map(|(idx, tc)| {
                let id = if tc.id.is_empty() {
                    format!("call_{turn}_{idx}")
                } else {
                    tc.id.clone()
                };
                json!({
                    "id": id,
                    "type": "function",
                    "function": {
                        "name": tc.name,
                        "arguments": tc.args_json
                    }
                })
            })
            .collect();

        messages.push(json!({
            "role": "assistant",
            "content": if turn_state.text.is_empty() { Value::Null } else { json!(turn_state.text) },
            "tool_calls": assistant_tool_calls
        }));

        for (idx, tc) in turn_state.tool_calls.values().enumerate() {
            let call_id = if tc.id.is_empty() {
                format!("call_{turn}_{idx}")
            } else {
                tc.id.clone()
            };
            let args: Value = serde_json::from_str(&tc.args_json).unwrap_or_else(|_| json!({}));
            match execute_readonly_tool(
                allow_explore,
                params.repo_root,
                params.index,
                &tc.name,
                &args,
            ) {
                ToolExecutionOutcome::EmitDoc(doc) => {
                    return Ok(StreamingOutput {
                        text: doc.markdown_body.clone(),
                        structured: Some(doc),
                        input_tokens: (total_in > 0).then_some(total_in),
                        output_tokens: (total_out > 0).then_some(total_out),
                    });
                }
                ToolExecutionOutcome::TextResult { output, detail } => {
                    ctx.emit(HarnessEvent::Activity {
                        run_id: ctx.run_id.clone(),
                        task_id: ctx.task_id.clone(),
                        label: format!("Outil: {}", tc.name),
                        detail,
                    });
                    messages.push(json!({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": output
                    }));
                }
            }
        }
    }

    if !last_text.trim().is_empty() {
        return Ok(StreamingOutput {
            text: last_text.trim().to_string(),
            structured: None,
            input_tokens: (total_in > 0).then_some(total_in),
            output_tokens: (total_out > 0).then_some(total_out),
        });
    }
    Err(HarnessError::MaxTurns)
}

/// Gemini API Native Harness loop with `systemInstruction` + bounded function calling over SSE.
pub async fn invoke_gemini_harness(
    params: &NativeHarnessParams<'_>,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    if params.api_key.trim().is_empty() {
        return Err(HarnessError::Provider(
            "Clé API Gemini manquante dans les réglages".to_string(),
        ));
    }
    let client = streaming_http_client()?;
    let hard_deadline = TokioInstant::now() + ctx.budgets.hard_timeout;
    let max_turns = ctx.budgets.max_turns.max(1);
    let url = format!(
        "https://generativelanguage.googleapis.com/v1beta/models/{}:streamGenerateContent?alt=sse",
        params.model
    );

    let mut contents = vec![json!({
        "role": "user",
        "parts": [{ "text": params.pack.user_prompt }]
    })];
    let mut total_in = 0u64;
    let mut total_out = 0u64;
    let mut last_text = String::new();

    for turn in 0..max_turns {
        let allow_explore = params.allow_tools && turn + 1 < max_turns;
        let body = json!({
            "systemInstruction": {
                "parts": [{ "text": params.pack.system_prefix }]
            },
            "contents": contents,
            "tools": gemini_tool_defs(allow_explore),
            "generationConfig": {
                "temperature": 0.25,
                "maxOutputTokens": MAX_OUTPUT_TOKENS
            }
        });

        let req = client
            .post(&url)
            .header("x-goog-api-key", params.api_key.trim())
            .json(&body);
        let res = send_request_cancellable(req, "Gemini API", ctx).await?;
        let status = res.status();
        if !status.is_success() {
            let err_body = res.text().await.unwrap_or_default();
            return Err(HarnessError::Provider(redact_secrets(&format!(
                "Gemini API ({status}): {err_body}"
            ))));
        }

        let mut turn_state = GeminiTurnState::default();
        stream_sse_events(res, "Gemini API", ctx, hard_deadline, |data| {
            parse_gemini_turn_sse(data, &mut turn_state)
        })
        .await?;

        total_in += turn_state.input_tokens.unwrap_or(0);
        total_out += turn_state.output_tokens.unwrap_or(0);
        if !turn_state.text.trim().is_empty() {
            last_text = turn_state.text.clone();
        }

        if turn_state.function_calls.is_empty() {
            let text = last_text.trim().to_string();
            if text.is_empty() {
                return Err(HarnessError::Provider(
                    "Gemini API a retourné une réponse vide".to_string(),
                ));
            }
            return Ok(StreamingOutput {
                text,
                structured: None,
                input_tokens: (total_in > 0).then_some(total_in),
                output_tokens: (total_out > 0).then_some(total_out),
            });
        }

        let mut model_parts = Vec::new();
        if !turn_state.text.is_empty() {
            model_parts.push(json!({ "text": turn_state.text }));
        }
        let mut response_parts = Vec::new();

        for (name, args) in &turn_state.function_calls {
            model_parts.push(json!({ "functionCall": { "name": name, "args": args } }));
            match execute_readonly_tool(allow_explore, params.repo_root, params.index, name, args) {
                ToolExecutionOutcome::EmitDoc(doc) => {
                    return Ok(StreamingOutput {
                        text: doc.markdown_body.clone(),
                        structured: Some(doc),
                        input_tokens: (total_in > 0).then_some(total_in),
                        output_tokens: (total_out > 0).then_some(total_out),
                    });
                }
                ToolExecutionOutcome::TextResult { output, detail } => {
                    ctx.emit(HarnessEvent::Activity {
                        run_id: ctx.run_id.clone(),
                        task_id: ctx.task_id.clone(),
                        label: format!("Outil: {name}"),
                        detail,
                    });
                    response_parts.push(json!({
                        "functionResponse": {
                            "name": name,
                            "response": { "result": output }
                        }
                    }));
                }
            }
        }

        contents.push(json!({ "role": "model", "parts": model_parts }));
        contents.push(json!({ "role": "user", "parts": response_parts }));
    }

    if !last_text.trim().is_empty() {
        return Ok(StreamingOutput {
            text: last_text.trim().to_string(),
            structured: None,
            input_tokens: (total_in > 0).then_some(total_in),
            output_tokens: (total_out > 0).then_some(total_out),
        });
    }
    Err(HarnessError::MaxTurns)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn reads_sse_with_leading_bom_across_network_chunks() {
        use crate::harness::runtime::{noop_sink, ExecutionBudgets};

        let ctx = RunContext {
            run_id: "test".into(),
            task_id: "test".into(),
            budgets: ExecutionBudgets {
                idle_timeout: Duration::from_secs(5),
                hard_timeout: Duration::from_secs(10),
                max_turns: 1,
            },
            cancel: Default::default(),
            sink: noop_sink(),
        };
        let payload = "data: café\r\ndata: suite\r\n\r\nid: 1\n\n: ping\n\ndata: [DONE]\n\n";
        for prefix in ["", "\u{feff}"] {
            let input = format!("{prefix}{payload}");
            for size in [1, 2, input.len()] {
                let chunks = input
                    .as_bytes()
                    .chunks(size)
                    .map(|part| Ok::<_, std::io::Error>(part.to_vec()))
                    .collect::<Vec<_>>();
                let body = reqwest::Body::wrap_stream(futures_util::stream::iter(chunks));
                let response = http::Response::new(body).into();
                let mut events = Vec::new();
                let deadline = TokioInstant::now() + ctx.budgets.hard_timeout;
                stream_sse_events(response, "test", &ctx, deadline, |data| {
                    events.push(data.to_owned());
                    None
                })
                .await
                .unwrap();
                assert_eq!(events, ["café\nsuite", "[DONE]"]);
            }
        }
    }

    #[test]
    fn parses_gemini_sse_chunks_and_function_calls() {
        let mut state = GeminiTurnState::default();
        let d1 = parse_gemini_turn_sse(
            r###"{"candidates":[{"content":{"parts":[{"text":"## Hello "},{"functionCall":{"name":"read_file_lines","args":{"path":"src/lib.rs"}}}]}}],"usageMetadata":{"promptTokenCount":50,"candidatesTokenCount":3}}"###,
            &mut state,
        );
        assert_eq!(d1.as_deref(), Some("## Hello "));
        assert_eq!(state.function_calls.len(), 1);
        assert_eq!(state.function_calls[0].0, "read_file_lines");
        assert_eq!(state.input_tokens, Some(50));
    }

    #[test]
    fn parses_anthropic_sse_tool_use_and_cache_tokens() {
        let mut state = AnthropicTurnState::default();
        parse_anthropic_turn_sse(
            r#"{"type":"message_start","message":{"usage":{"input_tokens":80,"cache_read_input_tokens":3200}}}"#,
            &mut state,
        );
        parse_anthropic_turn_sse(
            r#"{"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"tu_1","name":"emit_doc_page"}}"#,
            &mut state,
        );
        parse_anthropic_turn_sse(
            r#"{"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\"markdown_body\":\"Hi\"}"}}"#,
            &mut state,
        );
        parse_anthropic_turn_sse(
            r#"{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":18}}"#,
            &mut state,
        );
        assert_eq!(state.cache_read_tokens, Some(3200));
        assert_eq!(state.tool_calls[&0].name, "emit_doc_page");
        assert_eq!(state.tool_calls[&0].args_json, "{\"markdown_body\":\"Hi\"}");
        assert_eq!(state.output_tokens, Some(18));
    }

    #[test]
    fn parses_openai_sse_chunks_and_tool_calls() {
        let mut state = OpenAiTurnState::default();
        let d = parse_openai_turn_sse(
            r#"{"choices":[{"delta":{"content":"Line 1","tool_calls":[{"index":0,"id":"c1","function":{"name":"search_code","arguments":"{\"query\":\"ai\"}"}}]}}],"usage":{"prompt_tokens":40,"completion_tokens":5}}"#,
            &mut state,
        );
        assert_eq!(d.as_deref(), Some("Line 1"));
        assert_eq!(state.tool_calls[&0].name, "search_code");
        assert_eq!(parse_openai_turn_sse("[DONE]", &mut state), None);
        assert_eq!(state.input_tokens, Some(40));
    }
}
