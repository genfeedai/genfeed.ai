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
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { Ellipsis, Lock, Pin } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
import { useKeepRoutesPrefetched } from '@/hooks/navigation/use-keep-routes-prefetched/use-keep-routes-prefetched';
import type {
  AppSidebarMoreLink,
  AppSidebarMorePage,
  AppSidebarMoreProps,
} from '@/props/ui/app-sidebar.props';

/**
 * Every page in one menu. A name opens its page; the pin beside it
 * decides whether the page stays in the sidebar.
 */
export default function AppSidebarMore({
  extraPages = [],
  onKeepChange,
  pages,
}: AppSidebarMoreProps) {
  const translate = useTranslations('common.appSidebar');
  const [isOpen, setIsOpen] = useState(false);
  // The menu's links are not on screen until it opens, so `<Link>` would not
  // have asked for them by the first click.
  useKeepRoutesPrefetched(
    pages.map((page) => page.href),
    { startDelayMs: 1_500 },
  );
  // A page that is kept shows its own count; a hidden one would lose it.
  const unreadLabels = pages.flatMap(({ badge, isActive, isKept, label }) =>
    !isKept && !isActive && badge && badge.count > 0
      ? [`${label}: ${badge.label}`]
      : [],
  );
  const hasUnread = unreadLabels.length > 0;

  const pinLabel = (page: AppSidebarMorePage) =>
    translate(page.isKept ? 'unpinPage' : 'pinPage', { page: page.label });

  const renderLink = (page: AppSidebarMoreLink) => {
    const Icon = page.icon;
    return (
      <Link
        aria-current={page.isActive ? 'page' : undefined}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 text-sm',
          SHELL_CHROME_FOCUS_CLASS,
        )}
        data-testid={`app-sidebar-more-item-${page.id}`}
        href={page.href}
        onClick={(event) => {
          setIsOpen(false);
          page.onOpen?.(event);
        }}
      >
        {page.lockedLabel ? (
          <Lock
            aria-label={page.lockedLabel}
            className="size-4 shrink-0 text-muted-foreground"
          />
        ) : (
          <Icon
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground"
          />
        )}
        <span className="truncate">{page.label}</span>
        {page.badge && page.badge.count > 0 ? (
          <Badge
            aria-label={page.badge.label}
            className="ml-auto"
            isDot={page.badge.kind === 'dot'}
            isSolid
            shape="pill"
            size="sm"
            value={page.badge.kind === 'dot' ? undefined : page.badge.count}
            variant="info"
          />
        ) : null}
      </Link>
    );
  };

  return (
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
            <span className="min-w-0 truncate text-sm font-medium text-foreground/90">
              {translate('more')}
            </span>
            {hasUnread ? (
              <Badge
                aria-hidden="true"
                className="ml-auto"
                isDot
                shape="pill"
                size="sm"
                variant="info"
              />
            ) : null}
          </span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-64 flex-col gap-px overflow-y-auto p-1.5"
        data-testid="app-sidebar-more-menu"
        side="bottom"
        sideOffset={4}
      >
        {pages.map((page) => (
          <div
            className={cn(
              'flex items-center gap-1 rounded-md hover:bg-foreground/5',
              page.isActive && 'bg-foreground/5',
            )}
            key={page.id}
          >
            {renderLink(page)}
            <Button
              ariaLabel={pinLabel(page)}
              className="mr-1 shrink-0"
              icon={
                <Pin
                  aria-hidden="true"
                  className={cn('size-4', page.isKept && 'fill-current')}
                />
              }
              onClick={() => onKeepChange(page.id, !page.isKept)}
              size={ButtonSize.ICON}
              tooltip={pinLabel(page)}
              type="button"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </div>
        ))}
        {extraPages.map((page) => (
          <div
            className="flex items-center rounded-md hover:bg-foreground/5"
            key={page.id}
          >
            {renderLink(page)}
          </div>
        ))}
      </PopoverContent>
    </Popover>
  );
}
