'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { SidebarHighlightGroup } from '@ui/primitives/sidebar-active-highlight';
import { Skeleton } from '@ui/primitives/skeleton';
import { ArrowLeft, Lock, PinOff } from 'lucide-react';
import { useTranslations } from 'next-intl';
import MenuItem from '@/components/menus/item/MenuItem';
import type {
  AppSidebarFrameProps,
  AppSidebarPendingPage,
} from '@/props/ui/app-sidebar.props';

/** The height and insets of a `MenuItem` row, with nothing to open. */
function PendingPageRow({ id }: Pick<AppSidebarPendingPage, 'id'>) {
  return (
    <li
      aria-hidden="true"
      className="flex h-8 shrink-0 list-none items-center gap-3 px-2.5"
      data-testid={`app-sidebar-page-pending-${id}`}
    >
      <Skeleton className="size-5 shrink-0" />
      <Skeleton className="h-4 w-20" />
    </li>
  );
}

/**
 * The app's one navigation column: the assistant, the pages the person keeps,
 * More, then whatever fills the rest. Space tells the parts apart, not lines.
 * What it shows comes in through props, so it is the same signed out. On a
 * short screen the pages scroll, so the body and the account stay in reach.
 * With `back`, the open page's own menu replaces all of it but the footer.
 */
export default function AppSidebarFrame({
  back,
  children,
  customize,
  footer,
  label,
  more,
  onUnpinPage,
  pages,
  search,
}: AppSidebarFrameProps) {
  const translate = useTranslations('common.appSidebar');

  return (
    <div
      className="flex h-full min-h-0 w-full flex-1 flex-col"
      data-testid="app-sidebar"
    >
      {back ? (
        <nav aria-label={label} className="flex min-h-0 flex-1 flex-col">
          {/* Inset like the menus it opens, so Back lines up with their rows. */}
          <div className="shrink-0 px-3 pt-1.5">
            <ul>
              <MenuItem
                isCollapsed={false}
                label={back.label}
                onClick={back.onOpen}
                outline={ArrowLeft}
                testId="app-sidebar-back"
                variant="icon"
              />
            </ul>
          </div>
          <div
            className="flex min-h-0 flex-1 flex-col"
            data-testid="app-sidebar-body"
          >
            {children}
          </div>
        </nav>
      ) : (
        <>
          <nav
            aria-label={label}
            className={cn(
              'min-h-0 px-1.5 pb-2 pt-1.5',
              // The list being arranged scrolls by itself, under its Done.
              customize ? 'flex flex-col' : 'overflow-y-auto',
            )}
          >
            {search}
            {customize ?? (
              <>
                <SidebarHighlightGroup>
                  <ul
                    className="flex flex-col gap-px"
                    data-testid="app-sidebar-pages"
                  >
                    {pages.map((page) =>
                      'isPending' in page ? (
                        <PendingPageRow id={page.id} key={page.id} />
                      ) : (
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
                          trailingAction={
                            onUnpinPage && !page.isFixed
                              ? {
                                  icon: PinOff,
                                  label: translate('unpinPage', {
                                    page: page.label,
                                  }),
                                  onClick: () => onUnpinPage(page.id),
                                }
                              : undefined
                          }
                          variant="icon"
                        />
                      ),
                    )}
                  </ul>
                </SidebarHighlightGroup>
                {more}
              </>
            )}
          </nav>
          <div
            className="flex min-h-40 flex-1 flex-col"
            data-testid="app-sidebar-body"
          >
            {children}
          </div>
        </>
      )}
      {footer ? <div className="shrink-0 px-2 py-1.5">{footer}</div> : null}
    </div>
  );
}
