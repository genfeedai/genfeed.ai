import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { PlatformStatusListProps } from '@genfeedai/props/ui/display/platform-status.props';
import { Children } from 'react';

/** Lays `PlatformStatus` rows out in a wrapping line with room to breathe. */
export default function PlatformStatusList({
  children,
  ariaLabel,
  className,
}: PlatformStatusListProps) {
  return (
    <ul
      aria-label={ariaLabel}
      className={cn('flex flex-wrap items-center gap-x-6 gap-y-2', className)}
    >
      {Children.map(children, (child) => (
        <li>{child}</li>
      ))}
    </ul>
  );
}
