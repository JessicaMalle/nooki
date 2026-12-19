// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SearchHit } from '@/types';
import { GlobalSearchModal } from './GlobalSearchModal';
import { NewPageModal } from './NewPageModal';

const mocks = vi.hoisted(() => ({
  searchDocs: vi.fn(),
  createPage: vi.fn(),
}));

vi.mock('@/lib/tauri', () => ({
  api: {
    searchDocs: mocks.searchDocs,
    createPage: mocks.createPage,
  },
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
    open ? <div>{children}</div> : null,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolver) => {
    resolve = resolver;
  });
  return { promise, resolve };
}

function hit(title: string, relPath: string): SearchHit {
  return {
    repo_id: 'repo',
    repo_name: 'Repo',
    repo_icon: '📚',
    rel_path: relPath,
    title,
    icon: '📄',
    snippet: '',
    is_root_file: false,
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('modal async state', () => {
  it('ignores search responses that arrive out of order', async () => {
    const first = deferred<SearchHit[]>();
    const second = deferred<SearchHit[]>();
    mocks.searchDocs
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    render(
      <GlobalSearchModal open onClose={vi.fn()} onSelectHit={vi.fn()} />
    );
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'first' } });
    await waitFor(() => expect(mocks.searchDocs).toHaveBeenCalledTimes(1));
    fireEvent.change(input, { target: { value: 'second' } });
    await waitFor(() => expect(mocks.searchDocs).toHaveBeenCalledTimes(2));

    await act(async () => second.resolve([hit('Second page', 'docs/second.md')]));
    expect(await screen.findByText('Second page')).toBeTruthy();
    await act(async () => first.resolve([hit('First page', 'docs/first.md')]));

    expect(screen.queryByText('First page')).toBeNull();
    expect(screen.getByText('Second page')).toBeTruthy();
  });

  it('does not reset a new-page draft when directories refresh', () => {
    const dirs = [
      { path: 'docs', label: 'Docs' },
      { path: 'guides', label: 'Guides' },
    ];
    const view = render(
      <NewPageModal
        open
        repoId="repo"
        defaultParentDir="docs"
        availableDirs={dirs}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />
    );
    const title = document.querySelector('input[placeholder]') as HTMLInputElement;
    const section = screen.getByRole('combobox') as HTMLSelectElement;
    fireEvent.change(title, { target: { value: 'Draft title' } });
    fireEvent.change(section, { target: { value: 'guides' } });

    view.rerender(
      <NewPageModal
        open
        repoId="repo"
        defaultParentDir="docs"
        availableDirs={[...dirs, { path: 'reference', label: 'Reference' }]}
        onClose={vi.fn()}
        onCreated={vi.fn()}
      />
    );

    expect(title.value).toBe('Draft title');
    expect(section.value).toBe('guides');
  });
});
