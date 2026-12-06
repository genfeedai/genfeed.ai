'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { Calendar as CalendarIcon } from 'lucide-react';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { Button, type ButtonProps } from './button';
import {
  fieldControlClassName,
  fieldControlPopoverClassName,
  fieldControlTriggerClassName,
} from './field-control';
import { PopoverContent } from './popover';

export interface DatePickerTriggerProps
  extends Omit<
    ButtonProps,
    'children' | 'icon' | 'label' | 'textTransform' | 'variant' | 'withWrapper'
  > {
  /** Displayed text inside the trigger button. */
  displayValue: ReactNode;
  /** Render the text in placeholder tone when no value is chosen. */
  isPlaceholder?: boolean;
}

/**
 * Shared calendar trigger button for Datepicker and DateRangePicker.
 *
 * Uses `withWrapper={false}` so Radix `PopoverTrigger asChild` attaches
 * `aria-expanded`, `aria-haspopup`, `aria-controls`, `ref`, and click handling
 * directly onto the `<button>` element instead of an intermediate wrapper div.
 */
export function DatePickerTrigger({
  className,
  displayValue,
  isPlaceholder = false,
  ...props
}: DatePickerTriggerProps) {
  return (
    <Button
      {...props}
      className={cn(
        fieldControlClassName,
        fieldControlTriggerClassName,
        'justify-start text-left font-normal',
        isPlaceholder && 'text-muted-foreground',
        className,
      )}
      textTransform="none"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      <CalendarIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground"
      />
      <span className="truncate">{displayValue}</span>
    </Button>
  );
}

/**
 * Shared floating calendar surface for Datepicker and DateRangePicker.
 * Keeps calendar popovers above portalled dialogs/drawers (`z-[10002]`) and
 * clamped within narrow viewports.
 */
export function DatePickerPopoverContent({
  align = 'start',
  className,
  ...props
}: ComponentPropsWithRef<typeof PopoverContent>) {
  return (
    <PopoverContent
      align={align}
      className={cn(
        'w-auto max-w-[calc(100vw-1rem)] p-0',
        fieldControlPopoverClassName,
        className,
      )}
      {...props}
    />
  );
}
