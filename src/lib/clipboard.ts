import { api } from '@/lib/tauri';

function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

/**
 * Reads plain text from the system clipboard.
 * Uses the native Rust Tauri command (NSPasteboard on macOS) when running inside Tauri,
 * completely avoiding WKWebView's floating "Paste" confirmation button on right-click paste.
 */
export async function readClipboardText(): Promise<string> {
  if (isTauriRuntime()) {
    try {
      return await api.clipboardReadText();
    } catch {
      // Fall through to Web Clipboard API if native bridge fails
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    return await navigator.clipboard.readText();
  }
  throw new Error('Presse-papiers indisponible');
}

/**
 * Writes plain text to the system clipboard via the native Rust bridge when inside Tauri,
 * with a seamless fallback to `navigator.clipboard.writeText` in browser/test environments.
 */
export async function writeClipboardText(text: string): Promise<void> {
  if (isTauriRuntime()) {
    try {
      await api.clipboardWriteText(text);
      return;
    } catch {
      // Fall through to Web Clipboard API
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  throw new Error('Presse-papiers indisponible');
}
