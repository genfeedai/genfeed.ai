'use client';

import { ThreadListRow } from '@ui/lists/thread-list/ThreadList';
import { SidebarHighlightGroup } from '@ui/primitives/sidebar-active-highlight';
import { Lock, Sparkles, SquarePen } from 'lucide-react';
import MenuItem from '@/components/menus/item/MenuItem';
import type { AppSidebarFrameProps } from '@/props/ui/app-sidebar.props';

/**
 * The app's one navigation column: the assistant, New thread, the pages the
 * person keeps, More, then whatever fills the rest. Everything it shows comes
 * in through props, so it draws the same signed in and signed out. On a short
 * screen the pages scroll, so the body and the account stay in reach.
 */
export default function AppSidebarFrame({
  assistant,
  children,
  footer,
  label,
  more,
  newThread,
  pages,
  search,
}: AppSidebarFrameProps) {
  return (
    <div
      className="flex h-full min-h-0 w-full flex-1 flex-col"
      data-testid="app-sidebar"
    >
      <nav
        aria-label={label}
        className="min-h-0 overflow-y-auto px-1.5 pb-2 pt-1.5"
      >
        {search}
        {assistant ? (
          <ul className="pb-1">
            <ThreadListRow
              data-testid="app-sidebar-assistant"
              href={assistant.href}
              isCurrent={assistant.isActive}
              leading={
                // Placed like the icons of the rows below, so both line up.
                <span className="ml-0.5 mr-1 flex size-5 shrink-0 items-center justify-center text-muted-foreground">
                  <Sparkles aria-hidden="true" className="size-4" />
                </span>
              }
              status={null}
              subtitle={assistant.subtitle}
              title={assistant.label}
            />
          </ul>
        ) : null}
        <SidebarHighlightGroup>
          <ul className="flex flex-col gap-px" data-testid="app-sidebar-pages">
            {newThread ? (
              <MenuItem
                href={newThread.href}
                isActive={newThread.isActive}
                isCollapsed={false}
                label={newThread.label}
                onClick={newThread.onOpen}
                outline={SquarePen}
                testId="app-sidebar-new-thread"
                variant="icon"
              />
            ) : null}
            {pages.map((page) => (
              <MenuItem
                badgeCount={page.badge?.count}
                badgeKind={page.badge?.kind}
                badgeLabel={page.badge?.label}
                href={page.href}
                icon={
                  page.lockedLabel ? (
                    <Lock aria-hidden="true" className="size-4" />
                  ) : undefined
                }
                isActive={page.isActive}
                isCollapsed={false}
                key={page.id}
                label={page.label}
                lockedLabel={page.lockedLabel}
                onClick={page.onOpen}
                outline={page.icon}
                testId={`app-sidebar-page-${page.id}`}
                variant="icon"
              />
            ))}
          </ul>
        </SidebarHighlightGroup>
        {more}
      </nav>
      <div
        className="flex min-h-40 flex-1 flex-col border-t border-border"
        data-testid="app-sidebar-body"
      >
        {children}
      </div>
      {footer ? (
        <div className="shrink-0 border-t border-border px-2 py-1.5">
          {footer}
        </div>
      ) : null}
    </div>
  );
}
