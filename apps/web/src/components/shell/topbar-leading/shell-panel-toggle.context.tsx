'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import {
  SHELL_CHROME_FOCUS_CLASS,
  TOPBAR_ICON_BUTTON_CLASS,
} from '@ui-constants/shell-chrome.constant';
import { Maximize2, Minimize2 } from 'lucide-react';
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import SidebarToggleButton from './SidebarToggleButton';

type ShellPanelSlotContextValue = {
  /** A page has drawn its panel controls, so the shell's own panel toggle gives way. */
  hasPagePanel: boolean;
  setHasPagePanel: (hasPagePanel: boolean) => void;
  /** The top bar's spot for a page's panel controls, once it is on screen. */
  setSlot: (slot: HTMLElement | null) => void;
  slot: HTMLElement | null;
};

const ShellPanelSlotContext = createContext<ShellPanelSlotContextValue | null>(
  null,
);

/**
 * Lets a page put the controls for the side panel it owns, such as the Agent's
 * Threads column, at the trailing edge of the shell's top bar. The top bar
 * offers a slot beside its own panel toggles; the page draws its controls into
 * it with `ShellPanelToggle`.
 */
export function ShellPanelToggleProvider({
  children,
}: {
  children: ReactNode;
}): ReactElement {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [hasPagePanel, setHasPagePanel] = useState(false);

  return (
    <ShellPanelSlotContext.Provider
      value={{ hasPagePanel, setHasPagePanel, setSlot, slot }}
    >
      {children}
    </ShellPanelSlotContext.Provider>
  );
}

/**
 * Whether the open page drew its own panel controls. The shell's Context
 * toggle gives way then, because the page's column already shows Context.
 */
export function useHasShellPagePanel(): boolean {
  return useContext(ShellPanelSlotContext)?.hasPagePanel ?? false;
}

/**
 * The top bar's slot for a page's panel controls. It draws nothing itself and
 * takes no space, so a page that registers none leaves the bar as it was.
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

type ShellPanelExpand = {
  collapseLabel: string;
  expandLabel: string;
  /** The panel fills the page, so the control gives the page back. */
  isExpanded: boolean;
  onToggle: () => void;
};

/**
 * The page's panel controls, drawn into the top bar's slot: an icon that
 * opens and closes the panel, and, while the panel is open, one that expands
 * it to the full page. Icons only. They show nothing where the top bar has no
 * slot.
 */
export function ShellPanelToggle({
  collapseLabel,
  expand,
  expandLabel,
  isCollapsed,
  onToggle,
}: {
  collapseLabel: string;
  /** Offered while the panel is open. */
  expand?: ShellPanelExpand;
  expandLabel: string;
  /** The panel is shut, so the control opens it. */
  isCollapsed: boolean;
  onToggle: () => void;
}): ReactElement | null {
  const context = useContext(ShellPanelSlotContext);
  const slot = context?.slot;
  const setHasPagePanel = context?.setHasPagePanel;
  const markPagePanel = useCallback(
    (node: HTMLSpanElement | null) => {
      if (!node) {
        return undefined;
      }
      setHasPagePanel?.(true);
      return () => setHasPagePanel?.(false);
    },
    [setHasPagePanel],
  );

  if (!slot) {
    return null;
  }

  const expandLabelNow = expand?.isExpanded
    ? expand.collapseLabel
    : expand?.expandLabel;
  const ExpandIcon = expand?.isExpanded ? Minimize2 : Maximize2;

  return createPortal(
    // Mounting in the slot tells the top bar a page panel is on screen, so
    // the shell's own Context toggle gives way; unmounting gives it back.
    <span className="contents" ref={markPagePanel}>
      {expand && !isCollapsed ? (
        <Button
          ariaLabel={expandLabelNow}
          aria-pressed={expand.isExpanded}
          // Below `xl` the layout shows one pane at a time, so there is nothing to expand.
          className={cn(
            TOPBAR_ICON_BUTTON_CLASS,
            'max-xl:hidden',
            SHELL_CHROME_FOCUS_CLASS,
          )}
          data-testid="topbar-panel-expand"
          onClick={expand.onToggle}
          size={ButtonSize.ICON}
          tooltip={expandLabelNow}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <ExpandIcon aria-hidden="true" className="size-4" />
        </Button>
      ) : null}
      <SidebarToggleButton
        isCollapsed={isCollapsed}
        labels={{ collapse: collapseLabel, expand: expandLabel }}
        onToggle={onToggle}
        side="right"
        testId="topbar-panel-toggle"
      />
    </span>,
    slot,
  );
}
