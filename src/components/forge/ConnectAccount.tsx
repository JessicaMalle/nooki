import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Copy, RefreshCw } from 'lucide-react';
import { api } from '@/lib/tauri';

export type Provider = 'github' | 'gitnook';
type Request = Awaited<ReturnType<typeof api.startDevice>>;
type Sources = Awaited<ReturnType<typeof api.setupSources>>;
export const inputStyle =
  'min-w-0 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm focus:border-[var(--accent)]';
export const primary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent-strong)] px-4 py-2 text-xs font-semibold text-white cursor-pointer disabled:opacity-50';
export const action =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-2 text-xs font-medium cursor-pointer hover:bg-[var(--bg-elevated)] disabled:opacity-50';

export function guidance(e: unknown) {
  const message = String(e);
  if (/401|token invalide|invalid credentials|authentication failed/i.test(message))
    return 'La session n’est plus valide. Reconnecte ce compte, puis réessaie.';
  if (/403|permission denied|repository not found|404/i.test(message))
    return 'Accès refusé ou dépôt introuvable. Vérifie le compte, l’adresse et les autorisations du dépôt.';
  if (/could not resolve|timed out|failed to connect|connexion impossible/i.test(message))
    return 'Serveur inaccessible. Vérifie le réseau et l’adresse du serveur, puis réessaie.';
  if (/non vide|pas vide|déjà un dépôt/i.test(message)) return message + ' Choisis un autre nom ou dossier.';
  if (/Échec lancement git/i.test(message))
    return 'Git embarqué est indisponible. Répare ou réinstalle Nooki.';
  return message;
}

export function ConnectAccount({ provider, onDone }: { provider: Provider; onDone: () => void }) {
  const github = provider === 'github';
  const [server, setServer] = useState('');
  const [token, setToken] = useState('');
  const [sources, setSources] = useState<Sources>();
  const [pending, setPending] = useState<Request>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ignored, setIgnored] = useState(false);
  const [copied, setCopied] = useState(false);
  const active = useRef(true);
  const finish = useRef(onDone);
  useEffect(() => {
    finish.current = onDone;
  }, [onDone]);
  useEffect(() => {
    active.current = true;
    const detect = () => {
      void api
        .setupSources(provider)
        .then((s) => {
          if (active.current) setSources(s);
        })
        .catch((e) => setError(guidance(e)));
    };
    detect();
    window.addEventListener('focus', detect);
    return () => {
      active.current = false;
      window.removeEventListener('focus', detect);
    };
  }, [provider]);

  useEffect(() => {
    if (!pending) return;
    const { id, interval } = pending;
    let cancelled = false;
    let timer: number;
    async function poll() {
      try {
        const response = await api.pollDevice(id);
        if (cancelled) return;
        if (response.config) {
          finish.current();
          return;
        }
        timer = window.setTimeout(poll, response.interval * 1000);
      } catch (e) {
        if (!cancelled) {
          setPending(undefined);
          setError(guidance(e));
        }
      }
    }

    timer = window.setTimeout(poll, interval * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      void api.cancelDevice(id).catch(() => {});
    };
  }, [pending]);

  async function connect(source: string, base = server) {
    setError('');
    setBusy(true);
    setCopied(false);
    try {
      if (source === 'browser') {
        const request = await api.startDevice(github ? null : base.trim());
        if (active.current) {
          setPending(request);
          void api
            .terminalOpenExternalUrl(request.url)
            .catch(() => setError('Ouvre le lien de validation dans ton navigateur.'));
        } else await api.cancelDevice(request.id);
      } else {
        await api.connectSource(provider, source, base, source === 'manual' ? token : '');
        setToken('');
        if (active.current) finish.current();
      }
    } catch (e) {
      setError(guidance(e));
    } finally {
      setBusy(false);
    }
  }
  const old = sources?.legacy;
  const enabled = github || server.trim().length > 0;
  return (
    <section className="flex flex-col gap-3 text-xs">
      <h3 className="text-sm font-semibold">
        {github ? 'Connecter GitHub' : 'GitNook · Serveur auto-hébergé uniquement'}
      </h3>
      {!github && (
        <p className="text-[var(--text-secondary)]">
          Nooki ne fournit aucun serveur GitNook. Utilise ton instance ou demande son adresse à ton équipe.
        </p>
      )}
      {pending ? (
        <div className="rounded-xl p-4 bg-[var(--accent-soft)] flex flex-col gap-3 items-start">
          <p>
            Sur <strong>{new URL(pending.url).host}</strong>, confirme ce code pour autoriser Nooki.
          </p>
          <button
            className={action}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(pending.code);
                setCopied(true);
              } catch {
                setError('Sélectionne le code et copie-le manuellement.');
              }
            }}
          >
            <strong className="font-mono tracking-widest text-lg select-all">{pending.code}</strong>
            <Copy size={14} />
            {copied ? 'Copié' : 'Copier'}
          </button>
          <span role="status">En attente de ton accord…</span>
          <div className="flex gap-2 flex-wrap">
            <button
              className={action}
              onClick={() =>
                void api
                  .terminalOpenExternalUrl(pending.url)
                  .catch(() => setError('Ouvre cette adresse dans ton navigateur · ' + pending.url))
              }
            >
              Ouvrir le navigateur
            </button>
            <button className={action} onClick={() => setPending(undefined)}>
              Annuler
            </button>
          </div>
        </div>
      ) : (
        <>
          {old && !ignored && (
            <div className="rounded-xl border border-[var(--border-subtle)] p-3 flex flex-wrap gap-2 items-center">
              <span>
                Ancienne connexion · {old.user} {old.url}
              </span>
              <button disabled={busy} className={action} onClick={() => connect('legacy', old.url)}>
                Utiliser ce compte
              </button>
              <button className={action} onClick={() => setIgnored(true)}>
                Ignorer
              </button>
            </div>
          )}
          {!github && (
            <label>
              Adresse HTTPS du serveur
              <input
                className={inputStyle + ' mt-1'}
                type="url"
                value={server}
                placeholder="https://git.example.org"
                onChange={(e) => {
                  setServer(e.target.value);
                  setToken('');
                  setError('');
                }}
              />
            </label>
          )}
          {github && sources?.browser === false ? (
            <p role="status">
              Cette édition ne propose pas encore la connexion GitHub par navigateur. Choisis un compte local
              ou un jeton personnel ci-dessous.
            </p>
          ) : (
            <button
              className={primary}
              disabled={busy || !enabled || (github && !sources)}
              onClick={() => connect('browser')}
            >
              Se connecter dans le navigateur <ArrowUpRight size={15} />
            </button>
          )}
          {github && (
            <div className="flex flex-wrap gap-2 items-center">
              {sources?.gh?.gh_installed ? (
                <button className={action} disabled={busy} onClick={() => connect('gh')}>
                  Utiliser le compte GitHub CLI
                </button>
              ) : (
                <span className="text-[var(--text-muted)]">GitHub CLI facultatif</span>
              )}
              <button
                className={action}
                onClick={() =>
                  api
                    .setupSources(provider)
                    .then(setSources)
                    .catch((e) => setError(guidance(e)))
                }
              >
                <RefreshCw size={13} /> Vérifier à nouveau
              </button>
            </div>
          )}
          <details
            open={(github && sources?.browser === false) || (!github && error.includes('Mets à jour'))}
          >
            <summary className="cursor-pointer text-[var(--text-secondary)]">
              {github
                ? 'Autres méthodes de connexion'
                : 'Ancienne version de GitNook · Utiliser un jeton personnel'}
            </summary>
            <div className="flex flex-col gap-2 mt-3">
              {github ? (
                <>
                  <button disabled={busy} className={action} onClick={() => connect('git')}>
                    Utiliser le compte enregistré dans Git
                  </button>
                  {sources?.gh?.source === 'env' && (
                    <button disabled={busy} className={action} onClick={() => connect('env')}>
                      Utiliser le jeton d’environnement
                    </button>
                  )}
                </>
              ) : (
                <p>
                  Mets à jour ton instance pour activer le navigateur. En attendant, crée un jeton dans les
                  paramètres de ton serveur, sous « HTTP Access Tokens ».
                </p>
              )}
              <input
                className={inputStyle}
                type="password"
                autoComplete="off"
                placeholder="Jeton personnel"
                aria-label="Jeton personnel"
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
              <button
                className={action}
                disabled={busy || !enabled || !token.trim()}
                onClick={() => connect('manual')}
              >
                Vérifier et enregistrer
              </button>
            </div>
          </details>
        </>
      )}
      {busy && <span role="status">Vérification en cours…</span>}
      {error && (
        <p role="alert" className="text-[var(--status-danger)]">
          {error}
        </p>
      )}
    </section>
  );
}
