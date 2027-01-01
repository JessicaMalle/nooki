import { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useI18n } from '@/i18n';
import { api } from '@/lib/tauri';
import type { RepoSummary } from '@/types';

const ENGINEERING_SECTIONS = [
  { id: '01-overview', label: '01-overview', title: 'Overview', icon: '✨' },
  { id: '02-architecture', label: '02-architecture', title: 'Architecture', icon: '🏗️' },
  { id: '03-guides', label: '03-guides', title: 'Guides', icon: '🧭' },
  { id: '04-decisions', label: '04-decisions', title: 'Decisions (ADR)', icon: '⚖️' },
  { id: '05-reference', label: '05-reference', title: 'Reference', icon: '📖' },
];

const PRODUCT_TECH_SECTIONS = [
  { id: '01-produit-prd', label: '01-produit-prd', title: 'Vision Produit & Specs (PRD)', icon: '🎯' },
  { id: '02-parcours-ux', label: '02-parcours-ux', title: 'Parcours Utilisateur & Design', icon: '🎨' },
  { id: '03-architecture', label: '03-architecture', title: 'Architecture & Stack Tech', icon: '🏗️' },
  { id: '04-guides', label: '04-guides', title: 'Guides & Opérations', icon: '🧭' },
  { id: '05-releases', label: '05-releases', title: 'Décisions & Release Notes', icon: '🚀' },
];

interface InitDocNookModalProps {
  open: boolean;
  repo: RepoSummary;
  onClose: () => void;
  onInitialized: () => void;
}

export function InitDocNookModal({ open, repo, onClose, onInitialized }: InitDocNookModalProps) {
  const { t } = useI18n();
  const [templateKind, setTemplateKind] = useState<'product_tech' | 'engineering'>('product_tech');
  const activeSections =
    templateKind === 'product_tech' ? PRODUCT_TECH_SECTIONS : ENGINEERING_SECTIONS;
  const [name, setName] = useState(repo.name);
  const [icon, setIcon] = useState(repo.icon || '📚');
  const [description, setDescription] = useState(repo.description || '');
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(PRODUCT_TECH_SECTIONS.map((s) => s.id))
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submitRequestRef = useRef(0);
  const submittingRef = useRef(false);

  useEffect(() => {
    submitRequestRef.current += 1;
    submittingRef.current = false;
    setSubmitting(false);
    return () => {
      submitRequestRef.current += 1;
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setName(repo.name);
      setIcon(repo.icon || '📚');
      setDescription(repo.description || '');
      setTemplateKind('product_tech');
      setSelected(new Set(PRODUCT_TECH_SECTIONS.map((s) => s.id)));
      setError(null);
    }
  }, [open, repo.id, repo.name, repo.icon, repo.description]);

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSubmit = async () => {
    if (submittingRef.current || selected.size === 0) return;
    const requestId = ++submitRequestRef.current;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      await api.initDocNook({
        repoId: repo.id,
        name: name.trim() || repo.name,
        icon: icon.trim() || '📚',
        description: description.trim(),
        sectionIds: Array.from(selected),
      });
      if (requestId !== submitRequestRef.current) return;
      onInitialized();
      onClose();
    } catch (e) {
      if (requestId === submitRequestRef.current) setError(String(e));
    } finally {
      if (requestId === submitRequestRef.current) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={t.initModal.title} maxWidthClass="w-[560px]">
      <div className="p-6 space-y-4 overflow-y-auto scroller">
        <p className="text-sm text-[var(--text-secondary)]">{t.initModal.subtitle}</p>

        <div className="grid grid-cols-[84px_1fr] gap-3">
          <div>
            <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
              {t.initModal.projectIcon}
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
              {t.initModal.projectName}
            </label>
            <input
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
              style={{ borderColor: 'var(--border-subtle)' }}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">
            {t.initModal.projectDesc}
          </label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border text-sm bg-[var(--bg-canvas)]"
            style={{ borderColor: 'var(--border-subtle)' }}
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <label className="block text-xs font-medium text-[var(--text-secondary)]">
              {t.initModal.sectionsLabel}
            </label>
            <div
              className="inline-flex p-0.5 rounded-lg border text-[11px]"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <button
                type="button"
                onClick={() => {
                  setTemplateKind('product_tech');
                  setSelected(new Set(PRODUCT_TECH_SECTIONS.map((s) => s.id)));
                }}
                className={`px-2 py-0.5 rounded-md font-medium cursor-pointer ${
                  templateKind === 'product_tech'
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Produit & Tech
              </button>
              <button
                type="button"
                onClick={() => {
                  setTemplateKind('engineering');
                  setSelected(new Set(ENGINEERING_SECTIONS.map((s) => s.id)));
                }}
                className={`px-2 py-0.5 rounded-md font-medium cursor-pointer ${
                  templateKind === 'engineering'
                    ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Ingénierie standard
              </button>
            </div>
          </div>
          <div className="space-y-1.5">
            {activeSections.map((sec) => {
              const checked = selected.has(sec.id);
              return (
                <label
                  key={sec.id}
                  className="flex items-center justify-between p-2.5 rounded-xl border cursor-pointer bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)]"
                  style={{ borderColor: checked ? 'var(--accent)' : 'var(--border-subtle)' }}
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(sec.id)}
                      className="w-4 h-4"
                    />
                    <span>{sec.icon}</span>
                    <span className="text-sm font-medium">{sec.title}</span>
                  </div>
                  <span className="text-xs font-mono text-[var(--text-muted)]">
                    docs/{sec.label}/
                  </span>
                </label>
              );
            })}
          </div>
        </div>

        {error && (
          <div className="text-xs px-3 py-2 rounded-lg border text-[var(--status-danger)]" style={{ borderColor: 'var(--status-danger)' }}>
            {error}
          </div>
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
            disabled={submitting || selected.size === 0}
            onClick={handleSubmit}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium text-white disabled:opacity-45 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)' }}
          >
            <Sparkles className="w-4 h-4" />
            {submitting ? t.common.loading : t.initModal.submit}
          </button>
        </div>
      </div>
    </Modal>
  );
}
