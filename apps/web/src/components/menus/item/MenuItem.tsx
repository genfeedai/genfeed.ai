'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useHoverAnimatedIcon } from '@ui/primitives/animated-icons/use-hover-animated-icon';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  SidebarActiveHighlight,
  SidebarRowHighlight,
  sidebarRowStateClassName,
} from '@ui/primitives/sidebar-active-highlight';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import {
  hoverConcealClassName,
  hoverRevealClassName,
} from '@ui/styles/hover-reveal';
import { Text } from '@ui/typography/text';
import { SHELL_CHROME_FOCUS_CLASS } from '@ui-constants/shell-chrome.constant';
import Link from 'next/link';
import type { ReactElement } from 'react';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';
import type { MenuItemProps } from '@/props/navigation/menu.props';

export default function MenuItem({
  badgeCount,
  badgeKind = 'count',
  badgeLabel,
  count,
  href,
  label,
  icon,
  outline: OutlineIcon,
  solid: SolidIcon,
  isActive = false,
  lockedLabel,
  onClick,
  variant = 'default',
  isCollapsed = false,
  testId,
  trailingAction,
}: MenuItemProps) {
  const isIconVariant = variant === 'icon';
  const shouldRenderBadge = typeof badgeCount === 'number' && badgeCount > 0;
  const shouldRenderCount = typeof count === 'number' && !shouldRenderBadge;

  // Determine layout: horizontal when expanded on desktop, vertical otherwise
  const isHorizontalLayout = isIconVariant && !isCollapsed;

  const renderedIcon = (() => {
    if (icon) {
      return icon;
    }

    // One glyph for every state: swapping outline for solid on the active row
    // made the icon jump on each route change. Active shows through color and
    // the shared highlight instead.
    const IconComponent = OutlineIcon ?? SolidIcon;

    if (IconComponent) {
      return <IconComponent className="size-4" />;
    }

    return null;
  })();

  // The whole row drives the icon, so pointing anywhere on it animates it.
  const { hoverProps, icon: hoverIcon } = useHoverAnimatedIcon(renderedIcon);

  const iconWrapperClass = cn(
    'relative flex items-center justify-center transition-[color,background-color,border-color] duration-200',
    isIconVariant
      ? isHorizontalLayout
        ? [
            'size-5 shrink-0',
            isActive
              ? 'text-foreground'
              : 'text-muted-foreground group-hover:text-foreground/80',
          ]
        : [
            'size-8 rounded border border-border bg-card text-foreground/80',
            'group-hover:border-foreground/10 group-hover:bg-foreground/5 group-hover:text-foreground',
            isActive && 'border-foreground/10 bg-foreground text-background',
          ]
      : isActive
        ? 'text-foreground'
        : 'text-muted-foreground group-hover:text-foreground/80',
  );

  const iconNode = renderedIcon ? (
    <span className={iconWrapperClass}>{hoverIcon}</span>
  ) : null;

  const baseClasses = isIconVariant
    ? isHorizontalLayout
      ? SIDEBAR_ROW_CLASS
      : cn(
          'group relative flex w-full flex-col items-center gap-2 p-2 text-center transition-colors duration-200',
          SHELL_CHROME_FOCUS_CLASS,
        )
    : 'group flex h-8 items-center gap-2.5 rounded px-2.5 py-1.5 text-left transition-[background-color,color] duration-150';

  const activeClasses = isIconVariant
    ? isHorizontalLayout
      ? // The active fill is the shared highlight, not a class here.
        sidebarRowStateClassName(isActive, '')
      : '' // No outer wrapper styling for vertical card variant - highlighting is on the icon itself
    : isActive
      ? 'bg-foreground/5 text-foreground font-semibold'
      : 'text-foreground/80 hover:bg-foreground/5 hover:text-foreground';

  // The action takes the badge's place while the pointer is on the row.
  const badgeYieldClassName =
    trailingAction && cn(hoverConcealClassName(), 'opacity-100');

  const listItemClass = cn(
    'list-none overflow-visible',
    trailingAction && 'group relative',
    isIconVariant ? 'mb-0' : 'mb-1',
  );

  const accessibleLabel = isIconVariant
    ? [lockedLabel ?? label, shouldRenderBadge ? badgeLabel : undefined]
        .filter(Boolean)
        .join(', ')
    : undefined;
  const contentClasses = cn(baseClasses, activeClasses);

  const labelContent = isIconVariant ? (
    isHorizontalLayout ? (
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span
          className={cn(
            'min-w-0 truncate text-sm font-medium capitalize tracking-normal text-foreground/90 transition-colors duration-200',
            isActive && 'text-foreground',
          )}
        >
          {label}
        </span>
        {shouldRenderBadge && badgeKind === 'dot' ? (
          <span
            aria-hidden="true"
            className={cn(
              'ml-auto size-1.5 shrink-0 rounded-full bg-info',
              badgeYieldClassName,
            )}
          />
        ) : shouldRenderBadge ? (
          <Badge
            className={cn(
              'ml-auto min-w-5 justify-center',
              badgeYieldClassName,
            )}
            variant="destructive"
          >
            {badgeCount}
          </Badge>
        ) : null}
        {shouldRenderCount ? (
          <span className="ml-auto shrink-0 text-2xs font-medium tabular-nums text-muted-foreground">
            {count}
          </span>
        ) : null}
      </div>
    ) : isCollapsed ? null : ( // Collapsed: no label
      // Vertical card layout: uppercase small label
      <Text
        variant="eyebrow"
        color={isActive ? 'default' : undefined}
        className="transition-colors duration-200"
      >
        {label}
      </Text>
    )
  ) : (
    label
  );

  const contentBody = (
    <div
      className={cn(
        'flex items-center',
        isIconVariant
          ? isHorizontalLayout
            ? 'relative w-full flex-row gap-3' // Horizontal layout; above the highlight
            : 'flex-col gap-2 text-center' // Vertical card layout
          : 'gap-3',
      )}
    >
      {iconNode}
      {labelContent}
      {shouldRenderBadge &&
      isIconVariant &&
      !isHorizontalLayout &&
      badgeKind === 'dot' ? (
        <span
          aria-hidden="true"
          className="absolute right-1 top-1 size-1.5 rounded-full bg-info"
        />
      ) : shouldRenderBadge && isIconVariant && !isHorizontalLayout ? (
        <Badge
          className="absolute right-1 top-1 min-w-5 justify-center"
          variant="destructive"
        >
          {badgeCount}
        </Badge>
      ) : null}
    </div>
  );

  const content: ReactElement = href ? (
    <Link
      data-testid={testId}
      href={href}
      onClick={onClick}
      onBlur={hoverProps.onBlur}
      onFocus={(event) => {
        hoverProps.onFocus(event);
      }}
      onMouseEnter={(event) => {
        hoverProps.onMouseEnter(event);
      }}
      onMouseLeave={hoverProps.onMouseLeave}
      className={contentClasses}
      aria-current={isActive ? 'page' : undefined}
      aria-label={accessibleLabel}
    >
      {isHorizontalLayout ? <SidebarRowHighlight isActive={isActive} /> : null}
      {contentBody}
    </Link>
  ) : (
    <Button
      data-testid={testId}
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      onClick={onClick}
      {...hoverProps}
      className={cn(contentClasses, 'cursor-pointer')}
      ariaLabel={accessibleLabel}
      aria-current={isActive ? 'page' : undefined}
    >
      {isHorizontalLayout && isActive ? <SidebarActiveHighlight /> : null}
      {contentBody}
    </Button>
  );

  // Wrap with Tooltip when collapsed to render tooltip outside scroll container
  const wrappedContent =
    isCollapsed && isIconVariant ? (
      <SimpleTooltip label={label} position="right">
        {content}
      </SimpleTooltip>
    ) : (
      content
    );

  return (
    <li className={listItemClass}>
      {wrappedContent}
      {trailingAction ? (
        <Button
          ariaLabel={trailingAction.label}
          className={cn(
            'absolute right-1 top-1/2 z-10 size-6 -translate-y-1/2',
            hoverRevealClassName({ focus: 'group' }),
            // Touch has no hover: More's Customize sidebar does the same there.
            '[@media(hover:none)]:hidden',
          )}
          icon={<trailingAction.icon aria-hidden="true" className="size-3.5" />}
          onClick={trailingAction.onClick}
          size={ButtonSize.ICON}
          tooltip={trailingAction.label}
          type="button"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      ) : null}
    </li>
  );
}
