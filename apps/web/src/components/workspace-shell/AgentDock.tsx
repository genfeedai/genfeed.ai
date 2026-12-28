'use client';

import { isTypingOutside } from '@genfeedai/agent/utils/is-typing-outside.util';
import type {
  AgentDockBodyOutletProps,
  AgentDockProps,
} from '@props/ui/agent-dock.props';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

const BODY_CLASS_NAME = 'flex min-h-0 flex-1 flex-col';

function focusComposer(
  container: HTMLElement | null,
  opener: HTMLElement | null,
): void {
  const composer = container?.querySelector<HTMLElement>(
    '[contenteditable="true"]',
  );
  if (composer) {
    composer.focus({ preventScroll: true });
    return;
  }

  // Still loading: the composer focuses itself on mount unless a text field
  // outside it has focus, so release the one the dock was opened from. A field
  // focused since then is in use and keeps focus.
  if (
    container &&
    opener === document.activeElement &&
    isTypingOutside(container)
  ) {
    opener?.blur();
  }
}

function isPersistedReturnFocus(
  element: Element | null,
): element is HTMLElement {
  return (
    element instanceof HTMLElement &&
    element.isConnected &&
    element !== document.body &&
    element !== document.documentElement
  );
}

// The element focused inside a body node while it moves between hosts (the
// panel and the sheet swap at the breakpoint): detaching drops browser focus.
const focusedDescendantByBody = new WeakMap<HTMLElement, HTMLElement>();

/**
 * The one node the conversation renders into. The panel or the phone drawer
 * only hosts it, so crossing the breakpoint, switching tabs or closing the
 * panel never remounts the conversation: uploads, streams and drafts survive.
 */
export function useAgentDockBody(): HTMLElement | null {
  const [body] = useState<HTMLElement | null>(() => {
    if (typeof document === 'undefined') {
      return null;
    }
    const node = document.createElement('div');
    node.className = BODY_CLASS_NAME;
    return node;
  });
  return body;
}

/** Hosts the dock's one body node, wherever the dock is presented. */
export function AgentDockBodyOutlet({ body }: AgentDockBodyOutletProps) {
  const hostRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) {
      return;
    }

    host.appendChild(body);
    const focused = focusedDescendantByBody.get(body);
    focusedDescendantByBody.delete(body);
    if (focused?.isConnected && document.activeElement !== focused) {
      focused.focus({ preventScroll: true });
    }

    return () => {
      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLElement &&
        body.contains(activeElement)
      ) {
        focusedDescendantByBody.set(body, activeElement);
      }
      if (body.parentNode === host) {
        host.removeChild(body);
      }
    };
  }, [body]);

  return <div className={BODY_CLASS_NAME} ref={hostRef} />;
}

/**
 * The agent conversation on product routes, the content of the side panel's
 * Chat tab. The panel's list and ⌘J open it, Esc inside it closes the panel.
 */
export default function AgentDock({
  body,
  children,
  composerSlotRef,
  isOpen,
  onClose,
  scopeControls,
}: AgentDockProps) {
  const returnFocusRef = useRef<HTMLElement | null>(null);

  // Opening moves focus into the composer and remembers where it came from;
  // any close (Esc, ⌘J, the top bar) hands focus back if it was inside.
  // use-effect-audit: ignore frame loop outside React
  useEffect(() => {
    if (!isOpen) {
      const returnFocus = returnFocusRef.current;
      returnFocusRef.current = null;
      const activeElement = document.activeElement;
      const shouldRestore =
        !activeElement ||
        activeElement === document.body ||
        body?.contains(activeElement);
      if (shouldRestore && isPersistedReturnFocus(returnFocus)) {
        returnFocus.focus({ preventScroll: true });
      }
      return;
    }

    const activeElement = document.activeElement;
    if (
      isPersistedReturnFocus(activeElement) &&
      !body?.contains(activeElement)
    ) {
      returnFocusRef.current = activeElement;
    }
    const frame = window.requestAnimationFrame(() => {
      focusComposer(body, returnFocusRef.current);
    });

    return () => window.cancelAnimationFrame(frame);
  }, [body, isOpen]);

  if (!body) {
    return null;
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.defaultPrevented) {
      return;
    }
    event.preventDefault();
    onClose();
  };

  return createPortal(
    <div className={BODY_CLASS_NAME} onKeyDown={handleKeyDown}>
      <div
        className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-1 empty:hidden"
        data-testid="agent-dock-scope"
      >
        {scopeControls}
      </div>
      {/* The transcript shrinks and scrolls. The composer keeps its own height
          so the panel's height cannot slice the prompt. */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
      <div
        className="flex shrink-0 flex-col px-4 pb-4 pt-2 empty:hidden"
        data-testid="agent-dock-composer-slot"
        ref={composerSlotRef}
      />
    </div>,
    body,
  );
}
