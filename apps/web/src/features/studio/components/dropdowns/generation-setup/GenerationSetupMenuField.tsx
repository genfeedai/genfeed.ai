'use client';

import {
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from '@ui/primitives/dropdown-menu';
import type { ReactNode } from 'react';

/**
 * One row of a setup menu: its label and current value, opening a nested
 * submenu to the side. Radix opens it on hover and closes it when another
 * row takes over, so only one submenu is ever open; click and the right
 * arrow key work too. The submenu is bottom-aligned with its row so it grows
 * upward: the setup menu opens above the prompt bar, and a list hanging down
 * from a low row would run past it.
 */
export default function GenerationSetupMenuField({
  children,
  icon,
  label,
  value,
}: {
  children: ReactNode;
  icon?: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="min-h-9 gap-2 text-xs">
        {icon}
        <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
          <span className="truncate">{label}</span>
          <span className="truncate text-muted-foreground">{value}</span>
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        align="end"
        alignOffset={4}
        className="p-0"
        collisionPadding={16}
        sideOffset={6}
      >
        {children}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
