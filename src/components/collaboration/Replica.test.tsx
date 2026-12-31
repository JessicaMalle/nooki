// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Queue, visibleRecords, type Replica } from './Replica';

it('keeps unsent edits and exposes both sides of a conflict', () => {
  const local = {
    id: '1',
    kind: 'ticket',
    revision: 1,
    fields: { title: 'local' },
    deleted: false,
  };
  const server = { ...local, revision: 2, fields: { title: 'distant' } };
  const state: Replica = {
    cursor: '2',
    confirmed: { 1: server },
    pending: [
      {
        change: { key: 'op1', edit: local, base: null, dependencies: [] },
        attempts: 1,
        blocked: { status: 'conflict', value: server },
      },
    ],
  };
  const resolve = vi.fn();
  expect(visibleRecords(state)).toEqual([local]);
  render(<Queue replica={state} online={false} retry={vi.fn()} resolve={resolve} />);
  fireEvent.click(screen.getByText('Garder la version serveur'));
  expect(resolve).toHaveBeenCalledWith('op1', server);
});
