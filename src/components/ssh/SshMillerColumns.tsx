import { useEffect, useRef } from 'react';
import {
  ChevronRight,
  Download,
  Eye,
  Loader2,
  Pencil,
  Shield,
  Trash2,
} from 'lucide-react';
import { SshEntryIcon } from '@/components/ssh/SshEntryIcon';
import {
  formatBytes,
  formatTimestamp,
  isDirLike,
} from '@/components/ssh/sshFormat';
import type { RemoteDirEntry } from '@/types';

export interface MillerColumnData {
  path: string;
  entries: RemoteDirEntry[];
  loading: boolean;
  error: string | null;
  selectedPath: string | null;
}

interface SshMillerColumnsProps {
  columns: MillerColumnData[];
  inspectedFile: RemoteDirEntry | null;
  onSelectInColumn: (columnIndex: number, entry: RemoteDirEntry) => void;
  onOpenEntry: (entry: RemoteDirEntry) => void;
  onQuickLook: (entry: RemoteDirEntry) => void;
  onDownload: (entry: RemoteDirEntry) => void;
  onRename: (entry: RemoteDirEntry) => void;
  onChmod: (entry: RemoteDirEntry) => void;
  onDelete: (entry: RemoteDirEntry) => void;
  onContextMenu: (entry: RemoteDirEntry, x: number, y: number) => void;
}

export function SshMillerColumns({
  columns,
  inspectedFile,
  onSelectInColumn,
  onOpenEntry,
  onQuickLook,
  onDownload,
  onRename,
  onChmod,
  onDelete,
  onContextMenu,
}: SshMillerColumnsProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && typeof el.scrollTo === 'function') {
      el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' });
    }
  }, [columns.length, inspectedFile?.path]);

  return (
    <div
      ref={scrollRef}
      className="flex-1 min-h-0 flex overflow-x-auto overflow-y-hidden scroller select-none"
    >
      {columns.map((col, colIdx) => (
        <div
          key={`${colIdx}:${col.path}`}
          className="w-[248px] shrink-0 border-r flex flex-col overflow-y-auto scroller py-1.5"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {col.loading ? (
            <div className="flex-1 flex items-center justify-center gap-1.5 text-[11px] text-[var(--text-muted)]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" />
              Chargement…
            </div>
          ) : col.error ? (
            <div className="p-3 text-[11px] text-[var(--status-danger)]">{col.error}</div>
          ) : col.entries.length === 0 ? (
            <div className="p-4 text-[11px] text-[var(--text-muted)] italic">Dossier vide</div>
          ) : (
            col.entries.map((entry) => {
              const selected = col.selectedPath === entry.path;
              const dir = isDirLike(entry);
              return (
                <button
                  key={entry.path}
                  type="button"
                  onClick={() => onSelectInColumn(colIdx, entry)}
                  onDoubleClick={() => onOpenEntry(entry)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    onContextMenu(entry, e.clientX, e.clientY);
                  }}
                  className={`mx-1.5 px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium'
                      : 'hover:bg-[var(--bg-elevated)] text-[var(--text-primary)]'
                  } ${entry.is_hidden ? 'opacity-65' : ''}`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <SshEntryIcon entry={entry} className="w-4 h-4 shrink-0" />
                    <span className="truncate">{entry.name}</span>
                  </span>
                  {dir && (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" aria-hidden="true" />
                  )}
                </button>
              );
            })
          )}
        </div>
      ))}

      {/* Finder-style right preview/inspector column when a file is selected */}
      {inspectedFile && (
        <div
          className="w-[272px] shrink-0 p-5 flex flex-col gap-4 overflow-y-auto scroller text-xs"
          style={{ backgroundColor: 'var(--bg-surface)' }}
        >
          <div className="flex flex-col items-center gap-2.5 text-center">
            <div
              className="w-16 h-16 rounded-2xl flex items-center justify-center border"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <SshEntryIcon entry={inspectedFile} className="w-9 h-9" />
            </div>
            <div className="font-semibold text-sm break-all">{inspectedFile.name}</div>
          </div>

          <div
            className="rounded-xl border p-3 flex flex-col gap-1.5 text-[11px]"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Taille</span>
              <span className="font-mono">{formatBytes(inspectedFile.size)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Modifié</span>
              <span>{formatTimestamp(inspectedFile.modified_at)}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--text-muted)]">Droits</span>
              <span className="font-mono">
                {inspectedFile.permissions_display} ({inspectedFile.permissions_octal ?? '—'})
              </span>
            </div>
            {inspectedFile.symlink_target && (
              <div className="flex flex-col gap-0.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <span className="text-[var(--text-muted)]">Cible symlink</span>
                <span className="font-mono break-all">{inspectedFile.symlink_target}</span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => onQuickLook(inspectedFile)}
              className="w-full py-2 px-3 rounded-xl font-semibold text-white inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <Eye className="w-3.5 h-3.5" />
              Aperçu / Éditer (Espace)
            </button>
            <button
              type="button"
              onClick={() => onDownload(inspectedFile)}
              className="w-full py-1.5 px-3 rounded-xl border hover:bg-[var(--bg-elevated)] inline-flex items-center justify-center gap-1.5 cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              <Download className="w-3.5 h-3.5" />
              Télécharger
            </button>
            <div className="grid grid-cols-3 gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => onRename(inspectedFile)}
                className="py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] inline-flex items-center justify-center gap-1 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
                title="Renommer"
              >
                <Pencil className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onChmod(inspectedFile)}
                className="py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] inline-flex items-center justify-center gap-1 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
                title="Permissions (chmod)"
              >
                <Shield className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => onDelete(inspectedFile)}
                className="py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] text-[var(--status-danger)] inline-flex items-center justify-center gap-1 cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
                title="Supprimer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
