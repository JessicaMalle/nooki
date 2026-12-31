// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { api } from '@/lib/tauri';
import type { RepoStatus, SpaceEntry } from '@/types';
import { inspectRoots } from './Repositories';

it('fetches only selected repositories and keeps results after a partial failure', async () => {
  const roots = ['a', 'b', 'c'].map((id) => ({ id }) as SpaceEntry);
  const fetch = vi
    .spyOn(api, 'gitFetchAll')
    .mockRejectedValueOnce(Error('absent'))
    .mockResolvedValue('ok');
  vi.spyOn(api, 'getGitRepoStatus').mockResolvedValue({
    branch: 'main',
    ahead: 1,
    behind: 0,
    files: [],
  } as unknown as RepoStatus);
  const result = await inspectRoots(roots, ['a', 'c']);
  expect(fetch.mock.calls).toEqual([['a'], ['c']]);
  expect(result.map((r) => r.branch)).toEqual([null, 'main', 'main']);
  expect(result[0].label).toContain('absent');
  vi.restoreAllMocks();
});
