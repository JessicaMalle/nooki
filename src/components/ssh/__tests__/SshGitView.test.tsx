// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SshGitView } from '@/components/ssh/SshGitView';

const mockInvoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  convertFileSrc: (p: string) => p,
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
  confirm: vi.fn().mockResolvedValue(true),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SshGitView (Phase 6)', () => {
  it('displays remote git status, diff, and runs pull', async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === 'ssh_git_status') {
        return Promise.resolve({
          is_git_repo: true,
          repo_root: '/var/www/app',
          branch: 'main',
          upstream: 'origin/main',
          ahead: 1,
          behind: 2,
          stash_count: 1,
          changes: [{ path: 'nginx.conf', status: 'modified', staged: false }],
          branches: [
            { name: 'main', is_current: true },
            { name: 'staging', is_current: false },
          ],
          remotes: ['origin: git@github.com:org/app.git'],
          recent_commits: [
            {
              hash: '1234567890',
              short_hash: '1234567',
              message: 'feat: deploy',
              author: 'Jessica',
              date_relative: '5 minutes ago',
            },
          ],
        });
      }
      if (cmd === 'ssh_git_diff') {
        return Promise.resolve('@@ -1,1 +1,1 @@\n-old\n+new');
      }
      if (cmd === 'ssh_git_pull') {
        return Promise.resolve('Already up to date.');
      }
      return Promise.resolve('');
    });

    const onToast = vi.fn();
    render(<SshGitView hostId="h-1" initialPath="/var/www/app" onToast={onToast} />);

    await waitFor(() => {
      expect(screen.getByText('nginx.conf')).toBeTruthy();
      expect(screen.getByText('feat: deploy')).toBeTruthy();
      expect(screen.getByText('↑1')).toBeTruthy();
      expect(screen.getByText('↓2')).toBeTruthy();
    });

    fireEvent.click(screen.getByText('nginx.conf'));
    await waitFor(() => {
      expect(screen.getByText('+new')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Pull' }));
    await waitFor(() => {
      expect(mockInvoke).toHaveBeenCalledWith('ssh_git_pull', {
        hostId: 'h-1',
        repoPath: '/var/www/app',
      });
    });
  });
});
