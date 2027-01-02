import '@xterm/xterm/css/xterm.css';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { listen } from '@/lib/windowEvents';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { TerminalContextMenu } from '@/components/terminal/TerminalContextMenu';
import {
  escapePosixShellPath,
  getTerminalXtermTheme,
  isMultilinePaste,
  isSafeHttpUrl,
  stripTrailingNewlines,
} from '@/components/terminal/terminalTheme';
import type { SplitDirection } from '@/components/terminal/splitLayout';
import { readClipboardText, writeClipboardText } from '@/lib/clipboard';
import { api } from '@/lib/tauri';
import type { TerminalOutputEvent, ThemePresetId } from '@/types';

export interface TerminalAttachResult {
  snapshot: string;
  seq: number;
}

export interface TerminalTransport {
  outputEventName: string;
  attach: (sessionId: string) => Promise<TerminalAttachResult>;
  write: (sessionId: string, data: string) => Promise<void>;
  resize: (sessionId: string, cols: number, rows: number) => Promise<void>;
  clearScrollback: (sessionId: string) => Promise<void>;
}

const DEFAULT_LOCAL_TRANSPORT: TerminalTransport = {
  outputEventName: 'nooki:terminal-output',
  attach: (sessionId) => api.terminalAttachSession(sessionId),
  write: (sessionId, data) => api.terminalWrite(sessionId, data),
  resize: (sessionId, cols, rows) => api.terminalResize(sessionId, cols, rows),
  clearScrollback: (sessionId) => api.terminalClearScrollback(sessionId),
};

export interface TerminalViewportHandle {
  focus: () => void;
  clear: () => void;
  pasteText: (text: string) => void;
  openSearch: () => void;
}

interface TerminalViewportProps {
  sessionId: string;
  transport?: TerminalTransport;
  isDark: boolean;
  themePreset?: ThemePresetId;
  fontSize: number;
  confirmMultilinePaste: boolean;
  bridgeMode?: boolean;
  autoFocus?: boolean;
  onFocus?: () => void;
  onRequestNewTab: () => void;
  onRequestCloseTab: () => void;
  onRequestToggleHistory?: () => void;
  onRequestSplit?: (direction: SplitDirection) => void;
  onRequestCyclePane?: (delta: 1 | -1) => void;
  onRequestMultilinePaste: (text: string) => void;
  onToast: (msg: string) => void;
}

const isMacPlatform = () =>
  typeof navigator !== 'undefined' && /mac/i.test(navigator.platform || navigator.userAgent);

export const TerminalViewport = forwardRef<TerminalViewportHandle, TerminalViewportProps>(
  function TerminalViewport(
    {
      sessionId,
      transport = DEFAULT_LOCAL_TRANSPORT,
      isDark,
      themePreset = 'nooki',
      fontSize,
      confirmMultilinePaste,
      bridgeMode = true,
      autoFocus = true,
      onFocus,
      onRequestNewTab,
      onRequestCloseTab,
      onRequestToggleHistory,
      onRequestSplit,
      onRequestCyclePane,
      onRequestMultilinePaste,
      onToast,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement>(null);
    const termRef = useRef<Terminal | null>(null);
    const fitRef = useRef<FitAddon | null>(null);
    const searchRef = useRef<SearchAddon | null>(null);
    const searchInputRef = useRef<HTMLInputElement>(null);

    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [dragOver, setDragOver] = useState(false);
    const [contextMenu, setContextMenu] = useState<{
      x: number;
      y: number;
      hasSelection: boolean;
    } | null>(null);

    const callbacksRef = useRef({
      confirmMultilinePaste,
      autoFocus,
      onFocus,
      onRequestNewTab,
      onRequestCloseTab,
      onRequestToggleHistory,
      onRequestSplit,
      onRequestCyclePane,
      onRequestMultilinePaste,
      onToast,
    });
    callbacksRef.current = {
      confirmMultilinePaste,
      autoFocus,
      onFocus,
      onRequestNewTab,
      onRequestCloseTab,
      onRequestToggleHistory,
      onRequestSplit,
      onRequestCyclePane,
      onRequestMultilinePaste,
      onToast,
    };

    const transportRef = useRef(transport);
    transportRef.current = transport;

    const handleClear = useCallback(() => {
      const term = termRef.current;
      if (term) {
        term.clear();
      }
      void transportRef.current.clearScrollback(sessionId).catch(() => {});
    }, [sessionId]);

    const openSearchBar = useCallback(() => {
      setSearchOpen(true);
      window.setTimeout(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }, 15);
    }, []);

    const closeSearchBar = useCallback(() => {
      setSearchOpen(false);
      searchRef.current?.clearDecorations();
      termRef.current?.focus();
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        focus: () => termRef.current?.focus(),
        clear: handleClear,
        pasteText: (text: string) => {
          const term = termRef.current;
          if (!term) return;
          term.paste(text);
          term.focus();
        },
        openSearch: openSearchBar,
      }),
      [handleClear, openSearchBar]
    );

    useEffect(() => {
      const host = containerRef.current;
      if (!host) return;

      let disposed = false;
      let attached = false;
      let lastSeq = 0;
      const bufferedEvents: TerminalOutputEvent[] = [];

      // Safety: require explicit Cmd/Ctrl+click and allow strictly http/https links.
      const activateLink = (event: MouseEvent, uri: string) => {
        if (!(event.metaKey || event.ctrlKey)) {
          callbacksRef.current.onToast('Maintiens ⌘+clic (ou Ctrl+clic) pour ouvrir un lien');
          return;
        }
        if (!isSafeHttpUrl(uri)) {
          callbacksRef.current.onToast('Lien bloqué : seuls http:// et https:// sont autorisés');
          return;
        }
        void api
          .terminalOpenExternalUrl(uri)
          .catch((e) => callbacksRef.current.onToast(String(e)));
      };

      const term = new Terminal({
        allowProposedApi: false,
        linkHandler: {
          allowNonHttpProtocols: false,
          activate: (event, uri) => {
            if (event.metaKey || event.ctrlKey) {
              callbacksRef.current.onToast(`Ouverture de ${uri}`);
            }
            activateLink(event, uri);
          },
        },
        cursorBlink: true,
        cursorStyle: 'bar',
        fontFamily: "'JetBrains Mono', 'SF Mono', Menlo, Monaco, Consolas, monospace",
        fontSize,
        lineHeight: 1.35,
        scrollback: 5000,
        macOptionIsMeta: true,
        theme: getTerminalXtermTheme(isDark, themePreset),
      });

      const fitAddon = new FitAddon();
      const searchAddon = new SearchAddon();
      const webLinksAddon = new WebLinksAddon(activateLink);

      // Security hardening: explicitly swallow OSC 52 silent clipboard access
      term.parser.registerOscHandler(52, () => true);

      term.loadAddon(fitAddon);
      term.loadAddon(searchAddon);
      term.loadAddon(webLinksAddon);
      term.open(host);

      termRef.current = term;
      fitRef.current = fitAddon;
      searchRef.current = searchAddon;

      const safeFitAndResize = () => {
        if (disposed) return;
        try {
          fitAddon.fit();
          if (term.cols >= 20 && term.rows >= 5) {
            void transportRef.current.resize(sessionId, term.cols, term.rows).catch(() => {});
          }
        } catch {
          // Container may be temporarily zero-sized during layout transitions
        }
      };

      term.attachCustomKeyEventHandler((ev: KeyboardEvent) => {
        if (ev.type !== 'keydown') return true;
        const mac = isMacPlatform();
        const primaryMod = mac ? ev.metaKey && !ev.ctrlKey : ev.ctrlKey && ev.shiftKey;
        const key = ev.key.toLowerCase();

        // Let Nooki's global project/tab switching & Étage Terminal toggle pass through
        if (ev.ctrlKey && !ev.metaKey && !ev.altKey && ev.key === '`') {
          return false;
        }
        if (
          (ev.metaKey || ev.ctrlKey) &&
          !ev.altKey &&
          ((ev.metaKey && ['1', '2', '3', '4', '5', '6', '7', 'p', '\\'].includes(key)) ||
            (!mac &&
              ev.ctrlKey &&
              !ev.shiftKey &&
              ['1', '2', '3', '4', '5', '6', '7', 'p', '\\'].includes(key)))
        ) {
          return false;
        }

        if (primaryMod && key === 'y' && callbacksRef.current.onRequestToggleHistory) {
          ev.preventDefault();
          ev.stopPropagation();
          callbacksRef.current.onRequestToggleHistory();
          return false;
        }

        if (primaryMod && key === 'c' && term.hasSelection()) {
          const sel = term.getSelection();
          if (sel) {
            void writeClipboardText(sel).catch(() => {});
          }
          ev.preventDefault();
          return false;
        }

        if (primaryMod && key === 'k') {
          ev.preventDefault();
          ev.stopPropagation();
          term.clear();
          void transportRef.current.clearScrollback(sessionId).catch(() => {});
          return false;
        }

        if (primaryMod && key === 'f') {
          ev.preventDefault();
          ev.stopPropagation();
          openSearchBar();
          return false;
        }

        if (
          ((mac && ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) ||
            (!mac && ev.ctrlKey && ev.shiftKey && !ev.altKey)) &&
          key === 'd'
        ) {
          ev.preventDefault();
          ev.stopPropagation();
          callbacksRef.current.onRequestSplit?.('horizontal');
          return false;
        }

        if (
          (mac && ev.metaKey && !ev.ctrlKey && ev.shiftKey && !ev.altKey && key === 'd') ||
          (!mac && ev.ctrlKey && ev.shiftKey && !ev.altKey && key === 'e')
        ) {
          ev.preventDefault();
          ev.stopPropagation();
          callbacksRef.current.onRequestSplit?.('vertical');
          return false;
        }

        if (primaryMod && (ev.key === '[' || ev.key === ']')) {
          ev.preventDefault();
          ev.stopPropagation();
          callbacksRef.current.onRequestCyclePane?.(ev.key === ']' ? 1 : -1);
          return false;
        }

        if (primaryMod && !ev.shiftKey && key === 't') {
          ev.preventDefault();
          ev.stopPropagation();
          callbacksRef.current.onRequestNewTab();
          return false;
        }

        if (primaryMod && !ev.shiftKey && key === 'w') {
          ev.preventDefault();
          ev.stopPropagation();
          callbacksRef.current.onRequestCloseTab();
          return false;
        }

        return true;
      });

      const dataDisposable = term.onData((data) => {
        if (!disposed) {
          void transportRef.current
            .write(sessionId, data)
            .catch((e) => callbacksRef.current.onToast(String(e)));
        }
      });

      const onCapturePaste = (e: ClipboardEvent) => {
        const text = e.clipboardData?.getData('text/plain');
        if (!text) return;
        if (callbacksRef.current.confirmMultilinePaste && isMultilinePaste(text)) {
          e.preventDefault();
          e.stopPropagation();
          callbacksRef.current.onRequestMultilinePaste(text);
        }
      };
      host.addEventListener('paste', onCapturePaste, true);

      let unlistenOutput: (() => void) | null = null;
      const connect = async () => {
        try {
          unlistenOutput = await listen<Pick<TerminalOutputEvent, 'session_id' | 'seq' | 'data'>>(
            transportRef.current.outputEventName,
            (event) => {
              const payload = event.payload;
              if (disposed || payload.session_id !== sessionId) return;
              if (!attached) {
                bufferedEvents.push(payload as TerminalOutputEvent);
                return;
              }
              if (payload.seq > lastSeq) {
                lastSeq = payload.seq;
                term.write(payload.data);
              }
            }
          );

          if (disposed) {
            unlistenOutput?.();
            return;
          }

          const attachPayload = await transportRef.current.attach(sessionId);
          if (disposed) return;

          if (attachPayload.snapshot) {
            term.write(attachPayload.snapshot);
          }
          lastSeq = attachPayload.seq;
          attached = true;

          for (const ev of bufferedEvents) {
            if (ev.seq > lastSeq) {
              lastSeq = ev.seq;
              term.write(ev.data);
            }
          }
          bufferedEvents.length = 0;
          safeFitAndResize();
          if (callbacksRef.current.autoFocus) {
            term.focus();
          }
        } catch (err) {
          if (!disposed) {
            callbacksRef.current.onToast(String(err));
          }
        }
      };
      void connect();

      let resizeTimer: number | null = null;
      const observer = new ResizeObserver(() => {
        if (resizeTimer) window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(safeFitAndResize, 40);
      });
      observer.observe(host);

      return () => {
        disposed = true;
        if (resizeTimer) window.clearTimeout(resizeTimer);
        observer.disconnect();
        host.removeEventListener('paste', onCapturePaste, true);
        dataDisposable.dispose();
        unlistenOutput?.();
        term.dispose();
        termRef.current = null;
        fitRef.current = null;
        searchRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sessionId]);

    useEffect(() => {
      if (termRef.current) {
        termRef.current.options.theme = getTerminalXtermTheme(isDark, themePreset);
      }
    }, [isDark, themePreset]);

    useEffect(() => {
      const term = termRef.current;
      const fit = fitRef.current;
      if (!term || !fit) return;
      term.options.fontSize = fontSize;
      try {
        fit.fit();
        if (term.cols >= 20 && term.rows >= 5) {
          void transportRef.current.resize(sessionId, term.cols, term.rows).catch(() => {});
        }
      } catch {
        // ignore transient layout errors
      }
    }, [fontSize, sessionId]);

    const runSearch = (direction: 'next' | 'prev', query = searchQuery) => {
      const addon = searchRef.current;
      if (!addon || !query) return;
      if (direction === 'next') {
        addon.findNext(query, { caseSensitive: false });
      } else {
        addon.findPrevious(query, { caseSensitive: false });
      }
    };

    const handleContextPaste = async (stripNewline: boolean) => {
      try {
        const text = await readClipboardText();
        if (!text) return;
        const prepared = stripNewline ? stripTrailingNewlines(text) : text;
        if (confirmMultilinePaste && isMultilinePaste(prepared)) {
          onRequestMultilinePaste(prepared);
          return;
        }
        termRef.current?.paste(prepared);
        termRef.current?.focus();
      } catch {
        onToast('Utilise ⌘V pour coller depuis le presse-papiers');
      }
    };

    const handleDropFiles = (e: React.DragEvent<HTMLDivElement>) => {
      setDragOver(false);
      const dt = e.dataTransfer;
      if (!dt) return;

      const paths: string[] = [];
      const uriList = dt.getData('text/uri-list');
      if (uriList) {
        for (const line of uriList.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (trimmed.startsWith('file://')) {
            try {
              const u = new URL(trimmed);
              paths.push(decodeURIComponent(u.pathname));
            } catch {
              // ignore malformed URI
            }
          }
        }
      }
      if (paths.length === 0 && dt.files && dt.files.length > 0) {
        for (const file of Array.from(dt.files)) {
          const maybePath = (file as File & { path?: string }).path || file.name;
          if (maybePath) paths.push(maybePath);
        }
      }

      if (paths.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        const escaped = paths.map(escapePosixShellPath).filter(Boolean).join(' ');
        if (escaped && termRef.current) {
          termRef.current.paste(escaped);
          termRef.current?.focus();
          onToast('Chemin inséré dans le terminal');
        }
      }
    };

    const bgHex = getTerminalXtermTheme(isDark, themePreset).background;

    return (
      <div
        className={`relative flex-1 min-h-0 flex flex-col overflow-hidden ${
          dragOver ? 'ring-2 ring-inset ring-[var(--accent)]' : ''
        }`}
        style={{ backgroundColor: bgHex }}
        onContextMenu={(e) => {
          e.preventDefault();
          callbacksRef.current.onFocus?.();
          setContextMenu({
            x: e.clientX,
            y: e.clientY,
            hasSelection: Boolean(termRef.current?.hasSelection()),
          });
        }}
        onDragOver={(e) => {
          if (
            e.dataTransfer.types.includes('Files') ||
            e.dataTransfer.types.includes('text/uri-list')
          ) {
            e.preventDefault();
            setDragOver(true);
          }
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDropFiles}
      >
        {/* Non-modal floating search bar (⌘F) */}
        {searchOpen && (
          <div
            role="search"
            aria-label="Rechercher dans le terminal"
            className="absolute top-2.5 right-3 z-20 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border shadow-lg text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              borderColor: 'var(--border-strong)',
              color: 'var(--text-primary)',
            }}
          >
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="search"
              value={searchQuery}
              onChange={(e) => {
                const next = e.target.value;
                setSearchQuery(next);
                if (next) {
                  searchRef.current?.findNext(next, { caseSensitive: false, incremental: true });
                } else {
                  searchRef.current?.clearDecorations();
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  closeSearchBar();
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  runSearch(e.shiftKey ? 'prev' : 'next');
                }
              }}
              placeholder="Rechercher dans le terminal…"
              aria-label="Terme à rechercher dans le terminal"
              className="w-48 bg-transparent outline-none text-xs placeholder:text-[var(--text-muted)]"
            />
            <button
              type="button"
              onClick={() => runSearch('prev')}
              title="Occurrence précédente (⇧Entrée)"
              aria-label="Occurrence précédente"
              className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
            >
              <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => runSearch('next')}
              title="Occurrence suivante (Entrée)"
              aria-label="Occurrence suivante"
              className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={closeSearchBar}
              title="Fermer la recherche (Échap)"
              aria-label="Fermer la recherche"
              className="p-1 rounded-md hover:bg-[var(--bg-elevated)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div
          ref={containerRef}
          className="nooki-xterm-host flex-1 min-h-0 w-full px-3 py-2 overflow-hidden"
          onMouseDown={() => callbacksRef.current.onFocus?.()}
          onFocus={() => callbacksRef.current.onFocus?.()}
          onClick={() => {
            callbacksRef.current.onFocus?.();
            termRef.current?.focus();
          }}
        />

        {contextMenu && (
          <TerminalContextMenu
            x={contextMenu.x}
            y={contextMenu.y}
            hasSelection={contextMenu.hasSelection}
            bridgeMode={bridgeMode}
            canSplit={Boolean(onRequestSplit)}
            onCopy={() => {
              const sel = termRef.current?.getSelection();
              if (sel) void writeClipboardText(sel).catch(() => {});
            }}
            onPaste={(stripNewline) => void handleContextPaste(stripNewline)}
            onSelectAll={() => {
              termRef.current?.selectAll();
              termRef.current?.focus();
            }}
            onSendInterrupt={() => {
              void transportRef.current
                .write(sessionId, '\x03')
                .catch((e) => onToast(String(e)));
              termRef.current?.focus();
            }}
            onOpenSearch={openSearchBar}
            onClear={handleClear}
            onSplit={onRequestSplit}
            onCloseTab={() => callbacksRef.current.onRequestCloseTab()}
            onClose={() => setContextMenu(null)}
          />
        )}
      </div>
    );
  }
);
