import { createDateFromTimezone } from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import { formatUtcChipDate } from '@genfeedai/helpers/utils/date-range.util';

export const DAY_MS = 86_400_000;
const TIME_STEP_MINUTES = 15;
const MINUTES_PER_DAY = 24 * 60;
const CLOCK_TIME_PATTERN = /^(\d{2}):(\d{2})$/;

export interface WallClockDateTime {
  date: string;
  time: string;
}

export interface TimeOption {
  label: string;
  value: string;
}

export interface EffectiveMinSlot {
  date: string;
  minMinutes: number;
}

export const EMPTY_WALL_CLOCK: WallClockDateTime = { date: '', time: '' };

const wallClockFormatterCache = new Map<string, Intl.DateTimeFormat>();

function getWallClockFormatter(timezone: string): Intl.DateTimeFormat {
  let formatter = wallClockFormatterCache.get(timezone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US-u-ca-gregory-nu-latn', {
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
      minute: '2-digit',
      month: '2-digit',
      timeZone: timezone,
      year: 'numeric',
    });
    wallClockFormatterCache.set(timezone, formatter);
  }
  return formatter;
}

export function padClock(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Safely parse a `Date` or date string into a valid `Date`.
 * Returns `undefined` for empty or invalid values so formatters never throw.
 */
export function parseValidDate(
  value: string | Date | null | undefined,
): Date | undefined {
  if (!value) {
    return undefined;
  }

  const parsed = value instanceof Date ? value : new Date(value.trim());
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

/** The API reads days by their UTC date, so a picked local day maps to UTC midnight. */
export function toUtcDay(localDay: Date): Date {
  return new Date(
    Date.UTC(localDay.getFullYear(), localDay.getMonth(), localDay.getDate()),
  );
}

/** The calendar draws local days; convert a UTC day into its local calendar day. */
export function toCalendarDay(utcDate: Date): Date {
  return new Date(
    utcDate.getUTCFullYear(),
    utcDate.getUTCMonth(),
    utcDate.getUTCDate(),
  );
}

export function formatCalendarDayKey(localDate: Date): string {
  return `${localDate.getFullYear()}-${padClock(localDate.getMonth() + 1)}-${padClock(localDate.getDate())}`;
}

/**
 * Parse a `YYYY-MM-DD` calendar key into local noon so local DST midnight
 * transitions can never shift the calendar day backward or forward.
 */
export function parseCalendarDayKey(dayKey: string): Date | null {
  if (!dayKey) {
    return null;
  }

  const parts = dayKey.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return null;
  }

  const [year, month, day] = parts;
  return new Date(year, month - 1, day, 12, 0, 0, 0);
}

export function countUtcDaysInclusive(startDate: Date, endDate: Date): number {
  return Math.round((endDate.getTime() - startDate.getTime()) / DAY_MS) + 1;
}

/**
 * Format a selected UTC date range for trigger display.
 * Includes the start year when the range crosses a calendar year boundary.
 */
export function formatDateRangeLabel(
  range: { from?: Date; to?: Date } | undefined,
  emptyLabel: string,
): string {
  if (!range?.from) {
    return emptyLabel;
  }

  if (!range.to) {
    return formatUtcChipDate(range.from, true);
  }

  const crossesYear = range.from.getUTCFullYear() !== range.to.getUTCFullYear();
  return `${formatUtcChipDate(range.from, crossesYear)} - ${formatUtcChipDate(range.to, true)}`;
}

/**
 * react-day-picker only builds year options between startMonth and endMonth.
 * With `captionLayout="dropdown"` and no bounds it defaults to "100 years ago
 * -> end of this year", which blocks scheduling into next year. Prefer caller
 * min/max; otherwise open a wide navigation window that always keeps
 * `endMonth >= startMonth`.
 */
export function resolveCalendarNavigationBounds(
  minDate: Date | undefined,
  maxDate: Date | undefined,
  now: Date = new Date(),
): { startMonth: Date; endMonth: Date } {
  const defaultStart = new Date(now.getFullYear() - 100, 0, 1);
  const defaultEnd = new Date(now.getFullYear() + 10, 11, 31);

  const startMonth = minDate ?? defaultStart;
  let endMonth = maxDate ?? defaultEnd;

  if (endMonth < startMonth) {
    endMonth = new Date(startMonth.getFullYear() + 10, 11, 31);
  }

  return { endMonth, startMonth };
}

function extractWallClockFromUtc(utcDate: Date): WallClockDateTime {
  const year = utcDate.getUTCFullYear();
  const month = padClock(utcDate.getUTCMonth() + 1);
  const day = padClock(utcDate.getUTCDate());
  const hours = padClock(utcDate.getUTCHours());
  const minutes = padClock(utcDate.getUTCMinutes());

  return {
    date: `${year}-${month}-${day}`,
    time: `${hours}:${minutes}`,
  };
}

function extractWallClockFromTimezone(
  utcDate: Date,
  timezone: string,
): WallClockDateTime {
  const parts = getWallClockFormatter(timezone).formatToParts(utcDate);

  let year = '';
  let month = '';
  let day = '';
  let hour = '';
  let minute = '';

  for (const part of parts) {
    switch (part.type) {
      case 'year':
        year = part.value;
        break;
      case 'month':
        month = part.value;
        break;
      case 'day':
        day = part.value;
        break;
      case 'hour':
        hour = part.value;
        break;
      case 'minute':
        minute = part.value;
        break;
      default:
        break;
    }
  }

  // Normalize rare ICU "24" midnight output to "00".
  const normalizedHour = hour === '24' ? '00' : hour.padStart(2, '0');

  return {
    date: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`,
    time: `${normalizedHour}:${minute.padStart(2, '0')}`,
  };
}

export function getWallClockInTimezone(
  date: Date,
  timezone: string | undefined,
): WallClockDateTime {
  const displayTimezone = timezone || 'UTC';
  if (displayTimezone === 'UTC') {
    return extractWallClockFromUtc(date);
  }

  try {
    return extractWallClockFromTimezone(date, displayTimezone);
  } catch {
    return extractWallClockFromUtc(date);
  }
}

export function resolveDateTimeParts(
  value: string | Date | null | undefined,
  timezone: string | undefined,
): WallClockDateTime {
  const utcDate = parseValidDate(value);
  if (!utcDate) {
    return EMPTY_WALL_CLOCK;
  }

  return getWallClockInTimezone(utcDate, timezone);
}

export function getDateTimeSourceKey(
  value: string | Date | null | undefined,
): string {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'invalid-date' : value.toISOString();
  }

  return typeof value === 'string' ? value : '';
}

export function formatTimeDisplay(hour: number, minute: number): string {
  const period = hour >= 12 ? 'PM' : 'AM';
  const displayHour = hour === 0 ? 12 : hour > 12 ? hour - 12 : hour;
  return `${displayHour}:${padClock(minute)} ${period}`;
}

export function parseClockMinutes(timeString: string): number | null {
  const match = timeString.match(CLOCK_TIME_PATTERN);
  if (!match) {
    return null;
  }

  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }

  return hours * 60 + minutes;
}

export function formatMinutesAsClock(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${padClock(hours)}:${padClock(minutes)}`;
}

function addDaysToDayKey(dayKey: string, deltaDays: number): string {
  const [year, month, day] = dayKey.split('-').map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return `${shifted.getUTCFullYear()}-${padClock(shifted.getUTCMonth() + 1)}-${padClock(shifted.getUTCDate())}`;
}

/**
 * Resolve the earliest selectable calendar day + minute-of-day slot for a
 * `minDate` in `timezone`. When rounding up to the next 15-minute boundary
 * crosses midnight (e.g. `23:50` -> `24:00`), advance to `00:00` on the next
 * calendar day rather than wrapping back to `00:00` on the same day.
 */
export function resolveEffectiveMinSlot(
  minDate: Date,
  timezone: string | undefined,
  stepMinutes: number = TIME_STEP_MINUTES,
): EffectiveMinSlot {
  const wallClock = getWallClockInTimezone(minDate, timezone);
  const currentMinutes = parseClockMinutes(wallClock.time) ?? 0;
  const roundedMinutes = Math.ceil(currentMinutes / stepMinutes) * stepMinutes;

  if (roundedMinutes >= MINUTES_PER_DAY) {
    return {
      date: addDaysToDayKey(wallClock.date, 1),
      minMinutes: 0,
    };
  }

  return {
    date: wallClock.date,
    minMinutes: roundedMinutes,
  };
}

/**
 * Convert a wall-clock date + time in `timezone` into a UTC `Date`, returning
 * `null` when the wall-clock time does not exist in `timezone` (e.g. during a
 * spring-forward DST gap).
 */
export function resolveInstantInTimezone(
  dateString: string,
  timeString: string,
  timezone: string | undefined,
): Date | null {
  if (!dateString || !timeString) {
    return null;
  }

  const dateParts = dateString.split('-').map(Number);
  const totalMinutes = parseClockMinutes(timeString);
  if (
    dateParts.length !== 3 ||
    dateParts.some(Number.isNaN) ||
    totalMinutes === null
  ) {
    return null;
  }

  const [year, month, day] = dateParts;
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const displayTimezone = timezone || 'UTC';
  const requestedDate = `${year}-${padClock(month)}-${padClock(day)}`;
  const requestedTime = `${padClock(hours)}:${padClock(minutes)}`;

  let utcDate: Date;
  try {
    utcDate = createDateFromTimezone(
      year,
      month,
      day,
      hours,
      minutes,
      displayTimezone,
    );
  } catch {
    return null;
  }

  const rendered = getWallClockInTimezone(utcDate, displayTimezone);
  if (rendered.date !== requestedDate || rendered.time !== requestedTime) {
    return null;
  }

  return utcDate;
}

function hasDstTransitionOnDate(
  dateString: string,
  timezone: string | undefined,
): boolean {
  if (!dateString || !timezone || timezone === 'UTC') {
    return false;
  }

  const parts = dateString.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return false;
  }

  const [year, month, day] = parts;
  try {
    const startUtc = createDateFromTimezone(year, month, day, 0, 0, timezone);
    const endUtc = createDateFromTimezone(year, month, day, 23, 59, timezone);
    const startOffset =
      Date.UTC(year, month - 1, day, 0, 0) - startUtc.getTime();
    const endOffset = Date.UTC(year, month - 1, day, 23, 59) - endUtc.getTime();
    return startOffset !== endOffset;
  } catch {
    return false;
  }
}

export function buildTimeOptions({
  effectiveMin,
  selectedDate,
  selectedTime,
  stepMinutes = TIME_STEP_MINUTES,
  timezone,
}: {
  effectiveMin: EffectiveMinSlot | null;
  selectedDate: string;
  selectedTime: string;
  stepMinutes?: number;
  timezone: string | undefined;
}): TimeOption[] {
  const options: TimeOption[] = [];
  const selectedMinutes = selectedTime ? parseClockMinutes(selectedTime) : null;
  const isBeforeMinDate = Boolean(
    effectiveMin && selectedDate && selectedDate < effectiveMin.date,
  );
  const isMinDate = Boolean(
    effectiveMin && selectedDate && selectedDate === effectiveMin.date,
  );
  const minTotalMinutes =
    isMinDate && effectiveMin ? effectiveMin.minMinutes : 0;
  const checkDstGaps = hasDstTransitionOnDate(selectedDate, timezone);

  let insertedCustomSelected = false;

  const pushCustomSelectedIfBefore = (nextSlotMinutes: number) => {
    if (
      insertedCustomSelected ||
      selectedMinutes === null ||
      selectedMinutes % stepMinutes === 0 ||
      selectedMinutes >= nextSlotMinutes
    ) {
      return;
    }

    const hour = Math.floor(selectedMinutes / 60);
    const minute = selectedMinutes % 60;
    options.push({
      label: formatTimeDisplay(hour, minute),
      value: formatMinutesAsClock(selectedMinutes),
    });
    insertedCustomSelected = true;
  };

  for (
    let totalMinutes = 0;
    totalMinutes < MINUTES_PER_DAY;
    totalMinutes += stepMinutes
  ) {
    pushCustomSelectedIfBefore(totalMinutes);

    const isSelectedSlot = selectedMinutes === totalMinutes;
    if (isBeforeMinDate && !isSelectedSlot) {
      continue;
    }

    if (isMinDate && totalMinutes < minTotalMinutes && !isSelectedSlot) {
      continue;
    }

    const timeString = formatMinutesAsClock(totalMinutes);
    if (
      checkDstGaps &&
      !isSelectedSlot &&
      !resolveInstantInTimezone(selectedDate, timeString, timezone)
    ) {
      continue;
    }

    const hour = Math.floor(totalMinutes / 60);
    const minute = totalMinutes % 60;
    options.push({
      label: formatTimeDisplay(hour, minute),
      value: timeString,
    });
  }

  pushCustomSelectedIfBefore(MINUTES_PER_DAY);

  return options;
}
