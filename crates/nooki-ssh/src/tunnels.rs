use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use russh::client::Handle;
use serde::{Deserialize, Serialize};
use tokio::net::TcpListener;
use tokio::sync::Mutex as AsyncMutex;
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

use crate::session::NookiSshHandler;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SshActiveTunnel {
    pub id: String,
    pub host_id: String,
    pub name: String,
    pub local_port: u16,
    pub remote_host: String,
    pub remote_port: u16,
    pub active_connections: usize,
    pub started_at: i64,
}

pub fn validate_tunnel_spec(
    local_port: u16,
    remote_host: &str,
    remote_port: u16,
) -> Result<String, String> {
    if local_port == 0 {
        return Err("Le port local doit être compris entre 1 et 65535.".to_string());
    }
    if remote_port == 0 {
        return Err("Le port distant doit être compris entre 1 et 65535.".to_string());
    }
    let clean_host = remote_host.trim();
    if clean_host.is_empty() {
        return Err("L'hôte distant du tunnel est obligatoire (ex: 127.0.0.1).".to_string());
    }
    if clean_host
        .chars()
        .any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("Hôte distant invalide pour le tunnel.".to_string());
    }
    Ok(clean_host.to_string())
}

struct RunningTunnel {
    id: String,
    host_id: String,
    name: String,
    local_port: u16,
    remote_host: String,
    remote_port: u16,
    active_connections: Arc<AtomicUsize>,
    started_at: i64,
    token: CancellationToken,
}

impl RunningTunnel {
    fn to_dto(&self) -> SshActiveTunnel {
        SshActiveTunnel {
            id: self.id.clone(),
            host_id: self.host_id.clone(),
            name: self.name.clone(),
            local_port: self.local_port,
            remote_host: self.remote_host.clone(),
            remote_port: self.remote_port,
            active_connections: self.active_connections.load(Ordering::Relaxed),
            started_at: self.started_at,
        }
    }
}

#[derive(Default)]
pub struct SshTunnelManager {
    tunnels: Arc<Mutex<HashMap<String, RunningTunnel>>>,
}

impl SshTunnelManager {
    pub fn list(&self, host_id: Option<&str>) -> Vec<SshActiveTunnel> {
        let map = self.tunnels.lock().unwrap_or_else(|e| e.into_inner());
        let mut out: Vec<SshActiveTunnel> = map
            .values()
            .filter(|t| host_id.is_none_or(|id| t.host_id == id))
            .map(RunningTunnel::to_dto)
            .collect();
        out.sort_by_key(|t| t.local_port);
        out
    }

    pub async fn start_local_forward(
        &self,
        host_id: &str,
        name: &str,
        handle: Arc<AsyncMutex<Handle<NookiSshHandler>>>,
        local_port: u16,
        remote_host: &str,
        remote_port: u16,
    ) -> Result<SshActiveTunnel, String> {
        let clean_remote = validate_tunnel_spec(local_port, remote_host, remote_port)?;

        // Always bind strictly to loopback 127.0.0.1 for security
        let bind_addr = format!("127.0.0.1:{local_port}");
        let listener = TcpListener::bind(&bind_addr)
            .await
            .map_err(|e| format!("Impossible d'écouter sur {bind_addr} : {e}"))?;

        let id = Uuid::new_v4().to_string();
        let token = CancellationToken::new();
        let active_conns = Arc::new(AtomicUsize::new(0));
        let display_name = if name.trim().is_empty() {
            format!("{local_port} → {clean_remote}:{remote_port}")
        } else {
            name.trim().to_string()
        };

        let running = RunningTunnel {
            id: id.clone(),
            host_id: host_id.to_string(),
            name: display_name,
            local_port,
            remote_host: clean_remote.clone(),
            remote_port,
            active_connections: Arc::clone(&active_conns),
            started_at: chrono::Utc::now().timestamp_millis(),
            token: token.clone(),
        };
        let dto = running.to_dto();

        {
            let mut active = self.tunnels.lock().unwrap_or_else(|e| e.into_inner());
            if active.len() >= 16 {
                return Err("Limite de 16 tunnels atteinte.".into());
            }
            active.insert(id.clone(), running);
        }
        let slots = Arc::new(tokio::sync::Semaphore::new(32));

        let tunnels_map = Arc::clone(&self.tunnels);
        let id_owned = id.clone();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = token.cancelled() => break,
                    accept_res = listener.accept() => {
                        let Ok((mut tcp_stream, peer_addr)) = accept_res else {
                            break;
                        };
                        let Ok(permit)=slots.clone().try_acquire_owned() else {continue;};
                        let handle_clone = Arc::clone(&handle);
                        let remote_h = clean_remote.clone();
                        let conns = Arc::clone(&active_conns);
                        let conn_tok = token.clone();
                        tokio::spawn(async move {
                            let _permit=permit;
                            let opening=async {
                                let guard = handle_clone.lock().await;
                                guard
                                    .channel_open_direct_tcpip(
                                        remote_h,
                                        remote_port as u32,
                                        peer_addr.ip().to_string(),
                                        peer_addr.port() as u32,
                                    )
                                    .await
                            };
                            let channel_res=tokio::select!{
                                _=conn_tok.cancelled()=>return,
                                r=tokio::time::timeout(std::time::Duration::from_secs(15),opening)=>r,
                            };
                            if let Ok(Ok(channel)) = channel_res {
                                conns.fetch_add(1, Ordering::Relaxed);
                                let mut ssh_stream = channel.into_stream();
                                tokio::select! {
                                    _ = conn_tok.cancelled() => {}
                                    _ = tokio::io::copy_bidirectional(&mut tcp_stream, &mut ssh_stream) => {}
                                }
                                conns.fetch_sub(1, Ordering::Relaxed);
                            }
                        });
                    }
                }
            }
            tunnels_map
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&id_owned);
        });

        Ok(dto)
    }

    pub fn stop(&self, tunnel_id: &str) -> bool {
        if let Some(t) = self
            .tunnels
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(tunnel_id)
        {
            t.token.cancel();
            return true;
        }
        false
    }

    pub fn stop_host(&self, host_id: &str) {
        let mut map = self.tunnels.lock().unwrap_or_else(|e| e.into_inner());
        let ids: Vec<String> = map
            .iter()
            .filter(|(_, t)| t.host_id == host_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            if let Some(t) = map.remove(&id) {
                t.token.cancel();
            }
        }
    }

    pub fn stop_all(&self) {
        let mut map = self.tunnels.lock().unwrap_or_else(|e| e.into_inner());
        for (_, t) in map.drain() {
            t.token.cancel();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_tunnel_specifications() {
        assert_eq!(
            validate_tunnel_spec(15432, "127.0.0.1", 5432).unwrap(),
            "127.0.0.1"
        );
        assert!(validate_tunnel_spec(0, "127.0.0.1", 5432).is_err());
        assert!(validate_tunnel_spec(15432, "127.0.0.1", 0).is_err());
        assert!(validate_tunnel_spec(15432, "", 5432).is_err());
        assert!(validate_tunnel_spec(15432, "bad host", 5432).is_err());
    }
}
