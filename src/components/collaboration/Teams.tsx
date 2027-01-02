import { useState, useCallback, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { SharedWork } from './SharedWork';
import { forgetScopes } from './sync';
import { download } from './Contents';
import { RepositoryAccess, type Repository } from './Repositories';
import { action, primary } from '@/components/forge/ConnectAccount';

export const modules = {
  ticket: 'Tickets',
  task: 'Tâches',
  page: 'Pages',
  note: 'Grimoire',
  file: 'Fichiers',
  chat: 'Messagerie',
  git: 'Git',
  agent: 'Agents',
  portal: 'Portail client',
};
export type Rights = Partial<Record<keyof typeof modules, number>>;
interface Project {
  id: string;
  name: string;
  team: string;
  teamId: string;
  owner: number;
}
export interface Policy {
  directory: string[];
  handover: boolean;
  repositories: Repository[];
  repoAccess: { repo: string; account: string }[];
  version: number;
  rights: Rights;
  owner: boolean;
  archived: boolean;
  modules: Rights;
  chat: boolean;
  profiles: { name: string; rights: Rights }[];
  members: { id: string; name: string; rights: Rights; profile?: string; overrides?: Rights }[];
  invites: { id: string }[];
}
export interface Connection {
  origin: string;
  device: string;
  user: string;
  projects: Project[];
}
export type Send = <T>(body: object) => Promise<T>;
const input =
  'min-w-0 px-2 py-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs';

export const ROLE_PRESETS: Array<{
  id: string;
  title: string;
  desc: string;
  rights: Rights;
}> = [
  {
    id: 'lead',
    title: 'Responsable Projet',
    desc: 'Gestion complète des tickets, pages, fichiers, messagerie et dépôts',
    rights: { ticket: 4, task: 4, page: 4, note: 3, file: 4, chat: 4, git: 4, agent: 3, portal: 4 },
  },
  {
    id: 'member',
    title: 'Membre Équipe',
    desc: 'Créer et modifier tickets, tâches, docs, fichiers et participer aux salons',
    rights: { ticket: 3, task: 3, page: 3, note: 2, file: 3, chat: 3, git: 2, agent: 0, portal: 1 },
  },
  {
    id: 'client',
    title: 'Client / Invité Portail',
    desc: 'Accès isolé au Portail client uniquement (envoyer demandes et valider livrables)',
    rights: { portal: 2 },
  },
  {
    id: 'observer',
    title: 'Observateur (Lecture)',
    desc: 'Consultation en lecture seule des tickets, tâches et pages partagées',
    rights: { ticket: 1, task: 1, page: 1, file: 1, portal: 1 },
  },
];

function Levels({
  initial,
  onSave,
  button,
  inherit = false,
  showPresets = false,
  preview,
}: {
  initial: Rights;
  onSave: (rights: Rights) => void;
  button: string;
  inherit?: boolean;
  showPresets?: boolean;
  preview?: (rights: Rights) => React.ReactNode;
}) {
  const [rights, set] = useState(initial);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  return (
    <div className="space-y-2.5 my-2">
      {showPresets && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {ROLE_PRESETS.map((preset) => {
            const selected = activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => {
                  setActivePreset(preset.id);
                  set(preset.rights);
                }}
                className={`text-left p-2.5 rounded-xl border transition-colors cursor-pointer ${
                  selected
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="font-semibold text-xs text-[var(--text-primary)]">
                  {preset.title}
                </div>
                <div className="text-[11px] text-[var(--text-secondary)] mt-0.5">
                  {preset.desc}
                </div>
              </button>
            );
          })}
        </div>
      )}
      <details open={!showPresets} className="text-xs">
        {showPresets && (
          <summary className="cursor-pointer text-[var(--text-secondary)] font-medium mb-2">
            Ajuster finement les permissions module par module (avancé)
          </summary>
        )}
        <div className="flex flex-wrap items-end gap-2">
          {Object.entries(modules).map(([m, title]) => (
            <label key={m} className="grid gap-1 text-xs">
              {title}
              <select
                className={input}
                value={rights[m as keyof Rights] ?? (inherit ? '' : 0)}
                onChange={(e) => {
                  setActivePreset(null);
                  set({
                    ...rights,
                    [m]: e.target.value === '' ? undefined : Number(e.target.value),
                  });
                }}
              >
                {inherit && <option value="">Hériter</option>}
                {['Aucun', 'Lecture', 'Commentaire', 'Modification', 'Gestion'].map((level, i) => (
                  <option key={i} value={i}>
                    {level}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </details>
      {preview?.(rights)}
      <button type="button" className={primary} onClick={() => onSave(rights)}>
        {button}
      </button>
    </div>
  );
}

function Profiles({
  policy,
  update,
}: {
  policy: Policy;
  update: (op: string, fields: object) => void;
}) {
  const [name, setName] = useState('');
  const [accounts, setAccounts] = useState<string[]>([]);
  const selected = policy.profiles.find((p) => p.name === name.trim());
  const changes = (members: Policy['members'], base: Rights, overrides?: Rights) => (
    <div className="w-full text-xs">
      {members.map((m) => {
        const diff = (Object.keys(modules) as (keyof Rights)[]).flatMap((k) => {
          const max = policy.rights[k] ?? 0;
          const before = Math.min(max, m.rights[k] ?? 0),
            after = Math.min(max, (overrides ?? m.overrides)?.[k] ?? base[k] ?? 0);
          return before === after ? [] : [modules[k] + ' ' + before + ' → ' + after];
        });
        return (
          <p key={m.id}>
            {m.name} · {diff.join(', ') || 'Aucun changement effectif'}
          </p>
        );
      })}
    </div>
  );
  return (
    <details>
      <summary>Profils et exceptions</summary>
      <p className="text-xs">
        Les profils appartiennent à ce projet. Une exception individuelle remplace le niveau hérité.
        Le niveau du projet fixe le plafond.
      </p>
      {policy.profiles.map((p) => (
        <button
          key={p.name}
          className={action}
          onClick={() => {
            setAccounts([]);
            setName(p.name);
          }}
        >
          {p.name}
        </button>
      ))}
      <input
        className={input}
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Nom du profil"
      />
      {name.trim() && (
        <Levels
          key={selected?.name ?? ''}
          initial={selected?.rights ?? {}}
          button={selected ? 'Modifier le profil' : 'Créer le profil'}
          onSave={(rights) => update('profile', { profile: name.trim(), rights })}
          preview={(rights) =>
            changes(
              policy.members.filter((m) => m.profile === name.trim()),
              rights
            )
          }
        />
      )}
      {selected && (
        <>
          <button
            className={action}
            onClick={() => update('delete_profile', { profile: selected.name })}
          >
            Supprimer le profil inutilisé
          </button>
          <p>Choisir les destinataires et leurs exceptions communes</p>
          {policy.members.map((m) => (
            <label key={m.id} className="block">
              <input
                type="checkbox"
                checked={accounts.includes(m.id)}
                onChange={(e) =>
                  setAccounts(
                    e.target.checked ? [...accounts, m.id] : accounts.filter((id) => id !== m.id)
                  )
                }
              />{' '}
              {m.name} · {m.profile || 'Droits directs'}
            </label>
          ))}
          {!!accounts.length && (
            <Levels
              key={selected.name + accounts.join()}
              inherit
              initial={
                accounts.length === 1
                  ? (policy.members.find((m) => m.id === accounts[0] && m.profile === selected.name)
                      ?.overrides ?? {})
                  : {}
              }
              preview={(overrides) =>
                changes(
                  policy.members.filter((m) => accounts.includes(m.id)),
                  selected.rights,
                  overrides
                )
              }
              button="Appliquer le profil et remplacer les exceptions"
              onSave={(overrides) =>
                update('assign_profile', { profile: selected.name, accounts, overrides })
              }
            />
          )}
        </>
      )}
    </details>
  );
}
interface Preview {
  team: string;
  project: string;
  version: number;
  expires: number;
  rights: Rights;
}
function Invitation({
  origin,
  code,
  label,
  accept,
  disabled,
}: {
  origin: string;
  code: string;
  label: string;
  accept: (version: number) => void;
  disabled?: boolean;
}) {
  const [view, setView] = useState<Preview>();
  const [error, setError] = useState('');
  const preview = async () => {
    try {
      setError('');
      setView(
        await invoke<Preview>('collaboration_request', {
          origin,
          body: { action: 'preview_invite', invite: code },
        })
      );
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <div className="space-y-2 text-xs">
      {view ? (
        <>
          <p>
            {view.team} · {view.project} · Expire le{' '}
            {new Date(view.expires * 1000).toLocaleString()}
          </p>
          {Object.entries(view.rights).map(([m, l]) => (
            <p key={m}>
              {modules[m as keyof Rights]} ·{' '}
              {['Aucun', 'Lecture', 'Commentaire', 'Modification', 'Gestion'][l]}
            </p>
          ))}
          <button
            className={primary}
            disabled={disabled}
            onClick={() => {
              setView(undefined);
              accept(view.version);
            }}
          >
            {label}
          </button>
          <button className={action} onClick={() => setView(undefined)}>
            Annuler
          </button>
        </>
      ) : (
        <button className={action} disabled={!code || !origin} onClick={() => void preview()}>
          Vérifier l’invitation
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
export function Teams({ address, projectId }: { address: string | null; projectId: string }) {
  const key = 'nooki.team.' + projectId;
  const [connection, setConnection] = useState<Connection | null>(() =>
    JSON.parse(localStorage.getItem(key) ?? 'null')
  );
  const [selected, select] = useState(() => localStorage.getItem(key + '.project') ?? '');
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [origin, setOrigin] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [team, setTeam] = useState('');
  const [teamId, setTeamId] = useState('');
  const [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send: Send = useCallback(
    <T,>(body: object) =>
      invoke<T>('collaboration_request', {
        origin: connection?.origin,
        device: connection?.device,
        body: { project: selected, ...body },
      }),
    [connection?.device, connection?.origin, selected]
  );
  const choose = (project: string) => {
    localStorage.setItem(key + '.project', project);
    setPolicy(null);
    select(project);
    setInvite('');
  };
  const save = (c: Connection | null) => {
    if (!c && connection) forgetScopes(connection.device);
    if (c) localStorage.setItem(key, JSON.stringify(c));
    else localStorage.removeItem(key);
    setConnection(c);
    choose(c?.projects[0]?.id ?? '');
    setName('');
    setCode('');
  };
  const run = async (fn: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const connect = (mode: 'owner' | 'connect' | 'accept' | 'pair', version?: number) =>
    void run(async () => {
      const server = mode === 'owner' ? address : origin.trim();
      const token =
        mode === 'owner'
          ? await invoke<string>('collaboration_host', { action: 'owner' })
          : mode === 'connect'
            ? code.trim()
            : null;
      const c = await invoke<Connection>('collaboration_request', {
        origin: server,
        token,
        body:
          mode === 'accept'
            ? { action: 'accept', name, invite: code.trim(), version }
            : mode === 'pair'
              ? { action: 'pair', code: code.trim() }
              : { action: 'connect' },
      });
      save({ ...c, origin: server! });
    });
  const reload = async (target?: string) => {
    if (!connection) return;
    const list = await send<Pick<Connection, 'projects'>>({ action: 'list' });
    save({ ...connection, ...list });
    if (target && list.projects.some((p) => p.id === target)) choose(target);
  };
  const refresh = useCallback(async () => {
    const next = await send<Policy>({ action: 'policy' });
    setPolicy(next);
    localStorage.setItem(
      key + '.policy.' + connection?.device + '.' + selected,
      JSON.stringify(next.rights)
    );
  }, [send, key, connection?.device, selected]);
  useEffect(() => {
    if (!connection || !selected) return;
    let active = true;
    send<Policy>({ action: 'policy' })
      .then((p) => {
        if (active) setPolicy(p);
      })
      .catch((e) => {
        if (active) setError(String(e));
      });
    return () => {
      active = false;
    };
  }, [connection, selected, send]);
  const update = (op: string, extra: object = {}) =>
    void run(async () => {
      await send({ action: 'policy_update', op, version: policy?.version, ...extra });
      await refresh();
    });
  return (
    <div className="space-y-3">
      {error && (
        <p role="alert" className="text-[var(--status-error)]">
          {error}
        </p>
      )}
      <fieldset disabled={busy} className="space-y-3 min-w-0">
        {!connection ? (
          <>
            {address && (
              <button className={primary} onClick={() => connect('owner')}>
                Administrer mon serveur
              </button>
            )}
            <p className="font-medium">Rejoindre une équipe</p>
            <div className="flex gap-2 flex-wrap">
              <input
                aria-label="Adresse du serveur"
                className={input}
                placeholder="https://mon-serveur"
                value={origin}
                onChange={(e) => setOrigin(e.target.value)}
              />
              <input
                aria-label="Nom du membre"
                className={input}
                placeholder="Ton nom"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              <input
                aria-label="Invitation ou session"
                className={input}
                type="password"
                placeholder="Invitation ou session"
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
              <Invitation
                key={JSON.stringify([origin, code])}
                origin={origin.trim()}
                code={code.trim()}
                disabled={!name.trim()}
                accept={(version) => connect('accept', version)}
                label="Accepter l’invitation"
              />
              <button
                className={action}
                disabled={!code || !origin}
                onClick={() => connect('connect')}
              >
                Utiliser une session
              </button>
              <button
                className={action}
                disabled={!code || !origin}
                onClick={() => connect('pair')}
              >
                Associer avec un code appareil
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs">{connection.origin}</span>
              {!!connection.projects.length && (
                <select
                  className={input}
                  aria-label="Projet partagé"
                  value={selected}
                  onChange={(e) => choose(e.target.value)}
                >
                  {connection.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.team} · {p.name} · {p.id.slice(0, 6)}
                    </option>
                  ))}
                </select>
              )}
              <button
                className={action}
                onClick={() =>
                  void run(async () => {
                    await send({ action: 'logout' });
                    save(null);
                  })
                }
              >
                Déconnexion
              </button>
            </div>
            <Account
              origin={connection.origin}
              key={connection.device}
              send={send}
              run={run}
              reload={reload}
              selected={selected}
              forget={() => save(null)}
              canLeave={!!policy && !policy.owner}
            />
            {(connection.user === 'owner' || connection.projects.some((p) => p.owner)) && (
              <details open={!connection.projects.length}>
                <summary>Créer un projet d'équipe</summary>
                <div className="flex gap-2 my-2 flex-wrap">
                  <select
                    aria-label="Équipe"
                    className={input}
                    value={teamId}
                    onChange={(e) => setTeamId(e.target.value)}
                  >
                    <option value="">
                      {connection.user === 'owner' ? 'Nouvelle équipe' : 'Choisir une équipe'}
                    </option>
                    {[
                      ...new Map(
                        connection.projects.filter((p) => p.owner).map((p) => [p.teamId, p.team])
                      ).entries(),
                    ].map(([id, t]) => (
                      <option key={id} value={id}>
                        {t} · {id.slice(0, 6)}
                      </option>
                    ))}
                  </select>
                  {!teamId && connection.user === 'owner' && (
                    <input
                      className={input}
                      placeholder="Nom de l'équipe"
                      value={team}
                      onChange={(e) => setTeam(e.target.value)}
                    />
                  )}
                  <input
                    className={input}
                    placeholder="Nom du projet"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                  <button
                    className={primary}
                    disabled={!name || (!teamId && !team)}
                    onClick={() =>
                      void run(async () => {
                        const created = await send<{ project: string }>({
                          action: 'create',
                          name,
                          team,
                          teamId: teamId || null,
                          rights: { ticket: 4, task: 4 },
                        });
                        save({
                          ...connection,
                          ...(await send<Pick<Connection, 'projects'>>({ action: 'list' })),
                        });
                        choose(created.project);
                      })
                    }
                  >
                    Créer
                  </button>
                </div>
              </details>
            )}
            {policy?.handover && (
              <div>
                Vous êtes invité à administrer tous les projets de cette équipe. L’ancien
                responsable quittera l’équipe à votre acceptation.
                {[true, false].map((accept) => (
                  <button
                    key={String(accept)}
                    className={action}
                    onClick={() =>
                      void run(async () => {
                        await send({ action: 'handover', accept });
                        await reload(selected);
                      })
                    }
                  >
                    {accept ? 'Accepter la responsabilité' : 'Refuser'}
                  </button>
                ))}
              </div>
            )}
            {policy?.owner && (
              <details key={selected + policy.version}>
                <summary>Gérer les modules et les accès</summary>
                {!policy.archived && <Profiles policy={policy} update={update} />}
                <button className={action} onClick={() => update('cancel_transfer')}>
                  Annuler le transfert en attente
                </button>
                <Levels
                  initial={policy.modules}
                  onSave={(rights) => update('modules', { rights })}
                  button="Appliquer au projet"
                />
                {policy.rights.git === 4 && !policy.archived && (
                  <RepositoryAccess policy={policy} update={update} />
                )}
                <div className="flex gap-2">
                  <button className={action} onClick={() => update('archive')}>
                    {policy.archived ? 'Réouvrir' : 'Archiver'}
                  </button>
                  <button className={action} onClick={() => update('chat')}>
                    {policy.chat ? 'Désactiver' : 'Activer'} la messagerie de l'équipe
                  </button>
                  <button className={action} onClick={() => void run(refresh)}>
                    Actualiser les droits
                  </button>
                  <button
                    className={action}
                    onClick={() =>
                      void run(async () => {
                        const info = await send({ action: 'diagnostics' });
                        download(
                          'diagnostic-projet.json',
                          new Blob([JSON.stringify(info, null, 2)], { type: 'application/json' })
                        );
                      })
                    }
                  >
                    Exporter quota et journal des accès
                  </button>
                </div>
                <p className="mt-4 font-medium">Invitation à usage unique · 7 jours</p>
                <Levels
                  showPresets
                  initial={{ portal: 2 }}
                  button="Générer le code"
                  onSave={(rights) =>
                    void run(async () => {
                      const result = await send<{ invite: string }>({ action: 'invite', rights });
                      setInvite(result.invite);
                      await refresh();
                    })
                  }
                />
                {invite && (
                  <input
                    aria-label="Code à transmettre"
                    className={input + ' w-full'}
                    readOnly
                    value={invite}
                    onFocus={(e) => e.target.select()}
                  />
                )}
                {policy.invites.map((i) => (
                  <button
                    key={i.id}
                    className={action}
                    onClick={() => {
                      setInvite('');
                      update('cancel', { reference: i.id });
                    }}
                  >
                    Révoquer · {i.id.slice(0, 8)}
                  </button>
                ))}
                {policy.members.map((m) => (
                  <div key={m.id} className="border-t py-2">
                    {m.name} · {m.profile || 'Droits directs'}{' '}
                    {!!m.rights.chat && (
                      <label>
                        <input
                          type="checkbox"
                          checked={policy.directory?.includes(m.id) ?? false}
                          onChange={(e) =>
                            update('directory', { account: m.id, allow: e.target.checked })
                          }
                        />{' '}
                        Visible des autres membres inscrits dans l’annuaire
                      </label>
                    )}
                    <button className={action} onClick={() => update('remove', { account: m.id })}>
                      Retirer
                    </button>
                    <Levels
                      initial={m.rights}
                      button={
                        m.profile ? 'Remplacer le profil par des droits directs' : 'Mettre à jour'
                      }
                      onSave={(rights) => update('grant', { account: m.id, rights })}
                    />
                    <details className="text-xs">
                      <summary>
                        Transférer toute l’équipe à {m.name} · {m.id.slice(0, 8)}
                      </summary>
                      <p>
                        Cette personne administrera tous les projets de cette équipe. Vous perdrez
                        vos accès. Les invitations et mandats en cours seront révoqués.
                      </p>
                      <button
                        className={action}
                        onClick={() => update('transfer', { account: m.id })}
                      >
                        Proposer le transfert pour sept jours
                      </button>
                    </details>
                  </div>
                ))}
              </details>
            )}
          </>
        )}
      </fieldset>
      {connection && selected && (
        <SharedWork
          key={connection.device + selected}
          connection={connection}
          project={selected}
          localId={projectId}
          send={send}
        />
      )}
    </div>
  );
}

type Device = { device: string; current: number; expires: number };
function Account({
  origin,
  send,
  run,
  reload,
  selected,
  forget,
  canLeave,
}: {
  send: Send;
  run: (task: () => Promise<void>) => Promise<void>;
  reload: (id?: string) => Promise<void>;
  selected: string;
  forget: () => void;
  canLeave: boolean;
  origin: string;
}) {
  const [code, setCode] = useState('');
  const [invite, setInvite] = useState('');
  const [sessions, setSessions] = useState<Device[]>([]);
  const list = async () => setSessions(await send<Device[]>({ action: 'sessions' }));
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          setCode('');
          setInvite('');
        }
      }}
      className="text-xs space-y-2"
    >
      <summary>Mon compte et mes appareils</summary>
      <button className={action} onClick={() => void run(() => reload(selected))}>
        Actualiser mes projets
      </button>
      <input
        className={input}
        type="password"
        placeholder="Invitation à un autre projet"
        value={invite}
        onChange={(e) => setInvite(e.target.value)}
      />
      <Invitation
        key={invite}
        origin={origin}
        code={invite.trim()}
        label="Rejoindre avec ce compte"
        accept={(version) =>
          void run(async () => {
            const { project } = await send<{ project: string }>({
              action: 'join',
              version,
              invite: invite.trim(),
            });
            setInvite('');
            await reload(project);
          })
        }
      />
      <div>
        <button
          className={action}
          onClick={() =>
            void run(async () =>
              setCode((await send<{ code: string }>({ action: 'pair_code' })).code)
            )
          }
        >
          Associer un autre appareil
        </button>
        {code && (
          <label>
            Code à usage unique valable 10 min. Il ouvre tout ce compte.
            <input
              readOnly
              className={input + ' w-full'}
              value={code}
              onFocus={(e) => e.target.select()}
            />
          </label>
        )}
      </div>
      <button className={action} onClick={() => void run(list)}>
        Sessions actives
      </button>
      {sessions.map((s) => (
        <p key={s.device}>
          {s.device.slice(0, 8)} · jusqu’au {new Date(s.expires * 1000).toLocaleString()}{' '}
          {s.current ? (
            ' · cet appareil'
          ) : (
            <button
              className={action}
              onClick={() =>
                void run(async () => {
                  await send({ action: 'revoke_device', device: s.device });
                  await list();
                })
              }
            >
              Révoquer
            </button>
          )}
        </p>
      ))}
      {canLeave && (
        <details>
          <summary>Quitter ce projet</summary>
          <button
            className={action}
            onClick={() =>
              void run(async () => {
                await send({ action: 'leave' });
                await reload();
              })
            }
          >
            Confirmer le retrait de mes accès
          </button>
        </details>
      )}
      <details>
        <summary>Retirer la connexion de ce poste</summary>
        <p>
          En cas de serveur inaccessible, retirez la connexion locale. Les brouillons restent sur ce
          poste et la session serveur reste valide jusqu’à sa révocation ou son expiration.
        </p>
        <button
          className={action}
          onClick={() =>
            void run(async () => {
              await send({ action: 'forget' });
              forget();
            })
          }
        >
          Oublier la connexion
        </button>
      </details>
    </details>
  );
}
