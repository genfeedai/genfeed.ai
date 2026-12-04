'use client';

import { createDesktopTerminalTransport } from '@genfeedai/agent/components/agent-cli-terminal.desktop-transport';
import {
  type AgentCliTerminalController,
  type AgentTerminalTransport,
  attachTerminalSocketHandlers,
  createSocketTerminalTransport,
  persistTerminalCwd,
  readPersistedTerminalCwd,
  resolveTerminalEndpoint,
  resolveThreadKey,
  TERMINAL_COLS,
  TERMINAL_PRESETS,
  TERMINAL_ROWS,
  type TerminalCreatePayload,
  type TerminalLaunchRequest,
  type TerminalStartOptions,
} from '@genfeedai/agent/components/agent-cli-terminal.helpers';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  type TerminalSessionDto,
  type TerminalSessionKind,
  useAgentChatStore,
} from '@genfeedai/agent/stores/agent-chat.store';
import { getGenfeedDesktopBridge } from '@genfeedai/agent/utils/desktop-bridge.util';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { resolveAuthToken } from '@helpers/auth/auth.helper';
import { whenRequestOrganizationSettled } from '@services/core/interceptor.service';
import { Button } from '@ui/primitives/button';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@ui/primitives/context-menu';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { Form } from '@ui/primitives/form';
import { Input } from '@ui/primitives/input';
import { Toggle } from '@ui/primitives/toggle';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import type {
  IDisposable as XtermDisposable,
  Terminal as XtermTerminal,
} from '@xterm/xterm';
import { ChevronDown, Plus, Search, X } from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { io, type Socket } from 'socket.io-client';
import { isAgentCliTerminalAvailable } from './agent-terminal-availability';

export type { AgentCliTerminalController } from '@genfeedai/agent/components/agent-cli-terminal.helpers';

const TERMINAL_RESIZE_DEBOUNCE_MS = 60;

export function useAgentCliTerminal(
  apiService: AgentApiService,
  authReady = true,
  initialLaunch?: TerminalLaunchRequest,
): AgentCliTerminalController {
  const hostedCloud = !isAgentCliTerminalAvailable();
  // Genfeed Desktop runs PTYs in Electron main; it needs no API session.
  const [isDesktopTerminal] = useState(
    () => getGenfeedDesktopBridge() !== null,
  );
  const isTerminalReady = authReady || isDesktopTerminal;
  const [activeKind, setActiveKind] = useState<TerminalSessionKind>('shell');
  const [cwdInput, setCwdInputState] = useState(readPersistedTerminalCwd);
  const [status, setStatus] = useState(() =>
    hostedCloud
      ? 'terminal unavailable on hosted cloud'
      : isTerminalReady
        ? 'connecting to local terminal...'
        : 'waiting for authenticated session...',
  );
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQueryState] = useState('');

  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const terminalSessionsByThread = useAgentChatStore(
    (s) => s.terminalSessionsByThread,
  );
  const activeTerminalSessionByThread = useAgentChatStore(
    (s) => s.activeTerminalSessionByThread,
  );
  const addTerminalSession = useAgentChatStore((s) => s.addTerminalSession);
  const removeTerminalSession = useAgentChatStore(
    (s) => s.removeTerminalSession,
  );
  const setTerminalSessionsByThread = useAgentChatStore(
    (s) => s.setTerminalSessionsByThread,
  );
  const setActiveTerminalSession = useAgentChatStore(
    (s) => s.setActiveTerminalSession,
  );

  const cwdRef = useRef(cwdInput);
  const dataDisposableRef = useRef<XtermDisposable | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const initialLaunchRef = useRef(initialLaunch ?? null);
  const sessionIdRef = useRef<string | null>(null);
  const transportRef = useRef<AgentTerminalTransport | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<XtermTerminal | null>(null);
  const activeThreadIdRef = useRef(activeThreadId);
  const activeTerminalSessionByThreadRef = useRef(
    activeTerminalSessionByThread,
  );

  // Keep thread ref in sync for use inside callbacks
  // use-effect-audit: ignore keeps refs to the latest callbacks and values
  useEffect(() => {
    activeThreadIdRef.current = activeThreadId;
  }, [activeThreadId]);

  // The boot effect reads the selection through a ref: selecting a session
  // must not re-run it, because its cleanup kills the active session.
  // use-effect-audit: ignore keeps refs to the latest callbacks and values
  useEffect(() => {
    activeTerminalSessionByThreadRef.current = activeTerminalSessionByThread;
  }, [activeTerminalSessionByThread]);

  const threadKey = resolveThreadKey(activeThreadId);
  const activeThreadSessions = terminalSessionsByThread.get(threadKey);
  const sessions = activeThreadSessions ?? [];
  const activeSessionId =
    activeTerminalSessionByThread[threadKey] ?? sessions[0]?.id ?? null;

  const setCwdInput = useCallback((value: string) => {
    setCwdInputState(value);
    cwdRef.current = value;
  }, []);

  const fitAndSyncSize = useCallback(() => {
    const terminal = terminalRef.current;
    const fitAddon = fitAddonRef.current;

    if (!terminal || !fitAddon) {
      return;
    }

    try {
      fitAddon.fit();
    } catch {
      return;
    }

    const transport = transportRef.current;
    if (sessionIdRef.current && transport?.isConnected()) {
      transport.resize({
        cols: terminal.cols,
        rows: terminal.rows,
        sessionId: sessionIdRef.current,
      });
    }
  }, []);

  // Spawn a brand-new session for the current thread + kind
  const startSession = useCallback(
    (kind: TerminalSessionKind, options?: TerminalStartOptions) => {
      if (!isTerminalReady) {
        setStatus('waiting for authenticated session...');
        return;
      }

      const transport = transportRef.current;
      const terminal = terminalRef.current;

      if (!transport?.isConnected()) {
        setStatus('local terminal gateway is not connected');
        terminal?.writeln('Local terminal gateway is not connected.');
        return;
      }

      setActiveKind(kind);
      setStatus(`starting ${kind}...`);
      terminal?.reset();
      terminal?.writeln(`Starting ${kind}...`);
      fitAndSyncSize();

      transport.create({
        cols: terminal?.cols ?? TERMINAL_COLS,
        cwd: cwdRef.current.trim() || undefined,
        kind,
        ...(options?.prompt ? { prompt: options.prompt } : {}),
        rows: terminal?.rows ?? TERMINAL_ROWS,
        threadId: activeThreadIdRef.current ?? undefined,
      } satisfies TerminalCreatePayload);
    },
    [isTerminalReady, fitAndSyncSize],
  );

  // Attach to an existing session — clears xterm, unsubscribes old data,
  // then server flushes scrollback via terminal:data events before live stream
  const switchSession = useCallback(
    (targetSessionId: string) => {
      const transport = transportRef.current;
      const terminal = terminalRef.current;
      const key = resolveThreadKey(activeThreadIdRef.current);

      if (!transport?.isConnected() || !terminal) {
        return;
      }

      setActiveTerminalSession(key, targetSessionId);
      sessionIdRef.current = targetSessionId;
      terminal.clear();
      setStatus('attaching...');

      transport.attach(targetSessionId);
    },
    [setActiveTerminalSession],
  );

  // Kill a session tab (T6)
  const killSession = useCallback(
    (targetSessionId: string) => {
      const transport = transportRef.current;
      const key = resolveThreadKey(activeThreadIdRef.current);

      if (transport?.isConnected()) {
        transport.kill(targetSessionId);
      }

      removeTerminalSession(key, targetSessionId);

      // If we just killed the active session, stay in sync
      if (sessionIdRef.current === targetSessionId) {
        sessionIdRef.current = null;
        terminalRef.current?.clear();
      }
    },
    [removeTerminalSession],
  );

  const submitCwd = useCallback(() => {
    const nextCwd = cwdRef.current.trim();
    cwdRef.current = nextCwd;
    setCwdInputState(nextCwd);
    persistTerminalCwd(nextCwd);
    startSession(activeKind);
  }, [activeKind, startSession]);

  const persistCwdInput = useCallback(() => {
    const nextCwd = cwdRef.current.trim();
    cwdRef.current = nextCwd;
    setCwdInputState(nextCwd);
    persistTerminalCwd(nextCwd);
  }, []);

  const toggleSearch = useCallback(() => {
    setIsSearchOpen((prev) => !prev);
  }, []);

  const setSearchQuery = useCallback((query: string) => {
    setSearchQueryState(query);
    const searchAddon = searchAddonRef.current;
    if (!searchAddon) {
      return;
    }

    if (query) {
      searchAddon.findNext(query, { incremental: true });
    }
  }, []);

  // T1: React to activeThreadId changes
  // use-effect-audit: ignore drives the terminal transport
  useEffect(() => {
    const transport = transportRef.current;
    if (!transport?.isConnected()) {
      return;
    }

    const key = resolveThreadKey(activeThreadId);
    const targetId =
      activeTerminalSessionByThread[key] ?? activeThreadSessions?.[0]?.id;

    if (targetId) {
      if (sessionIdRef.current === targetId) {
        return;
      }

      // Existing session for this thread — attach
      sessionIdRef.current = targetId;
      terminalRef.current?.clear();
      setStatus('attaching...');
      transport.attach(targetId);
    } else if (transport.autoStartsSessions) {
      // No session yet for new thread — spawn one
      startSession('shell');
    }
  }, [
    activeThreadId, // No session yet for new thread — spawn one
    startSession,
    activeTerminalSessionByThread,
    activeThreadSessions,
  ]);

  // Boot effect — mounts xterm, establishes socket, lists existing sessions.
  // Cleanup owns ResizeObserver, socket, terminal, rAF, and socket handlers
  // via effect-scoped locals (async boot cannot return cleanup itself).
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup,react-doctor/no-set-state-after-await-in-effect
  // use-effect-audit: ignore observes DOM elements with a browser observer
  useEffect(() => {
    if (hostedCloud) {
      return undefined;
    }

    if (!isTerminalReady) {
      setStatus('waiting for authenticated session...');
      return undefined;
    }

    const abortController = new AbortController();
    let detachSocketHandlers: (() => void) | null = null;
    let detachConnectHandler: (() => void) | null = null;
    // Declared in effect scope so cleanup can always disconnect (async boot).
    let resizeObserver: ResizeObserver | null = null;
    let resizeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    let socket: Socket | null = null;
    let terminal: XtermTerminal | null = null;
    let dataDisposable: XtermDisposable | null = null;
    let rafId: number | null = null;

    async function bootTerminal(): Promise<void> {
      const [{ Terminal }, { FitAddon }, { SearchAddon }, { WebLinksAddon }] =
        await Promise.all([
          import('@xterm/xterm'),
          import('@xterm/addon-fit'),
          import('@xterm/addon-search'),
          import('@xterm/addon-web-links'),
        ]);

      if (abortController.signal.aborted || !containerRef.current) {
        return;
      }

      terminal = new Terminal({
        allowProposedApi: false,
        convertEol: true,
        cursorBlink: true,
        fontFamily:
          'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
        fontSize: 13,
        letterSpacing: 0,
        lineHeight: 1.25,
        rows: TERMINAL_ROWS,
        scrollback: 4000,
        theme: {
          background: '#050806',
          black: '#0b0f0d',
          blue: '#7aa2ff',
          brightBlack: '#4f5f58',
          brightBlue: '#9cb8ff',
          brightCyan: '#7fe7e0',
          brightGreen: '#74f2a8',
          brightMagenta: '#d9a5ff',
          brightRed: '#ff8f8f',
          brightWhite: '#f2fff7',
          brightYellow: '#ffe08a',
          cursor: '#7cffb2',
          cyan: '#5bd8d2',
          foreground: '#d6eadf',
          green: '#45d483',
          magenta: '#c58cff',
          red: '#ff6b6b',
          selectionBackground: '#244536',
          white: '#d6eadf',
          yellow: '#f5c451',
        },
      });

      const fitAddon = new FitAddon();
      const searchAddon = new SearchAddon();
      const webLinksAddon = new WebLinksAddon();

      terminal.loadAddon(fitAddon);
      terminal.loadAddon(searchAddon);
      terminal.loadAddon(webLinksAddon);
      terminal.open(containerRef.current);
      terminalRef.current = terminal;
      fitAddonRef.current = fitAddon;
      searchAddonRef.current = searchAddon;

      dataDisposable = terminal.onData((data) => {
        const transport = transportRef.current;
        if (!transport || !sessionIdRef.current) {
          return;
        }

        transport.write({
          data,
          sessionId: sessionIdRef.current,
        });
      });
      dataDisposableRef.current = dataDisposable;

      rafId = requestAnimationFrame(() => {
        fitAndSyncSize();
        terminal?.focus();
      });

      if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
        resizeObserver = new ResizeObserver(() => {
          if (resizeDebounceTimer !== null) {
            clearTimeout(resizeDebounceTimer);
          }
          resizeDebounceTimer = setTimeout(() => {
            resizeDebounceTimer = null;
            fitAndSyncSize();
          }, TERMINAL_RESIZE_DEBOUNCE_MS);
        });
        resizeObserver.observe(containerRef.current);
        resizeObserverRef.current = resizeObserver;
      }

      const desktopBridge = getGenfeedDesktopBridge();
      if (desktopBridge) {
        const desktop = createDesktopTerminalTransport({
          bridge: desktopBridge,
          fitAndSyncSize,
          onSessionAttached: (session) => {
            const key = resolveThreadKey(activeThreadIdRef.current);
            addTerminalSession(key, session);
            setActiveTerminalSession(key, session.id);
          },
          onSessionCreated: (session) => {
            const key = resolveThreadKey(activeThreadIdRef.current);
            addTerminalSession(key, session);
            sessionIdRef.current = session.id;
            setActiveTerminalSession(key, session.id);
          },
          sessionIdRef,
          setStatus,
          terminal,
        });
        transportRef.current = desktop.transport;
        detachSocketHandlers = desktop.dispose;
        // Desktop PTYs do not survive a renderer reload.
        setTerminalSessionsByThread(new Map());
        setStatus('local terminal ready');
        terminal.writeln(
          'Terminal on this computer. Pick Shell, Genfeed CLI, Claude CLI, or Codex CLI from New.',
        );

        const launch = initialLaunchRef.current;
        if (launch) {
          initialLaunchRef.current = null;
          startSession(launch.kind, { prompt: launch.prompt });
        }
        return;
      }

      terminal.writeln('Connecting to local terminal gateway...');

      const token = await resolveAuthToken(
        (options) => apiService.getToken(options),
        { forceRefresh: true },
      );
      if (!token) {
        terminal.writeln('Authenticated session required.');
        setStatus('authenticated session required');
        return;
      }

      if (abortController.signal.aborted) {
        return;
      }

      socket = io(`${resolveTerminalEndpoint()}/terminal`, {
        auth: { token },
        extraHeaders: {
          ...(await whenRequestOrganizationSettled()),
          Authorization: `Bearer ${token}`,
        },
        reconnectionAttempts: 3,
        timeout: 8_000,
        transports: ['websocket', 'polling'],
        withCredentials: true,
      });
      transportRef.current = createSocketTerminalTransport(socket);
      const liveSocket = socket;

      const handleConnect = () => {
        setStatus('connected');

        // T2: request existing sessions for rehydration
        liveSocket.emit('terminal:list');
      };
      liveSocket.on('connect', handleConnect);
      detachConnectHandler = () => liveSocket.off('connect', handleConnect);

      detachSocketHandlers = attachTerminalSocketHandlers({
        fitAndSyncSize,
        sessionIdRef,
        onSessionCreated: (session) => {
          const key = resolveThreadKey(activeThreadIdRef.current);
          addTerminalSession(key, session);
          sessionIdRef.current = session.id;
          setActiveTerminalSession(key, session.id);
        },
        onSessionsListed: (sessions) => {
          // T2: populate store from server list, then prune stale local entries
          const next = new Map<string, TerminalSessionDto[]>();
          for (const session of sessions) {
            const key = session.threadId ?? 'global';
            const existing = next.get(key) ?? [];
            next.set(key, [...existing, session]);
          }
          setTerminalSessionsByThread(next);

          // Attach to a matching session for the current thread if one exists
          const currentKey = resolveThreadKey(activeThreadIdRef.current);
          const matchingSessions = next.get(currentKey) ?? [];
          const preferredId =
            activeTerminalSessionByThreadRef.current[currentKey] ??
            matchingSessions[0]?.id;

          if (preferredId) {
            sessionIdRef.current = preferredId;
            setActiveTerminalSession(currentKey, preferredId);
            setStatus('attaching...');
            liveSocket.emit('terminal:attach', { sessionId: preferredId });
          } else {
            // No existing session — boot a fresh one for this thread
            startSession('shell');
          }
        },
        onSessionAttached: (session) => {
          const key = resolveThreadKey(activeThreadIdRef.current);
          // Ensure it's tracked in the map even if we rehydrated from a fresh list
          addTerminalSession(key, session);
          setActiveTerminalSession(key, session.id);
        },
        setStatus,
        socket,
        terminal,
      });
    }

    bootTerminal().catch((error: unknown) => {
      const message =
        error instanceof Error ? error.message : 'Could not load terminal UI.';
      setStatus(message);
    });

    return () => {
      abortController.abort();

      if (sessionIdRef.current) {
        transportRef.current?.kill(sessionIdRef.current);
      }

      if (rafId != null) {
        cancelAnimationFrame(rafId);
      }
      if (resizeDebounceTimer !== null) {
        clearTimeout(resizeDebounceTimer);
        resizeDebounceTimer = null;
      }
      resizeObserver?.disconnect();
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      detachConnectHandler?.();
      detachSocketHandlers?.();
      dataDisposable?.dispose();
      dataDisposableRef.current?.dispose();
      terminal?.dispose();
      terminalRef.current?.dispose();
      socket?.disconnect();
      dataDisposableRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
      terminalRef.current = null;
      transportRef.current = null;
      sessionIdRef.current = null;
    };
  }, [
    apiService,
    isTerminalReady,
    hostedCloud, // Ensure it's tracked in the map even if we rehydrated from a fresh list
    addTerminalSession, // No existing session — boot a fresh one for this thread
    startSession,
    fitAndSyncSize,
    setTerminalSessionsByThread,
    setActiveTerminalSession,
  ]);

  // T7: Cmd/Ctrl+F → open search bar
  // use-effect-audit: ignore keydown listener on the document
  useEffect(() => {
    function handleKeyDown(event: globalThis.KeyboardEvent): void {
      const modifier = event.metaKey || event.ctrlKey;
      if (modifier && event.key === 'f') {
        // Only intercept when terminal container is focused
        if (containerRef.current?.contains(document.activeElement)) {
          event.preventDefault();
          setIsSearchOpen(true);
        }
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  return {
    activeKind,
    activeSessionId,
    containerRef,
    cwdInput,
    isSearchOpen,
    killSession,
    persistCwdInput,
    searchQuery,
    sessions,
    setCwdInput,
    setSearchQuery,
    startSession,
    status,
    submitCwd,
    switchSession,
    toggleSearch,
  };
}

// ---------------------------------------------------------------------------
// Body — T8 right-click "Send selection to agent"
// ---------------------------------------------------------------------------

interface AgentCliTerminalBodyProps {
  containerRef: RefObject<HTMLDivElement | null>;
  isSearchOpen?: boolean;
  searchQuery?: string;
  onSearchQueryChange?: (query: string) => void;
  onCloseSearch?: () => void;
  onSendSelection?: (text: string) => void;
}

export function AgentCliTerminalBody({
  containerRef,
  isSearchOpen = false,
  searchQuery = '',
  onSearchQueryChange,
  onCloseSearch,
  onSendSelection,
}: AgentCliTerminalBodyProps): ReactElement {
  const handleSendSelection = useCallback(() => {
    // xterm exposes getSelection via the terminal element's shadow DOM; we
    // read window.getSelection() as a fallback since xterm syncs to it.
    const selection = window.getSelection()?.toString() ?? '';
    if (selection && onSendSelection) {
      onSendSelection(selection);
    }
  }, [onSendSelection]);

  const handleSearchKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key === 'Escape') {
        onCloseSearch?.();
      }
    },
    [onCloseSearch],
  );

  return (
    <ContextMenu>
      <div
        className="relative flex h-full flex-col font-mono text-sm leading-relaxed"
        data-testid="agent-cli-terminal"
        onClick={() => containerRef.current?.querySelector('textarea')?.focus()}
        role="presentation"
      >
        {/* T7: Inline search bar */}
        {isSearchOpen && (
          <div className="flex shrink-0 items-center gap-1 border-b border-border/20 bg-background/80 px-3 py-1 backdrop-blur-sm">
            <Input
              aria-label="Terminal search"
              autoFocus
              className="h-6 min-w-0 flex-1 rounded border border-border/50 bg-background/20 px-2 text-2xs text-foreground/70 outline-none transition-colors placeholder:text-foreground/40 focus:border-success/50"
              onChange={(event) => onSearchQueryChange?.(event.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search..."
              spellCheck={false}
              value={searchQuery}
            />
            <Button
              aria-label="Close search"
              icon={<X className="size-3.5" />}
              onClick={(event) => {
                event.stopPropagation();
                onCloseSearch?.();
              }}
              size={ButtonSize.MICRO}
              type="button"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </div>
        )}

        {/* The trigger wraps only the terminal viewport so the search input keeps its native text-edit menu. */}
        <ContextMenuTrigger asChild>
          {/* react-doctor-disable-next-line react-doctor/prefer-tag-over-role -- xterm mounts into a div host, not a native <input>. */}
          <div
            ref={containerRef}
            aria-label="Genfeed terminal"
            className="min-h-0 flex-1 overflow-hidden bg-[#050806] px-3 py-2 text-sm text-foreground/80 outline-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background [&_.xterm-screen]:outline-none [&_.xterm-viewport]:overflow-y-auto"
            role="textbox"
            tabIndex={0}
          />
        </ContextMenuTrigger>
      </div>
      {/* T8: Right-click context menu */}
      <ContextMenuContent className="min-w-[160px]">
        <ContextMenuItem onSelect={handleSendSelection}>
          Send selection to agent
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

// ---------------------------------------------------------------------------
// Controls — T6 multi-session tab strip + existing kind presets
// ---------------------------------------------------------------------------

interface AgentCliTerminalControlsProps {
  controller: AgentCliTerminalController;
}

export function AgentCliTerminalControls({
  controller,
}: AgentCliTerminalControlsProps): ReactElement {
  const {
    activeKind,
    activeSessionId,
    cwdInput,
    isSearchOpen,
    killSession,
    persistCwdInput,
    sessions,
    setCwdInput,
    startSession,
    status,
    submitCwd,
    switchSession,
    toggleSearch,
  } = controller;

  const handleSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      submitCwd();
    },
    [submitCwd],
  );

  const activePreset =
    TERMINAL_PRESETS.find((preset) => preset.kind === activeKind) ??
    TERMINAL_PRESETS[0];

  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
        <span className="min-w-[4.5rem] max-w-[10rem] truncate text-2xs text-muted-foreground">
          {status}
        </span>

        {sessions.length > 0 && (
          <div className="flex min-w-0 shrink items-center gap-1 overflow-x-auto">
            {sessions.map((session) => (
              <div
                key={session.id}
                className="flex shrink-0 items-center gap-0.5"
              >
                <Toggle
                  className="max-w-[7rem]"
                  onClick={(event) => event.stopPropagation()}
                  onPressedChange={() => switchSession(session.id)}
                  pressed={activeSessionId === session.id}
                  size="sm"
                  variant="outline"
                >
                  <span className="truncate">{session.kind}</span>
                </Toggle>
                <Button
                  aria-label={`Close ${session.kind} session`}
                  onClick={(event) => {
                    event.stopPropagation();
                    killSession(session.id);
                  }}
                  size={ButtonSize.MICRO}
                  type="button"
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>

      <Form
        spacing="none"
        className="hidden min-w-[10rem] max-w-[18rem] shrink items-center gap-1 md:flex"
        onSubmit={handleSubmit}
      >
        <Input
          aria-label="Terminal working directory"
          className="h-7 min-w-0 flex-1 rounded-md border border-border/50 bg-background/20 px-2 text-2xs leading-none text-foreground/70 outline-none transition-colors placeholder:text-foreground/40 focus:border-success/50"
          onChange={(event) => setCwdInput(event.target.value)}
          onBlur={persistCwdInput}
          placeholder="$HOME or /path/to/project"
          spellCheck={false}
          value={cwdInput}
        />
        <Button
          label="cwd"
          size={ButtonSize.XS}
          type="submit"
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        />
      </Form>

      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label="Open terminal session menu"
            size={ButtonSize.XS}
            type="button"
            variant={ButtonVariant.SECONDARY}
            withWrapper={false}
          >
            <Plus className="size-3.5" />
            <span className="hidden sm:inline">New</span>
            <span className="hidden max-w-[5rem] truncate lg:inline">
              {activePreset.label}
            </span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuLabel>New session</DropdownMenuLabel>
          {TERMINAL_PRESETS.map((preset) => (
            <DropdownMenuItem
              key={preset.kind}
              onSelect={() => startSession(preset.kind)}
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-medium">{preset.label}</p>
                <p className="truncate text-2xs text-muted">
                  {preset.description}
                </p>
              </div>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Toggle
        aria-label="Search terminal"
        onClick={(event) => event.stopPropagation()}
        onPressedChange={toggleSearch}
        pressed={isSearchOpen}
        size="sm"
        variant="outline"
      >
        <Search />
      </Toggle>
    </div>
  );
}
