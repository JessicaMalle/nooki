// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { SshHostKeyModal } from '@/components/ssh/SshHostKeyModal';
import { SshListView } from '@/components/ssh/SshListView';
import { SshMillerColumns } from '@/components/ssh/SshMillerColumns';
import type { RemoteDirEntry } from '@/types';

beforeAll(() => {
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
    };
  }
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const SAMPLE_ENTRIES: RemoteDirEntry[] = [
  {
    name: 'etc',
    path: '/etc',
    kind: 'dir',
    symlink_is_dir: false,
    symlink_target: null,
    size: 4096,
    modified_at: 1700000000,
    permissions_octal: '0755',
    permissions_display: 'drwxr-xr-x',
    uid: 0,
    gid: 0,
    is_hidden: false,
  },
  {
    name: 'nginx.conf',
    path: '/etc/nginx.conf',
    kind: 'file',
    symlink_is_dir: false,
    symlink_target: null,
    size: 2048,
    modified_at: 1700001000,
    permissions_octal: '0644',
    permissions_display: '-rw-r--r--',
    uid: 0,
    gid: 0,
    is_hidden: false,
  },
];

describe('SshFinder UI components', () => {
  it('renders Miller columns and file inspector with actions', () => {
    const onQuickLook = vi.fn();
    const onSelect = vi.fn();
    render(
      <SshMillerColumns
        columns={[
          {
            path: '/',
            entries: SAMPLE_ENTRIES,
            loading: false,
            error: null,
            selectedPath: '/etc/nginx.conf',
          },
        ]}
        inspectedFile={SAMPLE_ENTRIES[1]}
        onSelectInColumn={onSelect}
        onOpenEntry={vi.fn()}
        onQuickLook={onQuickLook}
        onDownload={vi.fn()}
        onRename={vi.fn()}
        onChmod={vi.fn()}
        onDelete={vi.fn()}
        onContextMenu={vi.fn()}
      />
    );

    expect(screen.getByText('etc')).toBeTruthy();
    expect(screen.getAllByText('nginx.conf').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('2.0 Ko')).toBeTruthy();

    fireEvent.click(screen.getByText('Aperçu / Éditer (Espace)'));
    expect(onQuickLook).toHaveBeenCalledWith(SAMPLE_ENTRIES[1]);
  });

  it('toggles sort column in SshListView', () => {
    const onToggleSort = vi.fn();
    render(
      <SshListView
        entries={SAMPLE_ENTRIES}
        selectedPaths={new Set()}
        sortColumn="name"
        sortDirection="asc"
        onToggleSort={onToggleSort}
        onSelect={vi.fn()}
        onOpen={vi.fn()}
        onContextMenu={vi.fn()}
      />
    );

    fireEvent.click(screen.getByText('Taille'));
    expect(onToggleSort).toHaveBeenCalledWith('size');
  });

  it('blocks approval button on known_hosts mismatch challenge (anti-MITM)', () => {
    const onResolve = vi.fn();
    render(
      <SshHostKeyModal
        challenge={{
          challenge_id: 'chg-1',
          host_id: 'h-1',
          host: 'prod.example.com',
          port: 22,
          algorithm: 'ssh-ed25519',
          fingerprint_sha256: 'SHA256:newkey',
          mismatch: true,
          previous_fingerprint: 'SHA256:oldkey',
        }}
        onResolve={onResolve}
      />
    );

    expect(screen.getByText(/Connexion bloquée par sécurité/)).toBeTruthy();
    expect(screen.queryByText('Faire confiance et connecter')).toBeNull();
    fireEvent.click(screen.getByText('Fermer (connexion bloquée)'));
    expect(onResolve).toHaveBeenCalledWith('chg-1', false);
  });

  it('allows TOFU trust approval on unknown host key', () => {
    const onResolve = vi.fn();
    render(
      <SshHostKeyModal
        challenge={{
          challenge_id: 'chg-2',
          host_id: 'h-2',
          host: 'new.example.com',
          port: 22,
          algorithm: 'ssh-ed25519',
          fingerprint_sha256: 'SHA256:firstkey',
          mismatch: false,
          previous_fingerprint: null,
        }}
        onResolve={onResolve}
      />
    );

    fireEvent.click(screen.getByText('Faire confiance et connecter'));
    expect(onResolve).toHaveBeenCalledWith('chg-2', true);
  });

  it('hard-blocks a revoked host key', () => {
    const onResolve = vi.fn();
    render(
      <SshHostKeyModal
        challenge={{
          challenge_id: 'chg-3',
          host_id: 'h-3',
          host: 'old.example.com',
          port: 22,
          algorithm: 'ssh-ed25519',
          fingerprint_sha256: 'SHA256:revoked',
          mismatch: true,
          previous_fingerprint: null,
          revoked: true,
        }}
        onResolve={onResolve}
      />
    );

    expect(screen.getByText(/Clé serveur révoquée/)).toBeTruthy();
    expect(screen.getByText('@revoked')).toBeTruthy();
    expect(screen.queryByText('Faire confiance et connecter')).toBeNull();
    fireEvent.click(screen.getByText('Fermer (connexion bloquée)'));
    expect(onResolve).toHaveBeenCalledWith('chg-3', false);
  });

  it('warns loudly when the host is already known with another key type (downgrade)', () => {
    const onResolve = vi.fn();
    render(
      <SshHostKeyModal
        challenge={{
          challenge_id: 'chg-4',
          host_id: 'h-4',
          host: 'git.example.com',
          port: 22,
          algorithm: 'ecdsa-sha2-nistp256',
          fingerprint_sha256: 'SHA256:attacker',
          mismatch: false,
          previous_fingerprint: null,
          other_algorithms_known: ['ssh-ed25519'],
          known_fingerprints: ['SHA256:legit'],
        }}
        onResolve={onResolve}
      />
    );

    expect(screen.getByRole('alert').textContent).toContain('ssh-ed25519');
    expect(screen.getByText('SHA256:legit')).toBeTruthy();
    expect(screen.queryByText('Faire confiance et connecter')).toBeNull();
    fireEvent.click(screen.getByText('Refuser'));
    expect(onResolve).toHaveBeenCalledWith('chg-4', false);
  });
});
