import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import {
  Activity,
  Box,
  Cog,
  Copy,
  Eraser,
  GitBranch,
  HardDrive,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
  ScrollText,
  ShieldAlert,
  Square,
  Terminal,
  Waypoints,
} from 'lucide-react';
import {
  SshDiskUsageView,
  SshSecurityAuditView,
  SshSnippetsView,
  SshTunnelsView,
} from '@/components/ssh/SshDevOpsViews';
import { SshGitView } from '@/components/ssh/SshGitView';
import { formatBytes } from '@/components/ssh/sshFormat';
import { api } from '@/lib/tauri';
import type {
  DockerContainerInfo,
  NookiConfig,
  RemoteSystemMetrics,
  SshLogChunkEvent,
  SshLogClosedEvent,
  SshLogSourceKind,
  SystemdUnitInfo,
} from '@/types';

export type AdminSubTab =
  | 'metrics'
  | 'git'
  | 'systemd'
  | 'docker'
  | 'logs'
  | 'tunnels'
  | 'snippets'
  | 'disk'
  | 'audit';

export interface LogStreamTarget {
  sourceKind: SshLogSourceKind;
  target: string;
  label?: string;
}

interface SshAdminPanelProps {
  hostId: string;
  config?: NookiConfig;
  currentPath?: string;
  initialSubTab?: AdminSubTab;
  initialLogTarget?: LogStreamTarget | null;
  onConsumeInitialLogTarget?: () => void;
  onNavigateFinder?: (path: string) => void;
  onConfigChanged?: () => void;
  onToast: (msg: string) => void;
}

const MAX_LOG_CHARS = 180_000;

function formatUptime(secs: number | null): string {
  if (!secs || secs <= 0) return '—';
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  if (days > 0) return `${days}j ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins} min`;
}

export function SshAdminPanel({
  hostId,
  config,
  currentPath = '/',
  initialSubTab = 'metrics',
  initialLogTarget = null,
  onConsumeInitialLogTarget,
  onNavigateFinder,
  onConfigChanged,
  onToast,
}: SshAdminPanelProps) {
  const [tab, setTab] = useState<AdminSubTab>(initialSubTab);

  useEffect(() => {
    setTab(initialSubTab);
  }, [initialSubTab]);

  // Metrics
  const [metrics, setMetrics] = useState<RemoteSystemMetrics | null>(null);
  const [metricsLoading, setMetricsLoading] = useState(false);
  const [metricsError, setMetricsError] = useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(false);

  // Systemd
  const [units, setUnits] = useState<SystemdUnitInfo[]>([]);
  const [unitsLoading, setUnitsLoading] = useState(false);
  const [unitsError, setUnitsError] = useState<string | null>(null);
  const [unitFilter, setUnitFilter] = useState('');
  const [unitStateFilter, setUnitStateFilter] = useState<'all' | 'active' | 'failed'>('all');
  const [busyUnit, setBusyUnit] = useState<string | null>(null);

  // Docker
  const [containers, setContainers] = useState<DockerContainerInfo[]>([]);
  const [dockerLoading, setDockerLoading] = useState(false);
  const [dockerError, setDockerError] = useState<string | null>(null);
  const [dockerFilter, setDockerFilter] = useState('');
  const [busyContainer, setBusyContainer] = useState<string | null>(null);

  // Live Logs
  const [logSourceKind, setLogSourceKind] = useState<SshLogSourceKind>('file');
  const [logTarget, setLogTarget] = useState('/var/log/syslog');
  const [streamId, setStreamId] = useState<string | null>(null);
  const [logText, setLogText] = useState('');
  const [logPaused, setLogPaused] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logStarting, setLogStarting] = useState(false);
  const logContainerRef = useRef<HTMLPreElement>(null);
  const streamIdRef = useRef<string | null>(null);
  const pausedRef = useRef(false);
  streamIdRef.current = streamId;
  pausedRef.current = logPaused;

  const loadMetrics = useCallback(async () => {
    setMetricsLoading(true);
    setMetricsError(null);
    try {
      const m = await api.sshFetchMetrics(hostId);
      setMetrics(m);
    } catch (e) {
      setMetricsError(String(e));
    } finally {
      setMetricsLoading(false);
    }
  }, [hostId]);

  const loadUnits = useCallback(async () => {
    setUnitsLoading(true);
    setUnitsError(null);
    try {
      const list = await api.sshListSystemdUnits(hostId);
      setUnits(list);
    } catch (e) {
      setUnitsError(String(e));
    } finally {
      setUnitsLoading(false);
    }
  }, [hostId]);

  const loadDocker = useCallback(async () => {
    setDockerLoading(true);
    setDockerError(null);
    try {
      const list = await api.sshListDockerContainers(hostId);
      setContainers(list);
    } catch (e) {
      setDockerError(String(e));
    } finally {
      setDockerLoading(false);
    }
  }, [hostId]);

  const stopLogs = useCallback(async () => {
    const current = streamIdRef.current;
    if (!current) return;
    setStreamId(null);
    try {
      await api.sshStopLogStream(current);
    } catch {
      // ignore already closed
    }
  }, []);

  const startLogs = useCallback(
    async (kind: SshLogSourceKind, target: string) => {
      const cleanTarget = target.trim();
      if (!cleanTarget) return;
      await stopLogs();
      setLogSourceKind(kind);
      setLogTarget(cleanTarget);
      setLogText('');
      setLogPaused(false);
      setLogStarting(true);
      try {
        const sid = await api.sshStartLogStream(hostId, kind, cleanTarget, 120);
        setStreamId(sid);
      } catch (e) {
        onToast(String(e));
      } finally {
        setLogStarting(false);
      }
    },
    [hostId, onToast, stopLogs]
  );

  // Sync sub-tab data on mount / switch
  useEffect(() => {
    if (tab === 'metrics') void loadMetrics();
    else if (tab === 'systemd') void loadUnits();
    else if (tab === 'docker') void loadDocker();
  }, [tab, loadMetrics, loadUnits, loadDocker]);

  // Auto-refresh metrics every 5s when enabled
  useEffect(() => {
    if (!autoRefresh || tab !== 'metrics') return;
    const timer = window.setInterval(() => {
      void loadMetrics();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, tab, loadMetrics]);

  // Trigger external log target (e.g. from Finder context menu "tail -f")
  useEffect(() => {
    if (!initialLogTarget) return;
    setTab('logs');
    void startLogs(initialLogTarget.sourceKind, initialLogTarget.target);
    onConsumeInitialLogTarget?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialLogTarget]);

  // Live log stream listeners (StrictMode-safe)
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    const register = (p: Promise<() => void>) => {
      void p.then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      });
    };

    register(
      listen<SshLogChunkEvent>('nooki:ssh-log-chunk', (ev) => {
        if (ev.payload.stream_id !== streamIdRef.current || pausedRef.current) return;
        setLogText((prev) => {
          const next = prev + ev.payload.data;
          return next.length > MAX_LOG_CHARS ? next.slice(next.length - MAX_LOG_CHARS) : next;
        });
      })
    );

    register(
      listen<SshLogClosedEvent>('nooki:ssh-log-closed', (ev) => {
        if (ev.payload.stream_id === streamIdRef.current) {
          setStreamId(null);
        }
      })
    );

    return () => {
      cancelled = true;
      for (const fn of unlisteners) fn();
      const sid = streamIdRef.current;
      if (sid) void api.sshStopLogStream(sid).catch(() => {});
    };
  }, [hostId]);

  useEffect(() => {
    if (autoScroll && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logText, autoScroll]);

  const filteredUnits = useMemo(() => {
    const q = unitFilter.trim().toLowerCase();
    return units.filter((u) => {
      if (unitStateFilter === 'active' && u.active_state !== 'active') return false;
      if (unitStateFilter === 'failed' && u.active_state !== 'failed') return false;
      if (!q) return true;
      return (
        u.unit.toLowerCase().includes(q) ||
        u.description.toLowerCase().includes(q)
      );
    });
  }, [units, unitFilter, unitStateFilter]);

  const filteredContainers = useMemo(() => {
    const q = dockerFilter.trim().toLowerCase();
    return containers.filter((c) => {
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.image.toLowerCase().includes(q) ||
        c.id.toLowerCase().includes(q)
      );
    });
  }, [containers, dockerFilter]);

  const handleSystemdAction = async (
    unit: string,
    action: 'start' | 'stop' | 'restart'
  ) => {
    if (action === 'stop' || action === 'restart') {
      const ok = await confirmDialog(
        `Exécuter « systemctl ${action} ${unit} » sur le serveur ?`,
        { title: 'Service systemd', kind: 'warning' }
      );
      if (!ok) return;
    }
    setBusyUnit(unit);
    try {
      await api.sshControlSystemdUnit(hostId, unit, action);
      onToast(`${unit} : ${action} OK`);
      await loadUnits();
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusyUnit(null);
    }
  };

  const handleDockerAction = async (
    c: DockerContainerInfo,
    action: 'start' | 'stop' | 'restart'
  ) => {
    if (action === 'stop' || action === 'restart') {
      const ok = await confirmDialog(
        `Exécuter « docker ${action} ${c.name} » sur le serveur ?`,
        { title: 'Conteneur Docker', kind: 'warning' }
      );
      if (!ok) return;
    }
    setBusyContainer(c.id);
    try {
      await api.sshControlDockerContainer(hostId, c.id, action);
      onToast(`${c.name} : ${action} OK`);
      await loadDocker();
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusyContainer(null);
    }
  };

  const memPct =
    metrics && metrics.mem_total_bytes > 0
      ? Math.min(100, Math.round((metrics.mem_used_bytes / metrics.mem_total_bytes) * 100))
      : 0;
  const swapPct =
    metrics && metrics.swap_total_bytes > 0
      ? Math.min(100, Math.round((metrics.swap_used_bytes / metrics.swap_total_bytes) * 100))
      : 0;

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--bg-canvas)]">
      {/* Sub-navigation bar */}
      <div
        className="h-11 px-4 border-b flex items-center justify-between gap-3 shrink-0 text-xs overflow-hidden"
        style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
      >
        <div
          className="inline-flex p-0.5 rounded-xl border overflow-x-auto max-w-full scroller"
          style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              ['metrics', 'Monitoring', Activity],
              ['git', 'Git', GitBranch],
              ['systemd', 'systemd', Cog],
              ['docker', 'Docker', Box],
              ['logs', 'Logs live', ScrollText],
              ['tunnels', 'Tunnels', Waypoints],
              ['snippets', 'Snippets', Terminal],
              ['disk', 'Disque', HardDrive],
              ['audit', 'Audit', ShieldAlert],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                tab === id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
              {id === 'logs' && streamId && (
                <span className="w-1.5 h-1.5 rounded-full bg-[var(--status-success)]" />
              )}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {tab === 'metrics' && (
            <>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                />
                Auto (5s)
              </label>
              <button
                type="button"
                onClick={() => void loadMetrics()}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                title="Actualiser les métriques"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${metricsLoading ? 'animate-spin' : ''}`} />
              </button>
            </>
          )}
          {tab === 'systemd' && (
            <button
              type="button"
              onClick={() => void loadUnits()}
              className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
              title="Actualiser systemd"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${unitsLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
          {tab === 'docker' && (
            <button
              type="button"
              onClick={() => void loadDocker()}
              className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
              title="Actualiser Docker"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dockerLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {/* Tab Content */}
      {tab === 'metrics' && (
        <div className="flex-1 overflow-y-auto scroller p-6 text-xs">
          {metricsError ? (
            <div className="p-4 rounded-xl border text-[var(--status-danger)]" style={{ borderColor: 'var(--status-danger)' }}>
              {metricsError}
            </div>
          ) : !metrics ? (
            <div className="h-full flex items-center justify-center gap-2 text-[var(--text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              Collecte des métriques serveur…
            </div>
          ) : (
            <div className="max-w-4xl mx-auto flex flex-col gap-5">
              {/* System summary header */}
              <div
                className="rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div>
                  <div className="text-base font-bold">{metrics.hostname || 'Serveur distant'}</div>
                  <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5">
                    {metrics.kernel} · Uptime : {formatUptime(metrics.uptime_secs)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 text-[10.5px]">
                  {[
                    ['systemd', metrics.has_systemctl],
                    ['Docker', metrics.has_docker],
                    ['ripgrep', metrics.has_rg],
                  ].map(([label, present]) => (
                    <span
                      key={String(label)}
                      className="px-2 py-0.5 rounded-full font-medium"
                      style={{
                        backgroundColor: present
                          ? 'rgba(16, 185, 129, 0.14)'
                          : 'var(--bg-elevated)',
                        color: present ? 'var(--status-success)' : 'var(--text-muted)',
                      }}
                    >
                      {label}
                    </span>
                  ))}
                </div>
              </div>

              {/* CPU / RAM / Swap cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
                <div
                  className="rounded-2xl border p-4 flex flex-col gap-2"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="text-[var(--text-muted)] font-medium">CPU & Load Average</div>
                  <div className="text-xl font-bold font-mono">
                    {metrics.load_1 !== null ? metrics.load_1.toFixed(2) : '—'}
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    {metrics.cpu_cores} cœur(s) · 5m:{metrics.load_5?.toFixed(2) ?? '—'} · 15m:
                    {metrics.load_15?.toFixed(2) ?? '—'}
                  </div>
                </div>

                <div
                  className="rounded-2xl border p-4 flex flex-col gap-2"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)] font-medium">Mémoire RAM</span>
                    <span className="font-mono font-semibold">{memPct}%</span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden bg-[var(--bg-elevated)]">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${memPct}%`,
                        backgroundColor:
                          memPct >= 88
                            ? 'var(--status-danger)'
                            : memPct >= 70
                              ? 'var(--status-warning)'
                              : 'var(--accent-strong)',
                      }}
                    />
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    {formatBytes(metrics.mem_used_bytes)} / {formatBytes(metrics.mem_total_bytes)}
                  </div>
                </div>

                <div
                  className="rounded-2xl border p-4 flex flex-col gap-2"
                  style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="flex justify-between">
                    <span className="text-[var(--text-muted)] font-medium">Swap</span>
                    <span className="font-mono font-semibold">
                      {metrics.swap_total_bytes > 0 ? `${swapPct}%` : 'Désactivé'}
                    </span>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden bg-[var(--bg-elevated)]">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${swapPct}%`,
                        backgroundColor: 'var(--status-info)',
                      }}
                    />
                  </div>
                  <div className="text-[11px] font-mono text-[var(--text-secondary)]">
                    {metrics.swap_total_bytes > 0
                      ? `${formatBytes(metrics.swap_used_bytes)} / ${formatBytes(metrics.swap_total_bytes)}`
                      : '—'}
                  </div>
                </div>
              </div>

              {/* Disks */}
              <div
                className="rounded-2xl border p-4 flex flex-col gap-3"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <div className="font-semibold text-sm flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[var(--accent)]" />
                  Disques & Points de montage
                </div>
                {metrics.disks.length === 0 ? (
                  <div className="text-[var(--text-muted)]">Aucun disque détecté.</div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {metrics.disks.map((d) => {
                      const pct =
                        d.total_bytes > 0
                          ? Math.min(100, Math.round((d.used_bytes / d.total_bytes) * 100))
                          : 0;
                      return (
                        <div key={`${d.filesystem}:${d.mount}`} className="flex flex-col gap-1">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono font-medium">
                              {d.mount}{' '}
                              <span className="text-[var(--text-muted)]">({d.filesystem})</span>
                            </span>
                            <span className="font-mono text-[var(--text-secondary)]">
                              {formatBytes(d.used_bytes)} / {formatBytes(d.total_bytes)} ({pct}%)
                            </span>
                          </div>
                          <div className="h-2 rounded-full overflow-hidden bg-[var(--bg-elevated)]">
                            <div
                              className="h-full transition-all"
                              style={{
                                width: `${pct}%`,
                                backgroundColor:
                                  pct >= 90
                                    ? 'var(--status-danger)'
                                    : pct >= 75
                                      ? 'var(--status-warning)'
                                      : 'var(--accent-strong)',
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {tab === 'systemd' && (
        <div className="flex-1 flex flex-col min-h-0 p-4 gap-3 text-xs">
          <div className="flex items-center gap-2 shrink-0">
            <input
              type="text"
              value={unitFilter}
              onChange={(e) => setUnitFilter(e.target.value)}
              placeholder="Filtrer un service (ex: nginx, postgresql)…"
              className="flex-1 px-3 py-1.5 rounded-xl border bg-[var(--bg-surface)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <select
              value={unitStateFilter}
              onChange={(e) =>
                setUnitStateFilter(e.target.value as 'all' | 'active' | 'failed')
              }
              className="px-3 py-1.5 rounded-xl border bg-[var(--bg-surface)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="all">Tous ({units.length})</option>
              <option value="active">Actifs</option>
              <option value="failed">En erreur</option>
            </select>
          </div>

          {unitsError ? (
            <div className="p-4 rounded-xl border text-[var(--text-secondary)] bg-[var(--bg-surface)]" style={{ borderColor: 'var(--border-subtle)' }}>
              {unitsError}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto scroller flex flex-col gap-1.5">
              {filteredUnits.map((u) => {
                const isActive = u.active_state === 'active';
                const isFailed = u.active_state === 'failed';
                const busy = busyUnit === u.unit;
                return (
                  <div
                    key={u.unit}
                    className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: isFailed ? 'var(--status-danger)' : 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{
                            backgroundColor: isActive
                              ? 'var(--status-success)'
                              : isFailed
                                ? 'var(--status-danger)'
                                : 'var(--text-muted)',
                          }}
                        />
                        <span className="font-mono font-semibold truncate">{u.unit}</span>
                        <span className="text-[10px] font-mono text-[var(--text-muted)]">
                          {u.active_state}/{u.sub_state}
                        </span>
                      </div>
                      {u.description && (
                        <div className="text-[11px] text-[var(--text-secondary)] truncate pl-4 mt-0.5">
                          {u.description}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setTab('logs');
                          void startLogs('systemd', u.unit);
                        }}
                        title="Suivre journalctl -f"
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                      >
                        <ScrollText className="w-3.5 h-3.5" />
                      </button>
                      {!isActive ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSystemdAction(u.unit, 'start')}
                          title="Démarrer"
                          className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-success)] cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSystemdAction(u.unit, 'stop')}
                          title="Arrêter"
                          className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
                        >
                          <Square className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSystemdAction(u.unit, 'restart')}
                        title="Redémarrer"
                        className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--accent)] cursor-pointer"
                      >
                        <RotateCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {tab === 'docker' && (
        <div className="flex-1 flex flex-col min-h-0 p-4 gap-3 text-xs">
          <input
            type="text"
            value={dockerFilter}
            onChange={(e) => setDockerFilter(e.target.value)}
            placeholder="Filtrer un conteneur (nom, image, ID)…"
            className="px-3 py-1.5 rounded-xl border bg-[var(--bg-surface)] outline-none shrink-0"
            style={{ borderColor: 'var(--border-subtle)' }}
          />

          {dockerError ? (
            <div className="p-4 rounded-xl border text-[var(--text-secondary)] bg-[var(--bg-surface)]" style={{ borderColor: 'var(--border-subtle)' }}>
              {dockerError}
            </div>
          ) : (
            <div className="flex-1 overflow-y-auto scroller flex flex-col gap-2">
              {filteredContainers.length === 0 ? (
                <div className="py-10 text-center text-[var(--text-muted)]">
                  Aucun conteneur Docker trouvé.
                </div>
              ) : (
                filteredContainers.map((c) => {
                  const running = c.state === 'running';
                  const busy = busyContainer === c.id;
                  return (
                    <div
                      key={c.id}
                      className="rounded-xl border px-3.5 py-3 flex items-center justify-between gap-3"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{
                              backgroundColor: running
                                ? 'var(--status-success)'
                                : 'var(--text-muted)',
                            }}
                          />
                          <span className="font-semibold truncate">{c.name}</span>
                          <span className="text-[10.5px] font-mono text-[var(--accent)] truncate">
                            {c.image}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[var(--text-muted)] truncate pl-4 mt-0.5">
                          {c.status}
                          {c.ports ? ` · ${c.ports}` : ''}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setTab('logs');
                            void startLogs('docker', c.name || c.id);
                          }}
                          title="Suivre docker logs -f"
                          className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                        >
                          <ScrollText className="w-3.5 h-3.5" />
                        </button>
                        {!running ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDockerAction(c, 'start')}
                            title="Démarrer"
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-success)] cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDockerAction(c, 'stop')}
                            title="Arrêter"
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] cursor-pointer"
                          >
                            <Square className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDockerAction(c, 'restart')}
                          title="Redémarrer"
                          className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--accent)] cursor-pointer"
                        >
                          <RotateCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {tab === 'logs' && (
        <div className="flex-1 flex flex-col min-h-0 p-4 gap-3 text-xs">
          <form
            className="flex flex-wrap items-center gap-2 shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              void startLogs(logSourceKind, logTarget);
            }}
          >
            <select
              value={logSourceKind}
              onChange={(e) => setLogSourceKind(e.target.value as SshLogSourceKind)}
              className="px-2.5 py-1.5 rounded-xl border bg-[var(--bg-surface)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <option value="file">Fichier (tail -f)</option>
              <option value="systemd">systemd (journalctl)</option>
              <option value="docker">Docker (logs -f)</option>
            </select>
            <input
              type="text"
              value={logTarget}
              onChange={(e) => setLogTarget(e.target.value)}
              placeholder={
                logSourceKind === 'file'
                  ? '/var/log/nginx/error.log'
                  : logSourceKind === 'systemd'
                    ? 'nginx.service'
                    : 'nom-conteneur'
              }
              className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl border font-mono bg-[var(--bg-surface)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            {streamId ? (
              <button
                type="button"
                onClick={() => void stopLogs()}
                className="px-3.5 py-1.5 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                style={{ backgroundColor: 'var(--status-danger)' }}
              >
                <Square className="w-3 h-3" />
                Stop
              </button>
            ) : (
              <button
                type="submit"
                disabled={logStarting || !logTarget.trim()}
                className="px-3.5 py-1.5 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {logStarting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3 h-3" />
                )}
                Suivre
              </button>
            )}

            <button
              type="button"
              onClick={() => setLogPaused((p) => !p)}
              title={logPaused ? 'Reprendre l’affichage' : 'Mettre en pause'}
              className={`p-1.5 rounded-lg border cursor-pointer ${
                logPaused ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
              }`}
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {logPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
            </button>
            <button
              type="button"
              onClick={() => setLogText('')}
              title="Effacer les logs affichés"
              className="p-1.5 rounded-lg border bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(logText).then(() => onToast('Logs copiés.'));
              }}
              title="Copier"
              className="p-1.5 rounded-lg border bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Copy className="w-3.5 h-3.5" />
            </button>
            <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={autoScroll}
                onChange={(e) => setAutoScroll(e.target.checked)}
              />
              Auto-scroll
            </label>
          </form>

          <pre
            ref={logContainerRef}
            className="flex-1 min-h-0 overflow-auto scroller rounded-2xl border p-3.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all select-text"
            style={{
              backgroundColor: 'var(--bg-zen)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {logText ||
              (streamId
                ? 'En attente de nouvelles lignes…'
                : 'Choisis une source (fichier, service systemd ou conteneur Docker) puis clique sur « Suivre ». ')}
          </pre>
        </div>
      )}

      {tab === 'git' && (
        <SshGitView
          hostId={hostId}
          initialPath={currentPath}
          onNavigateFinder={onNavigateFinder}
          onToast={onToast}
        />
      )}

      {tab === 'tunnels' && config && (
        <SshTunnelsView
          hostId={hostId}
          config={config}
          onConfigChanged={() => onConfigChanged?.()}
          onToast={onToast}
        />
      )}

      {tab === 'snippets' && config && (
        <SshSnippetsView
          hostId={hostId}
          config={config}
          onConfigChanged={() => onConfigChanged?.()}
          onToast={onToast}
        />
      )}

      {tab === 'disk' && (
        <SshDiskUsageView
          hostId={hostId}
          initialPath={currentPath}
          onToast={onToast}
        />
      )}

      {tab === 'audit' && (
        <SshSecurityAuditView hostId={hostId} onToast={onToast} />
      )}
    </div>
  );
}
