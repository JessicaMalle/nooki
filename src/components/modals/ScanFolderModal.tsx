import { useRef, useState } from 'react';
import { Check, FolderSearch, GitBranch, Sparkles } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api, pickDirectory } from '@/lib/tauri';
import type { ScannedRepoCandidate } from '@/types';

interface ScanFolderModalProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

export function ScanFolderModal({ open, onClose, onImported }: ScanFolderModalProps) {
  const { t } = useI18n();
  const [parentPath, setParentPath] = useState('');
  const [candidates, setCandidates] = useState<ScannedRepoCandidate[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const importingRef = useRef(false);

  const handlePick = async () => {
    setError(null);
    const dir = await pickDirectory(t.scanModal.pickFolder);
    if (!dir) return;
    setParentPath(dir);
    setLoading(true);
    try {
      const found = await api.scanFolder(dir);
      setCandidates(found);
      const next = new Set<string>();
      found.forEach((c) => {
        if (!c.already_added) next.add(c.path);
      });
      setSelected(next);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const toggle = (path: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const selectableCount = candidates.filter((c) => !c.already_added).length;

  const handleImport = async () => {
    if (selected.size === 0 || importingRef.current) return;
    importingRef.current = true;
    setImporting(true);
    setError(null);
    try {
      await api.addMultipleRepos(Array.from(selected));
      onImported();
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      importingRef.current = false;
      setImporting(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.scanModal.title} maxWidthClass="w-[640px]">
      <div className="p-6 flex flex-col gap-4 overflow-y-auto scroller">
        <p className="text-sm text-[var(--text-secondary)]">{t.scanModal.subtitle}</p>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handlePick}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <FolderSearch className="w-4 h-4" />
            {t.scanModal.pickFolder}
          </button>
          {parentPath && (
            <span className="text-xs font-mono text-[var(--text-muted)] truncate">
              {parentPath}
            </span>
          )}
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg border text-[var(--status-danger)]" style={{ borderColor: 'var(--status-danger)' }}>
            {error}
          </div>
        )}

        {loading && <div className="text-sm text-[var(--text-muted)] py-6 text-center">{t.common.loading}</div>}

        {!loading && parentPath && candidates.length === 0 && (
          <div className="text-sm text-[var(--text-muted)] py-8 text-center">
            {t.scanModal.empty}
          </div>
        )}

        {!loading && candidates.length > 0 && (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--text-muted)]">
                {candidates.length} projets détectés
              </span>
              {selectableCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selected.size === selectableCount) {
                      setSelected(new Set());
                    } else {
                      setSelected(new Set(candidates.filter((c) => !c.already_added).map((c) => c.path)));
                    }
                  }}
                  className="text-[var(--accent)] hover:underline cursor-pointer"
                >
                  {selected.size === selectableCount ? t.scanModal.deselectAll : t.scanModal.selectAll}
                </button>
              )}
            </div>

            <div className="max-h-72 overflow-y-auto scroller space-y-1.5 pr-1">
              {candidates.map((c) => {
                const checked = selected.has(c.path);
                return (
                  <label
                    key={c.path}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border transition-colors ${
                      c.already_added
                        ? 'opacity-55 cursor-not-allowed bg-[var(--bg-elevated)]'
                        : 'cursor-pointer hover:bg-[var(--bg-elevated)] bg-[var(--bg-surface)]'
                    }`}
                    style={{ borderColor: checked ? 'var(--accent)' : 'var(--border-subtle)' }}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        disabled={c.already_added}
                        checked={c.already_added || checked}
                        onChange={() => toggle(c.path)}
                        className="w-4 h-4 rounded"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-medium truncate">{c.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {t.home.pagesCount(c.doc_count)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 text-[11px]">
                      {c.has_docnook && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] font-medium">
                          <Sparkles className="w-3 h-3" /> DocNook
                        </span>
                      )}
                      {c.is_git_repo && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                          <GitBranch className="w-3 h-3" /> Git
                        </span>
                      )}
                      {c.already_added && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[var(--status-success)]">
                          <Check className="w-3 h-3" /> {t.scanModal.alreadyAdded}
                        </span>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
          </>
        )}

        <div className="flex justify-end gap-2 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={selected.size === 0 || importing}
            onClick={handleImport}
            className="px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            {importing ? t.common.loading : t.scanModal.importSelected(selected.size)}
          </button>
        </div>
      </div>
    </Modal>
  );
}
