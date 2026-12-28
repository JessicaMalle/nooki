import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowRight, FolderPen, Info, Loader2, Sparkles, Terminal } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { formatShortDiskPath } from '@/lib/projectOrganization';
import { api } from '@/lib/tauri';
import type { RenameSpaceResult, SpaceEntry } from '@/types';

const RESERVED_FOLDER_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

export function validateDisplayNameClient(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Le nom ne peut pas être vide.';
  if (trimmed.length > 120) return 'Maximum 120 caractères.';
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return 'Caractères de contrôle interdits.';
  return null;
}

export function validateFolderNameClient(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return 'Le nom du dossier ne peut pas être vide.';
  if (trimmed === '.' || trimmed === '..') return 'Les noms « . » et « .. » sont réservés.';
  if (trimmed.endsWith('.')) return 'Le nom du dossier ne peut pas se terminer par un point.';
  if (/[\x00-\x1f\x7f/\\:*?"<>|]/.test(trimmed)) {
    return 'Caractères interdits dans un nom de dossier (/ \\ : * ? " < > |).';
  }
  const stem = trimmed.toUpperCase().split('.')[0];
  if (RESERVED_FOLDER_NAMES.has(stem)) {
    return `Le nom « ${trimmed} » est réservé par le système.`;
  }
  return null;
}

export function suggestFolderSlug(displayName: string): string {
  return displayName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/\.+$/, '');
}

function splitParentAndLeaf(fullPath: string): { parent: string; leaf: string } {
  const cleaned = fullPath.replace(/\/+$/, '');
  const idx = cleaned.lastIndexOf('/');
  if (idx <= 0) return { parent: '/', leaf: cleaned.replace(/^\/+/, '') };
  return { parent: cleaned.slice(0, idx), leaf: cleaned.slice(idx + 1) };
}

interface RenameSpaceModalProps {
  open: boolean;
  space: SpaceEntry | null;
  onClose: () => void;
  onRenamed: (result: RenameSpaceResult) => void;
}

export function RenameSpaceModal({ open, space, onClose, onRenamed }: RenameSpaceModalProps) {
  const baseId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const submittingRef = useRef(false);

  const [displayName, setDisplayName] = useState('');
  const [renameFolder, setRenameFolder] = useState(false);
  const [folderName, setFolderName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [activeTerminalCount, setActiveTerminalCount] = useState(0);
  const [closingTerminals, setClosingTerminals] = useState(false);

  const { parent: parentDir, leaf: currentLeaf } = useMemo(
    () => splitParentAndLeaf(space?.path ?? ''),
    [space?.path]
  );

  const canRenameFolder = Boolean(space && space.kind !== 'sanctuary');

  useEffect(() => {
    if (open && space) {
      setDisplayName(space.name);
      const { leaf } = splitParentAndLeaf(space.path);
      setFolderName(leaf);
      setRenameFolder(false);
      setServerError(null);
      setSubmitting(false);
      setActiveTerminalCount(0);
      setClosingTerminals(false);
      submittingRef.current = false;
      if (space.kind === 'project' && typeof api.terminalListSessions === 'function') {
        void api
          .terminalListSessions(space.id)
          .then((list) => setActiveTerminalCount(list.filter((s) => s.alive).length))
          .catch(() => {});
      }
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 30);
    }
  }, [open, space]);

  const displayError = useMemo(() => validateDisplayNameClient(displayName), [displayName]);
  const folderError = useMemo(
    () => (renameFolder ? validateFolderNameClient(folderName) : null),
    [renameFolder, folderName]
  );

  if (!space) return null;

  const trimmedDisplay = displayName.trim();
  const trimmedFolder = folderName.trim();
  const willRenameFolder = renameFolder && trimmedFolder !== currentLeaf;
  const blockedByTerminals = willRenameFolder && activeTerminalCount > 0;
  const hasChanges = trimmedDisplay !== space.name || willRenameFolder;
  const canSubmit = !submitting && !displayError && !folderError && !blockedByTerminals && hasChanges;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setServerError(null);
    try {
      const result = await api.renameSpace({
        spaceId: space.id,
        newName: trimmedDisplay,
        renameFolder: willRenameFolder,
        newFolderName: willRenameFolder ? trimmedFolder : null,
      });
      onRenamed(result);
      onClose();
    } catch (err) {
      setServerError(String(err));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const kindLabel = space.kind === 'grimoire' ? 'le Grimoire' : 'le projet';
  const previewAfterPath = `${parentDir}/${trimmedFolder || currentLeaf}`;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Renommer ${kindLabel} — ${space.name}`}
      maxWidthClass="w-[540px]"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="p-6 flex flex-col gap-4 text-xs">
        {/* Display Name */}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor={`${baseId}-display`}
            className="font-semibold text-[var(--text-secondary)]"
          >
            Nom affiché dans Nooki
          </label>
          <input
            ref={inputRef}
            id={`${baseId}-display`}
            type="text"
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setServerError(null);
            }}
            placeholder="Ex: Aetherloom"
            className="w-full h-9 px-3 rounded-xl border text-sm bg-[var(--bg-canvas)] outline-none"
            style={{
              borderColor: displayError ? 'var(--status-danger)' : 'var(--border-subtle)',
            }}
          />
          {displayError && (
            <span className="text-[11px]" style={{ color: 'var(--status-danger)' }}>
              {displayError}
            </span>
          )}
        </div>

        {/* Optional Disk Folder Rename */}
        {canRenameFolder && (
          <div
            className="rounded-2xl border p-3.5 flex flex-col gap-3"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              borderColor: renameFolder ? 'var(--border-strong)' : 'var(--border-subtle)',
            }}
          >
            <label className="flex items-start gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={renameFolder}
                onChange={(e) => {
                  setRenameFolder(e.target.checked);
                  setServerError(null);
                }}
                className="mt-0.5 w-4 h-4 cursor-pointer"
              />
              <span className="flex-1 min-w-0">
                <strong className="text-[var(--text-primary)] flex items-center gap-1.5">
                  <FolderPen className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                  Renommer aussi le dossier sur le Mac
                </strong>
                <span className="block text-[11px] text-[var(--text-muted)] mt-0.5">
                  Modifie directement le nom du répertoire parent sur le disque et met à jour Nooki.
                </span>
              </span>
            </label>

            {renameFolder && (
              <div className="flex flex-col gap-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor={`${baseId}-folder`}
                    className="font-medium text-[var(--text-secondary)]"
                  >
                    Nouveau nom du dossier
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const slug = suggestFolderSlug(displayName);
                      if (slug) {
                        setFolderName(slug);
                        setServerError(null);
                      }
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" aria-hidden="true" />
                    Générer depuis le nom
                  </button>
                </div>

                <input
                  id={`${baseId}-folder`}
                  type="text"
                  value={folderName}
                  onChange={(e) => {
                    setFolderName(e.target.value);
                    setServerError(null);
                  }}
                  placeholder={currentLeaf}
                  className="w-full h-9 px-3 rounded-xl border font-mono text-xs bg-[var(--bg-surface)] outline-none"
                  style={{
                    borderColor: folderError ? 'var(--status-danger)' : 'var(--border-subtle)',
                  }}
                />

                {folderError && (
                  <span className="text-[11px]" style={{ color: 'var(--status-danger)' }}>
                    {folderError}
                  </span>
                )}

                {/* Before -> After Path Preview */}
                <div
                  className="rounded-xl border px-3 py-2 font-mono text-[11px] flex flex-col gap-1"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    borderColor: 'var(--border-subtle)',
                  }}
                >
                  <div className="text-[var(--text-muted)] truncate" title={space.path}>
                    {formatShortDiskPath(space.path)}
                  </div>
                  <div
                    className="flex items-center gap-1.5 font-semibold truncate"
                    style={{
                      color: willRenameFolder ? 'var(--accent)' : 'var(--text-muted)',
                    }}
                    title={previewAfterPath}
                  >
                    <ArrowRight className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">{formatShortDiskPath(previewAfterPath)}</span>
                  </div>
                </div>

                {blockedByTerminals && (
                  <div
                    role="alert"
                    className="rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 text-[11px]"
                    style={{
                      backgroundColor: 'rgba(180, 83, 9, 0.08)',
                      borderColor: 'rgba(180, 83, 9, 0.35)',
                      color: 'var(--status-warning)',
                    }}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      <Terminal className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                      <span>
                        {activeTerminalCount} session(s) de terminal Nooki tourne(nt) dans ce
                        dossier. Ferme-les avant de renommer sur le disque.
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={closingTerminals}
                      onClick={async () => {
                        setClosingTerminals(true);
                        try {
                          await api.terminalCloseSpaceSessions(space.id);
                          setActiveTerminalCount(0);
                          setServerError(null);
                        } catch (err) {
                          setServerError(String(err));
                        } finally {
                          setClosingTerminals(false);
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg font-semibold border shrink-0 hover:bg-[var(--bg-elevated)] cursor-pointer disabled:opacity-50"
                      style={{
                        borderColor: 'var(--status-warning)',
                        color: 'var(--status-warning)',
                      }}
                    >
                      {closingTerminals ? 'Fermeture…' : 'Fermer les terminaux'}
                    </button>
                  </div>
                )}

                <div className="flex items-start gap-2 text-[11px] text-[var(--text-muted)] leading-relaxed">
                  <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[var(--accent)]" />
                  <span>
                    Sécurité : si un dossier porte déjà ce nom ou si un programme verrouille un
                    fichier, Nooki annule sans rien casser. Pense à fermer un éventuel terminal ou
                    IDE ouvert dans ce dossier.
                  </span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Clear Backend Error Alert */}
        {serverError && (
          <div
            role="alert"
            className="rounded-xl border px-3.5 py-2.5 flex items-start gap-2 text-xs leading-relaxed"
            style={{
              backgroundColor: 'rgba(185, 28, 28, 0.08)',
              borderColor: 'rgba(185, 28, 28, 0.35)',
              color: 'var(--status-danger)',
            }}
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{serverError}</span>
          </div>
        )}

        {/* Footer */}
        <div
          className="flex justify-end gap-2 pt-3 border-t"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] cursor-pointer disabled:opacity-50"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={!canSubmit}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-45"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {willRenameFolder ? 'Renommer projet & dossier' : 'Renommer'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
