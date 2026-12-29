import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { api } from '@/lib/tauri';
import type { NookiConfig, SpaceFsEvent } from '@/types';

export interface NookiSyncHandlers {
  onConfigUpdated?: (cfg: NookiConfig) => void;
  onDumpUpdated?: (entryId: string) => void;
  onTasksUpdated?: (spaceId: string) => void;
  onTicketsUpdated?: (spaceId: string) => void;
  onGitStatusChanged?: (spaceId: string) => void;
  onSpaceFsChanged?: (event: SpaceFsEvent) => void;
  onTrayAiCommit?: () => void;
  onTrayPush?: () => void;
  onTrayCheckUpdates?: () => void;
}

export function useNookiSync(handlers: NookiSyncHandlers) {
  const ref = useRef(handlers);
  ref.current = handlers;

  useEffect(() => {
    let active = true;
    let revision = 0;
    const unlisteners: Array<() => void> = [];

    const bind = async () => {
      try {
        const subs = await Promise.all([
          listen<void>('nooki:config-updated', () => {
            if (!active || !ref.current.onConfigUpdated) return;
            const request = ++revision;
            void api.getNookiConfig().then((config) => {
              if (active && request === revision) ref.current.onConfigUpdated?.(config);
            }).catch(() => console.warn('Actualisation des paramètres impossible.'));
          }),
          listen<string>('nooki:dump-updated', (e) => ref.current.onDumpUpdated?.(e.payload)),
          listen<string>('nooki:tasks-updated', (e) => ref.current.onTasksUpdated?.(e.payload)),
          listen<string>('nooki:tickets-updated', (e) =>
            ref.current.onTicketsUpdated?.(e.payload)
          ),
          listen<string>('nooki:git-status-changed', (e) =>
            ref.current.onGitStatusChanged?.(e.payload)
          ),
          listen<SpaceFsEvent>('nooki:space-fs-changed', (e) =>
            ref.current.onSpaceFsChanged?.(e.payload)
          ),
          listen<void>('tray-ai-commit', () => ref.current.onTrayAiCommit?.()),
          listen<void>('tray-push', () => ref.current.onTrayPush?.()),
          listen<void>('tray-check-updates', () => ref.current.onTrayCheckUpdates?.()),
        ]);
        if (!active) {
          for (const u of subs) u();
        } else {
          unlisteners.push(...subs);
        }
      } catch {
        // Ignore in non-Tauri Vitest/browser test environments
      }
    };

    void bind();

    return () => {
      active = false;
      for (const u of unlisteners) u();
    };
  }, []);
}
