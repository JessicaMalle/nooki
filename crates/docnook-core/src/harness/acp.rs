use std::path::Path;
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio::time::{sleep_until, Instant as TokioInstant};

use crate::git::{enriched_path, redact_secrets};
use crate::harness::runtime::{
    find_binary, terminate_process_tree, HarnessError, RunContext, StreamingOutput,
};
use crate::models::HarnessEvent;

const MAX_POOLED_CONNECTIONS: usize = 4;
const ACP_HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(12);

/// Persistent JSON-RPC 2.0 ACP client connection over stdio.
pub struct AcpConnection {
    child: Child,
    stdin: ChildStdin,
    stdout: Lines<BufReader<ChildStdout>>,
    next_id: u64,
}

impl Drop for AcpConnection {
    fn drop(&mut self) {
        #[cfg(unix)]
        if let Some(pid) = self.child.id() {
            unsafe {
                libc::kill(-(pid as libc::pid_t), libc::SIGKILL);
            }
        }
        let _ = self.child.start_kill();
    }
}

fn acp_pool() -> &'static Mutex<Vec<AcpConnection>> {
    static POOL: OnceLock<Mutex<Vec<AcpConnection>>> = OnceLock::new();
    POOL.get_or_init(|| Mutex::new(Vec::new()))
}

fn pop_warm_connection() -> Option<AcpConnection> {
    let mut guard = acp_pool().lock().ok()?;
    while let Some(mut conn) = guard.pop() {
        // Ensure child process is still alive before reusing it
        if matches!(conn.child.try_wait(), Ok(None)) {
            return Some(conn);
        }
    }
    None
}

fn return_warm_connection(mut conn: AcpConnection) {
    if !matches!(conn.child.try_wait(), Ok(None)) {
        return;
    }
    if let Ok(mut guard) = acp_pool().lock() {
        if guard.len() < MAX_POOLED_CONNECTIONS {
            guard.push(conn);
        }
    }
}

pub(super) fn is_blocked_secret_path(rel_or_abs: &Path) -> bool {
    for comp in rel_or_abs.components() {
        let s = comp.as_os_str().to_string_lossy().to_ascii_lowercase();
        if s == ".git"
            || s == ".env"
            || s.starts_with(".env.")
            || s.ends_with(".pem")
            || s.ends_with(".key")
            || s.ends_with(".p12")
            || s.ends_with(".pfx")
            || s == "id_rsa"
            || s == "id_ed25519"
            || s == "credentials.json"
            || s == "secrets.json"
        {
            return true;
        }
    }
    false
}

/// Decides whether an incoming `session/request_permission` tool call is strictly read-only.
pub fn is_readonly_permission(params: &Value, allow_tools: bool) -> bool {
    if !allow_tools {
        return false;
    }
    let tc = &params["toolCall"];
    let kind = tc["kind"].as_str().unwrap_or("").to_ascii_lowercase();
    matches!(kind.as_str(), "read" | "search" | "list")
}

fn pick_permission_option_id(params: &Value, allow: bool) -> Option<String> {
    let options = params["options"].as_array()?;
    let target_kinds: &[&str] = if allow {
        &["allow_once"]
    } else {
        &["reject_once", "reject_always"]
    };
    for wanted in target_kinds {
        for opt in options {
            if opt["kind"].as_str() == Some(*wanted) {
                if let Some(id) = opt["optionId"].as_str() {
                    return Some(id.to_string());
                }
            }
        }
    }
    None
}

fn read_sandboxed_text_file(
    repo_root: &Path,
    params: &Value,
    allow_tools: bool,
) -> Result<String, String> {
    if !allow_tools {
        return Err("Lecture désactivée".into());
    }
    let raw_path = params["path"]
        .as_str()
        .ok_or_else(|| "Paramètre `path` manquant".to_string())?;
    let candidate = Path::new(raw_path);
    let full = if candidate.is_absolute() {
        candidate.to_path_buf()
    } else {
        repo_root.join(candidate)
    };
    if is_blocked_secret_path(&full) {
        return Err("Lecture refusée : fichier secret ou protégé".to_string());
    }
    let content = super::toolbelt::read_project_text(repo_root, &full)?;

    let start_line = params["line"].as_u64().unwrap_or(1).max(1) as usize;
    let limit = params["limit"].as_u64().map(|n| n as usize);
    if start_line > 1 || limit.is_some() {
        let lines: Vec<&str> = content.lines().collect();
        let begin = (start_line - 1).min(lines.len());
        let end = match limit {
            Some(l) => (begin.saturating_add(l)).min(lines.len()),
            None => lines.len(),
        };
        Ok(lines[begin..end].join("\n"))
    } else {
        Ok(content)
    }
}

fn extract_acp_update_text(update: &Value) -> String {
    let content = &update["content"];
    if let Some(t) = content["text"].as_str() {
        return t.to_string();
    }
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    if let Some(arr) = content.as_array() {
        let mut out = String::new();
        for item in arr {
            if let Some(t) = item["text"].as_str() {
                out.push_str(t);
            }
        }
        return out;
    }
    String::new()
}

impl AcpConnection {
    pub async fn spawn_command(mut command: Command) -> Result<Self, String> {
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        #[cfg(unix)]
        command.process_group(0);

        let mut child = command
            .spawn()
            .map_err(|e| format!("Impossible de démarrer le serveur ACP: {e}"))?;
        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Flux stdin ACP indisponible".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Flux stdout ACP indisponible".to_string())?;

        let mut conn = Self {
            child,
            stdin,
            stdout: BufReader::new(stdout).lines(),
            next_id: 1,
        };
        conn.initialize().await?;
        Ok(conn)
    }

    pub async fn spawn_agy(repo_path: &Path) -> Result<Self, String> {
        let bin = find_binary("agy")
            .ok_or_else(|| "CLI `agy` introuvable dans ~/.local/bin ou PATH".to_string())?;
        let home = std::env::var("HOME").unwrap_or_default();
        let mut command = Command::new(bin);
        command
            .current_dir(repo_path)
            .args([
                "acp",
                "--stdio",
                "--sandbox",
                "--include-default-customizations=false",
            ])
            .env("HOME", home)
            .env("PATH", enriched_path());
        Self::spawn_command(command).await
    }

    async fn send_json(&mut self, value: &Value) -> Result<(), String> {
        let mut line = serde_json::to_string(value)
            .map_err(|e| format!("Sérialisation JSON-RPC ACP impossible: {e}"))?;
        line.push('\n');
        self.stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| format!("Écriture JSON-RPC ACP impossible: {e}"))?;
        self.stdin
            .flush()
            .await
            .map_err(|e| format!("Flush JSON-RPC ACP impossible: {e}"))
    }

    async fn request_simple(
        &mut self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        let payload = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        self.send_json(&payload).await?;

        let deadline = TokioInstant::now() + timeout;
        loop {
            let line = tokio::select! {
                _ = sleep_until(deadline) => {
                    return Err(format!("Timeout ACP sur `{method}`"));
                }
                res = self.stdout.next_line() => {
                    res.map_err(|e| format!("Lecture ACP échouée: {e}"))?
                }
            };
            let Some(raw) = line else {
                return Err(format!("Serveur ACP fermé pendant `{method}`"));
            };
            let trimmed = raw.trim();
            if trimmed.is_empty() || !trimmed.starts_with('{') {
                continue;
            }
            let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };
            if msg.get("id").and_then(Value::as_u64) == Some(id) {
                if let Some(err) = msg.get("error") {
                    let text = err["message"].as_str().unwrap_or("Erreur ACP");
                    return Err(format!("ACP `{method}`: {text}"));
                }
                return Ok(msg["result"].clone());
            }
        }
    }

    async fn initialize(&mut self) -> Result<(), String> {
        let _ = self
            .request_simple(
                "initialize",
                json!({
                    "protocolVersion": 1,
                    "clientInfo": {
                        "name": "docnook",
                        "version": env!("CARGO_PKG_VERSION"),
                    },
                    "clientCapabilities": {
                        "fs": {
                            "readTextFile": true,
                            "writeTextFile": false
                        }
                    }
                }),
                ACP_HANDSHAKE_TIMEOUT,
            )
            .await?;
        Ok(())
    }

    async fn handle_server_request(
        &mut self,
        id: &Value,
        method: &str,
        params: &Value,
        repo_root: &Path,
        allow_tools: bool,
        ctx: &RunContext,
    ) -> Result<(), String> {
        match method {
            "session/request_permission" => {
                let allowed = is_readonly_permission(params, allow_tools);
                let title = params["toolCall"]["title"]
                    .as_str()
                    .or_else(|| params["toolCall"]["kind"].as_str())
                    .unwrap_or("outil");
                ctx.emit(HarnessEvent::Activity {
                    run_id: ctx.run_id.clone(),
                    task_id: ctx.task_id.clone(),
                    label: if allowed {
                        format!("ACP lecture autorisée : {title}")
                    } else {
                        format!("ACP action refusée (lecture seule) : {title}")
                    },
                    detail: None,
                });

                let outcome = match pick_permission_option_id(params, allowed) {
                    Some(option_id) => json!({
                        "outcome": {
                            "outcome": "selected",
                            "optionId": option_id,
                        }
                    }),
                    None => json!({
                        "outcome": {
                            "outcome": "cancelled"
                        }
                    }),
                };
                self.send_json(&json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": outcome,
                }))
                .await
            }
            "fs/read_text_file" => match read_sandboxed_text_file(repo_root, params, allow_tools) {
                Ok(content) => {
                    self.send_json(&json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "content": content },
                    }))
                    .await
                }
                Err(err) => {
                    self.send_json(&json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32000, "message": err },
                    }))
                    .await
                }
            },
            "fs/write_text_file" => {
                self.send_json(&json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": {
                        "code": -32601,
                        "message": "DocNook ACP client is strictly read-only"
                    },
                }))
                .await
            }
            _ => {
                self.send_json(&json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "error": {
                        "code": -32601,
                        "message": format!("Unsupported client method: {method}")
                    },
                }))
                .await
            }
        }
    }

    pub async fn run_prompt(
        &mut self,
        prompt: &str,
        model: &str,
        repo_root: &Path,
        allow_tools: bool,
        ctx: &RunContext,
    ) -> Result<StreamingOutput, HarnessError> {
        let cwd = repo_root.to_string_lossy().to_string();
        let new_session = self
            .request_simple(
                "session/new",
                json!({
                    "cwd": cwd,
                    "mcpServers": [],
                }),
                ACP_HANDSHAKE_TIMEOUT,
            )
            .await
            .map_err(HarnessError::Provider)?;

        let session_id = new_session["sessionId"]
            .as_str()
            .ok_or_else(|| HarnessError::Provider("ACP `session/new` sans sessionId".to_string()))?
            .to_string();

        ctx.emit(HarnessEvent::Activity {
            run_id: ctx.run_id.clone(),
            task_id: ctx.task_id.clone(),
            label: "Session Antigravity ACP prête".to_string(),
            detail: if model.trim().is_empty() {
                None
            } else {
                Some(model.to_string())
            },
        });

        if !model.trim().is_empty() {
            let _ = self
                .request_simple(
                    "session/set_model",
                    json!({
                        "sessionId": session_id,
                        "modelId": model.trim(),
                    }),
                    Duration::from_secs(6),
                )
                .await;
        }

        let prompt_id = self.next_id;
        self.next_id += 1;
        self.send_json(&json!({
            "jsonrpc": "2.0",
            "id": prompt_id,
            "method": "session/prompt",
            "params": {
                "sessionId": session_id,
                "prompt": [
                    { "type": "text", "text": prompt }
                ]
            }
        }))
        .await
        .map_err(HarnessError::Provider)?;

        let hard_deadline = TokioInstant::now() + ctx.budgets.hard_timeout;
        let mut idle_deadline = TokioInstant::now() + ctx.budgets.idle_timeout;
        let mut streamed_text = String::new();
        let mut input_tokens: Option<u64> = None;
        let mut output_tokens: Option<u64> = None;

        loop {
            let line = tokio::select! {
                biased;
                _ = ctx.cancel.cancelled() => {
                    let _ = self.send_json(&json!({
                        "jsonrpc": "2.0",
                        "method": "session/cancel",
                        "params": { "sessionId": session_id }
                    })).await;
                    terminate_process_tree(&mut self.child).await;
                    return Err(HarnessError::Cancelled);
                }
                _ = sleep_until(hard_deadline) => {
                    terminate_process_tree(&mut self.child).await;
                    return Err(HarnessError::HardTimeout { secs: ctx.budgets.hard_timeout.as_secs() });
                }
                _ = sleep_until(idle_deadline) => {
                    terminate_process_tree(&mut self.child).await;
                    return Err(HarnessError::IdleTimeout { secs: ctx.budgets.idle_timeout.as_secs() });
                }
                res = self.stdout.next_line() => {
                    res.map_err(|e| HarnessError::Provider(format!("Erreur lecture ACP: {e}")))?
                }
            };

            let Some(raw) = line else {
                return Err(HarnessError::Provider(
                    "Flux ACP interrompu avant fin de réponse".to_string(),
                ));
            };
            let trimmed = raw.trim();
            if trimmed.is_empty() || !trimmed.starts_with('{') {
                continue;
            }
            let Ok(msg) = serde_json::from_str::<Value>(trimmed) else {
                continue;
            };

            idle_deadline = TokioInstant::now() + ctx.budgets.idle_timeout;

            // 1. Response to our `session/prompt` request
            if msg.get("id").and_then(Value::as_u64) == Some(prompt_id)
                && msg.get("method").is_none()
            {
                if let Some(err) = msg.get("error") {
                    let err_msg = err["message"].as_str().unwrap_or("Erreur ACP prompt");
                    return Err(HarnessError::Provider(redact_secrets(&format!(
                        "agy ACP a échoué: {err_msg}"
                    ))));
                }
                let res = &msg["result"];
                if let Some(inp) = res["usage"]["inputTokens"]
                    .as_u64()
                    .or_else(|| res["_meta"]["usage"]["input_tokens"].as_u64())
                {
                    input_tokens = Some(inp);
                }
                if let Some(out) = res["usage"]["outputTokens"]
                    .as_u64()
                    .or_else(|| res["_meta"]["usage"]["output_tokens"].as_u64())
                {
                    output_tokens = Some(out);
                }

                let final_text = streamed_text.trim().to_string();
                if final_text.is_empty() {
                    return Err(HarnessError::Provider(
                        "agy ACP a renvoyé une réponse vide".to_string(),
                    ));
                }
                return Ok(StreamingOutput {
                    text: final_text,
                    structured: None,
                    input_tokens,
                    output_tokens,
                });
            }

            // 2. Server-to-client JSON-RPC request (has both `id` and `method`)
            if let (Some(req_id), Some(method)) = (msg.get("id"), msg["method"].as_str()) {
                self.handle_server_request(
                    req_id,
                    method,
                    &msg["params"],
                    repo_root,
                    allow_tools,
                    ctx,
                )
                .await
                .map_err(HarnessError::Provider)?;
                continue;
            }

            // 3. Server-to-client JSON-RPC notification (`session/update`)
            if msg["method"].as_str() == Some("session/update") {
                let update = &msg["params"]["update"];
                match update["sessionUpdate"].as_str().unwrap_or("") {
                    "agent_message_chunk" => {
                        let delta = extract_acp_update_text(update);
                        if !delta.is_empty() {
                            streamed_text.push_str(&delta);
                            ctx.emit(HarnessEvent::TokenDelta {
                                run_id: ctx.run_id.clone(),
                                task_id: ctx.task_id.clone(),
                                delta,
                            });
                        }
                    }
                    "tool_call" | "tool_call_update" => {
                        let title = update["title"]
                            .as_str()
                            .or_else(|| update["kind"].as_str())
                            .unwrap_or("outil");
                        ctx.emit(HarnessEvent::Activity {
                            run_id: ctx.run_id.clone(),
                            task_id: ctx.task_id.clone(),
                            label: format!("ACP : {title}"),
                            detail: update["status"].as_str().map(String::from),
                        });
                    }
                    "usage_update" => {
                        if let Some(inp) = update["usage"]["inputTokens"]
                            .as_u64()
                            .or_else(|| update["inputTokens"].as_u64())
                        {
                            input_tokens = Some(inp);
                        }
                        if let Some(out) = update["usage"]["outputTokens"]
                            .as_u64()
                            .or_else(|| update["outputTokens"].as_u64())
                        {
                            output_tokens = Some(out);
                        }
                    }
                    _ => {}
                }
            }
        }
    }
}

/// Runs a prompt through a pooled persistent `agy acp` process (zero cold-start on reuse).
/// Returns `Ok(output)` on success; returns `Err` on failure (process is not returned to pool).
pub async fn invoke_agy_acp(
    prompt: &str,
    model: &str,
    repo_path: &Path,
    allow_tools: bool,
    ctx: &RunContext,
) -> Result<StreamingOutput, HarnessError> {
    let mut conn = match pop_warm_connection() {
        Some(warm) => warm,
        None => AcpConnection::spawn_agy(repo_path)
            .await
            .map_err(HarnessError::Provider)?,
    };

    let result = conn
        .run_prompt(prompt, model, repo_path, allow_tools, ctx)
        .await;

    if result.is_ok() {
        return_warm_connection(conn);
    }
    result
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::{Arc, Mutex};

    use tempfile::TempDir;
    use tokio_util::sync::CancellationToken;

    use super::*;
    use crate::harness::runtime::ExecutionBudgets;

    fn mock_acp_python_script() -> &'static str {
        r###"
import json, sys

def send(obj):
    sys.stdout.write(json.dumps(obj) + "\n")
    sys.stdout.flush()

for line in sys.stdin:
    line = line.strip()
    if not line:
        continue
    msg = json.loads(line)
    method = msg.get("method")
    req_id = msg.get("id")
    if method == "initialize":
        send({"jsonrpc": "2.0", "id": req_id, "result": {"protocolVersion": 1}})
    elif method == "session/new":
        send({"jsonrpc": "2.0", "id": req_id, "result": {"sessionId": "sess-1"}})
    elif method == "session/set_model":
        send({"jsonrpc": "2.0", "id": req_id, "result": {}})
    elif method == "session/prompt":
        # Ask for read permission (should be approved)
        send({
            "jsonrpc": "2.0",
            "id": 901,
            "method": "session/request_permission",
            "params": {
                "sessionId": "sess-1",
                "toolCall": {"toolCallId": "tc-1", "title": "Read file", "kind": "read"},
                "options": [
                    {"optionId": "allow-1", "kind": "allow_once", "name": "Allow"},
                    {"optionId": "deny-1", "kind": "reject_once", "name": "Reject"}
                ]
            }
        })
        r1 = json.loads(sys.stdin.readline())
        assert r1["result"]["outcome"]["optionId"] == "allow-1", f"expected allow-1 got {r1}"

        # Ask for edit permission (MUST be rejected!)
        send({
            "jsonrpc": "2.0",
            "id": 902,
            "method": "session/request_permission",
            "params": {
                "sessionId": "sess-1",
                "toolCall": {"toolCallId": "tc-2", "title": "Edit file", "kind": "edit"},
                "options": [
                    {"optionId": "allow-2", "kind": "allow_once", "name": "Allow"},
                    {"optionId": "deny-2", "kind": "reject_once", "name": "Reject"}
                ]
            }
        })
        r2 = json.loads(sys.stdin.readline())
        assert r2["result"]["outcome"]["optionId"] == "deny-2", f"expected deny-2 got {r2}"

        # Try fs/write_text_file (MUST fail with error!)
        send({
            "jsonrpc": "2.0",
            "id": 903,
            "method": "fs/write_text_file",
            "params": {"path": "README.md", "content": "hack"}
        })
        r3 = json.loads(sys.stdin.readline())
        assert "error" in r3, f"expected write error got {r3}"

        # Try fs/read_text_file on .env (MUST fail!)
        send({
            "jsonrpc": "2.0",
            "id": 904,
            "method": "fs/read_text_file",
            "params": {"path": ".env"}
        })
        r4 = json.loads(sys.stdin.readline())
        assert "error" in r4, f"expected secret read error got {r4}"

        # Read allowed repo file
        send({
            "jsonrpc": "2.0",
            "id": 905,
            "method": "fs/read_text_file",
            "params": {"path": "src/main.rs"}
        })
        r5 = json.loads(sys.stdin.readline())
        assert "fn main()" in r5["result"]["content"], f"unexpected content {r5}"

        # Stream chunks + finish
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "sess-1",
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "## ACP Result\n"}
                }
            }
        })
        send({
            "jsonrpc": "2.0",
            "method": "session/update",
            "params": {
                "sessionId": "sess-1",
                "update": {
                    "sessionUpdate": "agent_message_chunk",
                    "content": {"type": "text", "text": "Grounded in `src/main.rs`."}
                }
            }
        })
        send({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "stopReason": "end_turn",
                "usage": {"inputTokens": 420, "outputTokens": 65}
            }
        })
"###
    }

    #[tokio::test]
    async fn acp_client_streams_and_enforces_strict_readonly_permissions() {
        let dir = TempDir::new().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::write(dir.path().join("src/main.rs"), "fn main() {}\n").unwrap();
        fs::write(dir.path().join(".env"), "API_KEY=secret\n").unwrap();

        let mut cmd = Command::new("python3");
        cmd.arg("-u").arg("-c").arg(mock_acp_python_script());
        let mut conn = AcpConnection::spawn_command(cmd).await.unwrap();

        let events = Arc::new(Mutex::new(Vec::<HarnessEvent>::new()));
        let ev_clone = Arc::clone(&events);
        let ctx = RunContext {
            run_id: "acp-test".to_string(),
            task_id: "acp-test:1".to_string(),
            budgets: ExecutionBudgets {
                idle_timeout: Duration::from_secs(10),
                hard_timeout: Duration::from_secs(20),
                max_turns: 4,
            },
            cancel: CancellationToken::new(),
            sink: Arc::new(move |ev| {
                ev_clone.lock().unwrap().push(ev);
            }),
        };

        let out = conn
            .run_prompt(
                "Document main.rs",
                "gemini-4-carbon-low",
                dir.path(),
                true,
                &ctx,
            )
            .await
            .unwrap();

        assert!(out.text.contains("## ACP Result"));
        assert!(out.text.contains("`src/main.rs`"));
        assert_eq!(out.input_tokens, Some(420));
        assert_eq!(out.output_tokens, Some(65));

        // Second prompt on the exact same warm connection succeeds (zero cold-start reuse!)
        let out2 = conn
            .run_prompt("Second turn", "gemini-4-carbon-low", dir.path(), true, &ctx)
            .await
            .unwrap();
        assert!(out2.text.contains("## ACP Result"));

        let captured = events.lock().unwrap();
        assert!(captured.iter().any(
            |e| matches!(e, HarnessEvent::TokenDelta { delta, .. } if delta.contains("ACP Result"))
        ));
    }
}

#[test]
fn explicit_permissions_only() {
    assert!(!is_readonly_permission(
        &json!({"toolCall":{"title":"Read","kind":"unknown"}}),
        true
    ));
    assert!(!is_readonly_permission(
        &json!({"toolCall":{"kind":"read"}}),
        false
    ));
    assert!(pick_permission_option_id(
        &json!({"options":[{"kind":"allow_always","optionId":"1"}]}),
        true
    )
    .is_none());
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("normal"), "hello").unwrap();
    let p = json!({"path":"normal"});
    assert!(read_sandboxed_text_file(dir.path(), &p, false).is_err());
    assert_eq!(
        read_sandboxed_text_file(dir.path(), &p, true).unwrap(),
        "hello"
    );
    std::fs::write(dir.path().join("normal"), vec![0; 1048577]).unwrap();
    assert!(read_sandboxed_text_file(dir.path(), &p, true).is_err());
    #[cfg(unix)]
    {
        std::fs::write(dir.path().join(".env"), "private").unwrap();
        std::os::unix::fs::symlink(".env", dir.path().join("alias")).unwrap();
        assert!(read_sandboxed_text_file(dir.path(), &json!({"path":"alias"}), true).is_err());
    }
}
