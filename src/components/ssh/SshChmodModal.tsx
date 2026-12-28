import { useEffect, useState } from 'react';
import {
  formatOctalMode,
  formatSymbolicFromOctal,
  parseOctalMode,
} from '@/components/ssh/sshFormat';
import { Modal } from '@/components/ui/Modal';
import type { RemoteDirEntry } from '@/types';

interface SshChmodModalProps {
  open: boolean;
  entry: RemoteDirEntry | null;
  onClose: () => void;
  onApply: (path: string, mode: number) => Promise<void>;
}

const ROWS = [
  { label: 'Propriétaire', bits: [0o400, 0o200, 0o100] },
  { label: 'Groupe', bits: [0o040, 0o020, 0o010] },
  { label: 'Autres', bits: [0o004, 0o002, 0o001] },
] as const;

export function SshChmodModal({ open, entry, onClose, onApply }: SshChmodModalProps) {
  const [mode, setMode] = useState(0o644);
  const [octalText, setOctalText] = useState('0644');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!entry) return;
    const initial = parseOctalMode(entry.permissions_octal ?? '0644') ?? 0o644;
    setMode(initial);
    setOctalText(formatOctalMode(initial));
  }, [entry]);

  const toggleBit = (bit: number) => {
    const next = mode ^ bit;
    setMode(next);
    setOctalText(formatOctalMode(next));
  };

  const handleOctalChange = (val: string) => {
    setOctalText(val);
    const parsed = parseOctalMode(val);
    if (parsed !== null) {
      setMode(parsed);
    }
  };

  const valid = parseOctalMode(octalText) !== null;

  return (
    <Modal open={open} onClose={onClose} title="Permissions POSIX (chmod)" maxWidth="max-w-sm">
      <form
        className="p-5 flex flex-col gap-4 text-xs"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!entry || !valid) return;
          setBusy(true);
          try {
            await onApply(entry.path, mode);
            onClose();
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="font-mono text-[11px] text-[var(--text-muted)] truncate">
          {entry?.path}
        </div>

        <div className="grid grid-cols-4 gap-2 text-center items-center">
          <div />
          <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">Lecture</div>
          <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">Écriture</div>
          <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">Exéc.</div>
          {ROWS.map((row) => (
            <div key={row.label} className="contents">
              <div className="text-left font-medium">{row.label}</div>
              {row.bits.map((bit) => (
                <label key={bit} className="flex items-center justify-center cursor-pointer py-1">
                  <input
                    type="checkbox"
                    checked={(mode & bit) !== 0}
                    onChange={() => toggleBit(bit)}
                  />
                </label>
              ))}
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
          <label className="flex items-center gap-2">
            <span className="text-[var(--text-secondary)]">Octal :</span>
            <input
              type="text"
              value={octalText}
              onChange={(e) => handleOctalChange(e.target.value)}
              className="w-20 px-2.5 py-1.5 rounded-lg border font-mono bg-[var(--bg-elevated)] outline-none"
              style={{
                borderColor: valid ? 'var(--border-subtle)' : 'var(--status-danger)',
              }}
            />
          </label>
          <span className="font-mono text-[var(--accent)]">
            {formatSymbolicFromOctal(mode)}
          </span>
        </div>

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border hover:bg-[var(--bg-elevated)] cursor-pointer"
            style={{ borderColor: 'var(--border-subtle)' }}
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={!valid || busy}
            className="px-4 py-1.5 rounded-lg font-semibold text-white disabled:opacity-40 cursor-pointer"
            style={{ backgroundColor: 'var(--accent-strong)' }}
          >
            Appliquer
          </button>
        </div>
      </form>
    </Modal>
  );
}
