// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppIconProvider, useAppIcon } from '@/context/AppIconContext';
import { api } from '@/lib/tauri';

vi.mock('@/lib/tauri', () => ({
  api: {
    setAppIconPreview: vi.fn(() => Promise.resolve()),
  },
}));

function PreviewHarness() {
  const { effectiveIconId, setPreviewIconId } = useAppIcon();
  return (
    <div>
      <span data-testid="effective">{effectiveIconId}</span>
      <button type="button" onClick={() => setPreviewIconId('leaf')}>
        preview-leaf
      </button>
      <button type="button" onClick={() => setPreviewIconId(null)}>
        clear-preview
      </button>
    </div>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('AppIconProvider', () => {
  it('does not sync Dock icon before config finishes loading (syncDock=false)', () => {
    render(
      <AppIconProvider iconId="dynamic" theme="dark" syncDock={false}>
        <PreviewHarness />
      </AppIconProvider>
    );

    expect(api.setAppIconPreview).not.toHaveBeenCalled();
  });

  it('persists committed icons and keeps live previews non-persistent', () => {
    render(
      <AppIconProvider iconId="spookie" theme="dark" syncDock={true}>
        <PreviewHarness />
      </AppIconProvider>
    );

    expect(api.setAppIconPreview).toHaveBeenCalledTimes(1);
    expect(api.setAppIconPreview).toHaveBeenLastCalledWith('spookie', true, true);

    fireEvent.click(screen.getByText('preview-leaf'));
    expect(screen.getByTestId('effective').textContent).toBe('leaf');
    expect(api.setAppIconPreview).toHaveBeenLastCalledWith('leaf', true, false);

    fireEvent.click(screen.getByText('clear-preview'));
    expect(screen.getByTestId('effective').textContent).toBe('spookie');
    expect(api.setAppIconPreview).toHaveBeenLastCalledWith('spookie', true, true);
  });
});
