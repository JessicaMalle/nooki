import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import {
  Bot,
  Check,
  CheckSquare,
  ChevronDown,
  Copy,
  FileCode2,
  GitBranch,
  Link2,
  Lock,
  MessageSquare,
  Plus,
  Send,
  Sparkles,
  Terminal as TerminalIcon,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { api } from '@/lib/tauri';
import type {
  BoardConfig,
  Locale,
  Ticket,
  TicketDetail,
  TicketPriority,
  TicketType,
  UpdateTicketInput,
} from '@/types';
import {
  formatShortDate,
  getLabelColor,
  STORY_POINT_OPTIONS,
  TICKET_PRIORITIES,
  TICKET_PRIORITY_META,
  TICKET_TYPE_META,
  TICKET_TYPES,
} from './ticketMeta';

interface TicketDetailDrawerProps {
  spaceId: string;
  detail: TicketDetail;
  config: BoardConfig;
  allTickets: Ticket[];
  locale: Locale;
  bridgeMode?: boolean;
  onClose: () => void;
  onUpdate: (ticketId: string, patch: UpdateTicketInput) => Promise<void>;
  onMove: (ticketId: string, status: string) => Promise<void>;
  onDelete: (ticketId: string, ) => Promise<void>;
  onReleaseLock: (ticketId: string) => Promise<void>;
  onAddComment: (ticketId: string, body: string) => Promise<void>;
  onSelectTicket: (ticketId: string) => void;
  onCopyPrompt: (ticket: Ticket, agent?: string) => Promise<void>;
  onOpenTerminal?: () => void;
  onPrepareInTerminal?: (draft: { title: string; text: string; execute?: boolean }) => void;
  onOpenGit?: () => void;
  onToast: (msg: string) => void;
}

const AGENT_TARGETS = [
  { id: 'antigravity', label: 'Antigravity' },
  { id: 'claude', label: 'Claude Code' },
  { id: 'cursor', label: 'Cursor' },
  { id: 'codex', label: 'Codex' },
  { id: 'agent', label: 'Agent MCP générique' },
];

export function TicketDetailDrawer({
  spaceId,
  detail,
  config,
  allTickets,
  locale,
  bridgeMode = true,
  onClose,
  onUpdate,
  onMove,
  onDelete,
  onReleaseLock,
  onAddComment,
  onSelectTicket,
  onCopyPrompt,
  onOpenTerminal,
  onPrepareInTerminal,
  onOpenGit,
  onToast,
}: TicketDetailDrawerProps) {
  const { ticket, blockers, children, isBlocked } = detail;
  const [titleDraft, setTitleDraft] = useState(ticket.title);
  const [descDraft, setDescDraft] = useState(ticket.description);
  const [descPreview, setDescPreview] = useState(true);
  const [newCriterion, setNewCriterion] = useState('');
  const [newFile, setNewFile] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [branchDraft, setBranchDraft] = useState(ticket.branch ?? '');
  const [assigneeDraft, setAssigneeDraft] = useState(ticket.assignee ?? '');
  const [commentDraft, setCommentDraft] = useState('');
  const [agentMenuOpen, setAgentMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [creatingBranch, setCreatingBranch] = useState(false);

  useEffect(() => {
    setTitleDraft(ticket.title);
    setDescDraft(ticket.description);
    setBranchDraft(ticket.branch ?? '');
    setAssigneeDraft(ticket.assignee ?? '');
    setConfirmDelete(false);
  }, [ticket.id, ticket.title, ticket.description, ticket.branch, ticket.assignee]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (agentMenuOpen) setAgentMenuOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [agentMenuOpen, onClose]);

  const renderedDescHtml = useMemo(() => {
    if (!descDraft.trim()) return '';
    const parsed = marked.parse(descDraft, { async: false });
    return DOMPurify.sanitize(typeof parsed === 'string' ? parsed : '');
  }, [descDraft]);

  const epicCandidates = useMemo(
    () => allTickets.filter((t) => t.id !== ticket.id && t.ticketType === 'epic'),
    [allTickets, ticket.id]
  );

  const blockerCandidates = useMemo(
    () =>
      allTickets.filter(
        (t) => t.id !== ticket.id && !ticket.blockedBy.includes(t.id)
      ),
    [allTickets, ticket.id, ticket.blockedBy]
  );

  const suggestedBranch = useMemo(() => {
    const slug = ticket.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
    const prefix = config.defaultBranchPrefix || 'feat/';
    return `${prefix}${ticket.id}-${slug || 'task'}`;
  }, [config.defaultBranchPrefix, ticket.id, ticket.title]);

  const handleSaveTitle = async () => {
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === ticket.title) {
      setTitleDraft(ticket.title);
      return;
    }
    await onUpdate(ticket.id, { title: trimmed });
  };

  const handleSaveDescription = async () => {
    if (descDraft !== ticket.description) {
      await onUpdate(ticket.id, { description: descDraft });
    }
    setDescPreview(true);
  };

  const handleAddCriterion = async () => {
    const trimmed = newCriterion.trim();
    if (!trimmed) return;
    await onUpdate(ticket.id, {
      acceptanceCriteria: [...ticket.acceptanceCriteria, { text: trimmed, done: false }],
    });
    setNewCriterion('');
  };

  const handleToggleCriterion = async (idx: number) => {
    await onUpdate(ticket.id, { toggleCriterionIndex: idx });
  };

  const handleDeleteCriterion = async (idx: number) => {
    await onUpdate(ticket.id, {
      acceptanceCriteria: ticket.acceptanceCriteria.filter((_, i) => i !== idx),
    });
  };

  const handleAddFile = async () => {
    const trimmed = newFile.trim();
    if (!trimmed || ticket.linkedFiles.includes(trimmed)) {
      setNewFile('');
      return;
    }
    await onUpdate(ticket.id, { linkedFiles: [...ticket.linkedFiles, trimmed] });
    setNewFile('');
  };

  const handleRemoveFile = async (path: string) => {
    await onUpdate(ticket.id, {
      linkedFiles: ticket.linkedFiles.filter((f) => f !== path),
    });
  };

  const handleToggleLabel = async (label: string) => {
    const exists = ticket.labels.includes(label);
    const next = exists
      ? ticket.labels.filter((l) => l !== label)
      : [...ticket.labels, label];
    await onUpdate(ticket.id, { labels: next });
  };

  const handleAddCustomLabel = async () => {
    const clean = newLabel.trim().toLowerCase().replace(/^#/, '');
    if (!clean) return;
    if (!ticket.labels.includes(clean)) {
      await onUpdate(ticket.id, { labels: [...ticket.labels, clean] });
    }
    setNewLabel('');
  };

  const handleCreateGitBranch = async () => {
    const name = (branchDraft.trim() || suggestedBranch);
    setCreatingBranch(true);
    try {
      await api.gitCreateBranch({ name, checkout: true, spaceId });
      await onUpdate(ticket.id, { branch: name });
      setBranchDraft(name);
      onToast(`Branche Git « ${name} » créée et activée`);
    } catch (e) {
      onToast(String(e));
    } finally {
      setCreatingBranch(false);
    }
  };

  const handleSendComment = async () => {
    const trimmed = commentDraft.trim();
    if (!trimmed) return;
    await onAddComment(ticket.id, trimmed);
    setCommentDraft('');
  };

  const typeMeta = TICKET_TYPE_META[ticket.ticketType];
  const TypeIcon = typeMeta.Icon;

  return (
    <div
      className="absolute inset-0 z-30 flex justify-end bg-black/35 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Détail du ticket ${ticket.id}`}
        className="w-full max-w-4xl h-full border-l shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        {/* Top bar */}
        <header
          className="h-[54px] px-5 border-b flex items-center justify-between gap-3 shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span style={{ color: typeMeta.color }} className="shrink-0">
              <TypeIcon className="w-4 h-4" aria-hidden="true" />
            </span>
            <button
              type="button"
              onClick={() => {
                const key = ticket.displayKey ?? ticket.id;
                void navigator.clipboard.writeText(key);
                onToast(`Clé ${key} copiée`);
              }}
              className="inline-flex items-center gap-1 font-mono text-xs font-bold px-2 py-1 rounded-lg hover:bg-[var(--bg-elevated)] cursor-pointer"
              title="Copier la clé du ticket"
            >
              {ticket.displayKey ?? ticket.id}
              <Copy className="w-3 h-3 text-[var(--text-muted)]" />
            </button>

            <select
              aria-label="Type de ticket"
              value={ticket.ticketType}
              onChange={(e) => void onUpdate(ticket.id, { ticketType: e.target.value as TicketType })}
              className="px-2 py-1 rounded-lg border text-xs bg-[var(--bg-canvas)] cursor-pointer"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {TICKET_TYPES.map((tt) => (
                <option key={tt} value={tt}>
                  {locale === 'fr' ? TICKET_TYPE_META[tt].label : TICKET_TYPE_META[tt].labelEn}
                </option>
              ))}
            </select>

            <select
              aria-label="Statut"
              value={ticket.status}
              onChange={(e) => void onMove(ticket.id, e.target.value)}
              className="px-2.5 py-1 rounded-lg border text-xs font-medium bg-[var(--bg-canvas)] cursor-pointer"
              style={{ borderColor: 'var(--border-strong)' }}
            >
              {config.columns.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            {isBlocked && (
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-danger) 15%, transparent)',
                  color: 'var(--status-danger)',
                }}
              >
                <Lock className="w-3 h-3" />
                Bloqué
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 relative shrink-0">
            <button
              type="button"
              onClick={() => setAgentMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--accent-strong)' }}
            >
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Implémenter avec IA</span>
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            </button>

            {agentMenuOpen && (
              <div
                role="menu"
                className="absolute right-10 top-10 z-50 w-68 rounded-xl border p-1.5 shadow-xl text-xs"
                style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
              >
                {onPrepareInTerminal && (
                  <>
                    <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent)]">
                      {bridgeMode ? 'Lancer dans l’Étage Terminal' : 'Étage Terminal (CLI)'}
                    </div>
                    {(
                      [
                        ['claude', 'Claude Code', `claude "Implémente le ticket ${ticket.id} (${ticket.title.replace(/"/g, "'")}) via MCP nooki"`],
                        ['agy', 'Antigravity', `agy "Implémente le ticket ${ticket.id} (${ticket.title.replace(/"/g, "'")}) via MCP nooki"`],
                        ['codex', 'Codex CLI', `codex "Implémente le ticket ${ticket.id} (${ticket.title.replace(/"/g, "'")}) via MCP nooki"`],
                      ] as const
                    ).map(([agentId, label, cliCmd]) => (
                      <button
                        key={`term-${agentId}`}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setAgentMenuOpen(false);
                          void onCopyPrompt(ticket, agentId);
                          onPrepareInTerminal({
                            title: `${label} · ${ticket.id}`,
                            text: cliCmd,
                            execute: false,
                          });
                        }}
                        className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-2 font-medium text-[var(--text-primary)]">
                          <TerminalIcon className="w-3.5 h-3.5 text-[var(--accent)]" />
                          <span>{label}</span>
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          Étage ⌄
                        </span>
                      </button>
                    ))}
                    <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
                  </>
                )}
                <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Copier prompt complet pour…
                </div>
                {AGENT_TARGETS.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAgentMenuOpen(false);
                      void onCopyPrompt(ticket, a.id);
                    }}
                    className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer"
                  >
                    <Bot className="w-3.5 h-3.5 text-[var(--accent)]" />
                    <span>{a.label}</span>
                  </button>
                ))}
                {onOpenTerminal && (
                  <>
                    <div className="my-1 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setAgentMenuOpen(false);
                        onOpenTerminal();
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded-lg hover:bg-[var(--bg-elevated)] flex items-center gap-2 cursor-pointer text-[var(--accent)]"
                    >
                      <TerminalIcon className="w-3.5 h-3.5" />
                      <span>Afficher l&apos;Étage Terminal</span>
                    </button>
                  </>
                )}
              </div>
            )}

            {confirmDelete ? (
              <button
                type="button"
                onClick={() => void onDelete(ticket.id)}
                className="px-2.5 py-1.5 rounded-xl text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--status-danger)' }}
              >
                Confirmer
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                title="Supprimer ce ticket"
                aria-label="Supprimer ce ticket"
                className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main split content */}
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Left: Title, Description, Criteria, Linked Files, Activity */}
          <div className="flex-1 overflow-y-auto scroller p-6 flex flex-col gap-6 min-w-0">
            {/* Title */}
            <input
              type="text"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void handleSaveTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              aria-label="Titre du ticket"
              className="w-full text-xl font-semibold tracking-tight bg-transparent outline-none rounded-lg px-1.5 py-1 -mx-1.5 focus:bg-[var(--bg-elevated)] text-[var(--text-primary)]"
            />

            {/* Description */}
            <section className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Description
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    if (descPreview) setDescPreview(false);
                    else void handleSaveDescription();
                  }}
                  className="text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  {descPreview ? 'Modifier' : 'Aperçu / Enregistrer'}
                </button>
              </div>
              {descPreview ? (
                <div
                  onClick={() => setDescPreview(false)}
                  className="rounded-xl border p-3.5 text-sm leading-relaxed min-h-[76px] cursor-text prose prose-sm max-w-none dark:prose-invert"
                  style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                >
                  {descDraft.trim() ? (
                    <div dangerouslySetInnerHTML={{ __html: renderedDescHtml }} />
                  ) : (
                    <span className="text-xs text-[var(--text-muted)]">
                      Clique pour ajouter une description Markdown…
                    </span>
                  )}
                </div>
              ) : (
                <textarea
                  value={descDraft}
                  onChange={(e) => setDescDraft(e.target.value)}
                  onBlur={() => void handleSaveDescription()}
                  rows={6}
                  autoFocus
                  placeholder="Contexte technique, objectif, contraintes (Markdown supporté)…"
                  className="w-full rounded-xl border p-3 text-sm font-mono bg-[var(--bg-canvas)] outline-none resize-y"
                  style={{ borderColor: 'var(--border-strong)' }}
                />
              )}
            </section>

            {/* Acceptance Criteria */}
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                  <CheckSquare className="w-3.5 h-3.5" />
                  Critères d&apos;acceptation
                </h3>
                {ticket.acceptanceCriteria.length > 0 && (
                  <span className="text-[11px] font-mono text-[var(--text-muted)]">
                    {ticket.acceptanceCriteria.filter((c) => c.done).length}/
                    {ticket.acceptanceCriteria.length}
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                {ticket.acceptanceCriteria.map((crit, idx) => (
                  <div
                    key={`${idx}-${crit.text}`}
                    className="group flex items-start gap-2.5 px-3 py-2 rounded-xl border"
                    style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                  >
                    <input
                      type="checkbox"
                      checked={crit.done}
                      onChange={() => void handleToggleCriterion(idx)}
                      aria-label={crit.text}
                      className="mt-0.5 cursor-pointer"
                    />
                    <span
                      className={`flex-1 text-xs leading-snug ${
                        crit.done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
                      }`}
                    >
                      {crit.text}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCriterion(idx)}
                      aria-label="Supprimer critère"
                      className="opacity-0 group-hover:opacity-100 text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newCriterion}
                    onChange={(e) => setNewCriterion(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleAddCriterion();
                      }
                    }}
                    placeholder="Ajouter un critère d'acceptation…"
                    className="flex-1 px-3 py-1.5 rounded-xl border text-xs bg-[var(--bg-canvas)] outline-none"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <button
                    type="button"
                    disabled={!newCriterion.trim()}
                    onClick={() => void handleAddCriterion()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-40 cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Ajouter
                  </button>
                </div>
              </div>
            </section>

            {/* Linked Files & Git Branch */}
            <section className="flex flex-col gap-2.5">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <FileCode2 className="w-3.5 h-3.5" />
                Fichiers & Branche Git
              </h3>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={branchDraft}
                  onChange={(e) => setBranchDraft(e.target.value)}
                  onBlur={() => {
                    const next = branchDraft.trim() || null;
                    if (next !== ticket.branch) void onUpdate(ticket.id, { branch: next });
                  }}
                  placeholder={suggestedBranch}
                  className="flex-1 px-3 py-1.5 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <button
                  type="button"
                  disabled={creatingBranch}
                  onClick={() => void handleCreateGitBranch()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium hover:bg-[var(--bg-elevated)] cursor-pointer shrink-0 disabled:opacity-50"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <GitBranch className="w-3.5 h-3.5 text-[var(--accent)]" />
                  Créer branche
                </button>
                {onOpenGit && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGit();
                    }}
                    className="px-2.5 py-1.5 rounded-xl border text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] cursor-pointer shrink-0"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    Git
                  </button>
                )}
              </div>

              {ticket.linkedFiles.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ticket.linkedFiles.map((fp) => (
                    <span
                      key={fp}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-mono bg-[var(--bg-canvas)]"
                      style={{ borderColor: 'var(--border-subtle)' }}
                    >
                      {fp}
                      <button
                        type="button"
                        onClick={() => void handleRemoveFile(fp)}
                        className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <div className="flex gap-2">
                <input
                  type="text"
                  value={newFile}
                  onChange={(e) => setNewFile(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleAddFile();
                    }
                  }}
                  placeholder="Lier un chemin source (ex: src/App.tsx)…"
                  className="flex-1 px-3 py-1.5 rounded-xl border text-xs font-mono bg-[var(--bg-canvas)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <button
                  type="button"
                  disabled={!newFile.trim()}
                  onClick={() => void handleAddFile()}
                  className="px-3 py-1.5 rounded-xl border text-xs hover:bg-[var(--bg-elevated)] disabled:opacity-40 cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  Lier
                </button>
              </div>
            </section>

            {/* Children if Epic */}
            {ticket.ticketType === 'epic' && children.length > 0 && (
              <section className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Sous-tickets ({children.length})
                </h3>
                <div className="flex flex-col gap-1.5">
                  {children.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      onClick={() => onSelectTicket(child.id)}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs hover:bg-[var(--bg-elevated)] text-left cursor-pointer"
                      style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
                    >
                      <span className="truncate">
                        <strong className="font-mono text-[var(--text-muted)] mr-2">{child.id}</strong>
                        {child.title}
                      </span>
                      <span className="text-[10.5px] font-mono text-[var(--text-muted)] shrink-0">
                        {child.status}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Activity & Agent Reports */}
            <section className="flex flex-col gap-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5" />
                Activité & Rapports IA ({ticket.comments.length})
              </h3>

              <div className="flex flex-col gap-2.5">
                {ticket.comments.map((c) => {
                  const isReport = c.kind === 'implementation_report';
                  const isClaim = c.kind === 'claimed';
                  return (
                    <div
                      key={c.id}
                      className="rounded-xl border p-3 text-xs flex flex-col gap-1.5"
                      style={{
                        backgroundColor: isReport
                          ? 'color-mix(in srgb, var(--status-success) 8%, var(--bg-canvas))'
                          : isClaim
                            ? 'color-mix(in srgb, var(--status-warning) 8%, var(--bg-canvas))'
                            : 'var(--bg-canvas)',
                        borderColor: isReport
                          ? 'color-mix(in srgb, var(--status-success) 35%, transparent)'
                          : 'var(--border-subtle)',
                      }}
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                          {c.authorKind === 'agent' && (
                            <Bot className="w-3.5 h-3.5 text-[var(--accent)]" />
                          )}
                          {c.author}
                          {isReport && (
                            <span
                              className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold"
                              style={{
                                backgroundColor: 'color-mix(in srgb, var(--status-success) 20%, transparent)',
                                color: 'var(--status-success)',
                              }}
                            >
                              Rapport d&apos;implémentation
                            </span>
                          )}
                        </span>
                        <span className="text-[10.5px] font-mono text-[var(--text-muted)]">
                          {formatShortDate(c.createdAt)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-[var(--text-secondary)] leading-relaxed">
                        {c.body}
                      </p>
                      {(c.filesChanged.length > 0 || c.commits.length > 0) && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {c.filesChanged.map((f) => (
                            <span
                              key={f}
                              className="px-1.5 py-0.5 rounded-md font-mono text-[10px] bg-[var(--bg-elevated)] text-[var(--text-muted)]"
                            >
                              {f}
                            </span>
                          ))}
                          {c.commits.map((sh) => (
                            <span
                              key={sh}
                              className="px-1.5 py-0.5 rounded-md font-mono text-[10px] bg-[var(--accent-soft)] text-[var(--accent)]"
                            >
                              @{sh.slice(0, 8)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={commentDraft}
                  onChange={(e) => setCommentDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendComment();
                    }
                  }}
                  placeholder="Ajouter un commentaire ou une note de revue…"
                  className="flex-1 px-3 py-2 rounded-xl border text-xs bg-[var(--bg-canvas)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
                <button
                  type="button"
                  disabled={!commentDraft.trim()}
                  onClick={() => void handleSendComment()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-white disabled:opacity-40 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent-strong)' }}
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </section>
          </div>

          {/* Right: Metadata Sidebar */}
          <div
            className="w-[270px] shrink-0 border-l overflow-y-auto scroller p-5 flex flex-col gap-4 text-xs"
            style={{ backgroundColor: 'var(--bg-canvas)', borderColor: 'var(--border-subtle)' }}
          >
            {/* Active Agent Lock card */}
            {ticket.agentLock && (
              <div
                className="rounded-xl border p-3 flex flex-col gap-2"
                style={{
                  backgroundColor: 'color-mix(in srgb, var(--status-warning) 10%, transparent)',
                  borderColor: 'var(--status-warning)',
                }}
              >
                <div className="flex items-center gap-1.5 font-semibold text-[var(--status-warning)]">
                  <span className="w-2 h-2 rounded-full bg-[var(--status-warning)] animate-pulse" />
                  Verrouillé par {ticket.agentLock.agent}
                </div>
                <div className="text-[10.5px] font-mono text-[var(--text-muted)]">
                  Depuis {formatShortDate(ticket.agentLock.claimedAt)}
                </div>
                <button
                  type="button"
                  onClick={() => void onReleaseLock(ticket.id)}
                  className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium hover:bg-[var(--bg-surface)] cursor-pointer"
                  style={{ borderColor: 'var(--border-strong)' }}
                >
                  <Unlock className="w-3 h-3" />
                  Libérer le verrou
                </button>
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Priorité
              </span>
              <select
                value={ticket.priority}
                onChange={(e) =>
                  void onUpdate(ticket.id, { priority: e.target.value as TicketPriority })
                }
                className="px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                {TICKET_PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {locale === 'fr' ? TICKET_PRIORITY_META[p].label : TICKET_PRIORITY_META[p].labelEn}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Assigné
              </span>
              <input
                type="text"
                value={assigneeDraft}
                onChange={(e) => setAssigneeDraft(e.target.value)}
                onBlur={() => {
                  const next = assigneeDraft.trim() || null;
                  if (next !== ticket.assignee) void onUpdate(ticket.id, { assignee: next });
                }}
                placeholder="ex: jessica, agent:claude"
                className="px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Sprint
              </span>
              <select
                value={ticket.sprintId ?? ''}
                onChange={(e) =>
                  void onUpdate(ticket.id, { sprintId: e.target.value || null })
                }
                className="px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="">Backlog (aucun)</option>
                {config.sprints.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Epic parent
              </span>
              <select
                value={ticket.epicId ?? ''}
                onChange={(e) => void onUpdate(ticket.id, { epicId: e.target.value || null })}
                className="px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <option value="">Aucun</option>
                {epicCandidates.map((ep) => (
                  <option key={ep.id} value={ep.id}>
                    {ep.id} — {ep.title}
                  </option>
                ))}
              </select>
            </label>

            <div className="flex flex-col gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Story Points
              </span>
              <div className="flex flex-wrap gap-1">
                {STORY_POINT_OPTIONS.map((pts) => (
                  <button
                    key={pts}
                    type="button"
                    onClick={() =>
                      void onUpdate(ticket.id, {
                        storyPoints: ticket.storyPoints === pts ? null : pts,
                      })
                    }
                    className={`w-8 h-7 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer ${
                      ticket.storyPoints === pts
                        ? 'bg-[var(--accent)] text-white border-transparent'
                        : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                    }`}
                    style={{
                      borderColor: ticket.storyPoints === pts ? 'transparent' : 'var(--border-subtle)',
                    }}
                  >
                    {pts}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-1">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Échéance
              </span>
              <input
                type="date"
                value={ticket.dueDate ?? ''}
                onChange={(e) =>
                  void onUpdate(ticket.id, { dueDate: e.target.value || null })
                }
                className="px-2.5 py-1.5 rounded-lg border bg-[var(--bg-surface)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>

            {/* Labels */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Labels
              </span>
              <div className="flex flex-wrap gap-1">
                {config.labels.map((lbl) => {
                  const active = ticket.labels.includes(lbl.name);
                  return (
                    <button
                      key={lbl.name}
                      type="button"
                      onClick={() => void handleToggleLabel(lbl.name)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border cursor-pointer"
                      style={{
                        backgroundColor: active
                          ? `color-mix(in srgb, ${lbl.color} 22%, transparent)`
                          : 'var(--bg-surface)',
                        color: active ? lbl.color : 'var(--text-secondary)',
                        borderColor: active ? lbl.color : 'var(--border-subtle)',
                      }}
                    >
                      {active && <Check className="w-2.5 h-2.5" />}
                      {lbl.name}
                    </button>
                  );
                })}
                {ticket.labels
                  .filter((l) => !config.labels.some((cl) => cl.name === l))
                  .map((lbl) => {
                    const color = getLabelColor(lbl, config);
                    return (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => void handleToggleLabel(lbl)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium border cursor-pointer"
                        style={{
                          backgroundColor: `color-mix(in srgb, ${color} 22%, transparent)`,
                          color,
                          borderColor: color,
                        }}
                      >
                        <Check className="w-2.5 h-2.5" />
                        {lbl}
                      </button>
                    );
                  })}
              </div>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleAddCustomLabel();
                  }
                }}
                placeholder="+ label (Entrée)"
                className="px-2.5 py-1 rounded-lg border text-[11px] bg-[var(--bg-surface)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </div>

            {/* Blocked by */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1">
                <Link2 className="w-3 h-3" />
                Bloqué par
              </span>
              {blockers.map((b) => (
                <div
                  key={b.id}
                  className="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg border bg-[var(--bg-surface)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <button
                    type="button"
                    onClick={() => onSelectTicket(b.id)}
                    className={`truncate text-left cursor-pointer hover:text-[var(--accent)] ${
                      b.done ? 'line-through text-[var(--text-muted)]' : ''
                    }`}
                  >
                    <strong className="font-mono">{b.id}</strong>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdate(ticket.id, {
                        blockedBy: ticket.blockedBy.filter((x) => x !== b.id),
                      })
                    }
                    className="text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
              {blockerCandidates.length > 0 && (
                <select
                  aria-label="Ajouter un bloqueur"
                  value=""
                  onChange={(e) => {
                    if (!e.target.value) return;
                    void onUpdate(ticket.id, {
                      blockedBy: [...ticket.blockedBy, e.target.value],
                    });
                  }}
                  className="px-2 py-1 rounded-lg border text-[11px] bg-[var(--bg-surface)] cursor-pointer"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <option value="">+ Ajouter un bloqueur…</option>
                  {blockerCandidates.map((cand) => (
                    <option key={cand.id} value={cand.id}>
                      {cand.id} — {cand.title.slice(0, 32)}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="mt-auto pt-3 border-t text-[10.5px] font-mono text-[var(--text-muted)] flex flex-col gap-0.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <span>Créé : {formatShortDate(ticket.createdAt)}</span>
              <span>Màj : {formatShortDate(ticket.updatedAt)}</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
