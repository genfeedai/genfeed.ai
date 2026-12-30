'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { SidePanelFrameProps } from '@genfeedai/props/ui/side-panel.props';
import { Button } from '@ui/primitives/button';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerTitle,
} from '@ui/primitives/drawer';
import { SHELL_PANEL_HEADER_CLASS } from '@ui-constants/shell-chrome.constant';
import { PanelRightClose } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useIsCompactViewport } from '@/components/workspace-shell/use-compact-viewport';
import SidePanelTabRow from './SidePanelTabRow';
import { useSidePanel } from './side-panel.context';

const DEFAULT_WIDTH = 400;
const MIN_WIDTH = 320;
const MAX_WIDTH = 560;
/**
 * A creative tool or a project's output needs room beside the conversation:
 * half the window, as long as the conversation keeps 24rem.
 */
const TOOL_WIDTH =
  'min(50vw, max(20rem, calc(100vw - var(--desktop-rail-width, 0px) - var(--desktop-sidebar-width, 0px) - 24rem)))';
/** The most of the window a dragged tool may take. */
const TOOL_MAX_SHARE = 0.7;
const FULL_WIDTH =
  'calc(100vw - var(--desktop-rail-width, 0px) - var(--desktop-sidebar-width, 0px))';
/**
 * At full width with the menu closed, the menu's own buttons (toggle, back,
 * forward, Search) sit over the start of this row.
 */
const FULL_WIDTH_ROW_START =
  'max(0.5rem, calc(max(0.5rem, var(--desktop-traffic-lights-inset, 0px)) + 8.75rem - var(--desktop-rail-width, 0px) - var(--desktop-sidebar-width, 0px)))';

function clampWidth(width: number, maxWidth: number): number {
  return Math.min(maxWidth, Math.max(MIN_WIDTH, width));
}

/**
 * The side panel's place on the page: a full-height column from `md`, the
 * drawer on phones. One 48px row of tabs, then whatever the host renders. The
 * top bar's panel controls sit over the end of the row.
 */
export default function SidePanelFrame({ children }: SidePanelFrameProps) {
  const translate = useTranslations('common.sidePanel');
  const panel = useSidePanel();
  const isCompact = useIsCompactViewport();
  const isOpen = panel?.isOpen ?? false;
  const isFullWidth = panel?.isFullWidth ?? false;
  const isToolInFront = Boolean(panel?.tool) && panel?.activeTab === 'details';
  const [resizedWidth, setResizedWidth] = useState(DEFAULT_WIDTH);
  const [resizedToolWidth, setResizedToolWidth] = useState<number | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const dragStartRef = useRef<{ width: number; x: number } | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(isOpen);
  const toggleRef = panel?.toggleRef;
  const width = !isToolInFront
    ? `${resizedWidth}px`
    : resizedToolWidth === null
      ? TOOL_WIDTH
      : `${resizedToolWidth}px`;
  const reservedWidth = isOpen ? width : '0px';
  const visibleWidth = isFullWidth ? FULL_WIDTH : width;

  const restoreFocus = useCallback(() => {
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    (target?.isConnected ? target : toggleRef?.current)?.focus({
      preventScroll: true,
    });
  }, [toggleRef]);

  // The page can close the panel too, by deselecting, so this follows the state
  // rather than one button. Before paint, so focus is never seen elsewhere.
  useLayoutEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = isOpen;
    const focused = document.activeElement;
    const isOnPage =
      focused instanceof HTMLElement &&
      focused !== document.body &&
      !panelRef.current?.contains(focused);
    if (!wasOpen && isOpen && isOnPage) {
      returnFocusRef.current = focused;
    }
    if (
      wasOpen &&
      !isOpen &&
      (!focused ||
        focused === document.body ||
        panelRef.current?.contains(focused))
    ) {
      restoreFocus();
    }
  }, [isOpen, restoreFocus]);

  // The column is fixed to the window's edge, so the page and the top bar keep
  // clear of it by this width. It is set before the first paint. At full width
  // the panel covers the page, which keeps its own layout underneath.
  useLayoutEffect(() => {
    const layoutRoot = panelRef.current?.closest<HTMLElement>(
      '[data-shell-chrome="true"]',
    );
    if (!layoutRoot) {
      return;
    }
    layoutRoot.style.setProperty('--workspace-inspector-width', reservedWidth);
    return () => {
      layoutRoot.style.removeProperty('--workspace-inspector-width');
    };
  }, [reservedWidth]);

  if (!panel) {
    return null;
  }

  // While it is open, focus coming in from the page moves the way back.
  const handleFocus = (event: ReactFocusEvent<HTMLElement>) => {
    const from = event.relatedTarget;
    if (
      from instanceof HTMLElement &&
      from !== document.body &&
      !event.currentTarget.contains(from)
    ) {
      returnFocusRef.current = from;
    }
  };

  const windowWidth = isOpen ? window.innerWidth : 0;
  const maxWidth = isToolInFront
    ? Math.round(windowWidth * TOOL_MAX_SHARE)
    : MAX_WIDTH;
  const currentWidth = isToolInFront
    ? (resizedToolWidth ?? Math.round(windowWidth / 2))
    : resizedWidth;
  const resizeTo = (next: number) =>
    (isToolInFront ? setResizedToolWidth : setResizedWidth)(
      clampWidth(next, maxWidth),
    );
  // A tool nobody has resized is as wide as the window makes it.
  const measureWidth = () => panelRef.current?.offsetWidth || currentWidth;

  // The captured pointer keeps the drag on this handle, over any frame.
  const handleResizeStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragStartRef.current = { width: measureWidth(), x: event.clientX };
  };
  const handleResizeMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = dragStartRef.current;
    if (start) {
      resizeTo(start.width + start.x - event.clientX);
    }
  };
  const handleResizeEnd = () => {
    dragStartRef.current = null;
  };

  const handleResizeKeyDown = (
    event: ReactKeyboardEvent<HTMLButtonElement>,
  ) => {
    const step = event.shiftKey ? 32 : 16;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      resizeTo(measureWidth() + step);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      resizeTo(measureWidth() - step);
    }
  };

  if (isCompact) {
    return (
      <Drawer
        open={isOpen}
        onOpenChange={(isDrawerOpen: boolean) => {
          if (!isDrawerOpen) {
            panel.close();
          }
        }}
      >
        <DrawerContent
          className="h-[85dvh] rounded-t-[var(--radius-workspace-overlay)]"
          data-testid="side-panel-drawer"
          id="workspace-context-inspector"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            restoreFocus();
          }}
          onFocus={handleFocus}
        >
          <DrawerTitle className="sr-only">{translate('label')}</DrawerTitle>
          <DrawerDescription className="sr-only">
            {translate('description')}
          </DrawerDescription>
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
            <SidePanelTabRow />
            <Button
              ariaLabel={translate('close')}
              className="size-8 shrink-0"
              icon={<PanelRightClose aria-hidden="true" className="size-4" />}
              onClick={panel.close}
              size={ButtonSize.ICON}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </div>
          {children}
        </DrawerContent>
      </Drawer>
    );
  }

  return (
    <aside
      // Nothing open: the empty, zero-width column is not a landmark.
      aria-hidden={isOpen ? undefined : true}
      aria-label={translate('label')}
      className={cn(
        'fixed bottom-0 right-0 top-[var(--desktop-titlebar-height)] z-30 hidden min-h-0 flex-col overflow-hidden bg-background md:flex',
        isOpen && 'border-l border-border',
      )}
      data-full-width={isFullWidth}
      id="workspace-context-inspector"
      inert={!isOpen}
      onFocus={handleFocus}
      ref={panelRef}
      style={{ width: isOpen ? visibleWidth : 0 }}
    >
      {isOpen && !isFullWidth ? (
        <Button
          aria-orientation="vertical"
          aria-valuemax={maxWidth}
          aria-valuemin={MIN_WIDTH}
          aria-valuenow={currentWidth}
          ariaLabel={translate('resize')}
          className="absolute inset-y-0 left-0 z-10 w-1.5 cursor-col-resize touch-none"
          onKeyDown={handleResizeKeyDown}
          onLostPointerCapture={handleResizeEnd}
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeEnd}
          role="separator"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        />
      ) : null}
      {/* Kept at its open width, so closing never re-lays out what is inside. */}
      <div
        className="absolute inset-y-0 right-0 flex min-h-0 flex-col"
        data-testid="side-panel-content"
        style={{ width: visibleWidth }}
      >
        <div
          className={SHELL_PANEL_HEADER_CLASS}
          data-testid="side-panel-header"
          style={
            isFullWidth ? { paddingLeft: FULL_WIDTH_ROW_START } : undefined
          }
        >
          <SidePanelTabRow />
        </div>
        {children}
      </div>
    </aside>
  );
}
