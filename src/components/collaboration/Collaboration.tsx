import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Activity,
  Check,
  Copy,
  HardDriveDownload,
  Kanban,
  Server,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Teams, type Connection } from './Teams';
import { local, type Replica, type Scope } from './Replica';
import { forgetScopes } from './sync';
import { BoardLink } from './BoardLink';
import { Modal } from '@/components/ui/Modal';
import { primary, action } from '@/components/forge/ConnectAccount';

export interface HostStatusInfo {
  running: boolean;
  origin: string | null;
  activeSubscribers: number;
  readOnly: boolean;
  dataDir: string;
}

type WorkspaceSection = 'team' | 'server' | 'migration';

export function CollaborationWorkspace({
  projectId,
  bridgeMode = true,
  onOpenTickets,
  onToast,
}: {
  projectId: string;
  bridgeMode?: boolean;
  onOpenTickets?: () => void;
  onToast?: (msg: string) => void;
}) {
  const [section, setSection] = useState<WorkspaceSection>('team');
  const [address, setAddress] = useState<string | null>(null);
  const [hostInfo, setHostInfo] = useState<HostStatusInfo | null>(null);
  const [port, setPort] = useState(7490);
  const [origin, setOrigin] = useState('');
  const [message, setMessage] = useState('');
  const [lastBackupPath, setLastBackupPath] = useState<string | null>(null);
  const [targetDomainDraft, setTargetDomainDraft] = useState('equipe.monstudio.fr');
  const [cutoverConfirm, setCutoverConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const refreshHostInfo = useCallback(async () => {
    try {
      const info = await invoke<HostStatusInfo>('collaboration_host_info');
      setHostInfo(info);
      setAddress(info.origin);
    } catch {
      // Fallback to legacy status string if needed
      try {
        const res = await invoke<string | null>('collaboration_host', {
          action: 'status',
          port,
          origin: origin.trim() || null,
        });
        setAddress(res);
      } catch {
        // ignore
      }
    }
  }, [port, origin]);

  const host = useCallback(
    async (hostAction: string) => {
      setBusy(true);
      setMessage('');
      try {
        const result = await invoke<string | null>('collaboration_host', {
          action: hostAction,
          port,
          origin: origin.trim() || null,
        });
        if (hostAction === 'backup') {
          setLastBackupPath(result);
          const msg = `Sauvegarde vérifiée créée : ${result}`;
          setMessage(msg);
          onToast?.('Sauvegarde du serveur collaboratif créée ✨');
        } else if (hostAction === 'freeze' || hostAction === 'thaw') {
          setMessage(
            hostAction === 'freeze'
              ? 'Serveur local passé en lecture seule (prêt pour migration VPS/Docker).'
              : 'Écritures réactivées sur le serveur local.'
          );
        } else {
          setAddress(result);
        }
        await refreshHostInfo();
      } catch (e) {
        setMessage(String(e));
      } finally {
        setBusy(false);
      }
    },
    [port, origin, onToast, refreshHostInfo]
  );

  useEffect(() => {
    void refreshHostInfo();
  }, [refreshHostInfo]);

  const exportDiagnostic = useCallback(async () => {
    setBusy(true);
    try {
      const scopes: Array<{
        originHost: string;
        userIdPrefix: string;
        projectIdPrefix: string;
        hasCursor: boolean;
        confirmedCount: number;
        pendingCount: number;
        conflictCount: number;
        rejectedCount: number;
      }> = [];

      const prefix = 'nooki.sync.';
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        try {
          const parsed = JSON.parse(key.slice(prefix.length)) as unknown;
          if (
            !Array.isArray(parsed) ||
            parsed.length !== 3 ||
            !parsed.every((v) => typeof v === 'string')
          ) {
            continue;
          }
          const scope = parsed as Scope;
          let originHost = scope[0];
          try {
            const u = new URL(scope[0]);
            originHost = `${u.protocol}//${u.host}`;
          } catch {
            // keep fallback string
          }
          let replica: Replica | null = null;
          try {
            replica = await local(scope, { type: 'read' });
          } catch {
            // Offline or non-Tauri test context
          }
          const pendingList = replica?.pending ?? [];
          scopes.push({
            originHost,
            userIdPrefix: scope[1].slice(0, 8),
            projectIdPrefix: scope[2].slice(0, 8),
            hasCursor: Boolean(replica?.cursor),
            confirmedCount: Object.keys(replica?.confirmed ?? {}).length,
            pendingCount: pendingList.length,
            conflictCount: pendingList.filter((p) => p.blocked?.status === 'conflict').length,
            rejectedCount: pendingList.filter((p) => p.blocked?.status === 'rejected').length,
          });
        } catch {
          // ignore malformed entry
        }
      }

      const payload = {
        schema: 'nooki-sync-diagnostic',
        protocol: 1,
        generatedAt: new Date().toISOString(),
        redacted: true,
        host: {
          running: Boolean(hostInfo?.running ?? address),
          origin: hostInfo?.origin ?? address ?? null,
          activeSubscribers: hostInfo?.activeSubscribers ?? 0,
          readOnly: Boolean(hostInfo?.readOnly),
        },
        scopes,
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const href = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = href;
      link.download = 'nooki-sync-diagnostic.json';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 15000);
      setMessage(
        `Diagnostic local exporté (${scopes.length} espace(s) analysé(s), aucun jeton ni chemin personnel inclus).`
      );
      onToast?.('Diagnostic local exporté sans secrets ✨');
    } finally {
      setBusy(false);
    }
  }, [address, hostInfo, onToast]);

  return (
    <div
      className="flex-1 flex flex-col min-w-0 h-full overflow-hidden bg-[var(--bg-canvas)]"
      data-project={projectId}
    >
      {/* Top Workspace Header & Accessible Tablist */}
      <div
        className="px-5 pt-3 border-b flex flex-col gap-2.5 shrink-0"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className="w-7 h-7 rounded-xl flex items-center justify-center shrink-0"
              style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
            >
              <Users className="w-4 h-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold tracking-tight text-[var(--text-primary)] truncate">
                {bridgeMode
                  ? 'Équipe, Portail Client & Synchronisation'
                  : 'Nooki Collaboration'}
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] truncate">
                {address
                  ? `Serveur local actif sur ${address}${
                      hostInfo?.activeSubscribers
                        ? ` · ${hostInfo.activeSubscribers} flux temps réel`
                        : ''
                    }${hostInfo?.readOnly ? ' · Lecture seule' : ''}`
                  : 'Auto-hébergé (poste local ou Docker/VPS) · Fonctionne hors ligne avec reprise automatique'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {onOpenTickets && (
              <button
                type="button"
                onClick={onOpenTickets}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Kanban className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Ouvrir le Kanban</span>
              </button>
            )}
          </div>
        </div>

        {/* Single-row non-wrapping tablist with underline indicator (Modern Web Guidance) */}
        <div
          role="tablist"
          aria-label="Sections Collaboration"
          className="flex items-center gap-1 overflow-x-auto scroller -mb-px"
        >
          {(
            [
              ['team', 'Espace Équipe & Portail'],
              ['server', 'Serveur local & Sauvegardes'],
              ['migration', 'Déploiement Docker / VPS'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              id={`collab-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={section === id}
              onClick={() => setSection(id)}
              className="nooki-tab px-3 py-2 text-xs font-medium whitespace-nowrap cursor-pointer text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Workspace Content */}
      <div className="flex-1 overflow-y-auto scroller p-5">
        <div className="max-w-4xl mx-auto space-y-4 text-sm">
          {message && (
            <div
              role="status"
              className="rounded-xl border px-3.5 py-2.5 text-xs break-all"
              style={{
                backgroundColor: 'var(--accent-soft)',
                borderColor: 'var(--border-strong)',
              }}
            >
              {message}
            </div>
          )}

          {section === 'team' && (
            <div
              role="tabpanel"
              aria-labelledby="collab-tab-team"
              className="space-y-4"
            >
              {!address && (
                <div
                  className="rounded-2xl border p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="space-y-0.5">
                    <p className="font-semibold text-[var(--text-primary)]">
                      Démarrer un serveur d&apos;équipe sur cet ordinateur ou rejoindre un serveur existant
                    </p>
                    <p className="text-[var(--text-secondary)]">
                      Aucun compte central requis : héberge directement depuis Nooki ou connecte l&apos;adresse HTTPS de ton équipe.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void host('start')}
                    className={primary}
                  >
                    Démarrer l&apos;hôte local (:{port})
                  </button>
                </div>
              )}

              <div
                className="rounded-2xl border p-4 space-y-4"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <Teams address={address} projectId={projectId} />
                <BoardLink localId={projectId} />
              </div>
            </div>
          )}

          {section === 'server' && (
            <div
              role="tabpanel"
              aria-labelledby="collab-tab-server"
              className="space-y-4"
            >
              <section
                className="rounded-2xl border p-4 space-y-3"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-2">
                  <Server className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <h3 className="font-semibold text-sm">
                    Héberger sur cet ordinateur · {address ?? 'Arrêté'}
                  </h3>
                </div>
                <p className="text-xs text-[var(--text-secondary)]">
                  Écoute par défaut sur <code>127.0.0.1</code>. Pour inviter d&apos;autres appareils,
                  indique l&apos;origine HTTPS de ton proxy inverse (ex. Caddy / Tailscale) ou déploie
                  le conteneur autonome sur un VPS.
                </p>

                <div className="flex items-center gap-3 flex-wrap text-xs">
                  {address ? (
                    <>
                      <button
                        type="button"
                        className={primary}
                        disabled={busy}
                        onClick={() => void host('backup')}
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <HardDriveDownload className="w-3.5 h-3.5" />
                          Créer une sauvegarde complète (.tar)
                        </span>
                      </button>
                      <button
                        type="button"
                        className={action}
                        disabled={busy}
                        onClick={() => void host(hostInfo?.readOnly ? 'thaw' : 'freeze')}
                      >
                        {hostInfo?.readOnly
                          ? 'Réouvrir les écritures'
                          : 'Geler en lecture seule (avant migration)'}
                      </button>
                      <button
                        type="button"
                        className={action}
                        disabled={busy}
                        onClick={() => void host('stop')}
                      >
                        Arrêter le serveur
                      </button>
                    </>
                  ) : (
                    <>
                      <label className="inline-flex items-center gap-1.5">
                        <span>Port</span>
                        <input
                          className="w-24 px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                          type="number"
                          min={1024}
                          max={65535}
                          value={port}
                          onChange={(e) => setPort(Number(e.target.value))}
                        />
                      </label>
                      <input
                        aria-label="Origine HTTPS du proxy"
                        className="flex-1 min-w-[220px] px-2.5 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]"
                        placeholder="Origine HTTPS publique (ex. https://equipe.monstudio.fr)"
                        value={origin}
                        onChange={(e) => setOrigin(e.target.value)}
                      />
                      <button
                        type="button"
                        className={primary}
                        disabled={busy || port < 1024 || port > 65535}
                        onClick={() => void host('start')}
                      >
                        Démarrer
                      </button>
                    </>
                  )}
                </div>

                {hostInfo?.dataDir && (
                  <p className="text-[11px] font-mono text-[var(--text-muted)]">
                    Stockage isolé de l&apos;instance : {hostInfo.dataDir}
                  </p>
                )}

                <div className="pt-2 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Besoin d&apos;aide pour diagnostiquer une file hors ligne ou un conflit ? Aucun
                    jeton, message ni chemin personnel n&apos;est exporté.
                  </span>
                  <button
                    type="button"
                    className={action}
                    disabled={busy}
                    onClick={() => void exportDiagnostic()}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                      Exporter un diagnostic local (sans secrets)
                    </span>
                  </button>
                </div>
              </section>
            </div>
          )}

          {section === 'migration' && (
            <div
              role="tabpanel"
              aria-labelledby="collab-tab-migration"
              className="space-y-4"
            >
              <section
                className="rounded-2xl border p-4 space-y-4 text-xs"
                style={{
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                }}
              >
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
                  <h3 className="font-semibold text-sm">
                    Assistant de migration Desktop → Docker / VPS (HTTPS automatique)
                  </h3>
                </div>
                <p className="text-[var(--text-secondary)]">
                  Déplace ton instance locale vers un VPS 24h/24 sans perdre un seul ticket,
                  commentaire ou pièce jointe. Aucun jeton de session n&apos;est transféré vers la
                  nouvelle origine.
                </p>

                {/* Step 1: Freeze */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                      {hostInfo?.readOnly && (
                        <Check className="w-3.5 h-3.5 text-[var(--status-success)]" />
                      )}
                      1. Geler ce serveur Desktop en lecture seule
                    </span>
                    {address && (
                      <button
                        type="button"
                        disabled={busy || Boolean(hostInfo?.readOnly)}
                        onClick={() => void host('freeze')}
                        className={hostInfo?.readOnly ? action : primary}
                      >
                        {hostInfo?.readOnly ? 'Gelé en lecture seule ✓' : 'Geler maintenant'}
                      </button>
                    )}
                  </div>
                  <p className="text-[var(--text-secondary)]">
                    Empêche les nouvelles écritures pendant l&apos;export tout en laissant les
                    postes hors ligne conserver leur file locale.
                  </p>
                </div>

                {/* Step 2: Verified .tar bundle backup */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5">
                      {lastBackupPath && (
                        <Check className="w-3.5 h-3.5 text-[var(--status-success)]" />
                      )}
                      2. Générer l&apos;archive complète (.tar + manifeste SHA-256)
                    </span>
                    {address && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void host('backup')}
                        className={primary}
                      >
                        Générer backup .tar
                      </button>
                    )}
                  </div>
                  {lastBackupPath && (
                    <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] px-2.5 py-1.5 font-mono text-[11px]">
                      <span className="truncate flex-1">{lastBackupPath}</span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(lastBackupPath);
                          onToast?.('Chemin de la sauvegarde copié');
                        }}
                        className="inline-flex items-center gap-1 text-[var(--accent)] shrink-0 cursor-pointer"
                      >
                        <Copy className="w-3 h-3" /> Copier
                      </button>
                    </div>
                  )}
                </div>

                {/* Step 3: Turnkey VPS Docker + Caddy HTTPS commands */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-semibold text-[var(--text-primary)]">
                      3. Lancer sur ton VPS avec HTTPS Caddy automatique
                    </span>
                    <label className="inline-flex items-center gap-1.5">
                      <span className="text-[var(--text-muted)]">Domaine :</span>
                      <input
                        type="text"
                        value={targetDomainDraft}
                        onChange={(e) => setTargetDomainDraft(e.target.value.trim())}
                        placeholder="equipe.monstudio.fr"
                        className="px-2 py-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-[11px]"
                      />
                    </label>
                  </div>
                  <pre className="p-2.5 rounded-xl bg-[var(--bg-surface)] border border-[var(--border-subtle)] font-mono text-[11px] overflow-x-auto">
{`export NOOKI_DOMAIN=${targetDomainDraft || 'equipe.monstudio.fr'}
# Optionnel : restaurer une sauvegarde Desktop existante
docker compose -f compose.prod.yaml run --rm -v ./backup.tar:/backup.tar:ro nooki restore /backup.tar
# Démarrer Nooki Server + certificat HTTPS automatique Let's Encrypt
docker compose -f compose.prod.yaml up -d
# Générer la session propriétaire initiale
docker compose -f compose.prod.yaml exec nooki /usr/local/bin/nooki-server owner`}
                  </pre>
                </div>

                {/* Step 4: Origin Cutover */}
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/50 p-3 space-y-2">
                  <span className="font-semibold text-[var(--text-primary)] block">
                    4. Basculer ce poste vers la nouvelle adresse HTTPS
                  </span>
                  {(() => {
                    const savedRaw = localStorage.getItem('nooki.team.' + projectId);
                    const savedConn = savedRaw ? (JSON.parse(savedRaw) as Connection | null) : null;
                    const newOrigin = `https://${(targetDomainDraft || 'equipe.monstudio.fr').replace(/^https?:\/\//, '')}`;
                    return (
                      <div className="space-y-2">
                        <p className="text-[var(--text-secondary)]">
                          Origine actuelle :{' '}
                          <code>{savedConn?.origin ?? address ?? 'Aucune session active'}</code> →
                          Nouvelle origine : <code>{newOrigin}</code>
                        </p>
                        {!cutoverConfirm ? (
                          <button
                            type="button"
                            onClick={() => setCutoverConfirm(true)}
                            className={action}
                          >
                            Préparer la bascule d&apos;origine sur ce poste…
                          </button>
                        ) : (
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              className={primary}
                              onClick={async () => {
                                if (savedConn) {
                                  try {
                                    await invoke('collaboration_request', {
                                      origin: savedConn.origin,
                                      device: savedConn.device,
                                      body: { action: 'forget' },
                                    });
                                  } catch {
                                    // ignore
                                  }
                                  forgetScopes(savedConn.device);
                                  localStorage.removeItem('nooki.team.' + projectId);
                                }
                                if (address) {
                                  await host('stop');
                                }
                                setCutoverConfirm(false);
                                setSection('team');
                                setMessage(
                                  `Ancienne session détachée sans transfert de secret. Connecte-toi maintenant à ${newOrigin}.`
                                );
                              }}
                            >
                              Confirmer l&apos;arrêt local et basculer vers {newOrigin}
                            </button>
                            <button
                              type="button"
                              className={action}
                              onClick={() => setCutoverConfirm(false)}
                            >
                              Annuler
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function Collaboration({
  projectId,
  onOpenWorkspace,
}: {
  projectId: string;
  onOpenWorkspace?: (split?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);

  if (onOpenWorkspace) {
    return (
      <button
        type="button"
        className="shrink-0 inline-flex items-center gap-1 text-[var(--accent)] hover:underline cursor-pointer"
        onClick={(e) => onOpenWorkspace(e.altKey)}
        title="Ouvrir la vue Équipe & Portail client (⌥+clic pour scinder côte à côte)"
      >
        <Users size={15} /> Équipe
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        className="shrink-0 flex items-center gap-1 text-[var(--accent)] cursor-pointer"
        onClick={() => setOpen(true)}
        title="Collaboration"
      >
        <Users size={15} /> Équipe
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Collaboration"
        maxWidth="max-w-4xl"
      >
        <div className="h-[78vh] flex flex-col overflow-hidden">
          <CollaborationWorkspace projectId={projectId} />
        </div>
      </Modal>
    </>
  );
}
