'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { focusRingInsetClassName } from '@ui/primitives/focus-ring';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
  PointerEvent as ReactPointerEvent,
} from 'react';
import {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
} from './app-layout.utils';

const SIDEBAR_COLLAPSED_WIDTH = 0;

type DesktopSidebarProps = {
  ariaLabel?: string;
  children: ReactNode;
  collapsedWidth?: number;
  /**
   * In-flow column of the shell, beside the page. Without a rail it
   * is fixed instead.
   */
  embedded?: boolean;
  isCollapsed: boolean;
  onResizeKeyDown?: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
  onResizeStart?: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  /** Expanded width for aria-valuenow; visual width uses CSS var when expanded. */
  width?: number;
};

/**
 * Left nav rail. Expanded width is driven by `--desktop-sidebar-width` on the
 * layout root so drag can update the var without re-rendering MenuShared.
 */
export default function DesktopSidebar({
  ariaLabel,
  children,
  collapsedWidth = SIDEBAR_COLLAPSED_WIDTH,
  embedded = false,
  isCollapsed,
  onResizeKeyDown,
  onResizeStart,
  width = SIDEBAR_DEFAULT_WIDTH,
}: DesktopSidebarProps) {
  const canResize = Boolean(onResizeStart) && !isCollapsed;
  // A menu with a rail folds to the rail, which stays in use.
  const isHidden = isCollapsed && collapsedWidth === 0;
  // Collapsed: fixed. Expanded: CSS var so drag only mutates the var.
  const widthStyle = isCollapsed
    ? collapsedWidth
    : 'var(--desktop-sidebar-width)';
  // The var flips to the collapsed width the instant the rail toggles, so the
  // content pins to the expanded `width` prop while collapsed and follows the
  // var (live while dragging) when open. Both read the same px at the switch.
  const contentWidth = isCollapsed ? width : 'var(--desktop-sidebar-width)';

  return (
    <aside
      aria-label={ariaLabel}
      data-testid="desktop-sidebar-rail"
      className={cn(
        // Clip the divider with the menu so it disappears at zero width.
        'hidden flex-col overflow-hidden bg-menu md:flex',
        'after:pointer-events-none after:absolute after:inset-y-0 after:right-0 after:z-10 after:w-px after:bg-border',
        // The rail draws its own line, under the header row's controls.
        isCollapsed && 'after:hidden',
        embedded ? 'relative h-full min-h-0 shrink-0' : 'fixed bottom-0 z-30',
      )}
      style={{
        minWidth: widthStyle,
        width: widthStyle,
        // Fixed only when the host has no content shell to sit in.
        ...(embedded
          ? {}
          : {
              left: 0,
              top: 'var(--desktop-titlebar-height)',
            }),
      }}
    >
      <div
        className="flex h-full min-h-0 shrink-0 flex-col"
        data-testid="desktop-sidebar-content"
        inert={isHidden}
        style={{
          opacity: isHidden ? 0 : 1,
          width: contentWidth,
        }}
      >
        <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
      {canResize ? (
        <Button
          aria-orientation="vertical"
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuenow={width}
          ariaLabel="Resize navigation sidebar"
          className={cn(
            'absolute inset-y-0 right-0 z-10 w-1.5 cursor-col-resize focus-visible:bg-primary/20 hover:bg-foreground/10',
            focusRingInsetClassName,
          )}
          onKeyDown={onResizeKeyDown}
          onPointerDown={onResizeStart}
          role="separator"
          variant={ButtonVariant.UNSTYLED}
          withWrapper={false}
        />
      ) : null}
    </aside>
  );
}
