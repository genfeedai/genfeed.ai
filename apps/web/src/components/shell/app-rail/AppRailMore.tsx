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
import { SidebarRowHighlight } from '@ui/primitives/sidebar-active-highlight';
import { ArrowRight, Ellipsis, Pin } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { AppRailMoreProps } from '@/props/ui/app-rail.props';

/**
 * The overflow entry, ChatGPT-style: apps that do not fit the rail's height,
 * apps the member installed but did not put on the rail, and core apps the
 * member took off it, one click from opening or pinning. Its header links to
 * the Apps page. It takes the active fill while the open app waits inside it
 * or the Apps page is open, and a dot while one of them has an unread count.
 */
export function AppRailMore({
  activeAppId = null,
  appsHref,
  badges,
  isAppsActive = false,
  isPinned,
  items,
  onOpen,
  onTogglePin,
}: AppRailMoreProps) {
  const t = useTranslations('common.appRail');
  const [isOpen, setIsOpen] = useState(false);
  const isActive =
    isAppsActive || items.some((item) => item.app.id === activeAppId);
  const unreadLabels = items.flatMap((item) => {
    const badge = badges?.[item.app.id];
    return badge && badge.count > 0 ? [`${item.label}: ${badge.label}`] : [];
  });
  const hasUnread = unreadLabels.length > 0;

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger asChild>
        <Button
          ariaLabel={
            hasUnread ? `${t('more')}, ${unreadLabels.join(', ')}` : t('more')
          }
          className="relative"
          data-active={isActive ? 'true' : undefined}
          data-testid="app-rail-more"
          size={ButtonSize.ICON}
          type="button"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <SidebarRowHighlight isActive={isActive} />
          <Ellipsis aria-hidden="true" className="relative size-4" />
          {hasUnread ? (
            <Badge
              aria-hidden="true"
              className="absolute right-0.5 top-0.5"
              data-testid="app-rail-more-unread"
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
        className="flex max-h-[var(--radix-popover-content-available-height)] w-56 flex-col gap-1 overflow-y-auto p-1.5"
        data-testid="app-rail-more-menu"
        side="right"
        sideOffset={10}
      >
        {appsHref ? (
          <div className="flex items-center justify-between gap-2 border-b border-border px-2 pb-1.5 pt-0.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t('apps')}
            </span>
            <Link
              aria-current={isAppsActive ? 'page' : undefined}
              className="flex items-center gap-1 rounded-sm text-xs font-medium text-foreground hover:underline"
              data-testid="app-rail-more-apps"
              href={appsHref}
              onClick={() => setIsOpen(false)}
            >
              {t('allApps')}
              <ArrowRight aria-hidden="true" className="size-3.5" />
            </Link>
          </div>
        ) : null}
        {items.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-muted-foreground">
            {t('noMoreApps')}
          </p>
        ) : (
          items.map((item) => {
            const Icon = item.app.icon;
            const badge = badges?.[item.app.id];
            const hasBadge = badge !== undefined && badge.count > 0;
            return (
              <div
                className={cn(
                  'flex items-center gap-1 rounded-md hover:bg-foreground/5',
                  item.app.id === activeAppId && 'bg-foreground/5',
                )}
                key={item.app.id}
              >
                <Link
                  aria-current={
                    item.app.id === activeAppId ? 'page' : undefined
                  }
                  aria-label={
                    hasBadge ? `${item.label}, ${badge.label}` : undefined
                  }
                  className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-sm"
                  data-testid={`app-rail-more-item-${item.app.id}`}
                  href={item.href}
                  onClick={() => {
                    onOpen(item);
                    setIsOpen(false);
                  }}
                >
                  <Icon aria-hidden="true" className="size-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                  {hasBadge ? (
                    <Badge
                      aria-hidden="true"
                      className="ml-auto"
                      data-testid={`app-rail-more-badge-${item.app.id}`}
                      isSolid
                      shape="pill"
                      size="sm"
                      value={badge.count > 99 ? '99+' : badge.count}
                      variant="info"
                    />
                  ) : null}
                </Link>
                {onTogglePin && !isPinned?.(item.app.id) ? (
                  <Button
                    ariaLabel={t('pin', { app: item.label })}
                    className="mr-1"
                    data-testid={`app-rail-more-pin-${item.app.id}`}
                    onClick={() => onTogglePin(item.app.id)}
                    size={ButtonSize.MICRO}
                    type="button"
                    variant={ButtonVariant.GHOST}
                    withWrapper={false}
                  >
                    <Pin aria-hidden="true" className="size-3.5" />
                  </Button>
                ) : null}
              </div>
            );
          })
        )}
      </PopoverContent>
    </Popover>
  );
}
