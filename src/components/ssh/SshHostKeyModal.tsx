import { AlertTriangle, ShieldCheck } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import type { SshHostKeyChallenge } from '@/types';

interface SshHostKeyModalProps {
  challenge: SshHostKeyChallenge | null;
  onResolve: (challengeId: string, approved: boolean) => void;
}

export function SshHostKeyModal({ challenge, onResolve }: SshHostKeyModalProps) {
  if (!challenge) return null;
  const revoked = Boolean(challenge.revoked);
  const otherAlgorithms = challenge.other_algorithms_known ?? [];
  const knownFingerprints = challenge.known_fingerprints ?? [];
  const typeChanged = !challenge.mismatch && otherAlgorithms.length > 0;

  return (
    <Modal
      open={Boolean(challenge)}
      onClose={() => onResolve(challenge.challenge_id, false)}
      title={
        revoked
          ? 'Alerte sécurité — Clé serveur révoquée'
          : challenge.mismatch
            ? 'Alerte sécurité — Clé serveur modifiée'
            : typeChanged
              ? 'Attention — Nouveau type de clé serveur'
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
              {revoked ? (
                <span>
                  La clé hôte présentée par{' '}
                  <code className="font-mono">{challenge.host}:{challenge.port}</code> est marquée{' '}
                  <code>@revoked</code> dans un fichier known_hosts.
                </span>
              ) : (
                <span>
                  La clé hôte présentée par{' '}
                  <code className="font-mono">{challenge.host}:{challenge.port}</code> ne correspond
                  plus à celle enregistrée dans <code>~/.ssh/known_hosts</code>.
                </span>
              )}
            </div>
          </div>
        ) : typeChanged ? (
          <div
            role="alert"
            className="p-3.5 rounded-xl border flex gap-2.5"
            style={{
              backgroundColor: 'rgba(245, 158, 11, 0.12)',
              borderColor: 'var(--status-warning)',
              color: 'var(--status-warning)',
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1">
              <strong>Ce serveur est déjà connu avec un autre type de clé.</strong>
              <span>
                <code className="font-mono">{challenge.host}:{challenge.port}</code> est enregistré
                avec <code>{otherAlgorithms.join(', ')}</code> mais présente maintenant une clé{' '}
                <code>{challenge.algorithm}</code>. Cela peut être une attaque MITM (downgrade).
                N’accepte que si tu sais que la clé du serveur a été changée.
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
          {typeChanged && knownFingerprints.length > 0 && (
            <div className="flex flex-col gap-0.5 pt-1 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
              <span className="text-[var(--text-muted)]">Empreintes déjà connues</span>
              {knownFingerprints.map((fp) => (
                <span key={fp} className="break-all">
                  {fp}
                </span>
              ))}
            </div>
          )}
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
                style={{
                  backgroundColor: typeChanged ? 'var(--status-warning)' : 'var(--accent-strong)',
                }}
              >
                {typeChanged ? 'Je confirme le changement de clé' : 'Faire confiance et connecter'}
              </button>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
