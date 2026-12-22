'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useHoverAnimatedIcon } from '@ui/primitives/animated-icons/use-hover-animated-icon';
import { Button } from '@ui/primitives/button';
import type { ReactElement, ReactNode } from 'react';
import { SIDEBAR_ROW_CLASS } from '@/components/menus/item/sidebar-row.constant';

interface SidebarActionTriggerProps {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  ariaLabel?: string;
  className?: string;
  isDisabled?: boolean;
  testId?: string;
}

export default function SidebarActionTrigger({
  label,
  icon,
  onClick,
  ariaLabel,
  className,
  isDisabled = false,
  testId,
}: SidebarActionTriggerProps): ReactElement {
  const { hoverProps, icon: hoverIcon } = useHoverAnimatedIcon(icon);

  return (
    <Button
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
      onClick={onClick}
      {...hoverProps}
      ariaLabel={ariaLabel ?? label}
      data-testid={testId}
      isDisabled={isDisabled}
      className={cn(
        // The page rows below it draw a size-5 icon and a gap-3.
        SIDEBAR_ROW_CLASS,
        'gap-3 text-foreground/80 hover:bg-foreground/5 hover:text-foreground',
        isDisabled && 'pointer-events-none opacity-40',
        className,
      )}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground transition-colors duration-200 group-hover:text-foreground/80">
        {hoverIcon}
      </span>
      <span className="min-w-0 flex-1 truncate text-sm font-medium tracking-normal text-foreground/90 transition-colors duration-200">
        {label}
      </span>
    </Button>
  );
}
