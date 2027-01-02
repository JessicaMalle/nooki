import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FolderGit2,
  GripVertical,
  Loader2,
  Moon,
  RotateCcw,
  Send,
  Sparkles,
  Wand2,
} from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type { ContextMenuItem } from '@/components/ui/ContextMenu';
import { useContextMenu } from '@/context/ContextMenuContext';
import { useDraggable, useDropTarget } from '@/context/DragDropContext';
import { writeClipboardText } from '@/lib/clipboard';
import type { DragPayload } from '@/lib/dragDrop';
import { api } from '@/lib/tauri';
import type { DumpEntry, DumpTriageSuggestion, SpaceEntry } from '@/types';

export interface PendingSanctuaryProjectDrop {
  entry: DumpEntry;
  projectId: string;
}

interface SanctuaryViewProps {
  allSpaces: SpaceEntry[];
  refreshSignal: number;
  isStandaloneWindow?: boolean;
  pendingProjectDrop?: PendingSanctuaryProjectDrop | null;
  onConsumePendingProjectDrop?: () => void;
  onDetachZen?: () => void;
  onToast: (msg: string) => void;
}

function DraggableDumpCard({
  entry,
  className,
  style,
  onContextMenu,
  children,
}: {
  entry: DumpEntry;
  className: string;
  style?: React.CSSProperties;
  onContextMenu?: (e: React.MouseEvent) => void;
  children: React.ReactNode;
}) {
  const payload = useMemo<DragPayload>(
    () => ({ kind: 'dump_entry', entry }),
    [entry]
  );
  const { isDragging, dragHandlers } = useDraggable(payload);

  return (
    <div
      {...dragHandlers}
      onContextMenu={onContextMenu}
      data-testid={`sanctuary-dump-${entry.id}`}
      className={`${className} ${isDragging ? 'dnd-source-active' : ''}`}
      style={style}
    >
      {children}
    </div>
  );
}

function ArchiveTabDropButton({
  active,
  count,
  onClick,
  onArchiveDump,
}: {
  active: boolean;
  count: number;
  onClick: () => void;
  onArchiveDump: (entry: DumpEntry) => void;
}) {
  const { ref, isOver, isValidTarget } = useDropTarget({
    id: 'sanctuary:tab:archive',
    mode: 'container',
    priority: 10,
    accepts: (p) => p.kind === 'dump_entry',
    getLabel: () => '🗂️ Archiver cette pensée',
    onDrop: (p) => {
      if (p.kind === 'dump_entry') onArchiveDump(p.entry);
    },
  });

  return (
    <button
      ref={ref}
      type="button"
      aria-pressed={active}
      data-testid="sanctuary-tab-archive"
      onClick={onClick}
      className={`nooki-header-tab nooki-a11y-focus py-1 rounded-lg font-medium transition-all cursor-pointer ${
        isOver
          ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-2 ring-[var(--accent)]'
          : isValidTarget
            ? 'ring-1 ring-dashed ring-[var(--accent)]/60 text-[var(--text-primary)]'
            : active
              ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
      }`}
    >
      Archives ({count})
    </button>
  );
}

export function SanctuaryView({
  allSpaces,
  refreshSignal,
  isStandaloneWindow,
  pendingProjectDrop,
  onConsumePendingProjectDrop,
  onDetachZen,
  onToast,
}: SanctuaryViewProps) {
  const { openContextMenu } = useContextMenu();
  const [entries, setEntries] = useState<DumpEntry[]>([]);
  const [tab, setTab] = useState<'release' | 'sort' | 'archive'>('release');
  const [draft, setDraft] = useState('');
  const [category, setCategory] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [savedPulse, setSavedPulse] = useState(false);

  // Triage modal state (Grimoire OR Project Doc/ADR OR Project Task!)
  const [triageTarget, setTriageTarget] = useState<DumpEntry | null>(null);
  const [destKind, setDestKind] = useState<'grimoire' | 'project_doc' | 'project_task'>('grimoire');
  const [targetSpaceId, setTargetSpaceId] = useState('');
  const [sectionDir, setSectionDir] = useState('docs/04-decisions');
  const [destTitle, setDestTitle] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiSuggestion, setAiSuggestion] = useState<DumpTriageSuggestion | null>(null);
  const [moving, setMoving] = useState(false);

  const grimoires = useMemo(
    () => allSpaces.filter((s) => s.kind === 'grimoire'),
    [allSpaces]
  );
  const projects = useMemo(
    () => allSpaces.filter((s) => s.kind === 'project'),
    [allSpaces]
  );

  const loadEntries = useCallback(async () => {
    try {
      const list = await api.listDumpEntries();
      setEntries(list);
    } catch (e) {
      onToast(String(e));
    }
  }, [onToast]);

  useEffect(() => {
    void loadEntries();
  }, [loadEntries, refreshSignal]);

  const openEntries = useMemo(() => entries.filter((e) => e.status === 'open'), [entries]);
  const archivedEntries = useMemo(() => entries.filter((e) => e.status !== 'open'), [entries]);

  const handleDrop = async () => {
    if (!draft.trim() || submitting) return;
    setSubmitting(true);
    try {
      await api.addDumpEntry(draft.trim(), category.trim() || undefined);
      setDraft('');
      setSavedPulse(true);
      await loadEntries();
      window.setTimeout(() => setSavedPulse(false), 2000);
    } catch (e) {
      onToast(String(e));
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!pendingProjectDrop) return;
    const { entry, projectId } = pendingProjectDrop;
    setTriageTarget(entry);
    setAiSuggestion(null);
    setDestTitle(entry.content.split('\n')[0].slice(0, 56));
    setDestKind('project_doc');
    setTargetSpaceId(projectId);
    onConsumePendingProjectDrop?.();
  }, [pendingProjectDrop, onConsumePendingProjectDrop]);

  const openTriage = (entry: DumpEntry) => {
    setTriageTarget(entry);
    setAiSuggestion(null);
    const defaultTitle = entry.content.split('\n')[0].slice(0, 56);
    setDestTitle(defaultTitle);
    if (grimoires.length > 0) {
      setDestKind('grimoire');
      setTargetSpaceId(grimoires[0].id);
    } else if (projects.length > 0) {
      setDestKind('project_doc');
      setTargetSpaceId(projects[0].id);
    }
  };

  const askNookiAiTriage = async () => {
    if (!triageTarget) return;
    setAiLoading(true);
    try {
      const suggestion = await api.suggestDumpTriageAi(triageTarget.content);
      setAiSuggestion(suggestion);
      setDestTitle(suggestion.suggested_title);
      if (suggestion.suggested_action === 'project_doc' && projects.length > 0) {
        setDestKind('project_doc');
        setTargetSpaceId(
          projects.find((p) => p.id === suggestion.target_space_id)?.id ?? projects[0].id
        );
        if (suggestion.target_section) setSectionDir(suggestion.target_section);
      } else if (suggestion.suggested_action === 'project_task' && projects.length > 0) {
        setDestKind('project_task');
        setTargetSpaceId(
          projects.find((p) => p.id === suggestion.target_space_id)?.id ?? projects[0].id
        );
      } else if (grimoires.length > 0) {
        setDestKind('grimoire');
        setTargetSpaceId(
          grimoires.find((g) => g.id === suggestion.target_space_id)?.id ?? grimoires[0].id
        );
      }
    } catch (e) {
      onToast(String(e));
    } finally {
      setAiLoading(false);
    }
  };

  const confirmTriage = async () => {
    if (!triageTarget || !targetSpaceId) return;
    setMoving(true);
    try {
      if (destKind === 'grimoire') {
        await api.moveDumpEntryToGrimoire({
          entryFilePath: triageTarget.filePath,
          targetGrimoireId: targetSpaceId,
          mode: 'new_note',
          newNoteTitle: destTitle.trim() || undefined,
        });
        onToast('Pensée rangée dans le Grimoire ✨');
      } else {
        await api.moveDumpEntryToProjectDoc({
          entryFilePath: triageTarget.filePath,
          projectId: targetSpaceId,
          sectionDir,
          title: destTitle.trim(),
          asTask: destKind === 'project_task',
        });
        onToast(
          destKind === 'project_task'
            ? 'Pensée transformée en tâche projet ✅'
            : 'Pensée transformée en page Doc / ADR 📚'
        );
      }
      setTriageTarget(null);
      await loadEntries();
    } catch (e) {
      onToast(String(e));
    } finally {
      setMoving(false);
    }
  };

  return (
    <div
      className="flex-1 h-full flex flex-col overflow-hidden"
      style={{
        background: 'radial-gradient(circle at 80% 10%, var(--zen-glow), transparent 45%), var(--bg-zen)',
      }}
    >
      {/* Calm Zen Header — uniform h-[52px] collision-proof grid */}
      <header
        className="nooki-workspace-header h-[52px] px-4 border-b shrink-0 select-none"
        style={{
          backgroundColor: 'var(--bg-surface)',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-center gap-2 min-w-0 overflow-hidden">
          <Moon className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span className="font-semibold text-[13.5px] tracking-tight truncate">
            Sas de décharge mentale
          </span>
          <span
            className="nooki-header-kbd px-2 py-0.5 rounded-full text-[11px] font-medium shrink-0"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            {openEntries.length} à trier
          </span>
        </div>

        <nav
          aria-label="Vues du Sas"
          className="nooki-header-nav inline-flex p-1 rounded-xl border text-xs justify-self-center gap-0.5"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          {(
            [
              ['release', 'Déposer'],
              ['sort', `Trier (${openEntries.length})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`nooki-header-tab nooki-a11y-focus py-1 rounded-lg font-medium transition-all cursor-pointer ${
                tab === id
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {label}
            </button>
          ))}
          <ArchiveTabDropButton
            active={tab === 'archive'}
            count={archivedEntries.length}
            onClick={() => setTab('archive')}
            onArchiveDump={(entry) => {
              void api.updateDumpEntryStatus(entry.filePath, 'archived').then(() => {
                onToast('Pensée archivée 🗂️');
                void loadEntries();
              });
            }}
          />
        </nav>

        <div className="flex items-center justify-end gap-1.5 shrink-0 justify-self-end">
          {!isStandaloneWindow && onDetachZen && (
            <button
              type="button"
              onClick={onDetachZen}
              title="Ouvrir le Sas dans une fenêtre Zen séparée"
              aria-label="Ouvrir le Sas dans une fenêtre Zen séparée"
              className="min-w-8 h-8 inline-flex items-center justify-center gap-1.5 px-2.5 rounded-lg text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
              <span className="nooki-header-label-md">Fenêtre Zen</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto scroller px-6 py-8">
        <div className="max-w-2xl mx-auto flex flex-col gap-6">
          {tab === 'release' && (
            <>
              <div className="text-center flex flex-col gap-1.5">
                <h1 className="text-2xl font-semibold tracking-tight">
                  Pose ce qui tourne dans ta tête 🔮
                </h1>
                <p className="text-sm text-[var(--text-secondary)]">
                  Sans pression, sans mise en forme. Tu pourras trier vers un Grimoire, une ADR
                  projet ou une tâche quand tu seras prête.
                </p>
              </div>

              <div
                className="rounded-2xl border p-4 flex flex-col gap-3 shadow-sm"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-subtle)' }}
              >
                <textarea
                  rows={5}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault();
                      void handleDrop();
                    }
                  }}
                  placeholder="Une idée tardive, un souci, une piste d'architecture pour un projet…"
                  className="w-full bg-transparent text-sm leading-relaxed outline-none resize-none placeholder:text-[var(--text-muted)]"
                  style={{ fontFamily: 'var(--font-reading)' }}
                />
                <div className="flex items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <input
                    type="text"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Catégorie optionnelle (idée, jeu, perso…)"
                    className="flex-1 bg-transparent text-xs outline-none text-[var(--text-secondary)]"
                  />
                  <button
                    type="button"
                    disabled={!draft.trim() || submitting}
                    onClick={() => void handleDrop()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-45 cursor-pointer"
                    style={{ background: 'var(--brand-gradient)' }}
                  >
                    {savedPulse ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        Déposé
                      </>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        Déposer (⌘↵)
                      </>
                    )}
                  </button>
                </div>
              </div>

              {openEntries.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-muted)]">
                    <span>Déposées récemment</span>
                    {!isStandaloneWindow && (
                      <span className="text-[11px] font-normal opacity-80">
                        Glisse vers un Grimoire ou un Projet dans la barre latérale
                      </span>
                    )}
                  </div>
                  {openEntries.slice(0, 4).map((e) => (
                    <DraggableDumpCard
                      key={e.id}
                      entry={e}
                      onContextMenu={(ev) => {
                        const items: ContextMenuItem[] = [
                          {
                            type: 'item',
                            id: 'triage',
                            label: 'Trier / Ranger…',
                            icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                            onSelect: () => openTriage(e),
                          },
                          {
                            type: 'item',
                            id: 'copy',
                            label: 'Copier le texte',
                            icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
                            onSelect: () => {
                              void writeClipboardText(e.content)
                                .then(() => onToast('Pensée copiée'))
                                .catch(() => {});
                            },
                          },
                          { type: 'separator' },
                          {
                            type: 'item',
                            id: 'archive',
                            label: 'Archiver cette pensée',
                            icon: <Archive className="w-3.5 h-3.5" aria-hidden="true" />,
                            onSelect: () => {
                              void api
                                .updateDumpEntryStatus(e.filePath, 'archived')
                                .then(() => loadEntries());
                            },
                          },
                        ];
                        openContextMenu(ev, items, { ariaLabel: 'Actions de la pensée' });
                      }}
                      className="group rounded-xl border px-3.5 py-3 text-sm text-[var(--text-secondary)] flex items-start justify-between gap-3 hover:border-[var(--border-strong)] transition-colors"
                      style={{
                        backgroundColor: 'var(--bg-surface)',
                        borderColor: 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-start gap-2 min-w-0 flex-1">
                        <GripVertical
                          className="dnd-handle w-4 h-4 mt-0.5 text-[var(--text-muted)] opacity-45 group-hover:opacity-100 shrink-0"
                          aria-hidden="true"
                        />
                        <p
                          className="whitespace-pre-wrap leading-relaxed min-w-0"
                          style={{ fontFamily: 'var(--font-reading)' }}
                        >
                          {e.content}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => openTriage(e)}
                        className="shrink-0 px-2.5 py-1 rounded-lg text-xs border hover:bg-[var(--bg-elevated)] text-[var(--accent)] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        Trier
                      </button>
                    </DraggableDumpCard>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === 'sort' && (
            <div className="flex flex-col gap-3">
              {openEntries.length > 0 && !isStandaloneWindow && (
                <div className="text-xs text-[var(--text-muted)] px-1">
                  Astuce : glisse une carte directement sur un Grimoire, un Projet du rail ou sur l’onglet Archives.
                </div>
              )}
              {openEntries.length === 0 ? (
                <div className="text-center py-12 text-sm text-[var(--text-muted)]">
                  Tout est trié — esprit léger ✨
                </div>
              ) : (
                openEntries.map((e) => (
                  <DraggableDumpCard
                    key={e.id}
                    entry={e}
                    onContextMenu={(ev) => {
                      const items: ContextMenuItem[] = [
                        {
                          type: 'item',
                          id: 'triage',
                          label: 'Ranger (Grimoire / Projet / Tâche)…',
                          icon: <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />,
                          onSelect: () => openTriage(e),
                        },
                        {
                          type: 'item',
                          id: 'copy',
                          label: 'Copier le texte',
                          icon: <Copy className="w-3.5 h-3.5" aria-hidden="true" />,
                          onSelect: () => {
                            void writeClipboardText(e.content)
                              .then(() => onToast('Pensée copiée'))
                              .catch(() => {});
                          },
                        },
                        { type: 'separator' },
                        {
                          type: 'item',
                          id: 'archive',
                          label: 'Archiver cette pensée',
                          icon: <Archive className="w-3.5 h-3.5" aria-hidden="true" />,
                          onSelect: () => {
                            void api
                              .updateDumpEntryStatus(e.filePath, 'archived')
                              .then(() => loadEntries());
                          },
                        },
                      ];
                      openContextMenu(ev, items, { ariaLabel: 'Actions de la pensée' });
                    }}
                    className="group rounded-2xl border p-4 flex flex-col gap-3 hover:border-[var(--border-strong)] transition-colors"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1.5">
                        <GripVertical
                          className="dnd-handle w-3.5 h-3.5 opacity-50 group-hover:opacity-100"
                          aria-hidden="true"
                        />
                        {new Date(e.createdAt).toLocaleString()}
                      </span>
                      {e.category && (
                        <span
                          className="px-2 py-0.5 rounded-full text-[var(--accent)]"
                          style={{ backgroundColor: 'var(--accent-soft)' }}
                        >
                          #{e.category}
                        </span>
                      )}
                    </div>
                    <p className="text-sm whitespace-pre-wrap leading-relaxed">{e.content}</p>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openTriage(e)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium text-white cursor-pointer"
                        style={{ backgroundColor: 'var(--accent-strong)' }}
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Ranger (Grimoire / Projet / Tâche)
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateDumpEntryStatus(e.filePath, 'archived');
                          await loadEntries();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                        style={{ borderColor: 'var(--border-subtle)' }}
                      >
                        <Archive className="w-3.5 h-3.5" />
                        Laisser aller
                      </button>
                    </div>
                  </DraggableDumpCard>
                ))
              )}
            </div>
          )}

          {tab === 'archive' && (
            <div className="flex flex-col gap-2.5">
              {archivedEntries.length === 0 ? (
                <div className="text-center py-12 text-sm text-[var(--text-muted)]">
                  Aucune archive pour le moment.
                </div>
              ) : (
                archivedEntries.map((e) => (
                  <div
                    key={e.id}
                    className="rounded-xl border p-3.5 flex items-start justify-between gap-3 opacity-80"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      borderColor: 'var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {e.status === 'moved' && e.movedTo ? `Rangée → ${e.movedTo}` : 'Archivée'}
                      </div>
                      <p className="text-xs mt-1 whitespace-pre-wrap">{e.content}</p>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.updateDumpEntryStatus(e.filePath, 'open');
                        await loadEntries();
                      }}
                      title="Remettre dans les pensées ouvertes"
                      className="p-1.5 rounded-lg hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* KILLER SYNERGY #2: Triage Modal (Grimoire OR Project Doc/ADR OR Project Task + Nooki AI) */}
      <Modal
        open={Boolean(triageTarget)}
        onClose={() => setTriageTarget(null)}
        title="Ranger cette pensée"
        maxWidth="max-w-lg"
      >
        {triageTarget && (
          <div className="p-5 flex flex-col gap-4 text-xs">
            <div
              className="rounded-xl border p-3 text-[var(--text-secondary)] max-h-28 overflow-y-auto whitespace-pre-wrap"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              {triageTarget.content}
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-secondary)]">Destination</span>
              <button
                type="button"
                disabled={aiLoading}
                onClick={() => void askNookiAiTriage()}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg font-medium border hover:bg-[var(--bg-elevated)] text-[var(--accent)] cursor-pointer disabled:opacity-50"
                style={{ borderColor: 'var(--border-strong)' }}
              >
                {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wand2 className="w-3.5 h-3.5" />}
                Suggérer avec Nooki IA
              </button>
            </div>

            {aiSuggestion && (
              <div
                className="rounded-xl border px-3 py-2 text-[11px]"
                style={{ backgroundColor: 'var(--accent-soft)', borderColor: 'var(--border-strong)' }}
              >
                Suggestion ({aiSuggestion.model_used}) : <strong>{aiSuggestion.suggested_action}</strong> · #
                {aiSuggestion.suggested_category}
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  ['grimoire', 'Note Grimoire', BookOpen],
                  ['project_doc', 'Doc / ADR Projet', FolderGit2],
                  ['project_task', 'Tâche Projet', Check],
                ] as const
              ).map(([id, label, Icon]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setDestKind(id);
                    const list = id === 'grimoire' ? grimoires : projects;
                    setTargetSpaceId(list[0]?.id ?? '');
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border font-medium cursor-pointer ${
                    destKind === id
                      ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]'
                      : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)]'
                  }`}
                  style={{ borderColor: destKind === id ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            <select
              value={targetSpaceId}
              onChange={(e) => setTargetSpaceId(e.target.value)}
              className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {(destKind === 'grimoire' ? grimoires : projects).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.emoji || (s.kind === 'project' ? '📚' : '📓')} {s.name}
                </option>
              ))}
            </select>

            {destKind === 'project_doc' && (
              <select
                value={sectionDir}
                onChange={(e) => setSectionDir(e.target.value)}
                className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="docs/01-overview">docs/01-overview (Vision & Specs)</option>
                <option value="docs/02-architecture">docs/02-architecture</option>
                <option value="docs/03-guides">docs/03-guides</option>
                <option value="docs/04-decisions">docs/04-decisions (ADR)</option>
                <option value="docs/05-reference">docs/05-reference</option>
              </select>
            )}

            {destKind !== 'project_task' && (
              <input
                type="text"
                value={destTitle}
                onChange={(e) => setDestTitle(e.target.value)}
                placeholder="Titre de la note / page…"
                className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)]"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            )}

            <button
              type="button"
              disabled={!targetSpaceId || moving}
              onClick={() => void confirmTriage()}
              className="self-end px-4 py-2 rounded-xl font-semibold text-white disabled:opacity-45 cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              {moving ? 'Déplacement…' : 'Ranger maintenant'}
            </button>
          </div>
        )}
      </Modal>
    </div>
  );
}
