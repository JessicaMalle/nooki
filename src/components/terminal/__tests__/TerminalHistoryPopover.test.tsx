// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalHistoryPopover } from '../TerminalHistoryPopover';

const mocks = vi.hoisted(() => ({
  terminalListHistory: vi.fn(),
  terminalDeleteHistoryEntry: vi.fn(),
  terminalClearHistory: vi.fn(),
}));

vi.mock('@/lib/tauri', () => ({
  api: {
    terminalListHistory: mocks.terminalListHistory,
    terminalDeleteHistoryEntry: mocks.terminalDeleteHistoryEntry,
    terminalClearHistory: mocks.terminalClearHistory,
  },
}));

describe('TerminalHistoryPopover', () => {
  beforeEach(() => {
    mocks.terminalListHistory.mockReset();
    mocks.terminalDeleteHistoryEntry.mockReset();
    mocks.terminalClearHistory.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('loads project-scoped history, sorts by recent or frequent, inserts, runs, deletes, and clears', async () => {
    mocks.terminalListHistory.mockResolvedValue([
      {
        command: 'git status',
        count: 2,
        last_used_at: 1700000500,
        shells: ['zsh'],
      },
      {
        command: 'cargo test --workspace',
        count: 9,
        last_used_at: 1700000300,
        shells: ['zsh'],
      },
    ]);
    mocks.terminalDeleteHistoryEntry.mockResolvedValue(undefined);
    mocks.terminalClearHistory.mockResolvedValue(undefined);

    const onInsert = vi.fn();
    const onRun = vi.fn();
    const onClose = vi.fn();
    const onToast = vi.fn();

    render(
      <TerminalHistoryPopover
        spaceId="proj-docnook"
        spaceName="DocNook"
        canInsert
        canRunDirectly
        onInsertCommand={onInsert}
        onRunCommand={onRun}
        onClose={onClose}
        onToast={onToast}
      />
    );

    await waitFor(() => {
      expect(mocks.terminalListHistory).toHaveBeenCalledWith('proj-docnook', 300);
    });
    expect(await screen.findByText('git status')).toBeTruthy();
    expect(screen.getByText('×9')).toBeTruthy();

    // Switch to Fréquentes sort: `cargo test --workspace` (×9) moves to first position
    fireEvent.click(screen.getByRole('button', { name: 'Fréquentes' }));
    const searchInput = screen.getByLabelText('Filtrer les commandes du projet');

    // Pressing Enter inserts the top command (`cargo test --workspace`)
    fireEvent.keyDown(searchInput, { key: 'Enter' });
    expect(onInsert).toHaveBeenCalledWith('cargo test --workspace');

    // Pressing Cmd+Enter executes directly
    fireEvent.keyDown(searchInput, { key: 'Enter', metaKey: true });
    expect(onRun).toHaveBeenCalledWith('cargo test --workspace');

    // Delete single entry
    fireEvent.click(screen.getByLabelText("Supprimer git status de l'historique"));
    await waitFor(() => {
      expect(mocks.terminalDeleteHistoryEntry).toHaveBeenCalledWith('proj-docnook', 'git status');
    });
    expect(screen.queryByText('git status')).toBeNull();

    // Two-step clear confirmation
    fireEvent.click(screen.getByRole('button', { name: 'Vider' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirmer ?' }));
    await waitFor(() => {
      expect(mocks.terminalClearHistory).toHaveBeenCalledWith('proj-docnook');
    });
    expect(await screen.findByText('Aucune commande enregistrée pour DocNook')).toBeTruthy();
  });
});
