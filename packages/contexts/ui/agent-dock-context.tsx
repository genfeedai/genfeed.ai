'use client';

import type {
  AgentDockAttachHandler,
  AgentDockContentReference,
  AgentDockContextValue,
  AgentDockProviderProps,
} from '@props/ui/agent-dock.props';
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from 'react';

const AgentDockContext = createContext<AgentDockContextValue | null>(null);

function isAgentDockShortcut(event: KeyboardEvent): boolean {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'j'
  );
}

/**
 * How pages reach the conversation in the side panel: open it, or attach a
 * record to its composer. The side panel owns whether Chat is on screen; ⌘J
 * brings it there and closes the panel again. The shell registers how records
 * are attached.
 */
export function AgentDockProvider({
  children,
  isAvailable,
  isOpen,
  onClose,
  onOpen,
}: AgentDockProviderProps) {
  const attachHandlerRef = useRef<AgentDockAttachHandler | null>(null);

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
      onOpen();
      return true;
    },
    [onOpen],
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
      if (isOpen) {
        onClose();
      } else {
        onOpen();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAvailable, isOpen, onClose, onOpen]);

  const value = useMemo<AgentDockContextValue>(
    () => ({
      attachContent,
      isAvailable,
      isOpen,
      open: onOpen,
      registerAttachHandler,
    }),
    [attachContent, isAvailable, isOpen, onOpen, registerAttachHandler],
  );

  return <AgentDockContext value={value}>{children}</AgentDockContext>;
}

/** `null` outside the protected app (unit tests, standalone pages). */
export function useAgentDock(): AgentDockContextValue | null {
  return use(AgentDockContext);
}
