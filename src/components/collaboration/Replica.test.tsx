// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { Queue, visibleRecords, combineFields, type Replica } from './Replica';

it('combines independently selected fields without rewriting server metadata', () => {
  const base = {
    id: 'a',
    kind: 'ticket',
    revision: 1,
    deleted: false,
    fields: { title: 'base', status: 'todo', author: 'Jo' },
  };
  const local = { ...base, fields: { title: 'local', status: 'done', author: 'fake' } };
  const remote = {
    ...base,
    revision: 2,
    fields: { ...base.fields, title: 'server', priority: 'high' },
  };
  const choices = new FormData();
  choices.set('title', 'local');
  expect(combineFields(base, local, remote, choices)).toEqual({
    ...remote,
    fields: { title: 'local', status: 'done', author: 'Jo', priority: 'high' },
  });
});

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
