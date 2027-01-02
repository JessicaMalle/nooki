// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/lib/tauri';
import { readClipboardText, writeClipboardText } from '@/lib/clipboard';

describe('native clipboard helper', () => {
  afterEach(() => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    vi.restoreAllMocks();
  });

  it('uses Rust Tauri clipboard_read_text inside Tauri without calling navigator.clipboard.readText', async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const tauriRead = vi.spyOn(api, 'clipboardReadText').mockResolvedValue('git status');
    const webRead = vi.fn().mockResolvedValue('should-not-be-called');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: webRead, writeText: vi.fn() },
    });

    const text = await readClipboardText();
    expect(text).toBe('git status');
    expect(tauriRead).toHaveBeenCalledTimes(1);
    expect(webRead).not.toHaveBeenCalled();
  });

  it('uses Rust Tauri clipboard_write_text inside Tauri', async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    const tauriWrite = vi.spyOn(api, 'clipboardWriteText').mockResolvedValue(undefined);

    await writeClipboardText('hello');
    expect(tauriWrite).toHaveBeenCalledWith('hello');
  });

  it('falls back to navigator.clipboard outside Tauri', async () => {
    const webRead = vi.fn().mockResolvedValue('browser text');
    const webWrite = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: webRead, writeText: webWrite },
    });

    expect(await readClipboardText()).toBe('browser text');
    await writeClipboardText('copied');
    expect(webWrite).toHaveBeenCalledWith('copied');
  });
});
