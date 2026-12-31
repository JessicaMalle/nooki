// @vitest-environment jsdom
import { fireEvent, render, screen, cleanup } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Board, createRecord } from './SharedWork';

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
