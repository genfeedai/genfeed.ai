export interface WorkflowSchedulePreset {
  readonly cron: string;
  readonly label: string;
}

/**
 * Human cadence presets — stored as canonical cron on the workflow. Mirrors
 * the brand publishing-defaults presets so cadence language stays consistent
 * across the product.
 */
export const WORKFLOW_SCHEDULE_PRESETS: readonly WorkflowSchedulePreset[] = [
  { cron: '0 9 * * 1-5', label: 'Weekdays at 9:00 AM' },
  { cron: '0 9 * * *', label: 'Every day at 9:00 AM' },
  { cron: '0 12 * * *', label: 'Every day at noon' },
  { cron: '0 18 * * *', label: 'Every day at 6:00 PM' },
  { cron: '0 9 * * 1', label: 'Mondays at 9:00 AM' },
  { cron: '0 18 * * 0', label: 'Sundays at 6:00 PM' },
  { cron: '0 9,18 * * *', label: 'Twice daily (9:00 AM and 6:00 PM)' },
  { cron: '0 9 1 * *', label: 'Monthly on the 1st at 9:00 AM' },
];

export const CUSTOM_CADENCE_VALUE = 'custom';

export const DEFAULT_CUSTOM_CRON = '0 9 * * 1-5';

export function resolveCadencePresetValue(cronExpression: string): string {
  const trimmed = cronExpression.trim();
  const match = WORKFLOW_SCHEDULE_PRESETS.find(
    (preset) => preset.cron === trimmed,
  );
  return match?.label !== undefined
    ? match.cron
    : trimmed
      ? CUSTOM_CADENCE_VALUE
      : '';
}

/**
 * Format a stored next-run instant in the workflow's own timezone.
 * `Date#toLocaleString()` uses the viewer's zone, which turns a 9:00 AM UTC
 * schedule into "2:00 AM" in PDT and hides the mismatch from the cadence label.
 */
export function formatNextRunAt(
  nextRunAt?: string | null,
  timezone?: string | null,
): string | null {
  if (!nextRunAt) {
    return null;
  }

  const date = new Date(nextRunAt);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  const timeZone = timezone?.trim() || 'UTC';

  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
      timeZoneName: 'short',
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
      timeZoneName: 'short',
    }).format(date);
  }
}

const WHITESPACE = /\s+/;
const ONE_OR_TWO_DIGITS = /^\d{1,2}$/;
const STEP_FIELD = /^\*\/(\d{1,2})$/;

const WEEKDAYS = [
  'Sundays',
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
];

function joinWords(words: readonly string[]): string {
  return words.length < 2
    ? (words[0] ?? '')
    : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}

function formatOrdinal(value: number): string {
  const isTeen = value >= 11 && value <= 13;
  const suffix = isTeen
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] ?? 'th');
  return `${value}${suffix}`;
}

/** A plain number inside the field's range; null for lists, steps and names. */
function parseField(field: string, min: number, max: number): number | null {
  if (!ONE_OR_TWO_DIGITS.test(field)) {
    return null;
  }
  const value = Number(field);
  return value >= min && value <= max ? value : null;
}

/** `n` of a `*\/n` step that divides the unit evenly, so "every n" is true. */
function parseStep(field: string, unit: number): number | null {
  const step = Number(STEP_FIELD.exec(field)?.[1]);
  return step > 1 && step < unit && unit % step === 0 ? step : null;
}

function describeDays(
  dayOfMonth: string,
  month: string,
  dayOfWeek: string,
): string | null {
  if (month !== '*') {
    return null;
  }
  if (dayOfMonth !== '*') {
    const day = parseField(dayOfMonth, 1, 31);
    return day !== null && dayOfWeek === '*'
      ? `Monthly on the ${formatOrdinal(day)}`
      : null;
  }
  if (dayOfWeek === '*') {
    return 'Every day';
  }
  if (dayOfWeek === '1-5') {
    return 'Weekdays';
  }
  const names = dayOfWeek.split(',').map((field) => {
    const day = parseField(field, 0, 7);
    return day === null ? null : WEEKDAYS[day % 7];
  });
  return names.every((name) => typeof name === 'string')
    ? joinWords(names)
    : null;
}

/** The common shapes of a hand-written cron; null when it fits none of them. */
function describeCustomCron(cron: string): string | null {
  const fields = cron.split(WHITESPACE);
  if (fields.length !== 5) {
    return null;
  }
  const [minuteField, hourField, dayOfMonth, month, dayOfWeek] = fields;
  const days = describeDays(dayOfMonth, month, dayOfWeek);
  if (!days) {
    return null;
  }

  const minuteStep = parseStep(minuteField, 60);
  if (minuteStep !== null) {
    return hourField === '*' && days === 'Every day'
      ? `Every ${minuteStep} minutes`
      : null;
  }
  const minute = parseField(minuteField, 0, 59);
  if (minute === null) {
    return null;
  }

  const hourStep = parseStep(hourField, 24);
  if (hourField === '*' || hourStep !== null) {
    if (days !== 'Every day') {
      return null;
    }
    const interval =
      hourStep === null ? 'Every hour' : `Every ${hourStep} hours`;
    return minute === 0
      ? interval
      : `${interval} at :${String(minute).padStart(2, '0')}`;
  }
  const hour = parseField(hourField, 0, 23);
  if (hour === null) {
    return null;
  }
  const time = `${hour % 12 || 12}:${String(minute).padStart(2, '0')} ${
    hour < 12 ? 'AM' : 'PM'
  }`;
  return `${days} at ${time}`;
}

export function describeCadence(cronExpression?: string | null): string | null {
  const trimmed = cronExpression?.trim();
  if (!trimmed) {
    return null;
  }

  const preset = WORKFLOW_SCHEDULE_PRESETS.find(
    (candidate) => candidate.cron === trimmed,
  );
  return preset?.label ?? describeCustomCron(trimmed) ?? trimmed;
}

/**
 * Surface the actionable message the API sends for invalid cadence input
 * (NestJS error body or JSON:API error document) instead of a generic string.
 */
export function extractScheduleErrorMessage(
  cause: unknown,
  fallback: string,
): string {
  if (cause instanceof Error && cause.message) {
    return cause.message;
  }

  if (cause && typeof cause === 'object') {
    const record = cause as Record<string, unknown>;
    if (typeof record.message === 'string' && record.message) {
      return record.message;
    }
    if (
      Array.isArray(record.message) &&
      typeof record.message[0] === 'string'
    ) {
      return record.message[0];
    }
    if (Array.isArray(record.errors) && record.errors.length > 0) {
      const detail = (record.errors[0] as Record<string, unknown>)?.detail;
      if (typeof detail === 'string' && detail) {
        return detail;
      }
    }
  }

  return fallback;
}
