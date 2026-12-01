'use client';

import { Skeleton } from '@ui/primitives/skeleton';
import type { CSSProperties } from 'react';
import { SIDEBAR_DEFAULT_WIDTH } from '@/components/layouts/app/app-layout.utils';
import { APP_RAIL_WIDTH } from '@/components/layouts/app/useAppLayout';
import BootRecordRail from '@/components/shell/workspace-frame-skeleton/BootRecordRail';
import type { WorkspaceFrameProps } from '@/props/layout/workspace-frame-skeleton.props';

const RAIL_ITEM_SLOTS = ['agent', 'library', 'posts', 'studio', 'analytics'];
const SIDEBAR_ROW_WIDTHS = ['72%', '56%', '64%', '48%', '60%', '44%'];
const TOPBAR_LEADING_SLOTS = ['collapse', 'search'];
const TOPBAR_ACTION_SLOTS = ['inbox', 'panel', 'account'];
// The same custom properties `AppLayout` publishes, so the frame lands on its grid.
const FRAME_STYLE = {
  '--desktop-rail-width': `${APP_RAIL_WIDTH}px`,
  '--shell-topbar-height': `${APP_RAIL_WIDTH}px`,
} as CSSProperties;

/**
 * The protected app frame as markup: the top bar across the window, then the
 * rail and the one rounded panel (menu and page) at the same size and place as
 * `AppLayout`, holding placeholders instead of data. It takes everything it
 * draws as props and reads neither the pathname nor the session, so it can
 * stand in a Suspense fallback that is prerendered with the page.
 */
export default function WorkspaceFrame({
  bootRecord,
  hasSidebar,
  label,
}: WorkspaceFrameProps) {
  return (
    <div
      aria-busy="true"
      aria-label={label}
      className="flex h-dvh flex-col overflow-hidden bg-background"
      data-testid="workspace-frame-skeleton"
      role="status"
      style={FRAME_STYLE}
    >
      <div
        aria-hidden="true"
        className="flex h-[var(--shell-topbar-height)] shrink-0 items-center justify-between gap-3 border-b border-border px-2 md:border-b-0"
        data-testid="workspace-frame-skeleton-topbar"
      >
        <div className="flex items-center gap-2">
          {TOPBAR_LEADING_SLOTS.map((slot) => (
            <Skeleton
              key={slot}
              className="hidden size-8 rounded-md md:block"
            />
          ))}
          <Skeleton className="h-4 w-20" />
          <Skeleton className="hidden h-4 w-28 sm:block" />
        </div>
        <div className="flex items-center gap-1">
          {TOPBAR_ACTION_SLOTS.map((slot) => (
            <Skeleton key={slot} className="size-8 rounded-md" />
          ))}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 md:pr-2 md:pb-2">
        <div
          aria-hidden={bootRecord ? undefined : 'true'}
          className="hidden w-[var(--desktop-rail-width)] shrink-0 flex-col items-center md:flex"
          data-testid="workspace-frame-skeleton-rail"
        >
          {bootRecord ? (
            <BootRecordRail record={bootRecord} />
          ) : (
            <div className="flex flex-col items-center gap-1 p-2">
              {RAIL_ITEM_SLOTS.map((slot) => (
                <Skeleton key={slot} className="size-8 rounded-md" />
              ))}
            </div>
          )}
        </div>

        <div
          className="flex min-h-0 min-w-0 flex-1 overflow-hidden bg-background md:rounded-xl md:border md:border-border"
          data-testid="workspace-frame-skeleton-panel"
        >
          {hasSidebar ? (
            <div
              aria-hidden="true"
              className="hidden shrink-0 flex-col gap-3 border-r border-border bg-gray-200 px-4 py-5 md:flex dark:bg-card"
              data-testid="workspace-frame-skeleton-sidebar"
              style={{ width: SIDEBAR_DEFAULT_WIDTH }}
            >
              {SIDEBAR_ROW_WIDTHS.map((width) => (
                <Skeleton key={width} className="h-4" width={width} />
              ))}
            </div>
          ) : null}
          <div className="min-w-0 flex-1 overflow-hidden" />
        </div>
      </div>
    </div>
  );
}
