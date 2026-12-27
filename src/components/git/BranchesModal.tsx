import { useCallback, useEffect, useState } from 'react';
import { Check, GitBranch, History, Loader2, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { BranchInfo } from '@/types';

interface BranchesModalProps {
  open: boolean;
  spaceId: string;
  onClose: () => void;
  onChanged: (toastMsg: string) => void;
  onInspectBranchHistory: (branchName: string) => void;
}

export function BranchesModal({
  open,
  spaceId,
  onClose,
  onChanged,
  onInspectBranchHistory,
}: BranchesModalProps) {
  const [branches, setBranches] = useState<BranchInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyBranch, setBusyBranch] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [creating, setCreating] = useState(false);
  const [forceDeleteBranch, setForceDeleteBranch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api.gitListBranches(spaceId);
      setBranches(list);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, [spaceId]);

  useEffect(() => {
    if (open) {
      setNewName('');
      setForceDeleteBranch(null);
      void load();
    }
  }, [open, load]);

  const handleCreate = async () => {
    const clean = newName.trim();
    if (!clean) return;
    setCreating(true);
    setError(null);
    try {
      const msg = await api.gitCreateBranch({ name: clean, checkout: true, spaceId });
      setNewName('');
      onChanged(msg);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setCreating(false);
    }
  };

  const handleSwitch = async (name: string) => {
    setBusyBranch(name);
    setError(null);
    try {
      const msg = await api.gitSwitchBranch(name, spaceId);
      onChanged(msg);
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusyBranch(null);
    }
  };

  const handleDelete = async (name: string, force = false) => {
    setBusyBranch(name);
    setError(null);
    setForceDeleteBranch(null);
    try {
      const msg = await api.gitDeleteBranch(name, force, spaceId);
      onChanged(msg);
      await load();
    } catch (e) {
      const errText = String(e);
      setError(errText);
      if (!force && (errText.includes('not fully merged') || errText.includes('pas totalement fusionnée'))) {
        setForceDeleteBranch(name);
      }
    } finally {
      setBusyBranch(null);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Gérer les branches" maxWidth="max-w-lg">
      <div className="p-5 flex flex-col gap-4 max-h-[75vh] overflow-hidden">
        {/* Create new branch */}
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreate();
            }}
            placeholder="Nouvelle branche (ex. feat/mon-idee)…"
            className="flex-1 h-9 px-3 rounded-xl border text-xs bg-[var(--bg-surface)] outline-none"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
          <button
            type="button"
            disabled={!newName.trim() || creating}
            onClick={() => void handleCreate()}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer shrink-0"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
            Créer
          </button>
        </div>

        {error && (
          <div
            className="text-xs px-3 py-2.5 rounded-xl border text-[var(--status-danger)] flex flex-col gap-2"
            style={{ borderColor: 'var(--status-danger)' }}
          >
            <span>{error}</span>
            {forceDeleteBranch && (
              <button
                type="button"
                disabled={busyBranch === forceDeleteBranch}
                onClick={() => void handleDelete(forceDeleteBranch, true)}
                className="self-start px-3 py-1 rounded-lg text-[11px] font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--status-danger)' }}
              >
                Forcer la suppression de « {forceDeleteBranch} » (-D)
              </button>
            )}
          </div>
        )}

        {/* Branch list */}
        <div className="flex-1 overflow-y-auto scroller flex flex-col gap-1.5">
          {loading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              Chargement des branches…
            </div>
          ) : (
            branches.map((b) => (
              <div
                key={b.name}
                className="rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-3"
                style={{
                  backgroundColor: b.is_current ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                  borderColor: b.is_current ? 'var(--accent)' : 'var(--border-subtle)',
                }}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <GitBranch className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
                    <span className="text-xs font-semibold truncate">{b.name}</span>
                    {b.is_current && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--bg-surface)] text-[var(--accent)]">
                        <Check className="w-2.5 h-2.5" />
                        active
                      </span>
                    )}
                  </div>
                  <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate mt-0.5">
                    {b.last_commit_short} · {b.last_commit_message} · {b.last_commit_date}
                  </div>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {!b.is_current && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onInspectBranchHistory(b.name);
                          onClose();
                        }}
                        title="Voir les commits de cette branche (pour cherry-pick)"
                        className="h-7 px-2 rounded-lg border text-[11px] inline-flex items-center gap-1 hover:bg-[var(--bg-surface)] text-[var(--text-secondary)] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <History className="w-3 h-3" />
                        Commits
                      </button>
                      <button
                        type="button"
                        disabled={busyBranch === b.name}
                        onClick={() => void handleSwitch(b.name)}
                        className="h-7 px-2.5 rounded-lg text-[11px] font-semibold text-white cursor-pointer disabled:opacity-45"
                        style={{ backgroundColor: 'var(--accent-strong)' }}
                      >
                        {busyBranch === b.name ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          'Basculer'
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={busyBranch === b.name}
                        onClick={() => void handleDelete(b.name)}
                        title="Supprimer la branche"
                        aria-label={`Supprimer ${b.name}`}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-surface)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
