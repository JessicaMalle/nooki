import { Channel, invoke } from '@tauri-apps/api/core';
import type { EventCallback } from '@tauri-apps/api/event';

// One application-owned channel per webview. No caller-supplied label or target.
type Message = { event: string; payload: unknown };
const listeners = new Map<string, Set<EventCallback<unknown>>>();
let connecting: Promise<void> | undefined;

function connect() {
  const channel = new Channel<Message>();
  channel.onmessage = ({event, payload}) => {
    listeners.get(event)?.forEach((fn) => fn({event, payload, id: channel.id}));
  };
  return invoke<void>('terminal_subscribe', { channel }).catch((error) => {
    connecting = undefined;
    throw error;
  });
}

export async function listen<T>(event: string, handler: EventCallback<T>) {
  const callbacks = listeners.get(event) ?? new Set<EventCallback<unknown>>();
  listeners.set(event, callbacks);
  const fn = handler as EventCallback<unknown>;
  callbacks.add(fn);
  const unsubscribe = () => { callbacks.delete(fn); };
  try {
    await (connecting ??= connect());
    return unsubscribe;
  } catch (error) {
    unsubscribe();
    throw error;
  }
}
