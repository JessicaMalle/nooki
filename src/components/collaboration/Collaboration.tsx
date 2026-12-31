import { useCallback, useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Users } from 'lucide-react';
import { Teams } from './Teams';
import { BoardLink } from './BoardLink';
import { Modal } from '@/components/ui/Modal';
import { primary, action } from '@/components/forge/ConnectAccount';

export function Collaboration({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [port, setPort] = useState(7490);
  const [origin, setOrigin] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const host = useCallback(
    async (action: string) => {
      setBusy(true);
      setMessage('');
      try {
        const result = await invoke<string | null>('collaboration_host', {
          action,
          port,
          origin: origin.trim() || null,
        });
        if (action === 'backup') setMessage('Sauvegarde créée · ' + result);
        else setAddress(result);
      } catch (e) {
        setMessage(String(e));
      } finally {
        setBusy(false);
      }
    },
    [port, origin]
  );
  useEffect(() => {
    if (open) void host('status');
  }, [open, host]);
  return (
    <>
      <button
        className="shrink-0 flex items-center gap-1 text-[var(--accent)]"
        onClick={() => setOpen(true)}
        title="Collaboration"
      >
        <Users size={15} /> Équipe
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Collaboration"
        maxWidthClass="w-[900px] max-w-[96vw]"
      >
        <div
          className="space-y-4 p-5 text-sm overflow-y-auto max-h-[78vh]"
          data-project={projectId}
        >
          <details open={!address} className="rounded-xl border p-3 border-[var(--border-subtle)]">
            <summary className="cursor-pointer font-medium">
              Héberger sur cet ordinateur · {address ?? 'Arrêté'}
            </summary>
            <div className="flex items-center gap-3 mt-3 flex-wrap">
              {address ? (
                <>
                  <button className={action} disabled={busy} onClick={() => void host('backup')}>
                    Sauvegarder
                  </button>
                  <button className={action} disabled={busy} onClick={() => void host('stop')}>
                    Arrêter le serveur
                  </button>
                </>
              ) : (
                <>
                  <label>
                    Port{' '}
                    <input
                      className="w-20 p-1 rounded bg-[var(--bg-elevated)]"
                      type="number"
                      min={1024}
                      max={65535}
                      value={port}
                      onChange={(e) => setPort(Number(e.target.value))}
                    />
                  </label>
                  <input
                    aria-label="Origine HTTPS du proxy"
                    className="flex-1 p-1 rounded bg-[var(--bg-elevated)]"
                    placeholder="Origine HTTPS du proxy (facultatif)"
                    value={origin}
                    onChange={(e) => setOrigin(e.target.value)}
                  />
                  <button
                    className={primary}
                    disabled={busy || port < 1024 || port > 65535}
                    onClick={() => void host('start')}
                  >
                    Démarrer
                  </button>
                </>
              )}
            </div>
            <p className="mt-2 text-xs text-[var(--text-secondary)]">
              Écoute sur 127.0.0.1. Pour les autres appareils, configure un proxy HTTPS vers ce
              port. Quitter Nooki interrompt le service.
            </p>
          </details>
          {message && (
            <p role="status" className="break-all">
              {message}
            </p>
          )}
          <Teams address={address} projectId={projectId} />
          {open && <BoardLink localId={projectId} />}
        </div>
      </Modal>
    </>
  );
}
