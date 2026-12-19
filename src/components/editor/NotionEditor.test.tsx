// @vitest-environment jsdom

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n';
import { NotionEditor } from './NotionEditor';

const mocks = vi.hoisted(() => ({
  editor: {
    isInitialized: false,
    setEditable: vi.fn(),
    get view(): never {
      throw new Error('Editor view accessed before initialization');
    },
  },
}));

vi.mock('@tiptap/react', () => ({
  useEditor: () => mocks.editor,
  EditorContent: () => <div data-testid="editor-content" />,
}));

vi.mock('@/lib/tauri', () => ({
  api: {},
  resolveLocalAssetUrl: (_repoPath: string, _pageRelPath: string, rel: string) => rel,
}));

vi.mock('@/components/ui/Modal', () => ({
  Modal: () => null,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('NotionEditor initialization', () => {
  it('does not read the view while the editor is mounting', () => {
    expect(() =>
      render(
        <I18nProvider locale="fr">
          <NotionEditor
            repoId="repo"
            repoPath="/tmp/repo"
            relPath="docs/index.md"
            initialBody="# Hello"
            pageKey="repo:docs/index.md:1"
            readOnly={false}
            onBodyChange={vi.fn()}
          />
        </I18nProvider>,
      ),
    ).not.toThrow();

    expect(screen.getByTestId('editor-content')).toBeTruthy();
  });
});
