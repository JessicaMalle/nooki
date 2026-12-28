import { useCallback, useEffect, useState } from 'react';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  ArrowUp,
  Copy,
  HardDrive,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
  Waypoints,
} from 'lucide-react';
import { dirnamePosix, formatBytes } from '@/components/ssh/sshFormat';
import { api } from '@/lib/tauri';
import type {
  DiskUsageReport,
  NookiConfig,
  RemoteSecurityAudit,
  SshActiveTunnel,
  SshSnippet,
  SshSnippetResult,
  SshTunnelPreset,
} from '@/types';

// ── 1. Local SSH Tunnels (-L, bound strictly to 127.0.0.1) ──────────

export function SshTunnelsView({
  hostId,
  config,
  onConfigChanged,
  onToast,
}: {
  hostId: string;
  config: NookiConfig;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}) {
  const presets = (config.ssh?.saved_tunnels ?? []).filter((t) => t.host_id === hostId);
  const [active, setActive] = useState<SshActiveTunnel[]>([]);
  const [name, setName] = useState('');
  const [localPort, setLocalPort] = useState('15432');
  const [remoteHost, setRemoteHost] = useState('127.0.0.1');
  const [remotePort, setRemotePort] = useState('5432');
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const list = await api.sshListActiveTunnels(hostId);
      setActive(list);
    } catch {
      // ignore
    }
  }, [hostId]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const startPreset = async (p: SshTunnelPreset) => {
    setBusy(true);
    try {
      await api.sshStartTunnel(hostId, p.name, p.local_port, p.remote_host, p.remote_port);
      onToast(`Tunnel actif : 127.0.0.1:${p.local_port} → ${p.remote_host}:${p.remote_port}`);
      await refresh();
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent, savePreset: boolean) => {
    e.preventDefault();
    const lp = Number(localPort);
    const rp = Number(remotePort);
    if (!lp || !rp || !remoteHost.trim()) return;
    setBusy(true);
    try {
      const label = name.trim() || `${lp} → ${remoteHost.trim()}:${rp}`;
      if (savePreset) {
        await api.sshSaveTunnelPreset({
          id: '',
          host_id: hostId,
          name: label,
          local_port: lp,
          remote_host: remoteHost.trim(),
          remote_port: rp,
        });
        onConfigChanged();
      }
      await api.sshStartTunnel(hostId, label, lp, remoteHost.trim(), rp);
      setName('');
      onToast(`Tunnel actif sur 127.0.0.1:${lp}`);
      await refresh();
    } catch (err) {
      onToast(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto scroller p-5 text-xs">
      <div className="max-w-3xl mx-auto flex flex-col gap-5">
        <form
          onSubmit={(e) => void handleCreate(e, true)}
          className="rounded-2xl border p-4 flex flex-col gap-3"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="font-semibold text-sm flex items-center gap-2">
            <Waypoints className="w-4 h-4 text-[var(--accent)]" />
            Nouveau tunnel SSH local (-L, loopback 127.0.0.1 uniquement)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-[1.2fr_90px_1fr_90px] gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Nom (ex: Postgres prod)"
              className="px-3 py-1.5 rounded-xl border bg-[var(--bg-elevated)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="number"
              min={1}
              max={65535}
              value={localPort}
              onChange={(e) => setLocalPort(e.target.value)}
              placeholder="Port local"
              className="px-2.5 py-1.5 rounded-xl border font-mono bg-[var(--bg-elevated)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              value={remoteHost}
              onChange={(e) => setRemoteHost(e.target.value)}
              placeholder="127.0.0.1"
              className="px-3 py-1.5 rounded-xl border font-mono bg-[var(--bg-elevated)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="number"
              min={1}
              max={65535}
              value={remotePort}
              onChange={(e) => setRemotePort(e.target.value)}
              placeholder="Port dist."
              className="px-2.5 py-1.5 rounded-xl border font-mono bg-[var(--bg-elevated)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-3.5 py-1.5 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <Plus className="w-3.5 h-3.5" />
              Enregistrer & ouvrir
            </button>
          </div>
        </form>

        {/* Active tunnels */}
        <div className="flex flex-col gap-2">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Tunnels actifs ({active.length})
          </div>
          {active.length === 0 ? (
            <div className="py-4 text-[var(--text-muted)]">Aucun tunnel ouvert actuellement.</div>
          ) : (
            active.map((t) => (
              <div
                key={t.id}
                className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--status-success)',
                }}
              >
                <div className="min-w-0">
                  <div className="font-semibold flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[var(--status-success)] shrink-0" />
                    <span className="truncate">{t.name}</span>
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)] pl-4 mt-0.5">
                    127.0.0.1:{t.local_port} → {t.remote_host}:{t.remote_port} ·{' '}
                    {t.active_connections} conn.
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard
                        .writeText(`127.0.0.1:${t.local_port}`)
                        .then(() => onToast('Adresse locale copiée.'));
                    }}
                    title="Copier 127.0.0.1:port"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void api.sshStopTunnel(t.id).then(() => refresh());
                    }}
                    title="Fermer le tunnel"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Saved presets */}
        {presets.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              Favoris enregistrés ({presets.length})
            </div>
            {presets.map((p) => {
              const isRunning = active.some((a) => a.local_port === p.local_port);
              return (
                <div
                  key={p.id}
                  className="rounded-xl border px-3.5 py-2 flex items-center justify-between gap-3"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{p.name}</div>
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)]">
                      :{p.local_port} → {p.remote_host}:{p.remote_port}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!isRunning && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void startPreset(p)}
                        title="Ouvrir le tunnel"
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-success)] cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        void api
                          .sshDeleteTunnelPreset(p.id)
                          .then(() => onConfigChanged())
                          .catch((e) => onToast(String(e)));
                      }}
                      title="Supprimer ce favori"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ── 2. Quick Command Snippets (with explicit confirmation) ──────────

export function SshSnippetsView({
  hostId,
  config,
  onConfigChanged,
  onToast,
}: {
  hostId: string;
  config: NookiConfig;
  onConfigChanged: () => void;
  onToast: (msg: string) => void;
}) {
  const snippets = (config.ssh?.snippets ?? []).filter(
    (s) => !s.host_id || s.host_id === hostId
  );
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [globalScope, setGlobalScope] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<{ name: string; res: SshSnippetResult } | null>(
    null
  );

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !command.trim()) return;
    try {
      await api.sshSaveSnippet({
        id: '',
        host_id: globalScope ? null : hostId,
        name: name.trim(),
        command: command.trim(),
        description: null,
      });
      setName('');
      setCommand('');
      onConfigChanged();
      onToast('Snippet enregistré ✨');
    } catch (err) {
      onToast(String(err));
    }
  };

  const handleRun = async (s: SshSnippet) => {
    const ok = await confirmDialog(`Exécuter sur le serveur :\n\n${s.command}`, {
      title: `Snippet — ${s.name}`,
      kind: 'warning',
    });
    if (!ok) return;
    setRunningId(s.id);
    try {
      const res = await api.sshRunSnippet(hostId, s.command);
      setLastResult({ name: s.name, res });
    } catch (e) {
      onToast(String(e));
    } finally {
      setRunningId(null);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto scroller p-5 text-xs">
      <div className="max-w-3xl mx-auto flex flex-col gap-5">
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="rounded-2xl border p-4 flex flex-col gap-2.5"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="font-semibold text-sm flex items-center gap-2">
            <Terminal className="w-4 h-4 text-[var(--accent)]" />
            Ajouter un snippet / commande rapide
          </div>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Nom (ex: Tester & recharger Nginx)"
            className="px-3 py-1.5 rounded-xl border bg-[var(--bg-elevated)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="nginx -t && systemctl reload nginx"
            className="px-3 py-1.5 rounded-xl border font-mono bg-[var(--bg-elevated)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={globalScope}
                onChange={(e) => setGlobalScope(e.target.checked)}
              />
              Disponible sur tous mes serveurs
            </label>
            <button
              type="submit"
              disabled={!name.trim() || !command.trim()}
              className="px-3.5 py-1.5 rounded-xl font-semibold text-white cursor-pointer disabled:opacity-40"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              Ajouter
            </button>
          </div>
        </form>

        <div className="flex flex-col gap-2">
          {snippets.length === 0 ? (
            <div className="py-4 text-[var(--text-muted)]">
              Aucun snippet enregistré pour ce serveur.
            </div>
          ) : (
            snippets.map((s) => (
              <div
                key={s.id}
                className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="min-w-0">
                  <div className="font-semibold flex items-center gap-2">
                    <span className="truncate">{s.name}</span>
                    {!s.host_id && (
                      <span className="text-[9.5px] px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-muted)]">
                        Global
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-muted)] truncate mt-0.5">
                    {s.command}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    disabled={runningId === s.id}
                    onClick={() => void handleRun(s)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--accent-soft)] text-[var(--accent)] font-medium hover:bg-[var(--accent-strong)] hover:text-white cursor-pointer"
                  >
                    {runningId === s.id ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    Lancer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void api
                        .sshDeleteSnippet(s.id)
                        .then(() => onConfigChanged())
                        .catch((e) => onToast(String(e)));
                    }}
                    title="Supprimer ce snippet"
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {lastResult && (
          <div
            className="rounded-2xl border overflow-hidden"
            style={{ backgroundColor: 'var(--bg-zen)', borderColor: 'var(--border-subtle)' }}
          >
            <div
              className="px-3.5 py-2 border-b flex items-center justify-between text-[11px]"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <span className="font-semibold">
                {lastResult.name} ·{' '}
                <span
                  style={{
                    color:
                      lastResult.res.exit_code === 0
                        ? 'var(--status-success)'
                        : 'var(--status-danger)',
                  }}
                >
                  code {lastResult.res.exit_code}
                </span>{' '}
                · {lastResult.res.duration_ms} ms
              </span>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard
                    .writeText(lastResult.res.output)
                    .then(() => onToast('Sortie copiée.'));
                }}
                className="p-1 rounded hover:bg-[var(--bg-surface)] text-[var(--text-muted)] cursor-pointer"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
            </div>
            <pre className="p-3.5 font-mono text-[11px] max-h-64 overflow-auto scroller whitespace-pre-wrap break-all">
              {lastResult.res.output || '(aucune sortie)'}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
}

// ── 3. Lightweight Disk Usage Analyzer (du) ──────────────────────────

export function SshDiskUsageView({
  hostId,
  initialPath = '/',
  onToast,
}: {
  hostId: string;
  initialPath?: string;
  onToast: (msg: string) => void;
}) {
  const [basePath, setBasePath] = useState(initialPath);
  const [report, setReport] = useState<DiskUsageReport | null>(null);
  const [loading, setLoading] = useState(false);

  const analyze = useCallback(
    async (target: string) => {
      setLoading(true);
      try {
        const res = await api.sshAnalyzeDiskUsage(hostId, target);
        setBasePath(res.base_path);
        setReport(res);
      } catch (e) {
        onToast(String(e));
      } finally {
        setLoading(false);
      }
    },
    [hostId, onToast]
  );

  useEffect(() => {
    void analyze(initialPath || '/');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostId]);

  return (
    <div className="flex-1 flex flex-col min-h-0 p-5 gap-4 text-xs overflow-y-auto scroller">
      <div className="max-w-3xl w-full mx-auto flex flex-col gap-4">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void analyze(basePath);
          }}
        >
          <button
            type="button"
            disabled={basePath === '/'}
            onClick={() => void analyze(dirnamePosix(basePath))}
            className="p-2 rounded-xl border bg-[var(--bg-surface)] disabled:opacity-35 cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
            title="Dossier parent"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <input
            type="text"
            value={basePath}
            onChange={(e) => setBasePath(e.target.value)}
            className="flex-1 px-3 py-1.5 rounded-xl border font-mono bg-[var(--bg-surface)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-1.5 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <HardDrive className="w-3.5 h-3.5" />
            )}
            Analyser
          </button>
        </form>

        {report && (
          <div
            className="rounded-2xl border p-4 flex flex-col gap-3"
            style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-mono font-semibold">{report.base_path}</span>
              <span className="font-mono text-[var(--text-secondary)]">
                Total : {formatBytes(report.total_bytes)}
              </span>
            </div>
            {report.entries.length === 0 ? (
              <div className="py-6 text-center text-[var(--text-muted)]">
                Aucune entrée mesurable dans ce dossier.
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {report.entries.map((e) => (
                  <button
                    key={e.path}
                    type="button"
                    onClick={() => void analyze(e.path)}
                    className="text-left flex flex-col gap-1 p-2 rounded-xl hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
                  >
                    <div className="flex justify-between gap-2 text-[11px]">
                      <span className="font-mono font-medium truncate">{e.name}</span>
                      <span className="font-mono text-[var(--text-secondary)] shrink-0">
                        {formatBytes(e.size_bytes)} ({e.percent.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full overflow-hidden bg-[var(--bg-elevated)]">
                      <div
                        className="h-full"
                        style={{
                          width: `${Math.max(1.5, e.percent)}%`,
                          backgroundColor:
                            e.percent >= 50
                              ? 'var(--status-warning)'
                              : 'var(--accent-strong)',
                        }}
                      />
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── 4. Read-only Network & Security Audit ────────────────────────────

export function SshSecurityAuditView({
  hostId,
  onToast,
}: {
  hostId: string;
  onToast: (msg: string) => void;
}) {
  const [audit, setAudit] = useState<RemoteSecurityAudit | null>(null);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.sshFetchSecurityAudit(hostId);
      setAudit(res);
    } catch (e) {
      onToast(String(e));
    } finally {
      setLoading(false);
    }
  }, [hostId, onToast]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="flex-1 overflow-y-auto scroller p-5 text-xs">
      <div className="max-w-4xl mx-auto flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div className="font-semibold text-sm flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[var(--accent)]" />
            Audit réseau & sécurité (lecture seule)
          </div>
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border bg-[var(--bg-surface)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualiser
          </button>
        </div>

        {!audit ? (
          <div className="py-12 flex items-center justify-center gap-2 text-[var(--text-muted)]">
            <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
            Analyse du serveur…
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div
                className="rounded-2xl border p-4"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-[var(--text-muted)]">Ports en écoute</div>
                <div className="text-xl font-bold font-mono mt-1">
                  {audit.listening_ports.length}
                </div>
              </div>
              <div
                className="rounded-2xl border p-4"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-[var(--text-muted)]">Échecs SSH récents</div>
                <div
                  className="text-xl font-bold font-mono mt-1"
                  style={{
                    color:
                      audit.recent_ssh_failures.length > 0
                        ? 'var(--status-warning)'
                        : 'var(--status-success)',
                  }}
                >
                  {audit.recent_ssh_failures.length}
                </div>
              </div>
              <div
                className="rounded-2xl border p-4"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="text-[var(--text-muted)]">
                  Mises à jour ({audit.package_manager ?? 'n/a'})
                </div>
                <div className="text-xl font-bold font-mono mt-1">
                  {audit.pending_updates_count ?? '—'}
                </div>
              </div>
            </div>

            <div
              className="rounded-2xl border p-4 flex flex-col gap-2"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="font-semibold">Ports ouverts (ss / netstat)</div>
              {audit.listening_ports.length === 0 ? (
                <div className="text-[var(--text-muted)]">Aucun port détecté.</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] font-mono">
                    <thead>
                      <tr className="text-left text-[var(--text-muted)] border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                        <th className="py-1.5 pr-3">Proto</th>
                        <th className="py-1.5 pr-3">Adresse locale</th>
                        <th className="py-1.5">Processus</th>
                      </tr>
                    </thead>
                    <tbody>
                      {audit.listening_ports.map((p, i) => (
                        <tr key={`${p.proto}:${p.local_addr}:${i}`} className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                          <td className="py-1.5 pr-3 text-[var(--accent)]">{p.proto}</td>
                          <td className="py-1.5 pr-3">{p.local_addr}</td>
                          <td className="py-1.5 text-[var(--text-secondary)] truncate max-w-xs">{p.process || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div
              className="rounded-2xl border p-4 flex flex-col gap-2"
              style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="font-semibold">Tentatives SSH échouées récentes</div>
              {audit.recent_ssh_failures.length === 0 ? (
                <div className="text-[var(--status-success)]">
                  Aucune tentative échouée récente détectée.
                </div>
              ) : (
                <pre className="p-3 rounded-xl font-mono text-[10.5px] overflow-x-auto bg-[var(--bg-zen)] whitespace-pre-wrap break-all">
                  {audit.recent_ssh_failures.join('\n')}
                </pre>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
