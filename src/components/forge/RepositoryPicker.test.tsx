// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NookiConfig, RemoteRepoItem } from '@/types';
import { RepositoryPicker, remoteKey, sessionKey } from './RepositoryPicker';
import { ConnectAccount } from './ConnectAccount';
import { api } from '@/lib/tauri';

vi.mock('@/lib/tauri', () => ({
  api: {
    githubInstallations: vi.fn(),
    githubPage: vi.fn(),
    localRemotes: vi.fn(),
    cloneRemoteProject: vi.fn(),
    setupSources: vi.fn(),
    connectSource: vi.fn(),
    startDevice: vi.fn(),
    terminalOpenExternalUrl: vi.fn(),
    cancelDevice: vi.fn(),
    pollDevice: vi.fn(),
    listGitNookRepos: vi.fn(),
  },
}));
const config = {
  github: { username: 'test' },
  gitnook: { username: 'team', url: 'https://git.example.org' },
  stored_secrets: { github: true, gitnook: true },
  default_clone_dir: 'D:/git',
} as NookiConfig;
const repo = (name: string) =>
  ({
    full_name: name,
    name: name.split('/')[1],
    http_url: 'https://github.com/' + name + '.git',
    ssh_url: 'git@github.com:' + name + '.git',
    provider: 'github',
  }) as RemoteRepoItem;
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(api.githubInstallations).mockResolvedValue([1]);
  vi.mocked(api.localRemotes).mockResolvedValue([]);
});
afterEach(cleanup);

it('loads past page 1 and distinguishes two owners before opening or cloning', async () => {
  const page = [repo('alice/site'), ...Array.from({ length: 99 }, (_, i) => repo('alice/repo-' + i))];
  vi.mocked(api.githubPage)
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce([repo('team/site')]);
  vi.mocked(api.localRemotes).mockResolvedValue([['existing', 'github.com/alice/site']]);
  vi.mocked(api.cloneRemoteProject).mockResolvedValue({ id: 'clone' } as Awaited<
    ReturnType<typeof api.cloneRemoteProject>
  >);
  const onOpen = vi.fn();
  render(<RepositoryPicker config={config} provider="github" onOpen={onOpen} />);
  await screen.findByText('team/site');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'SITE' } });
  expect(screen.queryByText('alice/repo-0')).toBeNull();
  fireEvent.click(screen.getByText('Ouvrir'));
  expect(onOpen).toHaveBeenCalledWith('existing');
  fireEvent.click(screen.getByText('team/site'));
  fireEvent.change(screen.getByLabelText('Nom du dossier local'), { target: { value: 'team-site' } });
  fireEvent.click(screen.getByText('Cloner et ouvrir'));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith('clone'));
  expect(api.cloneRemoteProject).toHaveBeenCalledWith(
    'https://github.com/team/site.git',
    'D:/git',
    'team-site'
  );
});
it('does not expose late results when switching services', async () => {
  let complete!: (rows: RemoteRepoItem[]) => void;
  vi.mocked(api.githubPage).mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  vi.mocked(api.listGitNookRepos).mockResolvedValue([]);
  const view = render(
    <RepositoryPicker config={config} key={sessionKey(config, 'github')} provider="github" onOpen={vi.fn()} />
  );
  await waitFor(() => expect(api.githubPage).toHaveBeenCalled());
  view.rerender(
    <RepositoryPicker
      config={config}
      key={sessionKey(config, 'gitnook')}
      provider="gitnook"
      onOpen={vi.fn()}
    />
  );
  await act(async () => complete([repo('alice/private')]));
  expect(screen.queryByText('alice/private')).toBeNull();
});
it('explains a missing organization installation and does not request global search', async () => {
  vi.mocked(api.githubInstallations).mockResolvedValue([]);
  render(<RepositoryPicker config={config} provider="github" onOpen={vi.fn()} />);
  await screen.findByText(/Aucun dépôt accessible/);
  expect(api.githubPage).not.toHaveBeenCalled();
});
it('does not activate a legacy connection without consent', async () => {
  vi.mocked(api.setupSources).mockResolvedValue({
    legacy: { url: 'https://git.example.org', user: 'alex' },
    gh: null,
  });
  render(<ConnectAccount provider="gitnook" onDone={vi.fn()} />);
  const useAccount = await screen.findByText('Utiliser ce compte');
  expect(api.connectSource).not.toHaveBeenCalled();
  expect(api.startDevice).not.toHaveBeenCalled();
  expect((screen.getByPlaceholderText('https://git.example.org') as HTMLInputElement).value).toBe('');
  await act(async () => {
    fireEvent.click(useAccount);
  });
  expect(api.connectSource).toHaveBeenCalledWith('gitnook', 'legacy', 'https://git.example.org', '');
});
it('refreshes GitHub CLI detection when the app regains focus', async () => {
  vi.mocked(api.setupSources)
    .mockResolvedValueOnce({ legacy: null, gh: null })
    .mockResolvedValue({ legacy: null, gh: { gh_installed: true } as never });
  render(<ConnectAccount provider="github" onDone={vi.fn()} />);
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(await screen.findByText('Utiliser le compte GitHub CLI')).toBeTruthy();
  expect(api.connectSource).not.toHaveBeenCalled();
});
it('maps SSH and HTTPS to the same repository but not different hosts', () => {
  expect(remoteKey('git@github.com:org/site.git')).toBe(remoteKey('https://github.com/org/site'));
  expect(remoteKey('https://git.example.org/org/site')).not.toBe(remoteKey('https://github.com/org/site'));
});

it('opens only the requested instance and cancels polling on dismissal', async () => {
  vi.mocked(api.setupSources).mockResolvedValue({ legacy: null, gh: null });
  const url = 'https://git.example.org/#device';
  vi.mocked(api.startDevice).mockResolvedValue({ id: 'local', url, code: '0DE12BBC02', interval: 5 });
  vi.mocked(api.terminalOpenExternalUrl).mockResolvedValue(undefined);
  vi.mocked(api.cancelDevice).mockResolvedValue(undefined);
  render(<ConnectAccount provider="gitnook" onDone={vi.fn()} />);
  const button = screen.getByText('Se connecter dans le navigateur') as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.change(screen.getByPlaceholderText('https://git.example.org'), {
    target: { value: 'https://git.example.org' },
  });
  fireEvent.click(button);
  await screen.findByText('0DE12BBC02');
  expect(api.startDevice).toHaveBeenCalledWith('https://git.example.org');
  expect(api.terminalOpenExternalUrl).toHaveBeenCalledWith(url);
  fireEvent.click(screen.getByText('Annuler'));
  expect(api.cancelDevice).toHaveBeenCalledWith('local');
  expect(api.pollDevice).not.toHaveBeenCalled();
});
it('clears a previously selected private repository if access changes', async () => {
  vi.mocked(api.githubPage)
    .mockResolvedValueOnce([repo('alice/private')])
    .mockResolvedValue([]);
  const view = render(<RepositoryPicker config={config} provider="github" onOpen={vi.fn()} />);
  fireEvent.click(await screen.findByText('alice/private'));
  expect(screen.getByText('Cloner et ouvrir')).toBeTruthy();
  view.rerender(
    <RepositoryPicker config={{ ...config, github_session: 'new' }} provider="github" onOpen={vi.fn()} />
  );
  await screen.findByText(/Aucun dépôt accessible/);
  expect(screen.queryByText('Cloner et ouvrir')).toBeNull();
  expect(screen.queryByText('alice/private')).toBeNull();
});

it('offers working alternatives when no GitHub App was configured', async () => {
  vi.mocked(api.setupSources).mockResolvedValue({ legacy: null, gh: null, browser: false });
  render(<ConnectAccount provider="github" onDone={vi.fn()} />);
  await screen.findByText(/Cette édition ne propose/);
  expect(screen.queryByText('Se connecter dans le navigateur')).toBeNull();
  expect(screen.getByLabelText('Jeton personnel').closest('details')?.open).toBe(true);
});
