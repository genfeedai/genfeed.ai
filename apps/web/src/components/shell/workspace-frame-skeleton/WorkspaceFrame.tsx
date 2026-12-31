'use client';

import { Skeleton } from '@ui/primitives/skeleton';
import type { CSSProperties } from 'react';
import { SIDEBAR_DEFAULT_WIDTH } from '@/components/layouts/app/app-layout.utils';
import { APP_RAIL_WIDTH } from '@/components/layouts/app/useAppLayout';
import type { WorkspaceFrameProps } from '@/props/layout/workspace-frame-skeleton.props';

const SIDEBAR_ROW_WIDTHS = ['72%', '56%', '64%', '48%', '60%', '44%'];
const RAIL_SLOTS = ['assistant', 'approvals', 'library', 'more'];
const SIDEBAR_HEADER_SLOTS = ['collapse', 'search'];
const TOPBAR_ACTION_SLOTS = ['inbox', 'panel', 'account'];
// The same custom properties `AppLayout` publishes, so the frame lands on its grid.
const FRAME_STYLE = {
  '--shell-topbar-height': `${APP_RAIL_WIDTH}px`,
} as CSSProperties;

/**
 * The protected app frame as markup: the sidebar and the page as two
 * full-height columns, each with its own header row, at the same size and
 * place as `AppLayout`, holding placeholders instead of data. It takes everything
 * it draws as props and reads neither the pathname nor the session, so it can
 * stand in a Suspense fallback that is prerendered with the page.
 */
export default function WorkspaceFrame({ label }: WorkspaceFrameProps) {
  return (
    <div
      aria-busy="true"
      aria-label={label}
      className="flex h-dvh overflow-hidden bg-background"
      data-testid="workspace-frame-skeleton"
      role="status"
      style={FRAME_STYLE}
    >
      <div
        aria-hidden="true"
        className="hidden shrink-0 flex-col border-r border-border bg-menu md:flex"
        data-testid="workspace-frame-skeleton-sidebar"
        style={{ width: SIDEBAR_DEFAULT_WIDTH }}
      >
        <div className="flex h-[var(--shell-topbar-height)] shrink-0 items-center gap-0.5 px-2">
          {SIDEBAR_HEADER_SLOTS.map((slot) => (
            <Skeleton key={slot} className="size-8 rounded-md" />
          ))}
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-12 shrink-0 flex-col items-center gap-1 border-r border-border py-2">
            {RAIL_SLOTS.map((slot) => (
              <Skeleton key={slot} className="size-8 rounded-lg" />
            ))}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex h-12 items-center gap-2.5 px-4">
              <Skeleton className="size-8 rounded-md" />
              <div className="flex flex-col gap-1.5">
                <Skeleton className="h-4 w-28" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
            <div className="flex flex-col gap-3 px-4 py-3">
              {SIDEBAR_ROW_WIDTHS.map((width) => (
                <Skeleton key={width} className="h-4" width={width} />
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <div
          aria-hidden="true"
          className="flex h-[var(--shell-topbar-height)] shrink-0 items-center justify-between gap-3 border-b border-border px-2 md:border-b-0 md:pl-6"
          data-testid="workspace-frame-skeleton-topbar"
        >
          <Skeleton className="h-4 w-28" />
          <div className="flex items-center gap-1">
            {TOPBAR_ACTION_SLOTS.map((slot) => (
              <Skeleton key={slot} className="size-8 rounded-md" />
            ))}
          </div>
        </div>
        <div
          className="min-h-0 flex-1"
          data-testid="workspace-frame-skeleton-page"
        />
      </div>
    </div>
  );
}
