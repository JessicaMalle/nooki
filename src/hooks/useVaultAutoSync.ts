import { useEffect, useRef } from 'react';
import { api } from '@/lib/tauri';
import type { SpaceEntry } from '@/types';

/**
 * Runs background auto-sync strictly for Grimoire and Sanctuary spaces (NEVER Code Projects!)
 * and strictly inside the primary window (`enabled = windowKind === 'main'`).
 */
export function useVaultAutoSync(spaces: SpaceEntry[], enabled: boolean) {
  const runningIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!enabled) return;
    const vaults = spaces.filter((s) => s.kind !== 'project' && s.auto_sync_enabled);
    if (vaults.length === 0) return;

    const timers = vaults.map((vault) => {
      const intervalMs = Math.max(30, vault.auto_sync_interval_secs || 300) * 1000;
      return window.setInterval(async () => {
        if (runningIdsRef.current.has(vault.id)) return;
        runningIdsRef.current.add(vault.id);
        try {
          await api.commitAndSyncVault(vault.id, null, true);
        } catch {
          // Background auto-sync stays quiet on transient network issues
        } finally {
          runningIdsRef.current.delete(vault.id);
        }
      }, intervalMs);
    });

    return () => {
      for (const id of timers) window.clearInterval(id);
    };
  }, [spaces, enabled]);
}
