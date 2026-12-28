import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type { SshHostKeyChallenge } from '@/types';

interface SshHostKeyModalProps {
  challenge: SshHostKeyChallenge | null;
  onResolve: (challengeId: string, approved: boolean) => void;
}

export function SshHostKeyModal({ challenge, onResolve }: SshHostKeyModalProps) {
  if (!challenge) return null;

  return (
    <Modal
      open={Boolean(challenge)}
      onClose={() => onResolve(challenge.challenge_id, false)}
      title={
        challenge.mismatch
          ? 'Alerte sécurité — Clé serveur modifiée'
          : 'Vérifier l’empreinte du serveur SSH'
      }
      maxWidth="max-w-lg"
    >
      <div className="p-5 flex flex-col gap-4 text-xs">
        {challenge.mismatch ? (
          <div
            className="p-3.5 rounded-xl border flex gap-2.5"
            style={{
              backgroundColor: 'rgba(239, 68, 68, 0.1)',
              borderColor: 'var(--status-danger)',
              color: 'var(--status-danger)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <strong>Connexion bloquée par sécurité (possible attaque MITM).</strong>
              <span>
                La clé hôte présentée par{' '}
                <code className="font-mono">{challenge.host}:{challenge.port}</code> ne correspond
                plus à celle enregistrée dans <code>~/.ssh/known_hosts</code>.
              </span>
            </div>
          </div>
        ) : (
          <div
            className="p-3.5 rounded-xl border flex gap-2.5"
            style={{
              backgroundColor: 'var(--accent-soft)',
              borderColor: 'var(--border-strong)',
            }}
          >
            <ShieldCheck className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
            <span>
              Première connexion à{' '}
              <strong className="font-mono">
                {challenge.host}:{challenge.port}
              </strong>
              . Confirme que cette empreinte correspond bien à ton serveur avant de l’ajouter à{' '}
              <code>~/.ssh/known_hosts</code>.
            </span>
          </div>
        )}

        <div
          className="rounded-xl border p-3 flex flex-col gap-2 font-mono text-[11px]"
          style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
        >
          <div className="flex justify-between gap-2">
            <span className="text-[var(--text-muted)]">Algorithme</span>
            <span>{challenge.algorithm}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[var(--text-muted)]">Empreinte reçue</span>
            <span className="break-all select-all">{challenge.fingerprint_sha256}</span>
          </div>
          {challenge.previous_fingerprint && (
            <div className="flex flex-col gap-0.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="text-[var(--text-muted)]">Empreinte attendue</span>
              <span className="break-all">{challenge.previous_fingerprint}</span>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2">
          {challenge.mismatch ? (
            <button
              type="button"
              onClick={() => onResolve(challenge.challenge_id, false)}
              className="px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
              style={{ backgroundColor: 'var(--status-danger)' }}
            >
              Fermer (connexion bloquée)
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onResolve(challenge.challenge_id, false)}
                className="px-3.5 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Refuser
              </button>
              <button
                type="button"
                onClick={() => onResolve(challenge.challenge_id, true)}
                className="px-4 py-2 rounded-xl font-semibold text-white cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                Faire confiance et connecter
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
