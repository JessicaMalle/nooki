import { useCallback, useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { action } from '@/components/forge/ConnectAccount';
import type { Scope } from './Replica';

type Target = [string, string];
export function BoardLink({ localId, scope }: { localId: string; scope?: Scope }) {
  const [target, setTarget] = useState<Target | null | undefined>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const call = useCallback(
    (operation: string, expected?: Target) =>
      invoke<Target | null>('collaboration_board', {
        spaceId: localId,
        operation,
        expected,
        scope: scope ?? ['', '', ''],
      }),
    [localId, scope]
  );
  useEffect(() => {
    let active = true;
    const read = () =>
      void call('read')
        .then((value) => {
          if (active) setTarget(value);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    read();
    window.addEventListener('nooki:board-link', read);
    return () => {
      active = false;
      window.removeEventListener('nooki:board-link', read);
    };
  }, [call]);
  async function change() {
    setBusy(true);
    setError('');
    try {
      await call(scope ? 'activate' : 'detach', target ?? undefined);
      window.dispatchEvent(new Event('nooki:board-link'));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  if (target === undefined) return error ? <p role="alert">{error}</p> : null;
  if ((target && scope) || (!target && !scope)) return null;
  return (
    <details className="text-xs space-y-2">
      <summary>
        {scope
          ? 'Utiliser le tableau partagé comme référence'
          : 'Tableau local en lecture seule · ' + target?.join(' · ')}
      </summary>
      <p>
        {scope
          ? 'Vérifie les tickets et commentaires copiés. Le tableau local sera conservé en lecture seule sur ce poste, y compris pour la CLI et MCP. Les éléments non sélectionnés restent locaux.'
          : 'En réactivant les écritures, tu retrouveras deux tableaux indépendants. Cette action ne copie et ne supprime aucun ticket.'}
      </p>
      <button className={action} disabled={busy} onClick={() => void change()}>
        {scope ? 'Confirmer la bascule sur ce poste' : 'Réactiver le tableau local'}
      </button>
      {error && <p role="alert">{error}</p>}
    </details>
  );
}
