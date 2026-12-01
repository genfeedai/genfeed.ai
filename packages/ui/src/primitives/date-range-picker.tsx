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
import { Calendar as CalendarIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { DateRange as CalendarDateRange } from 'react-day-picker';
import { Button } from './button';
import { Calendar } from './calendar';
import {
  fieldControlClassName,
  fieldControlPopoverClassName,
} from './field-control';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { useIsInTopbar } from './topbar-slot.context';

const TRAILING_PRESETS = [Timeframe.D7, Timeframe.D30, Timeframe.D90] as const;

type TrailingPreset = (typeof TRAILING_PRESETS)[number];
type DateRangePreset = TrailingPreset | 'monthToDate' | 'lastMonth';

const DAY_MS = 86_400_000;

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

function formatSelectedDateRange(
  dateRange: CalendarDateRange | undefined,
  emptyLabel: string,
): string {
  if (!dateRange?.from) {
    return emptyLabel;
  }

  if (!dateRange.to) {
    return formatUtcChipDate(dateRange.from, true);
  }

  return `${formatUtcChipDate(dateRange.from, false)} - ${formatUtcChipDate(dateRange.to, true)}`;
}

/** The API reads days by their UTC date, so a picked day is that day at UTC midnight. */
function toUtcDay(day: Date): Date {
  return new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
}

/** The calendar draws local days; the picker stores UTC days. */
function calendarDayOf(date: Date): Date {
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function toCalendarDay(date: Date | undefined): Date | undefined {
  return date ? calendarDayOf(date) : undefined;
}

function getRangeForPreset(
  preset: DateRangePreset,
  includeToday: boolean,
): UtcRange | null {
  if (preset === 'monthToDate') {
    return getMonthToDateUtc(new Date(), { includeToday });
  }
  if (preset === 'lastMonth') {
    return getPreviousMonthUtc(new Date());
  }
  return getTrailingUtcDays(PRESET_DAYS[preset], new Date(), { includeToday });
}

function getPresetForRange(
  range: UtcRange,
  includeToday: boolean,
): DateRangePreset | 'custom' {
  for (const preset of PRESET_ORDER) {
    const candidate = getRangeForPreset(preset, includeToday);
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

function countDays(range: UtcRange): number {
  return (
    Math.round((range.endDate.getTime() - range.startDate.getTime()) / DAY_MS) +
    1
  );
}

export default function DateRangePicker({
  onChange = () => {},
  defaultPreset = Timeframe.D7,
  className = '',
  includeToday = false,
  value,
}: DateRangePickerProps) {
  const translate = useTranslations('ui.dateRangePicker');
  // In the app's top bar the trigger is a ghost button like Filters, the bar's
  // 32px high, and names its preset ("Last 7 days").
  const isInTopbar = useIsInTopbar();
  const valueStartTime = value?.startDate?.getTime() ?? null;
  const valueEndTime = value?.endDate?.getTime() ?? null;
  const [open, setOpen] = useState(false);
  // The first day of a custom range, while the second is still to be picked.
  const [rangeAnchor, setRangeAnchor] = useState<Date | null>(null);
  // The day under the pointer while the second day is being picked.
  const [hoveredDay, setHoveredDay] = useState<Date | null>(null);

  // The last pickable day (yesterday, or today) by its UTC date, drawn as a calendar day.
  const lastDay = calendarDayOf(
    getTrailingUtcDays(1, new Date(), { includeToday }).endDate,
  );
  const [dateRange, setDateRange] = useState<CalendarDateRange | undefined>(
    () => {
      if (valueStartTime !== null && valueEndTime !== null) {
        return { from: new Date(valueStartTime), to: new Date(valueEndTime) };
      }
      const range = getTrailingUtcDays(PRESET_DAYS[defaultPreset], new Date(), {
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

  const committedRange: UtcRange | null =
    dateRange?.from && dateRange.to
      ? { endDate: dateRange.to, startDate: dateRange.from }
      : null;
  const selectedPreset = committedRange
    ? getPresetForRange(committedRange, includeToday)
    : defaultPreset;

  const commitRange = (range: UtcRange) => {
    setDateRange({ from: range.startDate, to: range.endDate });
    setDraftRange({ from: range.startDate, to: range.endDate });
    onChange(range);
    handleOpenChange(false);
  };

  const handlePresetChange = (preset: DateRangePreset) => {
    const range = getRangeForPreset(preset, includeToday);
    if (range) {
      commitRange(range);
    }
  };

  // A range is two clicks. The calendar's own range logic extends the previous
  // range on the first click, so the clicks are counted here and the
  // calendar only draws what this picker hands it.
  const handleDayClick = (day: Date) => {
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

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    setRangeAnchor(null);
    setHoveredDay(null);
    if (nextOpen) {
      setDraftRange(dateRange);
    }
  };

  const handleApply = () => {
    if (draftRange?.from && draftRange.to) {
      commitRange({ endDate: draftRange.to, startDate: draftRange.from });
    }
  };

  const calendarSelection: CalendarDateRange | undefined = rangeAnchor
    ? {
        from: calendarDayOf(rangeAnchor),
        to: calendarDayOf(rangeAnchor),
      }
    : draftRange?.from
      ? {
          from: toCalendarDay(draftRange.from),
          to: toCalendarDay(draftRange.to),
        }
      : undefined;

  const isPreviewDay = (day: Date): boolean => {
    if (!rangeAnchor || !hoveredDay) {
      return false;
    }
    const anchorTime = calendarDayOf(rangeAnchor).getTime();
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
      ? countDays({ endDate: draftRange.to, startDate: draftRange.from })
      : 0;
  const monthToDateAvailable =
    getMonthToDateUtc(new Date(), { includeToday }) !== null;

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

  return (
    <div className={cn('flex items-center', className)}>
      <Popover open={open} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          {isInTopbar ? (
            <Button
              className="font-normal normal-case"
              icon={<CalendarIcon aria-hidden="true" className="size-3.5" />}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              {presetItems.find((item) => item.id === selectedPreset)?.label ??
                formatSelectedDateRange(dateRange, translate('selectDates'))}
            </Button>
          ) : (
            <Button
              variant={ButtonVariant.UNSTYLED}
              className={cn(
                fieldControlClassName,
                'w-60 justify-start font-normal text-left',
                !dateRange && 'text-muted-foreground',
              )}
            >
              <CalendarIcon className="mr-2 size-4 shrink-0 text-muted-foreground" />
              {formatSelectedDateRange(dateRange, translate('selectDates'))}
            </Button>
          )}
        </PopoverTrigger>
        <PopoverContent
          className={cn(
            'w-auto max-w-[calc(100vw-1rem)] p-0',
            fieldControlPopoverClassName,
          )}
          align="end"
        >
          <div className="flex">
            <fieldset className="m-0 flex w-40 shrink-0 flex-col gap-1 border-0 border-r border-border p-2">
              <legend className="sr-only">{translate('quickRanges')}</legend>
              {presetItems.map((preset) => (
                <Button
                  key={preset.id}
                  ariaLabel={preset.label}
                  className={cn(
                    'h-8 w-full justify-start px-3 text-xs',
                    selectedPreset === preset.id
                      ? 'bg-accent text-accent-foreground'
                      : 'text-muted-foreground',
                  )}
                  onClick={() => handlePresetChange(preset.id)}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {preset.label}
                </Button>
              ))}
            </fieldset>
            <div>
              <div className="grid grid-cols-2 gap-2 border-b border-border p-2">
                <RangeField
                  active={!rangeAnchor}
                  label={translate('startField')}
                  value={startLabel}
                />
                <RangeField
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
                onDayMouseEnter={setHoveredDay}
                onDayMouseLeave={() => setHoveredDay(null)}
                modifiers={{ preview: isPreviewDay }}
                modifiersClassNames={{ preview: 'bg-accent/50 rounded-none' }}
                endMonth={lastDay}
                disabled={{ after: lastDay }}
                numberOfMonths={2}
              />
              <div className="flex items-center justify-between border-t border-border p-2">
                <span className="px-1 text-xs text-muted-foreground">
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
        </PopoverContent>
      </Popover>
    </div>
  );
}

function RangeField({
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
        fieldControlClassName,
        'items-center justify-between',
        active && 'border-foreground/50',
      )}
    >
      <span className="text-xs text-muted-foreground">{label}</span>
      <span>{value}</span>
    </div>
  );
}
