import type { IconComponent } from '@genfeedai/contracts/types/icon';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { CardIconProps } from '@genfeedai/props/ui/ui.props';
import { isValidElement, type ReactNode } from 'react';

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

export default function CardIcon({
  icon,
  className,
  iconClassName,
  label,
}: CardIconProps) {
  if (icon === null || icon === undefined || typeof icon === 'boolean') {
    return null;
  }

  // When the wrapper supplies a text color, let the icon inherit it.
  // Explicit color classes in iconClassName still win because they merge later.
  const hasWrapperTextColor = Boolean(
    className && TEXT_COLOR_UTILITY_PATTERN.test(className),
  );
  const defaultIconClassName = hasWrapperTextColor
    ? 'size-4'
    : 'size-4 text-primary';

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

  return (
    <div className={cn('shrink-0 rounded-md', className)}>
      {iconElement}
      {label ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}
