import { useEffect, useState } from 'react';
import { FileSearch, FolderOpen, Loader2, Search, TextSearch } from 'lucide-react';
import { dirnamePosix } from '@/components/ssh/sshFormat';
import { Modal } from '@/components/ui/Modal';
import { api } from '@/lib/tauri';
import type { RemoteSearchHit, RemoteSearchMode } from '@/types';

interface SshSearchModalProps {
  open: boolean;
  hostId: string;
  defaultBasePath: string;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onNavigateDir: (dirPath: string) => void;
}

export function SshSearchModal({
  open,
  hostId,
  defaultBasePath,
  onClose,
  onOpenFile,
  onNavigateDir,
}: SshSearchModalProps) {
  const [mode, setMode] = useState<RemoteSearchMode>('filename');
  const [basePath, setBasePath] = useState(defaultBasePath);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<RemoteSearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    if (open) {
      setBasePath(defaultBasePath || '/');
      setError(null);
      setHits([]);
      setSearched(false);
    }
  }, [open, defaultBasePath]);

  const runSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q || !hostId) return;
    setLoading(true);
    setError(null);
    setSearched(true);
    try {
      const res = await api.sshSearchRemote(hostId, basePath.trim() || '/', q, mode);
      setHits(res);
    } catch (err) {
      setError(String(err));
      setHits([]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Recherche distante (SSH)" maxWidth="max-w-2xl">
      <div className="p-4 flex flex-col gap-3 text-xs">
        <form className="flex flex-col gap-2.5" onSubmit={(e) => void runSearch(e)}>
          <div className="flex items-center gap-2">
            <div
              className="inline-flex p-0.5 rounded-xl border shrink-0"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => setMode('filename')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                  mode === 'filename'
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <FileSearch className="w-3.5 h-3.5" />
                Nom
              </button>
              <button
                type="button"
                onClick={() => setMode('content')}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg cursor-pointer ${
                  mode === 'content'
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] font-semibold'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                <TextSearch className="w-3.5 h-3.5" />
                Contenu
              </button>
            </div>

            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={
                  mode === 'filename'
                    ? 'Nom de fichier (ex: nginx.conf, .env)…'
                    : 'Texte recherché (ex: listen 443, DATABASE_URL)…'
                }
                className="w-full pl-9 pr-3 py-2 rounded-xl border bg-[var(--bg-elevated)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            <button
              type="submit"
              disabled={loading || !query.trim()}
              className="px-4 py-2 rounded-xl font-semibold text-white disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer shrink-0"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Chercher
            </button>
          </div>

          <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
            <span className="shrink-0">Dans :</span>
            <input
              type="text"
              value={basePath}
              onChange={(e) => setBasePath(e.target.value)}
              className="flex-1 px-2.5 py-1 rounded-lg border font-mono bg-[var(--bg-elevated)] outline-none"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </label>
        </form>

        {error && (
          <div className="p-2.5 rounded-xl text-[var(--status-danger)] bg-[var(--bg-elevated)]">
            {error}
          </div>
        )}

        <div className="max-h-96 overflow-y-auto scroller flex flex-col gap-1">
          {!searched ? (
            <div className="py-10 text-center text-[var(--text-muted)]">
              Utilise <code>find</code> pour les noms et <code>rg</code> (ou <code>grep</code> en
              fallback) pour le contenu — jusqu’à 120 résultats.
            </div>
          ) : hits.length === 0 && !loading ? (
            <div className="py-10 text-center text-[var(--text-muted)]">
              Aucun résultat trouvé pour « {query} ».
            </div>
          ) : (
            hits.map((hit, idx) => (
              <div
                key={`${hit.path}:${hit.line_number ?? 0}:${idx}`}
                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl hover:bg-[var(--bg-elevated)] border border-transparent hover:border-[var(--border-subtle)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    onOpenFile(hit.path);
                    onClose();
                  }}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <div className="font-mono text-[11.5px] font-medium truncate text-[var(--text-primary)]">
                    {hit.path}
                    {hit.line_number ? (
                      <span className="text-[var(--accent)]">:{hit.line_number}</span>
                    ) : null}
                  </div>
                  {hit.snippet && (
                    <div className="text-[10.5px] font-mono text-[var(--text-muted)] truncate mt-0.5">
                      {hit.snippet}
                    </div>
                  )}
                </button>
                <button
                  type="button"
                  title="Ouvrir le dossier parent"
                  onClick={() => {
                    onNavigateDir(dirnamePosix(hit.path));
                    onClose();
                  }}
                  className="p-1.5 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--accent)] cursor-pointer shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  );
}
