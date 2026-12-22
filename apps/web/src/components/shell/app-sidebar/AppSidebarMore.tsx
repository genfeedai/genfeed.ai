'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { sidebarRowStateClassName } from '@ui/primitives/sidebar-active-highlight';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import {
  ChevronRight,
  Ellipsis,
  Lock,
  Pin,
  SlidersHorizontal,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
import { useKeepRoutesPrefetched } from '@/hooks/navigation/use-keep-routes-prefetched/use-keep-routes-prefetched';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';
import type {
  AppSidebarMorePage,
  AppSidebarMoreProps,
} from '@/props/ui/app-sidebar.props';

// The switches load when someone customizes the sidebar.
const LazyAppSidebarCustomizeDialog = dynamic(
  () => import('./AppSidebarCustomizeDialog'),
  { ssr: false },
);

/** The menu's sections, in order: the route manifest's groups. */
const GROUPS = ['daily', 'app'] as const;

/**
 * The pages that are not in the sidebar, beside the menu. A name opens its
 * page and the pin next to it moves the page into the sidebar.
 */
export default function AppSidebarMore({
  onKeepChange,
  pages,
}: AppSidebarMoreProps) {
  const translate = useTranslations('common.appSidebar');
  const isDesktop = useIsDesktopNavigation();
  const [isOpen, setIsOpen] = useState(false);
  const [isCustomizing, setIsCustomizing] = useState(false);
  const hiddenPages = pages.filter((page) => !page.isKept);
  // The menu's links are not on screen until it opens, so `<Link>` would not
  // have asked for them by the first click.
  useKeepRoutesPrefetched(
    hiddenPages.map((page) => page.href),
    { startDelayMs: 1_500 },
  );
  // A page that is kept shows its own count; a hidden one would lose it.
  const unreadLabels = hiddenPages.flatMap(({ badge, isActive, label }) =>
    !isActive && badge && badge.count > 0 ? [`${label}: ${badge.label}`] : [],
  );
  const hasUnread = unreadLabels.length > 0;

  const renderPage = (page: AppSidebarMorePage) => {
    const Icon = page.icon;
    const pinLabel = translate('pinPage', { page: page.label });
    return (
      <div
        className={cn(
          'group flex items-center gap-1 rounded-md hover:bg-foreground/5',
          page.isActive && 'bg-foreground/5',
        )}
        key={page.id}
      >
        <Link
          aria-current={page.isActive ? 'page' : undefined}
          aria-label={[
            page.lockedLabel ?? page.label,
            page.badge && page.badge.count > 0 ? page.badge.label : undefined,
          ]
            .filter(Boolean)
            .join(', ')}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm',
            SHELL_CHROME_FOCUS_CLASS,
          )}
          data-testid={`app-sidebar-more-item-${page.id}`}
          href={page.href}
          onClick={() => {
            setIsOpen(false);
            page.onOpen?.();
          }}
        >
          {page.lockedLabel ? (
            <Lock
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          ) : (
            <Icon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
          )}
          <span className="shrink-0">{page.label}</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {page.description}
          </span>
          {page.badge && page.badge.count > 0 ? (
            <Badge
              aria-hidden="true"
              isDot={page.badge.kind === 'dot'}
              isSolid
              shape="pill"
              size="sm"
              value={page.badge.kind === 'dot' ? undefined : page.badge.count}
              variant="info"
            />
          ) : null}
        </Link>
        {onKeepChange ? (
          <Button
            ariaLabel={pinLabel}
            className={cn(
              'mr-1 shrink-0',
              hoverRevealClassName({ focus: 'group' }),
            )}
            icon={<Pin aria-hidden="true" className="size-4" />}
            onClick={() => onKeepChange(page.id, true)}
            size={ButtonSize.ICON}
            tooltip={pinLabel}
            type="button"
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        ) : null}
      </div>
    );
  };

  return (
    <>
      <Popover onOpenChange={setIsOpen} open={isOpen}>
        <PopoverTrigger asChild>
          <Button
            ariaLabel={
              hasUnread
                ? `${translate('more')}, ${unreadLabels.join(', ')}`
                : translate('more')
            }
            className={cn(
              SIDEBAR_ROW_CLASS,
              sidebarRowStateClassName(false, ''),
              'mt-px cursor-pointer',
              isOpen && 'bg-foreground/5',
            )}
            data-testid="app-sidebar-more"
            textTransform="none"
            type="button"
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
          >
            <span className="flex w-full items-center gap-3">
              <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground group-hover:text-foreground/80">
                <Ellipsis aria-hidden="true" className="size-4" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground/90">
                {translate('more')}
              </span>
              {hasUnread ? (
                <Badge
                  aria-hidden="true"
                  isDot
                  shape="pill"
                  size="sm"
                  variant="info"
                />
              ) : null}
              <ChevronRight
                aria-hidden="true"
                className="size-3.5 shrink-0 text-muted-foreground max-md:rotate-90"
              />
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="flex max-h-[var(--radix-popover-content-available-height)] w-80 max-w-[calc(100vw-1rem)] flex-col gap-px overflow-y-auto p-1.5"
          data-testid="app-sidebar-more-menu"
          // The phone drawer has no room beside it.
          side={isDesktop ? 'right' : 'bottom'}
          sideOffset={isDesktop ? 12 : 4}
        >
          {GROUPS.map((group) => {
            const groupPages = hiddenPages.filter(
              (page) => page.group === group,
            );
            return groupPages.length > 0 ? (
              <section
                aria-label={translate(`groups.${group}`)}
                className="flex flex-col gap-px"
                key={group}
              >
                <p className="px-2 pb-1 pt-1.5 text-xs text-muted-foreground">
                  {translate(`groups.${group}`)}
                </p>
                {groupPages.map(renderPage)}
              </section>
            ) : null;
          })}
          {onKeepChange ? (
            <Button
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-foreground/5',
                hiddenPages.length > 0 && 'mt-1.5',
                SHELL_CHROME_FOCUS_CLASS,
              )}
              onClick={() => {
                setIsOpen(false);
                setIsCustomizing(true);
              }}
              textTransform="none"
              type="button"
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              <SlidersHorizontal
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground"
              />
              {translate('customize')}
            </Button>
          ) : null}
        </PopoverContent>
      </Popover>
      {onKeepChange && isCustomizing ? (
        <LazyAppSidebarCustomizeDialog
          isOpen
          onKeepChange={onKeepChange}
          onOpenChange={setIsCustomizing}
          pages={pages}
        />
      ) : null}
    </>
  );
}
