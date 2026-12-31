// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { afterEach, it, expect, vi } from 'vitest';
import { FirstProject } from './FirstProject';
import { AddProjectModal } from './AddProjectModal';
import { api } from '@/lib/tauri';
import type { NookiConfig } from '@/types';

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('creates an offline first project without reading a Git identity or clone directory', async () => {
  const identity = vi.spyOn(api, 'currentIdentity').mockResolvedValue(['', '']);
  const directory = vi.spyOn(api, 'getDefaultCloneDir').mockResolvedValue('');
  const create = vi.spyOn(api, 'createEmptyProject').mockResolvedValue('new-id');
  const choose = vi.fn();
  const first = render(<FirstProject choose={choose} skip={vi.fn()} />);
  fireEvent.click(screen.getByText('Créer un projet sans Git'));
  expect(choose).toHaveBeenCalledWith('empty');
  first.unmount();
  const added = vi.fn();
  render(
    <AddProjectModal
      initial="empty"
      config={{} as NookiConfig}
      open
      onClose={vi.fn()}
      onOpenScanModal={vi.fn()}
      onAdded={added}
    />
  );
  fireEvent.change(screen.getByLabelText('Nom du projet'), { target: { value: ' Studio ' } });
  fireEvent.click(screen.getByText('Créer le projet'));
  await waitFor(() => expect(added).toHaveBeenCalledWith('new-id'));
  expect(create).toHaveBeenCalledWith('Studio');
  expect(identity).not.toHaveBeenCalled();
  expect(directory).not.toHaveBeenCalled();
});
