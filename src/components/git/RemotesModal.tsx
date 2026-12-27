import { useState } from 'react';
import { Globe, Link2, Loader2, Plus, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { RemoteInfo } from '@/types';

interface RemotesModalProps {
  open: boolean;
  spaceId: string;
  repoName: string;
  remotes: RemoteInfo[];
  hasGitNookConfigured: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export function RemotesModal({
  open,
  spaceId,
  repoName,
  remotes,
  hasGitNookConfigured,
  onClose,
  onChanged,
}: RemotesModalProps) {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [linkRepoName, setLinkRepoName] = useState(repoName);
  const [linkPrivate, setLinkPrivate] = useState(true);
  const [protocol, setProtocol] = useState<'https' | 'ssh'>('https');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={`Remotes — ${repoName}`} maxWidth="max-w-xl">
      <div className="p-5 flex flex-col gap-5 text-sm">
        {/* Existing remotes */}
        <div className="flex flex-col gap-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Remotes configurés ({remotes.length})
          </div>
          {remotes.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">Aucun remote configuré pour le moment.</p>
          ) : (
            <div className="flex flex-col gap-2">
              {remotes.map((r) => (
                <div
                  key={r.name}
                  className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl border"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-xs flex items-center gap-2">
                      <span>{r.name}</span>
                      <span className="text-[10px] font-mono text-[var(--text-muted)]">
                        ↑{r.ahead} ↓{r.behind}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-[var(--text-muted)] truncate">
                      {r.url}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await api.gitRemoveRemote(r.name, spaceId);
                        setMessage(`Remote "${r.name}" supprimé.`);
                      })
                    }
                    className="p-1.5 rounded-lg hover:bg-[var(--bg-hover)] text-[var(--status-danger)] cursor-pointer"
                    title="Supprimer ce remote"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 1-click GitNook / GitHub linking */}
        <div
          className="rounded-xl border p-4 flex flex-col gap-3"
          style={{ borderColor: 'var(--border-subtle)', backgroundColor: 'var(--bg-elevated)' }}
        >
          <div className="text-xs font-semibold flex items-center gap-2">
            <Link2 className="w-4 h-4 text-[var(--accent)]" />
            Liaison 1-clic (GitNook & GitHub)
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={linkRepoName}
              onChange={(e) => setLinkRepoName(e.target.value)}
              placeholder="Nom du dépôt distant"
              className="px-3 py-1.5 rounded-lg border text-xs bg-[var(--bg-surface)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <div className="flex items-center gap-3 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={linkPrivate}
                  onChange={(e) => setLinkPrivate(e.target.checked)}
                />
                Privé
              </label>
              <select
                value={protocol}
                onChange={(e) => setProtocol(e.target.value as 'https' | 'ssh')}
                className="px-2 py-1 rounded-lg border text-xs bg-[var(--bg-surface)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="https">HTTPS</option>
                <option value="ssh">SSH</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy || !hasGitNookConfigured || !linkRepoName.trim()}
              onClick={() =>
                void runAction(async () => {
                  const res = await api.linkGitNookRepo({
                    spaceId,
                    remoteName: 'gitnook',
                    repoName: linkRepoName.trim(),
                    description: '',
                    isPrivate: linkPrivate,
                    protocol,
                  });
                  setMessage(
                    res.created
                      ? `Dépôt créé et lié sur GitNook (${res.remote_url})`
                      : `Remote gitnook lié (${res.remote_url})`
                  );
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
              Lier à GitNook
            </button>

            <button
              type="button"
              disabled={busy || !linkRepoName.trim()}
              onClick={() =>
                void runAction(async () => {
                  const res = await api.linkGitHubRepo({
                    spaceId,
                    remoteName: 'origin',
                    repoName: linkRepoName.trim(),
                    description: '',
                    isPrivate: linkPrivate,
                    protocol,
                  });
                  setMessage(
                    res.created
                      ? `Dépôt créé et lié sur GitHub (${res.remote_url})`
                      : `Remote origin lié sur GitHub (${res.remote_url})`
                  );
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border hover:bg-[var(--bg-hover)] disabled:opacity-45 cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              Lier à GitHub (origin)
            </button>
          </div>
        </div>

        {/* Manual remote form */}
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim() || !url.trim()) return;
            void runAction(async () => {
              await api.gitAddRemote(name.trim(), url.trim(), spaceId);
              setName('');
              setUrl('');
              setMessage('Remote ajouté.');
            });
          }}
        >
          <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
            Ajouter un remote manuellement
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="ex: origin"
              className="w-28 px-3 py-1.5 rounded-lg border text-xs bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <input
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://... ou ssh://..."
              className="flex-1 px-3 py-1.5 rounded-lg border text-xs bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
            <button
              type="submit"
              disabled={busy || !name.trim() || !url.trim()}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent)' }}
            >
              <Plus className="w-3.5 h-3.5" />
              Ajouter
            </button>
          </div>
        </form>

        {message && (
          <div className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--status-success)', backgroundColor: 'var(--bg-elevated)' }}>
            {message}
          </div>
        )}
        {error && (
          <div className="text-xs px-3 py-2 rounded-lg" style={{ color: 'var(--status-danger)', backgroundColor: 'var(--bg-elevated)' }}>
            {error}
          </div>
        )}
      </div>
    </Modal>
  );
}
