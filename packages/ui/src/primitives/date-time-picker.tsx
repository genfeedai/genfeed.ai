'use client';

import { cn } from '@genfeedai/helpers';
import { Clock } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  buildTimeOptions,
  formatCalendarDayKey,
  formatMinutesAsClock,
  formatTimeDisplay,
  getDateTimeSourceKey,
  parseCalendarDayKey,
  parseClockMinutes,
  resolveDateTimeParts,
  resolveEffectiveMinSlot,
  resolveInstantInTimezone,
  type WallClockDateTime,
} from './date-picker.utils';
import Datepicker from './datepicker';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './select';

interface DateTimeDraft extends WallClockDateTime {
  sourceKey: string;
}

export interface DateTimePickerProps {
  label?: string;
  value?: string | Date;
  onChange: (date: Date | null) => void;
  /** Minimum selectable date/time. Defaults to `new Date()`; pass `null` for no lower bound. */
  minDate?: Date | null;
  isRequired?: boolean;
  isDisabled?: boolean;
  className?: string;
  helpText?: string;
  timezone?: string;
}

export default function DateTimePicker({
  label = '',
  value = '',
  onChange,
  minDate,
  isRequired = false,
  isDisabled = false,
  className = '',
  helpText,
  timezone,
}: DateTimePickerProps) {
  const translate = useTranslations('ui.dateTimePicker');
  const groupId = useId();
  const helpTextId = helpText ? `${groupId}-help` : undefined;

  const sourceKey = getDateTimeSourceKey(value);
  const derivedDateTime = useMemo(
    () => resolveDateTimeParts(value, timezone),
    [timezone, value],
  );
  const [draft, setDraft] = useState<DateTimeDraft>(() => ({
    ...derivedDateTime,
    sourceKey,
  }));
  const selectedDate =
    draft.sourceKey === sourceKey ? draft.date : derivedDateTime.date;
  const selectedTime =
    draft.sourceKey === sourceKey ? draft.time : derivedDateTime.time;

  const resolvedMinDate = minDate === undefined ? new Date() : minDate;
  const effectiveMin = resolvedMinDate
    ? resolveEffectiveMinSlot(resolvedMinDate, timezone)
    : null;
  const effectiveMinDate = effectiveMin?.date ?? '';
  const effectiveMinMinutes = effectiveMin?.minMinutes ?? 0;

  const timeOptions = useMemo(
    () =>
      buildTimeOptions({
        effectiveMin: effectiveMinDate
          ? { date: effectiveMinDate, minMinutes: effectiveMinMinutes }
          : null,
        selectedDate,
        selectedTime,
        timezone,
      }),
    [
      effectiveMinDate,
      effectiveMinMinutes,
      selectedDate,
      selectedTime,
      timezone,
    ],
  );

  const updateDateTime = useCallback(
    (dateString: string, timeString: string) => {
      onChange(resolveInstantInTimezone(dateString, timeString, timezone));
    },
    [onChange, timezone],
  );

  const timezoneRef = useRef(timezone);
  // use-effect-audit: ignore re-emits the value when the controlling timezone changes
  useEffect(() => {
    if (timezoneRef.current === timezone) {
      return;
    }

    timezoneRef.current = timezone;
    if (!selectedDate || !selectedTime) {
      return;
    }

    updateDateTime(selectedDate, selectedTime);
  }, [selectedDate, selectedTime, timezone, updateDateTime]);

  const handleDateChange = (next: Date | null) => {
    if (!next) {
      setDraft({ date: '', sourceKey, time: selectedTime });
      onChange(null);
      return;
    }

    const nextDate = formatCalendarDayKey(next);

    if (!selectedTime) {
      setDraft({ date: nextDate, sourceKey, time: '' });
      onChange(null);
      return;
    }

    let nextTime = selectedTime;
    const selectedMinutes = parseClockMinutes(selectedTime);

    if (
      effectiveMinDate &&
      nextDate === effectiveMinDate &&
      selectedMinutes !== null &&
      selectedMinutes < effectiveMinMinutes
    ) {
      nextTime = formatMinutesAsClock(effectiveMinMinutes);
    }

    // If the clamped or carried time falls inside a DST spring-forward gap on
    // the newly picked date, advance to the earliest valid slot for that date.
    if (!resolveInstantInTimezone(nextDate, nextTime, timezone)) {
      const validOptions = buildTimeOptions({
        effectiveMin: effectiveMinDate
          ? { date: effectiveMinDate, minMinutes: effectiveMinMinutes }
          : null,
        selectedDate: nextDate,
        selectedTime: '',
        timezone,
      });
      nextTime = validOptions[0]?.value ?? '';
    }

    setDraft({ date: nextDate, sourceKey, time: nextTime });
    updateDateTime(nextDate, nextTime);
  };

  const handleTimeChange = (nextTime: string) => {
    setDraft({ date: selectedDate, sourceKey, time: nextTime });

    if (selectedDate && nextTime) {
      updateDateTime(selectedDate, nextTime);
      return;
    }

    if (!nextTime) {
      onChange(null);
    }
  };

  const zonedMinDate = useMemo(
    () =>
      (effectiveMinDate ? parseCalendarDayKey(effectiveMinDate) : null) ??
      undefined,
    [effectiveMinDate],
  );

  const dateValue = parseCalendarDayKey(selectedDate);
  const selectedTimeMinutes = selectedTime
    ? parseClockMinutes(selectedTime)
    : null;
  const selectedTimeLabel =
    selectedTimeMinutes !== null
      ? formatTimeDisplay(
          Math.floor(selectedTimeMinutes / 60),
          selectedTimeMinutes % 60,
        )
      : null;

  const controls = (
    <>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Datepicker
          aria-describedby={helpTextId}
          aria-label={translate('dateLabel')}
          dateFormat="MMM d, yyyy"
          isDisabled={isDisabled}
          isRequired={isRequired}
          minDate={zonedMinDate}
          onChange={handleDateChange}
          placeholderText={translate('selectDate')}
          value={dateValue}
        />

        <div className="flex min-w-0 flex-col gap-1">
          <Select
            disabled={isDisabled || !selectedDate}
            onValueChange={handleTimeChange}
            required={isRequired}
            value={selectedTime || undefined}
          >
            <SelectTrigger
              aria-describedby={helpTextId}
              aria-label={translate('timeLabel')}
              aria-required={isRequired || undefined}
              className="w-full"
              disabled={isDisabled || !selectedDate}
            >
              {/* The trigger clamps its direct span to one line, which turns it
                  into a vertical box: the flex row goes one level down. */}
              <span className="min-w-0">
                <span className="flex min-w-0 items-center gap-2">
                  <Clock
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                  <SelectValue placeholder={translate('selectTime')}>
                    {(state) =>
                      state.placeholder
                        ? translate('selectTime')
                        : (selectedTimeLabel ?? state.label)
                    }
                  </SelectValue>
                </span>
              </span>
            </SelectTrigger>
            <SelectContent>
              {timeOptions.map((option) => (
                <SelectItem
                  key={option.value}
                  label={option.label}
                  value={option.value}
                >
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {helpText ? (
        <p id={helpTextId} className="text-xs text-muted-foreground">
          {helpText}
        </p>
      ) : null}
    </>
  );

  if (label) {
    return (
      <fieldset
        aria-describedby={helpTextId}
        className={cn('m-0 min-w-0 border-0 p-0', className)}
      >
        <legend className="mb-2 block text-sm font-medium leading-none">
          {label}
          {timezone ? (
            <span className="ml-2 font-normal text-muted-foreground">
              ({timezone})
            </span>
          ) : null}
          {isRequired ? <span className="ml-1 text-destructive">*</span> : null}
        </legend>
        <div className="flex flex-col gap-2">{controls}</div>
      </fieldset>
    );
  }

  return <div className={cn('flex flex-col gap-2', className)}>{controls}</div>;
}
