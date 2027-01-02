const get = (id) => document.getElementById(id);
const labels = {
  portal: 'Portail client',
  ticket: 'Tickets',
  task: 'Tâches',
  page: 'Documentation',
  note: 'Grimoire',
  file: 'Fichiers',
  chat: 'Discussions',
  git: 'Dépôts',
  agent: 'Agents',
};
const columns = { backlog: 'Backlog', todo: 'À faire', doing: 'En cours', done: 'Terminé' };
const node = (tag, text = '') => {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
};
let project = '',
  subscription = null,
  user = '',
  tab = '',
  pageIndex = 0,
  policy = {},
  records = [],
  contacts = [],
  loading = false,
  generation = 0,
  notices = { ids: [], muted: false };
function error(e) {
  get('state').textContent = e.message || String(e);
  if (['Accès refusé', 'Session expirée'].includes(e.message)) {
    records = [];
    project = '';
    generation++;
    stopWatching();
    pending.clear();
    get('account').open = false;
    get('workspace').hidden = true;
    get('join').hidden = false;
    get('content').replaceChildren();
    get('projects').replaceChildren();
    get('tabs').replaceChildren();
  }
}
async function exchange(url, options) {
  try {
    const response = await fetch(url, options);
    return { ok: response.ok, data: await response.json() };
  } catch {
    throw Error(
      'Connexion interrompue. Résultat non confirmé. Gardez cette page ouverte et réessayez.'
    );
  }
}
async function request(action, data = {}, token = '') {
  const target = project;
  const info = await exchange('/api/v1/capabilities', {
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  });
  if (!info.ok || info.data.protocol !== 1) throw Error('Protocole incompatible');
  if (target !== project) throw Error('Projet modifié. Réessayez.');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await exchange('/api/v1/actions', {
    method: 'POST',
    redirect: 'error',
    headers,
    body: JSON.stringify({ protocol: 1, project, action, ...data }),
  });
  const result = response.data;
  if (!response.ok) throw Error(result.error || 'Opération refusée');
  return result;
}
function button(title, callback) {
  const el = node('button', title);
  el.type = 'button';
  el.onclick = async () => {
    el.disabled = true;
    try {
      await callback();
    } catch (e) {
      error(e);
    } finally {
      el.disabled = false;
    }
  };
  return el;
}
function form(parent, fields, title, submit) {
  const box = node('form');
  for (const [name, label, initial] of fields) {
    const wrapper = node('label', label);
    const input = node(['body', 'description', 'feedback'].includes(name) ? 'textarea' : 'input');
    input.name = name;
    input.value = initial || '';
    input.required = name === 'title';
    if (name === 'title') input.maxLength = 500;
    wrapper.append(input);
    box.append(wrapper);
  }
  const commit = node('button', title);
  commit.className = 'primary';
  box.append(commit);
  box.onsubmit = async (e) => {
    e.preventDefault();
    if (commit.disabled) return;
    commit.disabled = true;
    try {
      await submit(Object.fromEntries(new FormData(box)));
    } catch (e) {
      error(e);
    } finally {
      commit.disabled = false;
    }
  };
  parent.append(box);
}
function details(parent, label) {
  const item = node('details');
  item.append(node('summary', label));
  parent.append(item);
  return item;
}
const create = (kind, fields) => ({
  id: crypto.randomUUID(),
  kind,
  fields,
  revision: 0,
  deleted: false,
});
const pending = new Map();
async function save(edit, base = null) {
  const stamp = JSON.stringify([user, project, edit.kind, edit.fields, base]);
  const change = pending.get(stamp) ?? { key: crypto.randomUUID(), base, edit };
  pending.set(stamp, change);
  const target = project;
  const reply = await request('apply', { change });
  if (reply.status !== 'accepted')
    throw Error('Conflit de versions. Conservez votre texte et actualisez le projet.');
  pending.delete(stamp);
  if (target === project) await refresh();
}
function select(parent, items, current, onSelect, title) {
  const el = node('select');
  el.setAttribute('aria-label', title);
  for (const [key, value] of Object.entries(items))
    el.add(new Option(value, key, false, key === String(current)));
  el.onchange = () => Promise.resolve(onSelect(el.value)).catch(error);
  parent.append(el);
  return el;
}
function uploadForm(parent) {
  const box = details(parent, 'Partager un fichier');
  const input = node('input');
  input.type = 'file';
  input.setAttribute('aria-label', 'Fichier de 9 Mo maximum');
  const progress = node('p', 'Visible par tous les lecteurs du module Fichiers.');
  box.append(
    input,
    progress,
    button('Partager', async () => {
      const file = input.files[0];
      if (!file?.size || file.size > 9000000)
        throw Error('Choisissez un fichier non vide de 9 Mo maximum.');
      const target = project,
        sender = user;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const id = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join(
        ''
      );
      let text = '';
      for (let i = 0; i < bytes.length; i += 16384)
        text += String.fromCharCode(...bytes.slice(i, i + 16384));
      const data = btoa(text);
      let offset = 0;
      while (project === target && user === sender) {
        if (offset === data.length)
          return save({
            ...create('file', { title: file.name, hash: id, size: String(file.size) }),
            id,
          });
        const part = await request('upload', {
          id,
          offset,
          size: data.length,
          chunk: data.slice(offset, offset + 131072),
        });
        if (!(part.offset > offset && part.offset <= data.length))
          throw Error('Position de reprise incorrecte');
        offset = part.offset;
        progress.textContent = Math.floor((100 * offset) / data.length) + ' %';
      }
    })
  );
}
function chatForm(parent, level) {
  const rooms = new Set([
    'général',
    ...records
      .filter((r) => r.kind === 'chat' && !r.fields.recipients)
      .map((r) => r.fields.channel),
  ]);
  const settings = details(parent, 'Notifications des salons');
  for (const room of rooms) {
    const mute = !notices.rooms?.includes(room);
    settings.append(
      button((mute ? 'Couper les mentions de #' : 'Réactiver #') + room, async () => {
        await request('inbox', { room, mute });
        await refresh();
      })
    );
  }
  if (level < 2) return;
  const box = details(parent, 'Nouveau message');
  const roomsByName = Object.fromEntries([...rooms].map((name) => [name, '#' + name]));
  const channel = select(box, roomsByName, 'général', () => {}, 'Salon');
  const audience = new Set();
  for (const person of contacts.filter((p) => p.id !== user)) {
    const label = node('label', 'En privé avec ' + person.name);
    const check = node('input');
    check.type = 'checkbox';
    check.onchange = () => {
      if (check.checked) audience.add(person.id);
      else audience.delete(person.id);
      channel.disabled = audience.size > 0;
    };
    label.prepend(check);
    box.append(label);
  }
  const files = records.filter((r) => r.kind === 'file' && !r.fields.internal);
  const attachment =
    level >= 3 && files.length
      ? select(
          box,
          { '': 'Sans fichier', ...Object.fromEntries(files.map((f) => [f.id, f.fields.title])) },
          '',
          () => {},
          'Fichier déjà partagé'
        )
      : null;
  const fields = [['title', 'Message']];
  if (level >= 4) fields.push(['room', 'Créer un salon public (facultatif)']);
  form(box, fields, 'Envoyer', ({ title, room }) => {
    const recipients = audience.size ? [...audience, user].sort().join(',') : '';
    return save(
      create('chat', {
        title,
        recipients,
        channel: recipients ? '' : room?.trim() || channel.value,
        ...(attachment?.value ? { attachment: attachment.value } : {}),
      })
    );
  });
}
async function fileDownload(r) {
  let blob;
  const direct = await fetch(
    '/api/v1/files/' + encodeURIComponent(project) + '/' + encodeURIComponent(r.id),
    { cache: 'no-store', redirect: 'error' }
  ).catch(() => null);
  if (direct?.ok) {
    blob = await direct.blob();
  } else {
    const { data } = await request('download', { id: r.id });
    blob = new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))]);
  }
  const a = node('a');
  a.href = URL.createObjectURL(blob);
  a.download = r.fields.title.replace(/[\\/]/g, '-');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function renderRecord(parent, r, level) {
  const article = node('article');
  const f = r.fields;
  const tools = node('div');
  tools.className = 'row';
  article.append(
    node('small', (f.number || labels[r.kind]) + ' · v' + r.revision),
    node('h3', f.title)
  );
  if (f.description || f.body) article.append(node('p', f.description || f.body));
  if (tab === 'git')
    article.append(
      node(
        'small',
        [
          f.branch,
          f.commit,
          records.find((t) => t.kind === 'ticket' && t.id === f.ticket)?.fields.title,
        ]
          .filter(Boolean)
          .join(' · ')
      )
    );
  if (f.assignee) article.append(node('p', 'Responsable · ' + f.assignee));
  if (tab === 'ticket') {
    const workflow = {
      ...columns,
      ...Object.fromEntries(
        records.filter((r) => r.kind === 'column').map((c) => [c.id.slice(7), c.fields.title])
      ),
    };
    const sprints = Object.fromEntries(
      records
        .filter((s) => s.kind === 'sprint' && (s.fields.state !== 'closed' || s.id === f.sprint))
        .map((s) => [
          s.id,
          s.fields.title +
            ' · ' +
            { active: 'actif', planned: 'prévu', closed: 'clos' }[s.fields.state],
        ])
    );
    if (level >= 3)
      select(
        tools,
        { '': 'Sans sprint', ...sprints },
        f.sprint || '',
        (sprint) => save({ ...r, fields: { ...f, sprint } }, r),
        'Sprint de ' + f.title
      );
    else if (f.sprint) article.append(node('p', sprints[f.sprint] || f.sprint));
    if (level >= 3)
      select(
        tools,
        workflow,
        f.status,
        (status) => save({ ...r, fields: { ...f, status } }, r),
        'Statut de ' + f.title
      );
    else article.append(node('p', workflow[f.status]));
  }
  if (tab === 'task') {
    article.append(node('p', f.done === 'yes' ? 'Terminée' : 'À faire'));
    if (level >= 3)
      tools.append(
        button('Changer le statut', () =>
          save({ ...r, fields: { ...f, done: f.done === 'yes' ? 'no' : 'yes' } }, r)
        )
      );
  }
  if (tab === 'file') tools.append(button('Télécharger', () => fileDownload(r)));
  if (tab === 'chat' && f.attachment) {
    const file = records.find((item) => item.kind === 'file' && item.id === f.attachment);
    if (file) tools.append(button('Télécharger ' + file.fields.title, () => fileDownload(file)));
  }
  if (tab === 'portal' && f.type === 'delivery') {
    const status = node(
      'p',
      f.decision === 'accepted'
        ? 'Validé'
        : f.decision === 'changes'
          ? 'Modifications demandées'
          : 'En attente de validation'
    );
    status.className =
      'status-pill ' +
      (f.decision === 'accepted'
        ? 'status-ok'
        : f.decision === 'changes'
          ? 'status-warn'
          : '');
    article.append(status);
    if (f.feedback) article.append(node('p', f.feedback));
    if (f.reviewedAt)
      article.append(
        node(
          'small',
          'Version ' + f.reviewedRevision + ' · ' + new Date(f.reviewedAt).toLocaleString()
        )
      );
    tools.append(
      button('Historique des versions', async () => {
        const history = await request('history', { id: r.id });
        const list = details(article, 'Historique');
        list.open = true;
        for (const version of history)
          list.append(
            node(
              'p',
              'v' +
                version.revision +
                ' · ' +
                version.fields.title +
                ' · ' +
                (version.fields.decision || 'En attente') +
                ' ' +
                (version.fields.reviewedAt || '')
            )
          );
      })
    );
    if (!policy.owner && !f.decision && level >= 2) {
      tools.append(
        button('Valider cette version', () =>
          save({ ...r, fields: { ...f, decision: 'accepted' } }, r)
        )
      );
      form(article, [['feedback', 'Correction souhaitée']], 'Demander une correction', (extra) =>
        save({ ...r, fields: { ...f, ...extra, decision: 'changes' } }, r)
      );
    }
  }
  if (
    level >= 3 &&
    (['ticket', 'page', 'note', 'task'].includes(tab) ||
      (policy.owner && tab === 'portal' && f.type === 'delivery'))
  ) {
    const field = ['page', 'note'].includes(tab) ? 'body' : 'description';
    const inputs = [
      ['title', 'Titre', f.title],
      [field, field === 'body' ? 'Markdown' : 'Description', f[field]],
    ];
    if (tab === 'ticket') inputs.push(['assignee', 'Responsable', f.assignee]);
    form(details(article, 'Modifier'), inputs, 'Enregistrer', (extra) =>
      save({ ...r, fields: { ...f, ...extra } }, r)
    );
  }
  article.append(tools);
  if (!['chat', 'agent'].includes(tab)) {
    const replies = records.filter((c) => c.kind === 'comment' && c.fields.parent === r.id);
    const thread = details(article, 'Commentaires · ' + replies.length);
    for (const c of replies) thread.append(node('p', c.fields.title));
    if (level >= 2)
      form(thread, [['title', 'Réponse']], 'Commenter', (data) =>
        save(
          create('comment', {
            ...data,
            parent: r.id,
            module: r.kind,
            ...(r.kind === 'git' ? { repo: f.repo } : {}),
          })
        )
      );
  }
  parent.append(article);
}

function admin(parent) {
  const levels = ['Aucun', 'Lecture', 'Commentaire', 'Modification', 'Gestion'];
  const edit = (title, rights, submit) => {
    const part = details(parent, title);
    const draft = { ...rights };
    for (const [key, value] of Object.entries(labels)) {
      const label = node('label', value + ' ');
      select(
        label,
        levels,
        rights[key] || 0,
        (v) => {
          draft[key] = Number(v);
        },
        value
      );
      part.append(label);
    }
    part.append(button('Confirmer', () => submit(draft)));
  };
  const update = async (op, extra = {}) => {
    await request('policy_update', { op, version: policy.version, ...extra });
    await refresh();
  };
  edit('Modules du projet', policy.modules, (rights) => update('modules', { rights }));
  if (!policy.archived) {
    form(
      details(parent, 'Créer un profil sans droits'),
      [['profile', 'Nom du profil']],
      'Créer',
      ({ profile }) => update('profile', { profile, rights: {} })
    );
    for (const profile of policy.profiles) {
      edit('Profil · ' + profile.name, profile.rights, (rights) =>
        update('profile', { profile: profile.name, rights })
      );
      const group = details(parent, 'Affecter le profil ' + profile.name);
      for (const member of policy.members) {
        const diff = Object.keys(labels)
          .filter((k) => (member.rights[k] || 0) !== (profile.rights[k] || 0))
          .map((k) => labels[k] + ' ' + (member.rights[k] || 0) + ' → ' + (profile.rights[k] || 0));
        group.append(
          button(
            member.name +
              ' · ' +
              (diff.join(', ') || 'Mêmes niveaux') +
              ' · remplacer les exceptions',
            () =>
              update('assign_profile', {
                profile: profile.name,
                accounts: [member.id],
                overrides: {},
              })
          )
        );
      }
    }
  }
  parent.append(button('Annuler le transfert en attente', () => update('cancel_transfer')));
  for (const person of policy.members)
    parent.append(
      button(
        'Proposer la responsabilité de toute l’équipe à ' +
          person.name +
          ' · ' +
          person.id.slice(0, 8),
        () => {
          if (
            confirm(
              'Cette personne administrera tous les projets et vous quitterez l’équipe si elle accepte sous sept jours. Continuer ?'
            )
          )
            return update('transfer', { account: person.id });
        }
      )
    );
  parent.append(
    button(
      policy.chat ? 'Fermer la messagerie de l’équipe' : 'Activer la messagerie de l’équipe',
      () => update('chat')
    )
  );
  parent.append(
    button(policy.archived ? 'Réouvrir le projet' : 'Archiver le projet', () => update('archive'))
  );
  parent.append(
    button('Consulter le quota et le journal des accès', async () => {
      const data = await request('diagnostics');
      const view = details(parent, 'Diagnostic du projet');
      view.open = true;
      view.append(node('p', data.reserved + ' / ' + data.quota + ' octets réservés'));
      for (const entry of data.audit)
        view.append(node('p', new Date(entry.at * 1000).toLocaleString() + ' · ' + entry.action));
    })
  );
  for (const invite of policy.invites)
    parent.append(
      button('Révoquer l’invitation ' + invite.id.slice(0, 8), () =>
        update('cancel', { reference: invite.id })
      )
    );
  edit('Inviter un client ou un collaborateur', { portal: 2 }, async (rights) => {
    const { invite } = await request('invite', { rights });
    const p = node('p', 'Code à transmettre une seule fois · ' + invite);
    parent.prepend(p);
  });
  for (const person of policy.members)
    edit(
      person.name +
        (person.profile
          ? ' · remplacer le profil ' + person.profile + ' par des droits directs'
          : ''),
      person.rights,
      (rights) => update('grant', { account: person.id, rights })
    );
  if (policy.rights.git) {
    const repos = details(parent, 'Dépôts partagés');
    form(
      repos,
      [
        ['name', 'Nom du dépôt'],
        ['url', 'URL HTTPS sans identifiants'],
      ],
      'Ajouter un dépôt',
      (fields) => update('repository', fields)
    );
    for (const repo of policy.repositories) {
      repos.append(node('p', repo.name + ' · ' + repo.url));
      for (const person of policy.members.filter((m) => m.rights.git)) {
        const allow = !policy.repoAccess.some((a) => a.account === person.id && a.repo === repo.id);
        repos.append(
          button((allow ? 'Autoriser ' : 'Retirer ') + person.name + ' · ' + repo.name, () =>
            update('repository_access', { account: person.id, repo: repo.id, allow })
          )
        );
      }
    }
  }
  for (const person of policy.members) {
    if (person.rights.chat) {
      const allow = !policy.directory?.includes(person.id);
      parent.append(
        button(
          (allow ? 'Inscrire dans l’annuaire · ' : 'Masquer dans l’annuaire · ') + person.name,
          () => update('directory', { account: person.id, allow })
        )
      );
    }
    parent.append(button('Retirer ' + person.name, () => update('remove', { account: person.id })));
  }
}
function render() {
  const tabs = get('tabs'),
    content = get('content');
  tabs.replaceChildren();
  content.replaceChildren();
  if (policy.handover) {
    content.append(
      node(
        'p',
        'Vous êtes invité à administrer tous les projets de l’équipe. Le responsable actuel quittera l’équipe à votre acceptation.'
      )
    );
    for (const accept of [true, false])
      content.append(
        button(accept ? 'Accepter la responsabilité' : 'Refuser', async () => {
          await request('handover', { accept });
          await load();
        })
      );
  }
  const available = Object.keys(labels).filter((k) => policy.rights[k] > 0);
  if (policy.owner) available.push('admin');
  if (!available.includes(tab)) tab = available[0];
  if (!tab) {
    content.append(node('p', 'Aucun module disponible pour ce projet.'));
    return;
  }
  for (const k of available) {
    const item = button(labels[k] || 'Administration', () => {
      pageIndex = 0;
      tab = k;
      render();
    });
    item.setAttribute('aria-pressed', String(tab === k));
    tabs.append(item);
  }
  if (tab === 'admin') {
    admin(content);
    return;
  }
  const level = policy.archived ? 1 : policy.rights[tab];
  content.append(node('h1', labels[tab]));
  if (!policy.owner && available.length === 1 && tab === 'portal') {
    const banner = node('div');
    banner.className = 'portal-banner';
    banner.append(
      node(
        'p',
        'Espace invité dédié : suivez les livrables publiés, validez une version ou transmettez une demande à l’équipe.'
      )
    );
    content.append(banner);
  }
  const alerts = records.filter((r) => notices.ids.includes(r.id));
  const inbox = details(
    content,
    notices.muted ? 'Notifications en sourdine' : 'Notifications · ' + alerts.length
  );
  for (const r of alerts) inbox.append(node('p', r.fields.title));
  if (alerts.length)
    inbox.append(
      button('Marquer comme lu', async () => {
        await request('inbox', { read: alerts.map((r) => r.id) });
        await refresh();
      })
    );
  inbox.append(
    button(notices.muted ? 'Réactiver les notifications' : 'Mettre en sourdine', async () => {
      await request('inbox', { mute: !notices.muted });
      await refresh();
    })
  );
  if (policy.archived) content.append(node('p', 'Projet archivé'));
  if (tab === 'portal' && level >= 2) {
    const delivery = policy.owner;
    form(
      details(content, delivery ? 'Publier un livrable' : 'Nouvelle demande'),
      [
        ['title', 'Titre'],
        ['description', 'Description'],
      ],
      delivery ? 'Publier' : 'Envoyer',
      (fields) => save(create('portal', { ...fields, type: delivery ? 'delivery' : 'request' }))
    );
  }
  if (level >= 3 && ['ticket', 'task', 'page', 'note'].includes(tab)) {
    const fields = [['title', 'Titre']];
    if (['page', 'note'].includes(tab)) fields.push(['body', 'Markdown']);
    form(details(content, 'Ajouter'), fields, 'Créer', (data) =>
      save(create(tab, { ...data, ...(tab === 'ticket' ? { status: 'backlog' } : {}) }))
    );
  }
  if (tab === 'chat') chatForm(content, level);
  if (tab === 'file' && level >= 3) uploadForm(content);
  const items = records.filter((r) => r.kind === tab).reverse();
  const size = 25;
  const last = Math.max(0, Math.ceil(items.length / size) - 1);
  pageIndex = Math.min(pageIndex, last);
  if (last) {
    const nav = node('div');
    nav.className = 'row';
    const move = (step) => {
      pageIndex += step;
      render();
    };
    if (pageIndex) nav.append(button('Plus récents', () => move(-1)));
    nav.append(
      node(
        'span',
        'Page ' + (pageIndex + 1) + ' / ' + (last + 1) + ' · ' + items.length + ' éléments'
      )
    );
    if (pageIndex < last) nav.append(button('Plus anciens', () => move(1)));
    content.append(nav);
  }
  if (!items.length) content.append(node('p', 'Aucun élément pour le moment.'));
  for (const r of items.slice(pageIndex * size, (pageIndex + 1) * size)) {
    if (tab === 'chat')
      content.append(
        node(
          'small',
          (r.fields.recipients ? 'Privé' : '#' + r.fields.channel) +
            ' · ' +
            (contacts.find((p) => p.id === r.fields.author)?.name ?? 'Membre')
        )
      );
    renderRecord(content, r, level);
  }
}
function stopWatching() {
  if (!subscription) return;
  subscription.onmessage = null;
  subscription.close();
  subscription = null;
}
function editing() {
  return tab === 'admin' || get('content').querySelector('details[open],:focus-within');
}
function watchProject(cursor) {
  if (typeof WebSocket === 'undefined' || !cursor) return;
  const url = new URL('/api/v1/watch', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  subscription = socket;
  const target = project;
  socket.onopen = () => socket.send(JSON.stringify({ project: target, cursor }));
  socket.onmessage = ({ data }) => {
    if (target !== project || loading || socket !== subscription) return;
    if (data === 'check' || (!editing() && !document.hidden))
      refresh(data === 'changed' ? cursor : '').catch(error);
    else get('state').textContent = 'Modifications disponibles. Actualisez après votre saisie.';
  };
}
async function refresh(from = '') {
  if (!project) return;
  stopWatching();
  const current = ++generation;
  loading = true;
  try {
    const next = await request('policy');
    const result = new Map(from ? records.map((r) => [r.id, r]) : []);
    let cursor = from;
    do {
      if (current !== generation) return;
      const { page, more } = await request('changes', { cursor });
      if (current !== generation) return;
      if (cursor && page.reset) return refresh();
      for (const row of page.records) {
        result.delete(row.id);
        if (!row.deleted) result.set(row.id, row);
      }
      cursor = page.next;
      if (!more) break;
    } while (true);
    const inbox = await request('inbox');
    if (current !== generation) return;
    const directory = next.rights.chat ? await request('directory') : [];
    if (current !== generation) return;
    contacts = directory;
    policy = next;
    records = Array.from(result.values());
    notices = inbox;
    render();
    get('state').textContent = 'À jour';
    watchProject(cursor);
  } finally {
    if (current === generation) loading = false;
  }
}
async function load(token = '') {
  const list = await request('list', {}, token);
  user = list.user;
  get('projects').replaceChildren();
  for (const p of list.projects) get('projects').add(new Option(p.team + ' · ' + p.name, p.id));
  project = get('projects').value;
  get('join').hidden = true;
  get('signout').hidden = false;
  get('workspace').hidden = false;
  get('login').reset();
  if (!project)
    get('content').textContent =
      'Aucun projet disponible. Créez ou partagez un projet depuis Nooki Desktop.';
  await refresh();
}
get('projects').onchange = () => {
  pageIndex = 0;
  project = get('projects').value;
  tab = '';
  records = [];
  get('content').replaceChildren();
  get('tabs').replaceChildren();
  refresh().catch(error);
};
async function previewInvite(invite, parent, accept) {
  const view = await request('preview_invite', { invite });
  const box = node('article');
  box.append(
    node('h3', view.team + ' · ' + view.project),
    node('p', 'Expire le ' + new Date(view.expires * 1000).toLocaleString())
  );
  for (const [key, level] of Object.entries(view.rights))
    box.append(
      node(
        'p',
        labels[key] + ' · ' + ['Aucun', 'Lecture', 'Commentaire', 'Modification', 'Gestion'][level]
      )
    );
  box.append(
    button('Accepter l’invitation', async () => {
      box.remove();
      await accept(view.version);
    }),
    button('Annuler', () => box.remove())
  );
  parent.querySelector('article')?.remove();
  parent.append(box);
}
get('login').oninput = () => get('login').querySelector('article')?.remove();
get('login').onsubmit = async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(event.currentTarget));
  const mode = event.submitter?.value || 'invite';
  try {
    if (mode === 'invite') {
      const invite = data.code.trim();
      await previewInvite(invite, get('login'), async (version) => {
        await request('accept', { invite, name: data.name.trim(), version });
        await load();
      });
      return;
    }
    if (mode === 'pair') await request('pair', { code: data.code.trim() });
    await load(mode === 'session' ? data.code.trim() : '');
  } catch (e) {
    error(e);
  }
};
get('refresh').onclick = () => refresh().catch(error);
get('signout').onclick = () =>
  request('logout')
    .then(() => location.reload())
    .catch(error);
const account = get('account');
account.ontoggle = () => {
  account.replaceChildren(node('summary', 'Mon compte et mes appareils'));
  if (!account.open) return;
  form(
    account,
    [['invite', 'Invitation à un autre projet']],
    'Rejoindre avec ce compte',
    async ({ invite }) => {
      await previewInvite(invite, account, async (version) => {
        await request('join', { invite, version });
        account.open = false;
        await load();
      });
    }
  );
  const code = node('p');
  account.append(
    button('Associer un autre appareil', async () => {
      const result = await request('pair_code');
      code.textContent = 'Accès complet au compte, valable 10 min · ' + result.code;
    }),
    code
  );
  const devices = node('div');
  const list = async () => {
    const sessions = await request('sessions');
    devices.replaceChildren();
    for (const s of sessions) {
      const row = node(
        'p',
        s.device.slice(0, 8) + ' · ' + new Date(s.expires * 1000).toLocaleString()
      );
      row.append(
        s.current
          ? ' · cet appareil'
          : button('Révoquer', async () => {
              await request('revoke_device', { device: s.device });
              await list();
            })
      );
      devices.append(row);
    }
  };
  account.append(button('Sessions actives', list), devices);
};
setInterval(() => {
  if (!project || loading || document.hidden || editing()) return;
  refresh().catch(error);
}, 10000);
load().catch((e) => {
  if (e.message !== 'Session expirée') error(e);
});
