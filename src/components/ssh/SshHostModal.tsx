import { confirm as confirmDialog } from '@tauri-apps/plugin-dialog';
import { useEffect, useState } from 'react';
import { FolderOpen, Import, KeyRound, Loader2, Server } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { api, pickSingleFile } from '@/lib/tauri';
import type {
  DiscoveredSshHost,
  LocalSshKeyInfo,
  SshAuthMethod,
  SshHostProfile,
} from '@/types';

interface SshHostModalProps {
  open: boolean;
  editing: SshHostProfile | null;
  onClose: () => void;
  onSaved: (profile: SshHostProfile) => void;
  onToast: (msg: string) => void;
}

const EMPTY_PROFILE: SshHostProfile = {
  id: '',
  name: '',
  host: '',
  port: 22,
  user: '',
  auth_method: 'auto',
  key_path: null,
  proxy_jump: null,
  default_path: null,
  pinned_paths: [],
  color: null,
  emoji: null,
  group: null,
  source: 'manual',
  pinned: false,
  last_connected_at: null,
};

export function SshHostModal({
  open,
  editing,
  onClose,
  onSaved,
  onToast,
}: SshHostModalProps) {
  const [tab, setTab] = useState<'manual' | 'import'>('manual');
  const [form, setForm] = useState<SshHostProfile>(EMPTY_PROFILE);
  const [secretValue, setSecretValue] = useState('');
  const [saveSecretToKeychain, setSaveSecretToKeychain] = useState(true);
  const [hasStoredSecret, setHasStoredSecret] = useState(false);
  const [localKeys, setLocalKeys] = useState<LocalSshKeyInfo[]>([]);
  const [discovered, setDiscovered] = useState<DiscoveredSshHost[]>([]);
  const [loadingDiscovery, setLoadingDiscovery] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) { setSecretValue(''); return; }
    setError(null);
    setSecretValue('');
    setTab(editing ? 'manual' : 'manual');
    const next = editing ? { ...editing } : { ...EMPTY_PROFILE };
    setForm(next);

    void api.sshListLocalKeys().then(setLocalKeys).catch(() => setLocalKeys([]));
    if (editing?.id) {
      const secretKind = editing.auth_method === 'key_file' ? 'passphrase' : 'password';
      void api.sshHasHostSecret(editing.id, secretKind).then(setHasStoredSecret).catch(() => {});
    } else {
      setHasStoredSecret(false);
    }
  }, [open, editing]);

  const identityChanged = Boolean(editing && (
    editing.host !== form.host || editing.user !== form.user || editing.port !== form.port ||
    editing.proxy_jump !== form.proxy_jump || editing.key_path !== form.key_path ||
    editing.auth_method !== form.auth_method
  ));
  useEffect(() => {
    setSecretValue('');
  }, [form.host, form.user, form.port, form.proxy_jump, form.key_path, form.auth_method]);

  const loadSshConfig = async () => {
    setLoadingDiscovery(true);
    try {
      const items = await api.sshDiscoverSshConfig();
      setDiscovered(items);
    } catch (e) {
      onToast(String(e));
    } finally {
      setLoadingDiscovery(false);
    }
  };

  useEffect(() => {
    if (open && tab === 'import' && discovered.length === 0) {
      void loadSshConfig();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);

  const applyDiscovered = (d: DiscoveredSshHost) => {
    setForm({
      ...EMPTY_PROFILE,
      name: d.alias,
      host: d.host,
      port: d.port,
      user: d.user,
      key_path: d.key_path,
      proxy_jump: d.proxy_jump,
      auth_method: 'auto',
      source: 'ssh_config',
    });
    setTab('manual');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!form.host.trim()) {
      setError("L'adresse du serveur est obligatoire.");
      return;
    }
    setSaving(true);
    try {
      if (identityChanged) {
        const accepted = await confirmDialog(
          'Changer de destination supprime les identifiants enregistrés et les chemins épinglés de ce profil. Continuer ?',
          { title: 'Identité SSH', kind: 'warning' }
        );
        if (!accepted) return;
      }
      const saved = await api.sshSaveHost({
        ...form,
        name: form.name.trim() || form.host.trim(),
        host: form.host.trim(),
        user: form.user.trim(),
        port: Number(form.port) || 22,
        key_path: form.key_path?.trim() || null,
        proxy_jump: form.proxy_jump?.trim() || null,
        default_path: form.default_path?.trim() || null,
      });

      if (saveSecretToKeychain && secretValue.length > 0) {
        const kind = saved.auth_method === 'key_file' ? 'passphrase' : 'password';
        try {
          await api.sshSetHostSecret(saved.id, kind, secretValue);
        } catch (secErr) {
          onToast(`Hôte enregistré, mais trousseau indisponible : ${String(secErr)}`);
        }
      }

      onSaved(saved);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  };

  const secretKindLabel =
    form.auth_method === 'key_file' ? 'Passphrase de clé (optionnel)' : 'Mot de passe SSH (optionnel)';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Modifier « ${editing.name} »` : 'Nouveau serveur SSH'}
      maxWidth="max-w-lg"
    >
      <div className="p-5 flex flex-col gap-4 text-xs">
        {!editing && (
          <div
            className="inline-flex p-1 rounded-xl border self-start"
            style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
          >
            <button
              type="button"
              onClick={() => setTab('manual')}
              className={`px-3 py-1 rounded-lg cursor-pointer ${
                tab === 'manual' ? 'bg-[var(--bg-surface)] text-[var(--accent)] font-semibold' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Server className="w-3.5 h-3.5 inline mr-1.5" />
              Configuration
            </button>
            <button
              type="button"
              onClick={() => setTab('import')}
              className={`px-3 py-1 rounded-lg cursor-pointer ${
                tab === 'import' ? 'bg-[var(--bg-surface)] text-[var(--accent)] font-semibold' : 'text-[var(--text-secondary)]'
              }`}
            >
              <Import className="w-3.5 h-3.5 inline mr-1.5" />
              Importer ~/.ssh/config
            </button>
          </div>
        )}

        {tab === 'import' ? (
          <div className="flex flex-col gap-2 max-h-80 overflow-y-auto scroller">
            {loadingDiscovery ? (
              <div className="py-8 flex items-center justify-center gap-2 text-[var(--text-muted)]">
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" />
                Lecture de ~/.ssh/config…
              </div>
            ) : discovered.length === 0 ? (
              <div className="py-8 text-center text-[var(--text-muted)]">
                Aucun hôte concret trouvé dans <code>~/.ssh/config</code>.
              </div>
            ) : (
              discovered.map((d) => (
                <button
                  key={`${d.alias}:${d.host}:${d.port}`}
                  type="button"
                  onClick={() => applyDiscovered(d)}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border hover:border-[var(--accent)] text-left cursor-pointer"
                  style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
                >
                  <div className="min-w-0">
                    <div className="font-semibold truncate">{d.alias}</div>
                    <div className="font-mono text-[11px] text-[var(--text-muted)] truncate">
                      {d.user}@{d.host}:{d.port}
                      {d.proxy_jump ? ` via ${d.proxy_jump}` : ''}
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--accent)] shrink-0">
                    Importer
                  </span>
                </button>
              ))
            )}
          </div>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={handleSubmit}>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Nom affiché</span>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="ex: Prod API"
                  className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Utilisateur</span>
                <input
                  type="text"
                  value={form.user}
                  onChange={(e) => setForm({ ...form, user: e.target.value })}
                  placeholder="deploy"
                  className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </label>
            </div>

            <div className="grid grid-cols-[1fr_92px] gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Hôte / IP</span>
                <input
                  type="text"
                  value={form.host}
                  onChange={(e) => setForm({ ...form, host: e.target.value })}
                  placeholder="srv.example.com"
                  className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Port</span>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={form.port}
                  onChange={(e) => setForm({ ...form, port: Number(e.target.value) })}
                  className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Authentification</span>
                <select
                  value={form.auth_method}
                  onChange={(e) =>
                    setForm({ ...form, auth_method: e.target.value as SshAuthMethod })
                  }
                  className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                >
                  <option value="auto">Auto (agent → clé → mot de passe)</option>
                  <option value="agent">SSH Agent uniquement</option>
                  <option value="key_file">Fichier clé privée</option>
                  <option value="password">Mot de passe (trousseau OS)</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Dossier initial</span>
                <input
                  type="text"
                  value={form.default_path ?? ''}
                  onChange={(e) => setForm({ ...form, default_path: e.target.value || null })}
                  placeholder="/var/www (défaut: home)"
                  className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
                  style={{ borderColor: 'var(--border-subtle)' }}
                />
              </label>
            </div>

            {(form.auth_method === 'auto' || form.auth_method === 'key_file') && (
              <div className="flex flex-col gap-1">
                <span className="text-[var(--text-secondary)] font-medium">Clé privée SSH</span>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={form.key_path ?? ''}
                    onChange={(e) => setForm({ ...form, key_path: e.target.value || null })}
                    placeholder="~/.ssh/id_ed25519"
                    list="nooki-local-ssh-keys"
                    className="flex-1 px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
                    style={{ borderColor: 'var(--border-subtle)' }}
                  />
                  <datalist id="nooki-local-ssh-keys">
                    {localKeys.map((k) => (
                      <option key={k.path} value={k.path} />
                    ))}
                  </datalist>
                  <button
                    type="button"
                    onClick={async () => {
                      const picked = await pickSingleFile('Sélectionner une clé privée SSH');
                      if (picked) setForm({ ...form, key_path: picked });
                    }}
                    className="px-3 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                    style={{ borderColor: 'var(--border-subtle)' }}
                    title="Parcourir"
                  >
                    <FolderOpen className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <label className="flex flex-col gap-1">
              <span className="text-[var(--text-secondary)] font-medium">
                Bastion ProxyJump (optionnel)
              </span>
              <input
                type="text"
                value={form.proxy_jump ?? ''}
                onChange={(e) => setForm({ ...form, proxy_jump: e.target.value || null })}
                placeholder="ex: bastion ou user@bastion.example.com:22"
                className="px-3 py-2 rounded-xl border bg-[var(--bg-elevated)] font-mono outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
            </label>

            <div
              className="rounded-xl border p-3 flex flex-col gap-2"
              style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border-subtle)' }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-[var(--accent)]" />
                  {secretKindLabel}
                </span>
                {hasStoredSecret && !identityChanged && (
                  <span className="text-[10px] text-[var(--status-success)]">
                    Déjà dans le trousseau OS
                  </span>
                )}
              </div>
              <input
                type="password"
                value={secretValue}
                onChange={(e) => setSecretValue(e.target.value)}
                placeholder={
                  hasStoredSecret && !identityChanged
                    ? 'Laisser vide pour conserver le secret enregistré'
                    : 'Stocké dans le trousseau OS, jamais dans config.json'
                }
                className="px-3 py-1.5 rounded-lg border bg-[var(--bg-surface)] outline-none"
                style={{ borderColor: 'var(--border-subtle)' }}
              />
              <label className="inline-flex items-center gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveSecretToKeychain}
                  onChange={(e) => setSaveSecretToKeychain(e.target.checked)}
                />
                Enregistrer dans le trousseau système (macOS Keychain)
              </label>
            </div>

            {error && (
              <div className="text-[var(--status-danger)] text-[11px]">{error}</div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl border hover:bg-[var(--bg-elevated)] cursor-pointer"
                style={{ borderColor: 'var(--border-subtle)' }}
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl font-semibold text-white inline-flex items-center gap-1.5 disabled:opacity-40 cursor-pointer"
                style={{ backgroundColor: 'var(--accent-strong)' }}
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {editing ? 'Enregistrer' : 'Ajouter le serveur'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
