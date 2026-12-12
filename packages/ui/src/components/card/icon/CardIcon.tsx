import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { CardIconProps } from '@genfeedai/props/ui/ui.props';
import { isValidElement, type ReactNode } from 'react';
import { CARD_ICON_RADIUS, cardIconVariants } from './card-icon.variants';

const TEXT_COLOR_UTILITY_PATTERN =
  /(?:^|[\s:])!?text-(?!(?:left|right|center|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|2xs|xs|sm|md|base|lg|xl|\d+xl)\b)/;

function isIconComponent(icon: CardIconProps['icon']): icon is IconComponent {
  if (typeof icon === 'function') {
    return true;
  }
  return (
    typeof icon === 'object' &&
    icon !== null &&
    '$$typeof' in icon &&
    !isValidElement(icon)
  );
}

const LARGE_TILE_SIZES = new Set(['lg', 'xl', '2xl']);

/**
 * Without `tone`, `size`, `shape` or `isBordered` this is a bare icon wrapper.
 * With any of them it is an icon tile: the tile owns colour, size, radius and
 * border, and `className` carries layout only.
 */
export default function CardIcon({
  icon,
  as: Element = 'div',
  className,
  iconClassName,
  isBordered,
  label,
  shape,
  size,
  tone,
  ...props
}: CardIconProps) {
  if (icon === null || icon === undefined || typeof icon === 'boolean') {
    return null;
  }

  const isTile = Boolean(tone || size || shape || isBordered);

  // When the wrapper supplies a text color, let the icon inherit it.
  // Explicit color classes in iconClassName still win because they merge later.
  const hasWrapperTextColor =
    isTile || Boolean(className && TEXT_COLOR_UTILITY_PATTERN.test(className));
  const iconSize = isTile && LARGE_TILE_SIZES.has(size ?? 'lg') ? 5 : 4;
  const defaultIconClassName = cn(
    iconSize === 5 ? 'size-5' : 'size-4',
    !hasWrapperTextColor && 'text-primary',
  );

  // Handle both ReactNode (already rendered) and ComponentType (function / forwardRef)
  let iconElement: ReactNode;
  if (isIconComponent(icon)) {
    const Icon = icon;
    iconElement = (
      <Icon
        aria-hidden="true"
        className={cn(defaultIconClassName, iconClassName)}
      />
    );
  } else {
    iconElement = icon;
  }

  const wrapperClassName = isTile
    ? cn(
        cardIconVariants({ isBordered, size, tone }),
        shape === 'full' ? 'rounded-full' : CARD_ICON_RADIUS[size ?? 'lg'],
        className,
      )
    : cn('shrink-0 rounded-md', className);

  return (
    <Element className={wrapperClassName} {...props}>
      {iconElement}
      {label ? <span className="sr-only">{label}</span> : null}
    </Element>
  );
}
