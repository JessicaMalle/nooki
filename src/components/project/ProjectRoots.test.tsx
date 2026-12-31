// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectRoots } from './ProjectRoots';
import { api } from '@/lib/tauri';
import type { SpaceEntry } from '@/types';
vi.mock('@/components/collaboration/Collaboration', () => ({Collaboration:()=>null}));

vi.mock('@/lib/tauri', () => ({
  pickDirectory: vi.fn(async () => '/work/mobile'),
  api: { changeProjectRoot: vi.fn(async () => 'mobile') },
}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const props = {
  project: {id:'p', name:'Projet'} as SpaceEntry,
  roots: [{ id:'api', path:'/work/api', name:'API' } as SpaceEntry],
  managed: true, selected: 'api', readOnly: false,
  onChanged: vi.fn(), onSelect: vi.fn(), onToast: vi.fn(),
};
it('selects a new worktree without replacing the project', async () => {
  render(<ProjectRoots {...props}/>);
  fireEvent.click(screen.getByText('Associer un dossier ou dépôt'));
  await waitFor(() => expect(props.onSelect).toHaveBeenCalledWith('mobile'));
  expect(api.changeProjectRoot).toHaveBeenCalledWith('p', null, '/work/mobile');
});
it('confirms removal of a link only and blocks stale targets', () => {
  const view = render(<ProjectRoots {...props}/>);
  fireEvent.click(screen.getByText('Détacher'));
  expect(api.changeProjectRoot).not.toHaveBeenCalled();
  view.rerender(<ProjectRoots {...props} roots={[]} readOnly/>);
  expect(screen.getByText('Dossier indisponible')).toBeTruthy();
  expect(screen.queryByText('Confirmer')).toBeNull();
  expect(props.onSelect).not.toHaveBeenCalled();
});
