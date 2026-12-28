import { useState } from 'react';
import { Bot, Check, Copy, Download, X } from 'lucide-react';
import { api } from '@/lib/tauri';
import type { Locale, SkillInstallTarget } from '@/types';

interface AgentSkillModalProps {
  open: boolean;
  spaceId: string;
  projectPath: string;
  locale: Locale;
  onClose: () => void;
  onToast: (msg: string) => void;
}

const MCP_TOOLS_LIST = [
  { name: 'get_ticket_board', desc: 'Colonnes, WIP, sprints, filtres (`only_ready: true`)' },
  { name: 'get_ticket', desc: 'Ticket complet + bloqueurs + RepoMap AST focalisé' },
  { name: 'claim_ticket', desc: 'Pose le verrou agent, assigne et passe en En cours' },
  { name: 'update_ticket', desc: 'Mise à jour partielle & cochage de critères' },
  { name: 'move_ticket', desc: 'Changement de colonne avec commentaire et alerte WIP' },
  { name: 'add_ticket_comment', desc: 'Notes, questions ou signalement de blocage' },
  { name: 'complete_ticket', desc: 'Rapport d’implémentation, libère verrou, détecte drift doc' },
  { name: 'create_ticket', desc: 'Découpage en sous-tickets ou création de bug suivi' },
];

const INSTALL_TARGETS: Array<{ target: SkillInstallTarget; label: string; path: string }> = [
  { target: 'agents', label: 'Antigravity / Codex / Universel', path: '.agents/skills/nooki-tickets/SKILL.md' },
  { target: 'claude', label: 'Claude Code', path: '.claude/skills/nooki-tickets/SKILL.md' },
  { target: 'cursor', label: 'Cursor', path: '.cursor/rules/nooki-tickets.mdc' },
];

export function AgentSkillModal({
  open,
  spaceId,
  projectPath,
  locale,
  onClose,
  onToast,
}: AgentSkillModalProps) {
  const [installedPaths, setInstalledPaths] = useState<Record<string, string>>({});
  const [busyTarget, setBusyTarget] = useState<string | null>(null);

  if (!open) return null;

  const mcpSnippet = JSON.stringify(
    {
      mcpServers: {
        nooki: {
          command: 'nooki',
          args: ['--path', projectPath, 'mcp'],
        },
      },
    },
    null,
    2
  );

  const handleInstall = async (target: SkillInstallTarget) => {
    setBusyTarget(target);
    try {
      const relPath = await api.ticketsInstallAgentSkill(spaceId, target);
      setInstalledPaths((prev) => ({ ...prev, [target]: relPath }));
      onToast(`Skill installé : ${relPath}`);
    } catch (e) {
      onToast(String(e));
    } finally {
      setBusyTarget(null);
    }
  };

  const handleCopySkill = async () => {
    try {
      const md = await api.ticketsGetAgentSkill(locale);
      await navigator.clipboard.writeText(md);
      onToast('SKILL.md copié dans le presse-papiers');
    } catch (e) {
      onToast(String(e));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Agents IA & Skill MCP nooki-tickets"
        className="w-full max-w-2xl max-h-[90vh] rounded-2xl border shadow-2xl flex flex-col overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', borderColor: 'var(--border-strong)' }}
      >
        <header
          className="px-5 py-3.5 border-b flex items-center justify-between shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Bot className="w-4 h-4 text-[var(--accent)]" />
            Agents IA & Skill MCP <code>nooki-tickets</code>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-[var(--bg-elevated)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto scroller p-5 flex flex-col gap-5 text-xs">
          {/* Install buttons */}
          <section className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-[var(--text-primary)]">
                Installer le skill dans ce dépôt (1 clic)
              </h3>
              <button
                type="button"
                onClick={() => void handleCopySkill()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Copy className="w-3 h-3" />
                Copier SKILL.md
              </button>
            </div>

            <div className="flex flex-col gap-2">
              {INSTALL_TARGETS.map((item) => {
                const done = Boolean(installedPaths[item.target]);
                return (
                  <div
                    key={item.target}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl border bg-[var(--bg-canvas)]"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)]">{item.label}</div>
                      <div className="font-mono text-[10.5px] text-[var(--text-muted)] truncate">
                        {item.path}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busyTarget === item.target}
                      onClick={() => void handleInstall(item.target)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-semibold text-white cursor-pointer shrink-0 disabled:opacity-50"
                      style={{
                        backgroundColor: done ? 'var(--status-success)' : 'var(--accent-strong)',
                      }}
                    >
                      {done ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
                      {done ? 'Installé' : 'Installer'}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Tools list */}
          <section className="flex flex-col gap-2">
            <h3 className="font-semibold text-[var(--text-primary)]">
              8 outils MCP tickets exposés par <code>nooki mcp</code>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {MCP_TOOLS_LIST.map((tool) => (
                <div
                  key={tool.name}
                  className="p-2.5 rounded-xl border bg-[var(--bg-canvas)]"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <code className="text-[11px] font-semibold text-[var(--accent)]">
                    {tool.name}
                  </code>
                  <p className="text-[10.5px] text-[var(--text-muted)] mt-0.5">{tool.desc}</p>
                </div>
              ))}
            </div>
          </section>

          {/* MCP JSON snippet */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-[var(--text-primary)]">
                Configuration MCP (Claude Code / Cursor / Codex)
              </h3>
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard.writeText(mcpSnippet);
                  onToast('Configuration MCP copiée');
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                <Copy className="w-3 h-3" />
                Copier JSON
              </button>
            </div>
            <pre
              className="p-3 rounded-xl border font-mono text-[11px] overflow-x-auto bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            >
              {mcpSnippet}
            </pre>
          </section>
        </div>

        <footer
          className="px-5 py-3 border-t flex justify-end shrink-0"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl text-xs font-medium bg-[var(--bg-elevated)] cursor-pointer"
          >
            Fermer
          </button>
        </footer>
      </div>
    </div>
  );
}
