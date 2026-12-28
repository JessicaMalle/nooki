import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Download,
  Eye,
  FileCode2,
  Loader2,
  Save,
  X,
} from 'lucide-react';
import { MarkdownReader } from '@/components/editor/MarkdownReader';
import { SshCodeEditor } from '@/components/ssh/SshCodeEditor';
import { formatBytes } from '@/components/ssh/sshFormat';
import { Modal } from '@/components/ui/Modal';
import type { RemoteFilePreview } from '@/types';

interface SshQuickLookProps {
  open: boolean;
  hostId: string;
  preview: RemoteFilePreview | null;
  loading: boolean;
  error: string | null;
  saving: boolean;
  onClose: () => void;
  onSave: (path: string, content: string) => Promise<void>;
  onDownload: (path: string) => void;
}

export function SshQuickLook({
  open,
  hostId,
  preview,
  loading,
  error,
  saving,
  onClose,
  onSave,
  onDownload,
}: SshQuickLookProps) {
  const [draft, setDraft] = useState('');
  const [viewTab, setViewTab] = useState<'preview' | 'edit'>('preview');

  useEffect(() => {
    if (!preview) {
      setDraft('');
      return;
    }
    setDraft(preview.content);
    setViewTab(preview.mime_hint === 'markdown' ? 'preview' : 'edit');
  }, [preview]);

  const isMarkdown = preview?.mime_hint === 'markdown';
  const isImage = Boolean(preview?.base64_data && preview.mime_hint.startsWith('image/'));
  const isEditable = Boolean(
    preview && !preview.is_binary && !preview.truncated && !preview.is_lossy
  );
  const dirty = Boolean(preview && isEditable && draft !== preview.content);

  const handleSave = () => {
    if (!preview || !isEditable || !dirty || saving) return;
    void onSave(preview.path, draft);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={preview ? `Quick Look — ${preview.name}` : 'Quick Look'}
      maxWidth="max-w-4xl"
    >
      <div className="flex flex-col h-[70vh] min-h-[420px]">
        {/* Toolbar */}
        <div
          className="px-4 py-2 border-b flex items-center justify-between gap-3 text-xs shrink-0"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2 min-w-0">
            <span className="font-mono text-[11px] text-[var(--text-muted)] truncate">
              {preview?.path ?? '—'}
            </span>
            {preview && (
              <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-surface)] text-[var(--text-secondary)]">
                {formatBytes(preview.size)}
              </span>
            )}
            {dirty && (
              <span
                className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                Modifié
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isMarkdown && !preview?.is_binary && (
              <div
                className="inline-flex p-0.5 rounded-lg border"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <button
                  type="button"
                  onClick={() => setViewTab('preview')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer ${
                    viewTab === 'preview' ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <Eye className="w-3 h-3" />
                  Aperçu
                </button>
                <button
                  type="button"
                  onClick={() => setViewTab('edit')}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] cursor-pointer ${
                    viewTab === 'edit' ? 'bg-[var(--accent-soft)] text-[var(--accent)] font-medium' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  <FileCode2 className="w-3 h-3" />
                  Code
                </button>
              </div>
            )}

            {isEditable && (
              <button
                type="button"
                disabled={!dirty || saving}
                onClick={handleSave}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium text-white disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Save className="w-3 h-3" />}
                Enregistrer (⌘S)
              </button>
            )}

            {preview && (
              <button
                type="button"
                onClick={() => onDownload(preview.path)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-surface)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Download className="w-3 h-3" />
                Télécharger
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer Quick Look"
              className="p-1 rounded-lg hover:bg-[var(--bg-surface)] text-[var(--text-muted)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Truncation warning */}
        {preview?.truncated && !preview.is_binary && (
          <div
            className="px-4 py-2 text-[11px] border-b flex items-center gap-2 shrink-0"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.1)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--status-warning)',
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Fichier volumineux ({formatBytes(preview.size)}) — aperçu tronqué en lecture seule pour
            éviter d'écraser le contenu distant.
          </div>
        )}

        {preview?.is_lossy && !preview.is_binary && !preview.truncated && (
          <div
            className="px-4 py-2 text-[11px] border-b flex items-center gap-2 shrink-0"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.1)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--status-warning)',
            }}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            Encodage non UTF-8 détecté — lecture seule pour ne pas corrompre le fichier distant.
          </div>
        )}

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-hidden bg-[var(--bg-canvas)]">
          {loading ? (
            <div className="h-full flex items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
              Chargement depuis le serveur…
            </div>
          ) : error ? (
            <div className="h-full flex items-center justify-center p-6 text-xs text-[var(--status-danger)] text-center">
              {error}
            </div>
          ) : !preview ? null : isImage ? (
            <div className="h-full flex items-center justify-center p-6 overflow-auto">
              <img
                src={`data:${preview.mime_hint};base64,${preview.base64_data}`}
                alt={preview.name}
                className="max-w-full max-h-full rounded-xl shadow-md object-contain border"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>
          ) : preview.is_binary ? (
            <div className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center text-xs text-[var(--text-secondary)]">
              <p>Fichier binaire ({formatBytes(preview.size)}) — aperçu texte indisponible.</p>
              <button
                type="button"
                onClick={() => onDownload(preview.path)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                <Download className="w-3.5 h-3.5" />
                Télécharger sur mon ordinateur
              </button>
            </div>
          ) : isMarkdown && viewTab === 'preview' ? (
            <div className="h-full overflow-y-auto scroller p-6">
              <MarkdownReader body={draft} repoPath="" relPath={preview.path} disableLocalAssets />
            </div>
          ) : (
            <SshCodeEditor
              docKey={`${hostId}:${preview.path}`}
              filename={preview.name}
              value={draft}
              readOnly={!isEditable}
              onChange={setDraft}
              onSave={handleSave}
            />
          )}
        </div>
      </div>
    </Modal>
  );
}
