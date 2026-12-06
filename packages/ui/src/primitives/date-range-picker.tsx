'use client';

import { ButtonSize, ButtonVariant, Timeframe } from '@genfeedai/contracts';
import type { DateRange as AnalyticsDateRange } from '@genfeedai/contracts/interfaces/utils/date.interface';
import { cn } from '@genfeedai/helpers';
import {
  formatUtcChipDate,
  getMonthToDateUtc,
  getPreviousMonthUtc,
  getTrailingUtcDays,
} from '@genfeedai/helpers/utils/date-range.util';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type {
  DateRange as CalendarDateRange,
  Modifiers,
} from 'react-day-picker';
import { Button } from './button';
import { Calendar } from './calendar';
import {
  DatePickerPopoverContent,
  DatePickerTrigger,
} from './date-picker.shared';
import {
  countUtcDaysInclusive,
  formatDateRangeLabel,
  parseValidDate,
  toCalendarDay,
  toUtcDay,
} from './date-picker.utils';
import { Popover, PopoverTrigger } from './popover';

const TRAILING_PRESETS = [Timeframe.D7, Timeframe.D30, Timeframe.D90] as const;

type TrailingPreset = (typeof TRAILING_PRESETS)[number];
type DateRangePreset = TrailingPreset | 'monthToDate' | 'lastMonth';

/** A range whose two days are both known. */
interface UtcRange {
  endDate: Date;
  startDate: Date;
}

export interface DateRangePickerProps {
  onChange?: (range: AnalyticsDateRange) => void;
  defaultPreset?: TrailingPreset;
  className?: string;
  /** Let the last day be today, for a report that shows today's partial day. */
  includeToday?: boolean;
  isDisabled?: boolean;
  value?: AnalyticsDateRange;
}

const PRESET_ORDER = [
  Timeframe.D7,
  Timeframe.D30,
  Timeframe.D90,
  'monthToDate',
  'lastMonth',
] as const;

const PRESET_DAYS = {
  [Timeframe.D7]: 7,
  [Timeframe.D30]: 30,
  [Timeframe.D90]: 90,
} as const;

function getRangeForPreset(
  preset: DateRangePreset,
  now: Date,
  includeToday: boolean,
): UtcRange | null {
  if (preset === 'monthToDate') {
    return getMonthToDateUtc(now, { includeToday });
  }
  if (preset === 'lastMonth') {
    return getPreviousMonthUtc(now);
  }
  return getTrailingUtcDays(PRESET_DAYS[preset], now, { includeToday });
}

function getPresetForRange(
  range: UtcRange,
  now: Date,
  includeToday: boolean,
): DateRangePreset | 'custom' {
  for (const preset of PRESET_ORDER) {
    const candidate = getRangeForPreset(preset, now, includeToday);
    if (
      candidate &&
      candidate.startDate.getTime() === range.startDate.getTime() &&
      candidate.endDate.getTime() === range.endDate.getTime()
    ) {
      return preset;
    }
  }
  return 'custom';
}

function resolveOpeningMonth(
  range: CalendarDateRange | undefined,
  lastDay: Date,
): Date {
  const latestStartMonth = new Date(
    lastDay.getFullYear(),
    lastDay.getMonth() - 1,
    1,
  );
  if (!range?.from) {
    return latestStartMonth;
  }

  const endDay = toCalendarDay(range.to ?? range.from);
  const endMonth = new Date(endDay.getFullYear(), endDay.getMonth(), 1);
  if (endMonth >= latestStartMonth) {
    return latestStartMonth;
  }

  const startDay = toCalendarDay(range.from);
  return new Date(startDay.getFullYear(), startDay.getMonth(), 1);
}

export default function DateRangePicker({
  onChange = () => {},
  defaultPreset = Timeframe.D7,
  className = '',
  includeToday = false,
  isDisabled = false,
  value,
}: DateRangePickerProps) {
  const translate = useTranslations('ui.dateRangePicker');
  const now = new Date();
  const valueStartDate = parseValidDate(value?.startDate);
  const valueEndDate = parseValidDate(value?.endDate);
  const valueStartTime = valueStartDate?.getTime() ?? null;
  const valueEndTime = valueEndDate?.getTime() ?? null;

  const [open, setOpen] = useState(false);
  // The first day of a custom range, while the second is still to be picked.
  const [rangeAnchor, setRangeAnchor] = useState<Date | null>(null);
  // The day under the pointer or keyboard focus while the second day is picked.
  const [hoveredDay, setHoveredDay] = useState<Date | null>(null);

  // The last pickable day (yesterday, or today) by its UTC date, drawn as a calendar day.
  const lastDay = toCalendarDay(
    getTrailingUtcDays(1, now, { includeToday }).endDate,
  );

  const [dateRange, setDateRange] = useState<CalendarDateRange | undefined>(
    () => {
      if (valueStartTime !== null && valueEndTime !== null) {
        return { from: new Date(valueStartTime), to: new Date(valueEndTime) };
      }
      const range = getTrailingUtcDays(PRESET_DAYS[defaultPreset], now, {
        includeToday,
      });
      return { from: range.startDate, to: range.endDate };
    },
  );
  // A range picked in the calendar waits here until Apply.
  const [draftRange, setDraftRange] = useState<CalendarDateRange | undefined>(
    dateRange,
  );

  const [seenValueTimes, setSeenValueTimes] = useState({
    endTime: valueEndTime,
    startTime: valueStartTime,
  });
  if (
    seenValueTimes.startTime !== valueStartTime ||
    seenValueTimes.endTime !== valueEndTime
  ) {
    setSeenValueTimes({ endTime: valueEndTime, startTime: valueStartTime });
    if (valueStartTime !== null && valueEndTime !== null) {
      const nextValue = {
        from: new Date(valueStartTime),
        to: new Date(valueEndTime),
      };
      setDateRange(nextValue);
      setDraftRange(nextValue);
    }
  }

  const activeRange: UtcRange | null = rangeAnchor
    ? null
    : draftRange?.from && draftRange.to
      ? { endDate: draftRange.to, startDate: draftRange.from }
      : null;
  const activePreset = activeRange
    ? getPresetForRange(activeRange, now, includeToday)
    : 'custom';

  const handleOpenChange = (nextOpen: boolean) => {
    if (isDisabled && nextOpen) {
      return;
    }
    setOpen(nextOpen);
    setRangeAnchor(null);
    setHoveredDay(null);
    if (nextOpen) {
      setDraftRange(dateRange);
    }
  };

  const commitRange = (range: UtcRange) => {
    setDateRange({ from: range.startDate, to: range.endDate });
    setDraftRange({ from: range.startDate, to: range.endDate });
    onChange(range);
    handleOpenChange(false);
  };

  const handlePresetChange = (preset: DateRangePreset) => {
    const range = getRangeForPreset(preset, now, includeToday);
    if (range) {
      commitRange(range);
    }
  };

  // A range is two clicks. The calendar's own range logic extends the previous
  // range on the first click, so the clicks are counted here and the
  // calendar only draws what this picker hands it.
  const handleDayClick = (day: Date, modifiers: Modifiers) => {
    if (modifiers.disabled) {
      return;
    }

    const picked = toUtcDay(day);

    if (!rangeAnchor) {
      setRangeAnchor(picked);
      return;
    }

    const [from, to] =
      picked < rangeAnchor ? [picked, rangeAnchor] : [rangeAnchor, picked];

    setRangeAnchor(null);
    setHoveredDay(null);
    setDraftRange({ from, to });
  };

  const handleApply = () => {
    if (draftRange?.from && draftRange.to) {
      commitRange({ endDate: draftRange.to, startDate: draftRange.from });
    }
  };

  const calendarSelection: CalendarDateRange | undefined = rangeAnchor
    ? {
        from: toCalendarDay(rangeAnchor),
        to: toCalendarDay(rangeAnchor),
      }
    : draftRange?.from
      ? {
          from: toCalendarDay(draftRange.from),
          to: draftRange.to ? toCalendarDay(draftRange.to) : undefined,
        }
      : undefined;

  const isPreviewDay = (day: Date): boolean => {
    if (!rangeAnchor || !hoveredDay) {
      return false;
    }
    const anchorTime = toCalendarDay(rangeAnchor).getTime();
    const hoveredTime = hoveredDay.getTime();
    return (
      day.getTime() >= Math.min(anchorTime, hoveredTime) &&
      day.getTime() <= Math.max(anchorTime, hoveredTime)
    );
  };

  const draftComplete = Boolean(draftRange?.from && draftRange.to);
  const startLabel = rangeAnchor
    ? formatUtcChipDate(rangeAnchor, true)
    : draftRange?.from
      ? formatUtcChipDate(draftRange.from, true)
      : '-';
  const endLabel = rangeAnchor
    ? translate('pickEnd')
    : draftRange?.to
      ? formatUtcChipDate(draftRange.to, true)
      : '-';
  const draftDays =
    draftRange?.from && draftRange.to
      ? countUtcDaysInclusive(draftRange.from, draftRange.to)
      : 0;
  const monthToDateAvailable =
    getMonthToDateUtc(now, { includeToday }) !== null;

  const presetItems: { id: DateRangePreset; label: string }[] = [
    ...TRAILING_PRESETS.map((preset) => ({
      id: preset,
      label: translate('lastNDays', { count: PRESET_DAYS[preset] }),
    })),
    ...(monthToDateAvailable
      ? [{ id: 'monthToDate' as const, label: translate('monthToDate') }]
      : []),
    { id: 'lastMonth' as const, label: translate('lastMonth') },
  ];

  const openingMonth = resolveOpeningMonth(draftRange ?? dateRange, lastDay);

  return (
    <div className={cn('flex items-center', className)}>
      <Popover open={isDisabled ? false : open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <DatePickerTrigger
            className="w-60 max-w-full"
            disabled={isDisabled}
            displayValue={formatDateRangeLabel(
              dateRange,
              translate('selectDates'),
            )}
            isPlaceholder={!dateRange}
          />
        </PopoverTrigger>
        <DatePickerPopoverContent
          align="end"
          className="max-h-[calc(100dvh-4rem)] overflow-y-auto"
        >
          <div className="flex flex-col sm:flex-row">
            <fieldset className="m-0 flex flex-wrap gap-1 border-0 border-b border-border p-2 sm:w-40 sm:shrink-0 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
              <legend className="sr-only">{translate('quickRanges')}</legend>
              {presetItems.map((preset) => (
                <Button
                  key={preset.id}
                  aria-pressed={activePreset === preset.id}
                  ariaLabel={preset.label}
                  className={cn(
                    'h-8 justify-start px-3 text-xs sm:w-full',
                    activePreset === preset.id
                      ? 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground',
                  )}
                  onClick={() => handlePresetChange(preset.id)}
                  textTransform="none"
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {preset.label}
                </Button>
              ))}
            </fieldset>
            <div className="min-w-0">
              <div className="grid grid-cols-2 gap-2 border-b border-border p-2">
                <RangeSummaryField
                  active={!rangeAnchor}
                  label={translate('startField')}
                  value={startLabel}
                />
                <RangeSummaryField
                  active={Boolean(rangeAnchor)}
                  label={translate('endField')}
                  value={endLabel}
                />
              </div>
              <Calendar
                mode="range"
                selected={calendarSelection}
                // Controlled: without `onSelect` the calendar keeps its own
                // selection and ignores `selected` after the first render.
                onSelect={() => undefined}
                onDayClick={handleDayClick}
                onDayFocus={setHoveredDay}
                onDayBlur={() => setHoveredDay(null)}
                onDayMouseEnter={setHoveredDay}
                onDayMouseLeave={() => setHoveredDay(null)}
                modifiers={{ preview: isPreviewDay }}
                modifiersClassNames={{ preview: 'bg-accent/50 rounded-none' }}
                defaultMonth={openingMonth}
                endMonth={lastDay}
                disabled={{ after: lastDay }}
                numberOfMonths={2}
              />
              <div className="flex items-center justify-between gap-2 border-t border-border p-2">
                <span
                  aria-live="polite"
                  className="px-1 text-xs text-muted-foreground tabular-nums"
                >
                  {rangeAnchor
                    ? translate('pickLastDay')
                    : translate('dayCount', { count: draftDays })}
                </span>
                <div className="flex gap-1">
                  <Button
                    onClick={() => handleOpenChange(false)}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.GHOST}
                    withWrapper={false}
                  >
                    {translate('cancel')}
                  </Button>
                  <Button
                    isDisabled={Boolean(rangeAnchor) || !draftComplete}
                    onClick={handleApply}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.DEFAULT}
                    withWrapper={false}
                  >
                    {translate('apply')}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </DatePickerPopoverContent>
      </Popover>
    </div>
  );
}

function RangeSummaryField({
  active,
  label,
  value,
}: {
  active: boolean;
  label: string;
  value: string;
}) {
  return (
    <div
      className={cn(
        'flex h-8 min-w-0 items-center justify-between gap-2 rounded-md border px-2.5 text-sm transition-colors',
        active
          ? 'border-foreground/50 bg-tertiary text-foreground'
          : 'border-border bg-tertiary/60 text-muted-foreground',
      )}
    >
      <span className="shrink-0 text-xs text-muted-foreground">{label}</span>
      <span className="truncate font-medium text-foreground tabular-nums">
        {value}
      </span>
    </div>
  );
}
