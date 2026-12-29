import { expect, it, vi } from 'vitest';
import { ensureDraft } from './release-draft.mjs';

const tag = 'v1.2.3';
const sha = 'a'.repeat(40);
const draft = { id: 17, draft: true, tag_name: tag };
const run = (api: ReturnType<typeof vi.fn>) => ensureDraft('org/app', tag, sha, api, async () => {});

it('uses the creation response without relying on a fresh list', async () => {
  const api = vi.fn().mockReturnValueOnce([[]]).mockReturnValueOnce(draft);
  expect(await run(api)).toBe(17);
  expect(api).toHaveBeenCalledTimes(2);
  expect(api.mock.calls[1]).toContain('target_commitish=' + sha);
  expect(api.mock.calls[1]).toContain('draft=true');
});

it('reuses an existing draft even on a later page', async () => {
  const api = vi.fn().mockReturnValue([[], [draft]]);
  expect(await run(api)).toBe(17);
  expect(api).toHaveBeenCalledTimes(1);
});

it('reconciles delayed visibility after a lost response without creating twice', async () => {
  const api = vi.fn().mockReturnValueOnce([[]])
    .mockImplementationOnce(() => { throw new Error('lost response'); })
    .mockReturnValueOnce([[]]).mockReturnValueOnce([[draft]]);
  expect(await run(api)).toBe(17);
  expect(api.mock.calls.filter((args) => args.includes('POST'))).toHaveLength(1);
});

it('stops on published or duplicate releases', async () => {
  await expect(run(vi.fn().mockReturnValue([[{...draft, draft: false}]]))).rejects.toThrow('unpublished');
  await expect(run(vi.fn().mockReturnValue([[draft, draft]]))).rejects.toThrow('Multiple');
});
