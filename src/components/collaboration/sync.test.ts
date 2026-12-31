// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import { startBackgroundSync, rememberScope, forgetScopes, synchronize } from './sync';
import type { Scope } from './Replica';
vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

it('reconnects a closed project once, clears stale permissions and stops after logout', async () => {
  const scope: Scope = ['https://example.test', 'id', 'p'];
  const hidden = rememberScope(scope, 'device');
  const stop = startBackgroundSync();
  try {
    expect(invoke).not.toHaveBeenCalled();
    hidden();
    vi.mocked(invoke).mockResolvedValueOnce({ rights: { ticket: 3 }, archived: true });
    window.dispatchEvent(new Event('online'));
    await synchronize(scope, 'device', true);
    expect(invoke).toHaveBeenCalledTimes(1);
    const key = JSON.stringify(scope) + '.rights';
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ ticket: 1 });
    vi.mocked(invoke).mockRejectedValueOnce('Accès retiré');
    await expect(synchronize(scope, 'device', false)).rejects.toBe('Accès retiré');
    expect(localStorage.getItem(key)).toBeNull();
    rememberScope(scope, 'device')();
    forgetScopes('device');
    window.dispatchEvent(new Event('online'));
    expect(invoke).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    localStorage.clear();
  }
});
