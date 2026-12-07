'use client';

import {
  createContext,
  type ReactElement,
  type ReactNode,
  useContext,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import SidebarToggleButton from './SidebarToggleButton';

type ShellPanelSlotContextValue = {
  /** The top bar's spot for a page's panel toggle, once it is on screen. */
  setSlot: (slot: HTMLElement | null) => void;
  slot: HTMLElement | null;
};

const ShellPanelSlotContext = createContext<ShellPanelSlotContextValue | null>(
  null,
);

/**
 * Lets a page put one toggle for the side panel it owns, such as the Agent's
 * Threads column, in the shell's top bar when the page has no module menu to
 * toggle. The top bar offers a slot where the menu toggle sits; the page draws
 * its toggle into it with `ShellPanelToggle`.
 */
export function ShellPanelToggleProvider({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  return (
    <ShellPanelSlotContext.Provider value={{ setSlot, slot }}>
      {children}
    </ShellPanelSlotContext.Provider>
  );
}

/**
 * The top bar's slot for a page's panel toggle. It draws nothing itself and
 * takes no space, so a page that registers no toggle leaves the bar as it was.
 */
export function ShellPanelToggleSlot(): ReactElement | null {
  const context = useContext(ShellPanelSlotContext);
  if (!context) {
    return null;
  }

  return (
    <span
      className="contents"
      data-testid="topbar-panel-slot"
      ref={context.setSlot}
    />
  );
}

/**
 * The page's panel toggle, drawn into the top bar's slot. It shows nothing
 * where the top bar has no slot, such as a page with its own module menu.
 */
export function ShellPanelToggle({
  collapseLabel,
  expandLabel,
  isCollapsed,
  onToggle,
}: {
  collapseLabel: string;
  expandLabel: string;
  /** The panel is shut, so the control opens it. */
  isCollapsed: boolean;
  onToggle: () => void;
}): ReactElement | null {
  const slot = useContext(ShellPanelSlotContext)?.slot;
  if (!slot) {
    return null;
  }

  return createPortal(
    <SidebarToggleButton
      isCollapsed={isCollapsed}
      labels={{ collapse: collapseLabel, expand: expandLabel }}
      onToggle={onToggle}
      side="right"
      testId="topbar-panel-toggle"
    />,
    slot,
  );
}
