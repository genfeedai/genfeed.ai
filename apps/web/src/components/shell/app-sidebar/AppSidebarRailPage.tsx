'use client';

import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Badge } from '@ui/primitives/badge';
import {
  SidebarRowHighlight,
  sidebarRowStateClassName,
} from '@ui/primitives/sidebar-active-highlight';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import { Lock } from 'lucide-react';
import Link from 'next/link';
import type { AppSidebarPage } from '@/props/ui/app-sidebar.props';

/** One page on the rail: its icon, with its name as the tooltip. */
export default function AppSidebarRailPage({
  badge,
  href,
  icon: Icon,
  id,
  isActive = false,
  label,
  lockedLabel,
  onOpen,
}: AppSidebarPage) {
  const shownBadge = badge && badge.count > 0 ? badge : undefined;
  const PageIcon = lockedLabel ? Lock : Icon;

  return (
    <li className="list-none">
      <SimpleTooltip label={lockedLabel ?? label} position="right">
        <Link
          aria-current={isActive ? 'page' : undefined}
          aria-label={[lockedLabel ?? label, shownBadge?.label]
            .filter(Boolean)
            .join(', ')}
          className={cn(
            'relative flex size-8 items-center justify-center rounded-lg',
            SHELL_CHROME_FOCUS_CLASS,
            sidebarRowStateClassName(isActive, 'text-muted-foreground'),
          )}
          data-testid={`app-sidebar-page-${id}`}
          href={href}
          onClick={onOpen}
        >
          <SidebarRowHighlight isActive={isActive} />
          <PageIcon aria-hidden="true" className="relative size-4" />
          {shownBadge ? (
            <Badge
              aria-hidden="true"
              className={
                shownBadge.kind === 'dot'
                  ? 'absolute right-0.5 top-0.5'
                  : 'absolute -right-1 -top-1'
              }
              isDot={shownBadge.kind === 'dot'}
              isSolid={shownBadge.kind !== 'dot'}
              shape="pill"
              size="sm"
              value={
                shownBadge.kind === 'dot'
                  ? undefined
                  : shownBadge.count > 99
                    ? '99+'
                    : shownBadge.count
              }
              variant={shownBadge.kind === 'dot' ? 'info' : 'destructive'}
            />
          ) : null}
        </Link>
      </SimpleTooltip>
    </li>
  );
}
