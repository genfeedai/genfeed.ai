'use client';

import { cn } from '@genfeedai/helpers';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import type { ComponentProps } from 'react';
import { type ChevronProps, DayPicker } from 'react-day-picker';

export type CalendarProps = ComponentProps<typeof DayPicker>;

const NAV_BUTTON_CLASS_NAME = cn(
  'size-7 cursor-pointer rounded-md bg-transparent p-0 text-muted-foreground hover:text-foreground',
  'inline-flex items-center justify-center',
  'border border-border hover:border-border-strong',
  'hover:bg-accent transition-colors',
  'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
  'disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-40',
);

function CalendarChevron({ className, orientation, size }: ChevronProps) {
  const iconClass = cn('size-4', className);
  const iconSize = typeof size === 'number' ? size : 16;
  if (orientation === 'left') {
    return <ChevronLeft className={iconClass} size={iconSize} />;
  }
  if (orientation === 'down') {
    return <ChevronDown className={iconClass} size={iconSize} />;
  }
  if (orientation === 'up') {
    // Match stroke weight with Down rather than a different icon.
    return (
      <ChevronDown className={cn(iconClass, 'rotate-180')} size={iconSize} />
    );
  }
  return <ChevronRight className={iconClass} size={iconSize} />;
}

/**
 * Shared calendar chrome for Datepicker / DateRangePicker.
 *
 * react-day-picker v9+ dropdown captions render a real <select> over a visual
 * caption_label + chevron. The library CSS hides the select (`opacity: 0;
 * position: absolute`). We do not import that CSS, so these classNames must
 * recreate the overlay — otherwise month/year text doubles and the down
 * chevron falls through as a right arrow.
 */
/**
 * A range reads as one band: the first and last day are filled and rounded
 * like pills, the days between sit on an accent band that closes with a round
 * edge at the end of each week. The band uses `bg-accent`, not `bg-muted`,
 * because the popover the calendar opens in is itself `bg-muted`.
 */
const RANGE_CLASS_NAMES = {
  day: 'relative size-9 p-0 text-center text-sm focus-within:relative focus-within:z-20',
  range_end:
    'rounded-r-full bg-accent [&>button]:rounded-full [&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary/90 [&>button]:hover:text-primary-foreground',
  range_middle:
    'rounded-none bg-accent text-foreground first:rounded-l-full last:rounded-r-full [&>button]:rounded-none [&>button]:hover:bg-foreground/20',
  range_start:
    'rounded-l-full bg-accent [&>button]:rounded-full [&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary/90 [&>button]:hover:text-primary-foreground',
  // The filled look lives on the first and last day only; a range's middle
  // days would otherwise paint the whole cell with `bg-primary`.
  selected: '',
} as const;

function Calendar({
  className,
  classNames,
  components,
  showOutsideDays = true,
  ...props
}: CalendarProps) {
  const isMultiMonth = (props.numberOfMonths ?? 1) > 1;

  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      className={cn('p-3 text-foreground', className)}
      classNames={{
        button_next: NAV_BUTTON_CLASS_NAME,
        button_previous: NAV_BUTTON_CLASS_NAME,
        // Visual label for both captionLayout="label" and the dropdown facade.
        caption_label: cn(
          'relative z-[1] inline-flex items-center gap-1',
          'whitespace-nowrap text-sm font-medium text-foreground',
        ),
        chevron: 'size-4 shrink-0 text-muted-foreground',
        day: cn(
          'relative rounded-md p-0 text-center text-sm focus-within:relative focus-within:z-20',
          'size-9',
          '[&:has([aria-selected])]:bg-muted',
        ),
        day_button: cn(
          'size-9 cursor-pointer rounded-md p-0 font-normal',
          'inline-flex items-center justify-center',
          'hover:bg-accent hover:text-accent-foreground',
          'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
          'disabled:pointer-events-none disabled:cursor-not-allowed',
          'transition-colors',
        ),
        disabled:
          'text-muted-foreground opacity-50 [&>button]:pointer-events-none [&>button]:cursor-not-allowed',
        // Invisible interactive select stretched over the caption_label.
        dropdown: cn(
          'absolute inset-0 z-[2] m-0 w-full cursor-pointer appearance-none',
          'border-0 bg-transparent p-0 opacity-0',
        ),
        dropdown_root: cn(
          'relative inline-flex items-center rounded-md px-1.5 py-0.5 transition-colors',
          'hover:bg-accent',
          'focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background',
        ),
        dropdowns: 'relative inline-flex items-center gap-1.5',
        hidden: 'invisible',
        month: 'flex flex-col gap-4',
        // Leave room for absolute prev/next on the right.
        month_caption: cn(
          'relative flex h-10 w-full items-center justify-center pt-1',
          isMultiMonth ? 'px-16' : 'pr-16',
        ),
        month_grid: 'w-full border-collapse',
        months: 'relative flex flex-col gap-4 sm:flex-row',
        // Higher than `dropdown`'s z-[2]: react-day-picker renders the
        // month/year caption after nav in the DOM. `months` is a flex
        // container, so its flex-item children (nav and each `month`)
        // paint in DOM order when z-index is auto on both -- without an
        // explicit z-index here, a later `month` div can visually and
        // hit-test above nav, swallowing clicks meant for these buttons.
        nav: 'absolute right-0 top-0 z-[3] flex h-10 items-center gap-1',
        outside:
          'text-muted-foreground/60 aria-selected:bg-muted aria-selected:text-muted-foreground',
        range_end: '',
        range_middle:
          'rounded-none aria-selected:bg-muted aria-selected:text-foreground',
        range_start: '',
        selected:
          'bg-primary text-primary-foreground [&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary/90 [&>button]:hover:text-primary-foreground',
        today:
          'font-semibold [&:not([aria-selected=true])]:bg-accent [&:not([aria-selected=true])]:text-accent-foreground',
        week: '',
        weekday:
          'w-9 p-2 text-center text-xs font-normal text-muted-foreground',
        weekdays: '',
        ...(props.mode === 'range' ? RANGE_CLASS_NAMES : {}),
        ...classNames,
      }}
      components={{
        Chevron: CalendarChevron,
        ...components,
      }}
      {...props}
    />
  );
}
Calendar.displayName = 'Calendar';

export { Calendar };
