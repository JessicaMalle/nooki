import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import type { Scope, Replica } from './Replica';
import type { Rights } from './Teams';
import type { Repository } from './Repositories';

export interface CollabSignalPayload {
  origin?: string;
  project?: string;
  signal?: string;
}

export function onCollabSignal(handler: (payload: CollabSignalPayload) => void): () => void {
  let active = true;
  let unlistenTauri: (() => void) | null = null;
  const onDom = (ev: Event) => {
    const detail = (ev as CustomEvent<CollabSignalPayload>).detail ?? {};
    if (active) handler(detail);
  };
  window.addEventListener('nooki:collab-changed', onDom);

  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    void listen<CollabSignalPayload>('nooki:collab-changed', (ev) => {
      if (active) handler(ev.payload ?? {});
    })
      .then((fn) => {
        if (!active) fn();
        else unlistenTauri = fn;
      })
      .catch(() => {});
  }

  return () => {
    active = false;
    window.removeEventListener('nooki:collab-changed', onDom);
    unlistenTauri?.();
  };
}

type Snapshot = { replica: Replica; rights: Rights; archived: boolean; repositories: Repository[] };
const running = new Map<string, Promise<Snapshot>>();
const active = new Set<string>();
const prefix = 'nooki.sync.';
const identifier = (scope: Scope) => JSON.stringify(scope);

export function rememberScope(scope: Scope, device: string) {
  const key = identifier(scope);
  localStorage.setItem(prefix + key, device);
  active.add(key);
  return () => active.delete(key);
}

export function forgetScopes(device: string) {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(prefix) && localStorage.getItem(key) === device) {
      localStorage.removeItem(key);
      localStorage.removeItem(key.slice(prefix.length) + '.rights');
    }
  }
}

export function synchronize(scope: Scope, device: string, force: boolean) {
  const key = identifier(scope);
  const current = running.get(key);
  if (current) return current;
  const job = invoke<Snapshot>('collaboration_sync', { scope, device, force })
    .then((data) => {
      if (localStorage.getItem(prefix + key) === device) {
        const levels = data.archived
          ? Object.fromEntries(Object.entries(data.rights).map(([m, v]) => [m, v ? 1 : 0]))
          : data.rights;
        localStorage.setItem(key + '.rights', JSON.stringify(levels));
      }
      return data;
    })
    .catch((e) => {
      if (
        ['Session expirée', 'Accès retiré', 'Accès refusé', 'Session introuvable'].includes(
          String(e)
        )
      ) {
        localStorage.removeItem(key + '.rights');
        localStorage.removeItem(prefix + key);
      }
      throw e;
    })
    .finally(() => running.delete(key));
  running.set(key, job);
  return job;
}

// Only scopes explicitly opened on this device are eligible for background sync.
// The native command rechecks access before dispatching the durable outbox.
export function startBackgroundSync() {
  let stopped = false,
    busy = false;
  async function tick(force = false) {
    if (busy || stopped) return;
    busy = true;
    try {
      for (const saved of Object.keys(localStorage)) {
        if (stopped) return;
        if (!saved.startsWith(prefix)) continue;
        const key = saved.slice(prefix.length);
        const device = localStorage.getItem(saved);
        if (!device || active.has(key)) continue;
        try {
          const scope = JSON.parse(key);
          if (
            Array.isArray(scope) &&
            scope.length === 3 &&
            scope.every((v) => typeof v === 'string')
          )
            await synchronize(scope as Scope, device, force);
        } catch {
          /* Transient errors are retried. The project shows detailed errors when opened. */
        }
      }
    } finally {
      busy = false;
    }
  }
  const reconnect = () => void tick(true);
  window.addEventListener('online', reconnect);
  const timer = window.setInterval(() => void tick(), 15000);
  void tick();
  return () => {
    stopped = true;
    clearInterval(timer);
    window.removeEventListener('online', reconnect);
  };
}
