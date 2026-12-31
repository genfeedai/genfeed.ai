'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { SidebarHighlightGroup } from '@ui/primitives/sidebar-active-highlight';
import { Skeleton } from '@ui/primitives/skeleton';
import AppSidebarRailPage from '@/components/shell/app-sidebar/AppSidebarRailPage';
import type {
  AppSidebarFrameProps,
  AppSidebarPendingPage,
} from '@/props/ui/app-sidebar.props';

/** The size of a page on the rail, with nothing to open. */
function PendingPage({ id }: Pick<AppSidebarPendingPage, 'id'>) {
  return (
    <li
      aria-hidden="true"
      className="flex size-8 list-none items-center justify-center"
      data-testid={`app-sidebar-page-pending-${id}`}
    >
      <Skeleton className="size-5" />
    </li>
  );
}

/**
 * The app's navigation: a rail with the assistant, the pages the person keeps,
 * More and the account, and beside it the menu of the open page, or the threads.
 * Opening a page changes the menu and never the rail. With the menu closed the
 * rail stays. What it shows comes in through props, so it is the same signed
 * out. On a short screen the pages scroll, so the account stays in reach.
 */
export default function AppSidebarFrame({
  children,
  footer,
  header,
  isMenuClosed = false,
  label,
  menuLabel,
  more,
  pages,
  search,
}: AppSidebarFrameProps) {
  const Menu = menuLabel ? 'nav' : 'div';

  return (
    <div className="flex min-h-0 w-full flex-1" data-testid="app-sidebar">
      <div
        className="flex w-12 shrink-0 flex-col items-center border-r border-border"
        data-testid="app-sidebar-rail"
      >
        <nav
          aria-label={label}
          className="flex min-h-0 w-full flex-1 flex-col items-center gap-1 overflow-y-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          <SidebarHighlightGroup>
            <ul className="flex flex-col gap-1" data-testid="app-sidebar-pages">
              {pages.map((page) =>
                'isPending' in page ? (
                  <PendingPage id={page.id} key={page.id} />
                ) : (
                  <AppSidebarRailPage key={page.id} {...page} />
                ),
              )}
            </ul>
          </SidebarHighlightGroup>
          {more}
        </nav>
        {footer ? <div className="shrink-0 py-2">{footer}</div> : null}
      </div>
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-1 flex-col',
          isMenuClosed && 'invisible',
        )}
        data-testid="app-sidebar-menu"
        inert={isMenuClosed}
      >
        {header}
        {search ? <div className="shrink-0 px-1.5 pt-1.5">{search}</div> : null}
        <Menu
          aria-label={menuLabel}
          className="flex min-h-0 flex-1 flex-col"
          data-testid="app-sidebar-body"
        >
          {children}
        </Menu>
      </div>
    </div>
  );
}
