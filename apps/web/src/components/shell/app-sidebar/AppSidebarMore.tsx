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
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import {
  ChevronRight,
  Ellipsis,
  Lock,
  Pin,
  SlidersHorizontal,
} from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import SidebarActionTrigger from '@/components/menus/sidebar-action-trigger/SidebarActionTrigger';
import { useKeepRoutesPrefetched } from '@/hooks/navigation/use-keep-routes-prefetched/use-keep-routes-prefetched';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';
import type {
  AppSidebarMorePage,
  AppSidebarMoreProps,
} from '@/props/ui/app-sidebar.props';

/**
 * The pages that are not in the sidebar, beside the menu. A name opens its
 * page and the pin next to it moves the page into the sidebar.
 */
export default function AppSidebarMore({
  onCustomize,
  onKeepChange,
  pages,
}: AppSidebarMoreProps) {
  const translate = useTranslations('common.appSidebar');
  const isDesktop = useIsDesktopNavigation();
  const [isOpen, setIsOpen] = useState(false);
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
  // The open page has no row of its own, so More marks where the person is.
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
    <Popover onOpenChange={setIsOpen} open={isOpen}>
      <PopoverTrigger asChild>
        <SidebarActionTrigger
          ariaLabel={
            hasUnread
              ? `${translate('more')}, ${unreadLabels.join(', ')}`
              : translate('more')
          }
          aria-current={hasActivePage ? 'true' : undefined}
          className={cn(
            'mt-px',
            hasActivePage && 'bg-foreground/5 text-foreground',
          )}
          data-testid="app-sidebar-more"
          icon={<Ellipsis aria-hidden="true" className="size-4" />}
          label={translate('more')}
          trailing={
            <>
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
            </>
          }
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="flex max-h-[var(--radix-popover-content-available-height)] w-56 max-w-[calc(100vw-1rem)] flex-col gap-px overflow-y-auto p-1.5"
        data-testid="app-sidebar-more-menu"
        // The phone drawer has no room beside it.
        side={isDesktop ? 'right' : 'bottom'}
        sideOffset={isDesktop ? 12 : 4}
      >
        {hiddenPages.map(renderPage)}
        {onCustomize ? (
          <>
            {hiddenPages.length > 0 ? <Separator className="my-1" /> : null}
            {/* Laid out as the pages above it, so icons and names line up. */}
            <div className="rounded-md hover:bg-foreground/5">
              <Button
                className={cn(
                  'flex w-full items-center gap-2 px-2 py-1.5 text-sm',
                  SHELL_CHROME_FOCUS_CLASS,
                )}
                onClick={() => {
                  setIsOpen(false);
                  onCustomize();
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
            </div>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
