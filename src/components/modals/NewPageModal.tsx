import { useEffect, useMemo, useRef, useState } from 'react';
import { FilePlus } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import { slugify as previewSlug } from '@/lib/slug';

interface NewPageModalProps {
  open: boolean;
  repoId: string;
  defaultParentDir: string;
  availableDirs: Array<{ path: string; label: string }>;
  onClose: () => void;
  onCreated: (relPath: string) => void;
}


export function NewPageModal({
  open,
  repoId,
  defaultParentDir,
  availableDirs,
  onClose,
  onCreated,
}: NewPageModalProps) {
  const { t } = useI18n();
  const [title, setTitle] = useState('');
  const [icon, setIcon] = useState('📄');
  const [parentDir, setParentDir] = useState(defaultParentDir || 'docs');
  const [asFolderIndex, setAsFolderIndex] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const availableDirsRef = useRef(availableDirs);
  const creatingRef = useRef(false);
  const createRequestRef = useRef(0);
  availableDirsRef.current = availableDirs;

  useEffect(() => {
    createRequestRef.current += 1;
    creatingRef.current = false;
    setCreating(false);
    return () => {
      createRequestRef.current += 1;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setTitle('');
      setIcon('📄');
      setParentDir(defaultParentDir || availableDirsRef.current[0]?.path || 'docs');
      setAsFolderIndex(false);
      setError(null);
    }
  }, [open, defaultParentDir]);

  useEffect(() => {
    if (!open) return;
    setParentDir((current) =>
      availableDirs.some((dir) => dir.path === current)
        ? current
        : defaultParentDir || availableDirs[0]?.path || 'docs'
    );
  }, [availableDirs, defaultParentDir, open]);

  const generatedPath = useMemo(() => {
    const slug = previewSlug(title);
    const cleanDir = parentDir.replace(/\/+$/, '') || 'docs';
    return asFolderIndex ? `${cleanDir}/${slug}/index.md` : `${cleanDir}/${slug}.md`;
  }, [title, parentDir, asFolderIndex]);

  const handleCreate = async () => {
    if (!title.trim() || creatingRef.current) return;
    const requestId = ++createRequestRef.current;
    creatingRef.current = true;
    setCreating(true);
    setError(null);
    try {
      const relPath = await api.createPage({
        repoId,
        parentDir,
        title: title.trim(),
        icon: icon.trim() || '📄',
        asFolderIndex,
      });
      if (requestId !== createRequestRef.current) return;
      onCreated(relPath);
      onClose();
    } catch (e) {
      if (requestId === createRequestRef.current) setError(String(e));
    } finally {
      if (requestId === createRequestRef.current) {
        creatingRef.current = false;
        setCreating(false);
      }
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.newPageModal.title} maxWidthClass="w-[500px]">
      <div className="p-6 space-y-4">
        <div className="grid grid-cols-[76px_1fr] gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              {t.newPageModal.iconLabel}
            </label>
            <input
              type="text"
              value={icon}
              onChange={(e) => setIcon(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-center text-lg bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              {t.newPageModal.titleLabel}
            </label>
            <input
              type="text"
              autoFocus
              placeholder={t.newPageModal.titlePlaceholder}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCreate();
              }}
              className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            {t.newPageModal.sectionLabel}
          </label>
          <select
            value={parentDir}
            onChange={(e) => setParentDir(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            {availableDirs.map((d) => (
              <option key={d.path} value={d.path}>
                {d.label} ({d.path})
              </option>
            ))}
            {!availableDirs.some((d) => d.path === 'docs') && (
              <option value="docs">docs/</option>
            )}
          </select>
        </div>

        <label className="flex items-center gap-2.5 text-sm cursor-pointer">
          <input
            type="checkbox"
            checked={asFolderIndex}
            onChange={(e) => setAsFolderIndex(e.target.checked)}
            className="w-4 h-4"
          />
          <span className="text-[var(--text-secondary)]">{t.newPageModal.asSubpage}</span>
        </label>

        <div className="px-3 py-2 rounded-xl bg-[var(--bg-elevated)] text-xs font-mono text-[var(--text-muted)]">
          {t.newPageModal.slugPreview}: <span className="text-[var(--accent)]">{generatedPath}</span>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg border text-[var(--status-danger)]" style={{ borderColor: 'var(--status-danger)' }}>
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-sm bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            {t.common.cancel}
          </button>
          <button
            type="button"
            disabled={!title.trim() || creating}
            onClick={handleCreate}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <FilePlus className="w-4 h-4" />
            {creating ? t.common.loading : t.common.create}
          </button>
        </div>
      </div>
    </Modal>
  );
}
