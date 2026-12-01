'use client';

import type {
  AgentDockAttachHandler,
  AgentDockContentReference,
  AgentDockContextValue,
  AgentDockPersistedState,
  AgentDockProviderProps,
} from '@props/ui/agent-dock.props';
import type { WorkspacePanelControls } from '@props/ui/workspace-panel.props';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

export const AGENT_DOCK_STORAGE_KEY = 'genfeed:agent-dock:v1';
const AgentDockContext = createContext<AgentDockContextValue | null>(null);

function readAgentDockPersistedState(): AgentDockPersistedState | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const stored = window.localStorage.getItem(AGENT_DOCK_STORAGE_KEY);
    if (!stored) {
      return null;
    }

    const parsed: unknown = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object') {
      return null;
    }

    const { isOpen } = parsed as Record<string, unknown>;
    return { isOpen: isOpen === true };
  } catch {
    return null;
  }
}

function persistAgentDockState(state: AgentDockPersistedState): void {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    window.localStorage.setItem(AGENT_DOCK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage can be blocked (private windows); the panel still works per tab.
  }
}

function isAgentDockShortcut(event: KeyboardEvent): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'j'
  );
}

/**
 * The agent's right-hand panel on product routes. Sits above the topbar and the
 * workspace shell so the topbar toggle, ⌘J and the shell share one state. The
 * shell reports whether it can host the dock (never on `/agent`) and registers
 * how pages attach records to the dock's composer.
 */
export function AgentDockProvider({ children }: AgentDockProviderProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [isAvailable, setIsAvailable] = useState(false);
  const [hasRestored, setHasRestored] = useState(false);
  const [panel, setPanel] = useState<WorkspacePanelControls | null>(null);
  const attachHandlerRef = useRef<AgentDockAttachHandler | null>(null);
  const panelRef = useRef(panel);
  const isBringingChatForwardRef = useRef(false);
  panelRef.current = panel;

  // Restore after mount so the server render and first paint agree.
  // use-effect-audit: ignore reads browser storage after mount so server and client markup match
  useEffect(() => {
    const persisted = readAgentDockPersistedState();
    if (persisted) {
      setIsOpen(persisted.isOpen);
    }
    setHasRestored(true);
  }, []);

  // use-effect-audit: ignore persists dock state to browser storage
  useEffect(() => {
    if (hasRestored) {
      persistAgentDockState({ isOpen });
    }
  }, [hasRestored, isOpen]);

  // The dock is open but the shell shows nothing (a Context tab whose page lost
  // its selection): opening or toggling brings Chat forward, so a sent message's
  // reply is on screen and ⌘J does not first close a hidden dock. The shell's
  // own `selectView` calls `open`, hence the re-entrancy guard.
  const bringChatForward = useCallback((): boolean => {
    const controls = panelRef.current;
    if (!controls?.isOpenButHidden || isBringingChatForwardRef.current) {
      return false;
    }
    isBringingChatForwardRef.current = true;
    try {
      controls.selectView('agent');
    } finally {
      isBringingChatForwardRef.current = false;
    }
    return true;
  }, []);
  const open = useCallback(() => {
    if (!bringChatForward()) {
      setIsOpen(true);
    }
  }, [bringChatForward]);
  const close = useCallback(() => setIsOpen(false), []);
  const toggle = useCallback(() => {
    if (!bringChatForward()) {
      setIsOpen((current) => !current);
    }
  }, [bringChatForward]);

  const registerPanel = useCallback(
    (controls: WorkspacePanelControls | null) => setPanel(controls),
    [],
  );

  const registerAttachHandler = useCallback(
    (handler: AgentDockAttachHandler) => {
      attachHandlerRef.current = handler;

      return () => {
        if (attachHandlerRef.current === handler) {
          attachHandlerRef.current = null;
        }
      };
    },
    [],
  );

  const attachContent = useCallback(
    (reference: AgentDockContentReference): boolean => {
      const handler = attachHandlerRef.current;
      if (!handler) {
        return false;
      }

      handler(reference);
      setIsOpen(true);
      return true;
    },
    [],
  );

  // use-effect-audit: ignore subscribes to window keydown for the dock shortcut
  useEffect(() => {
    if (!isAvailable) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !isAgentDockShortcut(event)) {
        return;
      }

      event.preventDefault();
      toggle();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAvailable, toggle]);

  const value = useMemo<AgentDockContextValue>(
    () => ({
      attachContent,
      close,
      isAvailable,
      isOpen,
      open,
      panel,
      registerAttachHandler,
      registerPanel,
      setIsAvailable,
      toggle,
    }),
    [
      attachContent,
      close,
      isAvailable,
      isOpen,
      open,
      panel,
      registerAttachHandler,
      registerPanel,
      toggle,
    ],
  );

  return <AgentDockContext value={value}>{children}</AgentDockContext>;
}

/** `null` outside the protected app (unit tests, standalone pages). */
export function useAgentDock(): AgentDockContextValue | null {
  return use(AgentDockContext);
}
