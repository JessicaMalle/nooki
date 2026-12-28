// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SshAdminPanel } from '@/components/ssh/SshAdminPanel';

const mockInvoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
  convertFileSrc: (p: string) => p,
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(),
  confirm: vi.fn().mockResolvedValue(true),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('SshAdminPanel (Phase 3)', () => {
  it('renders server metrics and switches gracefully to systemd and docker tabs', async () => {
    mockInvoke.mockImplementation((cmd: string) => {
      if (cmd === 'ssh_fetch_metrics') {
        return Promise.resolve({
          hostname: 'vps-prod',
          kernel: 'Linux 6.8.0 (x86_64)',
          uptime_secs: 90061,
          cpu_cores: 4,
          load_1: 0.35,
          load_5: 0.28,
          load_15: 0.22,
          mem_total_bytes: 8 * 1024 * 1024 * 1024,
          mem_used_bytes: 2 * 1024 * 1024 * 1024,
          swap_total_bytes: 2 * 1024 * 1024 * 1024,
          swap_used_bytes: 0,
          disks: [
            {
              filesystem: '/dev/sda1',
              mount: '/',
              total_bytes: 100 * 1024 * 1024 * 1024,
              used_bytes: 40 * 1024 * 1024 * 1024,
              avail_bytes: 60 * 1024 * 1024 * 1024,
            },
          ],
          has_systemctl: true,
          has_docker: true,
          has_rg: true,
          collected_at: 1700000000,
        });
      }
      if (cmd === 'ssh_list_systemd_units') {
        return Promise.resolve([
          {
            unit: 'nginx.service',
            load_state: 'loaded',
            active_state: 'active',
            sub_state: 'running',
            description: 'A high performance web server',
          },
        ]);
      }
      if (cmd === 'ssh_list_docker_containers') {
        return Promise.reject('Docker n\'est pas installé sur ce serveur.');
      }
      return Promise.resolve(null);
    });

    render(<SshAdminPanel hostId="h-1" onToast={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('vps-prod')).toBeTruthy();
      expect(screen.getByText('25%')).toBeTruthy();
      expect(screen.getByText('0.35')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'systemd' }));
    await waitFor(() => {
      expect(screen.getByText('nginx.service')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Docker' }));
    await waitFor(() => {
      expect(screen.getByText(/Docker n'est pas installé/)).toBeTruthy();
    });
  });
});
