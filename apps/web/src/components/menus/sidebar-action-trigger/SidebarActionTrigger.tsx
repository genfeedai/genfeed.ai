'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useHoverAnimatedIcon } from '@ui/primitives/animated-icons/use-hover-animated-icon';
import { Button, type ButtonProps } from '@ui/primitives/button';
import type { ReactElement, ReactNode } from 'react';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';

interface SidebarActionTriggerProps
  extends Omit<ButtonProps, 'children' | 'variant'> {
  icon: ReactNode;
  label: string;
  /** What ends the row, such as a chevron. */
  trailing?: ReactNode;
}

/** A sidebar row that does something here, or opens a menu, not a page. */
export default function SidebarActionTrigger({
  label,
  icon,
  ariaLabel,
  className,
  isDisabled = false,
  trailing,
  ...props
}: SidebarActionTriggerProps): ReactElement {
  const { hoverProps, icon: hoverIcon } = useHoverAnimatedIcon(icon);

  return (
    <Button
      textTransform="none"
      type="button"
      withWrapper={false}
      {...hoverProps}
      {...props}
      variant={ButtonVariant.UNSTYLED}
      ariaLabel={ariaLabel ?? label}
      isDisabled={isDisabled}
      className={cn(
        SIDEBAR_ROW_CLASS,
        'text-foreground/80 hover:bg-foreground/5 hover:text-foreground data-[state=open]:bg-foreground/5',
        isDisabled && 'pointer-events-none opacity-40',
        className,
      )}
    >
      {/* Laid out as the page rows are, so icons and names line up. */}
      <span className="flex w-full items-center gap-3">
        <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground transition-colors duration-200 group-hover:text-foreground/80">
          {hoverIcon}
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium tracking-normal text-foreground/90 transition-colors duration-200">
          {label}
        </span>
        {trailing}
      </span>
    </Button>
  );
}
