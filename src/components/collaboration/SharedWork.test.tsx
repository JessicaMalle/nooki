// @vitest-environment jsdom
import { act, fireEvent, render, screen, cleanup } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { afterEach, expect, it, vi } from 'vitest';
import { Board, createRecord, SharedWork } from './SharedWork';
import { startBackgroundSync } from './sync';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

afterEach(cleanup);
it('shows custom limits and keeps closed sprints out of new assignments', () => {
  const ticket = createRecord('ticket', { title: 'Révision', status: 'review' });
  const col = { ...createRecord('column', { title: 'Contrôle', limit: '2' }), id: 'column:review' };
  const closed = {
    ...createRecord('sprint', { title: 'Mars', state: 'closed' }),
    id: 'sprint:march',
  };
  render(<Board records={[ticket, col, closed]} level={3} save={vi.fn()} />);
  expect(screen.getByText(/Contrôle · 1\/2/)).toBeTruthy();
  expect(
    screen.getByLabelText('Sprint', { selector: 'select[name="sprint"]' }).textContent
  ).not.toContain('Mars');
});
it('moves the selected ticket without changing its identity', () => {
  const save = vi.fn();
  const ticket = createRecord('ticket', { title: 'Révision', status: 'todo' });
  render(<Board records={[ticket]} level={3} save={save} />);
  fireEvent.change(screen.getByLabelText('Statut · Révision'), { target: { value: 'doing' } });
  expect(save).toHaveBeenCalledWith({ ...ticket, fields: { ...ticket.fields, status: 'doing' } });
});
it('does not offer ticket creation or edits to readers', () => {
  const ticket = createRecord('ticket', { title: 'Lecture', status: 'todo' });
  render(<Board records={[ticket]} level={1} save={vi.fn()} />);
  expect(screen.queryByPlaceholderText('Nouveau ticket partagé')).toBeNull();
  expect(screen.getByLabelText('Statut · Lecture').hasAttribute('disabled')).toBe(true);
});

it('resumes once after a clock jump, refreshes notices and hands the closed view to background sync', async () => {
  vi.useFakeTimers();
  const connection = { origin: 'https://team.test', device: 'B', user: 'Thomas', projects: [] };
  const scope = [connection.origin, connection.user, 'board'];
  const ticket = createRecord('ticket', { title: 'After reconnect', status: 'todo' });
  const queued = {
    confirmed: {},
    cursor: '',
    pending: [
      {
        change: { key: 'edit', edit: ticket, dependencies: [], base: null },
        attempts: 1,
        blocked: null,
      },
    ],
  };
  const snapshot = {
    rights: { ticket: 3 },
    repositories: [],
    archived: false,
    replica: {
      confirmed: { [ticket.id]: { ...ticket, revision: 1 } },
      cursor: 'next',
      pending: [],
    },
  };
  const send = vi.fn().mockResolvedValue({ ids: [ticket.id], muted: false });
  const native = vi.mocked(invoke);
  native
    .mockResolvedValueOnce(queued)
    .mockRejectedValueOnce('Serveur indisponible')
    .mockResolvedValueOnce(queued)
    .mockResolvedValue(snapshot);
  const view = render(
    <SharedWork connection={connection} project="board" localId="" send={send} />
  );
  const stop = startBackgroundSync();
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByRole('status').textContent).toContain('Hors ligne · 1 en attente');
    expect(send).not.toHaveBeenCalled();
    native.mockClear();
    vi.setSystemTime(Date.now() + 8 * 60 * 60 * 1000);
    await act(async () => {
      window.dispatchEvent(new Event('online'));
      window.dispatchEvent(new Event('online'));
    });
    expect(native).toHaveBeenCalledTimes(1);
    expect(native).toHaveBeenCalledWith('collaboration_sync', { scope, device: 'B', force: true });
    expect(screen.getByRole('status').textContent).toContain('Synchronisé · 0 en attente');
    expect(screen.getByText('Notifications · 1 non lue(s)')).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(send).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Notifications · 1 non lue(s)')).toBeTruthy();
    view.unmount();
    native.mockClear();
    await vi.advanceTimersByTimeAsync(15000);
    expect(native).toHaveBeenCalledTimes(1);
    expect(native).toHaveBeenCalledWith('collaboration_sync', { scope, device: 'B', force: false });
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    stop();
    view.unmount();
    native.mockReset();
    localStorage.clear();
    vi.useRealTimers();
  }
});
