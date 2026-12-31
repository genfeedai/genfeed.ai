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
import { Separator } from '@ui/primitives/separator';
import { SidebarActiveHighlight } from '@ui/primitives/sidebar-active-highlight';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { Ellipsis, Lock, Pin, SlidersHorizontal } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import AppSidebarCustomize from '@/components/shell/app-sidebar/AppSidebarCustomize';
import { useKeepRoutesPrefetched } from '@/hooks/navigation/use-keep-routes-prefetched/use-keep-routes-prefetched';
import type {
  AppSidebarMorePage,
  AppSidebarMoreProps,
} from '@/props/ui/app-sidebar.props';

/**
 * The pages that are not on the rail, in a popover beside it. A name opens its
 * page and the pin next to it moves the page onto the rail. Customize takes the
 * place of the list until Done.
 */
export default function AppSidebarMore({
  onKeepChange,
  onOrderChange,
  pages,
}: AppSidebarMoreProps) {
  const translate = useTranslations('common.appSidebar');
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
  // The open page is not on the rail, so More marks where the person is.
  const hasActivePage = hiddenPages.some((page) => page.isActive);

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
          <span className="min-w-0 flex-1 truncate">{page.label}</span>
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
    <Popover
      onOpenChange={(isNowOpen) => {
        setIsOpen(isNowOpen);
        if (isNowOpen) setIsCustomizing(false);
      }}
      open={isOpen}
    >
      <PopoverTrigger asChild>
        <Button
          aria-current={hasActivePage ? 'true' : undefined}
          ariaLabel={
            hasUnread
              ? `${translate('more')}, ${unreadLabels.join(', ')}`
              : translate('more')
          }
          className="relative shrink-0 rounded-lg text-muted-foreground aria-[current]:text-foreground"
          data-testid="app-sidebar-more"
          size={ButtonSize.ICON}
          type="button"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {hasActivePage ? <SidebarActiveHighlight /> : null}
          <Ellipsis aria-hidden="true" className="relative size-4" />
          {hasUnread ? (
            <Badge
              aria-hidden="true"
              className="absolute right-0.5 top-0.5"
              isDot
              shape="pill"
              size="sm"
              variant="info"
            />
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        collisionPadding={8}
        className="flex max-h-[var(--radix-popover-content-available-height)] w-56 max-w-[calc(100vw-1rem)] flex-col gap-px overflow-y-auto p-1.5"
        data-testid="app-sidebar-more-menu"
        side="right"
        sideOffset={12}
      >
        {isCustomizing && onKeepChange && onOrderChange ? (
          <AppSidebarCustomize
            onDone={() => setIsCustomizing(false)}
            onKeepChange={onKeepChange}
            onOrderChange={onOrderChange}
            pages={pages}
          />
        ) : (
          hiddenPages.map(renderPage)
        )}
        {onOrderChange && !isCustomizing ? (
          <>
            {hiddenPages.length > 0 ? <Separator className="my-1" /> : null}
            {/* Laid out as the pages above it, so icons and names line up. */}
            <div className="rounded-md hover:bg-foreground/5">
              <Button
                className={cn(
                  'flex w-full items-center gap-2 px-2 py-1.5 text-sm',
                  SHELL_CHROME_FOCUS_CLASS,
                )}
                onClick={() => setIsCustomizing(true)}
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
            </div>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
