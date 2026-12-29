import { describe, expect, it } from 'vitest';

import {
  CUSTOM_CADENCE_VALUE,
  describeCadence,
  extractScheduleErrorMessage,
  formatNextRunAt,
  resolveCadencePresetValue,
  WORKFLOW_SCHEDULE_PRESETS,
} from './schedule-cadence';

describe('resolveCadencePresetValue', () => {
  it('resolves a preset cron to its preset value', () => {
    expect(resolveCadencePresetValue('0 9 * * 1-5')).toBe('0 9 * * 1-5');
  });

  it('resolves a non-preset cron to the custom sentinel', () => {
    expect(resolveCadencePresetValue('15 7 * * 3')).toBe(CUSTOM_CADENCE_VALUE);
  });

  it('resolves an empty expression to an empty selection', () => {
    expect(resolveCadencePresetValue('   ')).toBe('');
  });
});

describe('formatNextRunAt', () => {
  it('formats a 9:00 AM UTC instant in the workflow timezone, not the viewer zone', () => {
    expect(formatNextRunAt('2026-08-19T09:00:00.000Z', 'UTC')).toBe(
      '9:00 AM UTC',
    );
  });

  it('formats the same instant in Europe/Malta as 11:00 AM', () => {
    expect(formatNextRunAt('2026-08-19T09:00:00.000Z', 'Europe/Malta')).toMatch(
      /^11:00 AM/,
    );
  });

  it('returns null for a missing or invalid instant', () => {
    expect(formatNextRunAt(null, 'UTC')).toBeNull();
    expect(formatNextRunAt('not-a-date', 'UTC')).toBeNull();
  });
});

describe('describeCadence', () => {
  it('returns the preset label for a preset cron', () => {
    for (const preset of WORKFLOW_SCHEDULE_PRESETS) {
      expect(describeCadence(preset.cron)).toBe(preset.label);
    }
  });

  it.each([
    ['*/15 * * * *', 'Every 15 minutes'],
    ['0 * * * *', 'Every hour'],
    ['30 * * * *', 'Every hour at :30'],
    ['0 */6 * * *', 'Every 6 hours'],
    ['5 */6 * * *', 'Every 6 hours at :05'],
    ['30 0 * * *', 'Every day at 12:30 AM'],
    ['0 14 * * 1-5', 'Weekdays at 2:00 PM'],
    ['15 7 * * 3', 'Wednesdays at 7:15 AM'],
    ['0 8 * * 1,4', 'Mondays and Thursdays at 8:00 AM'],
    ['0 8 * * 7', 'Sundays at 8:00 AM'],
    ['0 8 22 * *', 'Monthly on the 22nd at 8:00 AM'],
    ['0 8 11 * *', 'Monthly on the 11th at 8:00 AM'],
  ])('says custom cron %s in words', (cron, label) => {
    expect(describeCadence(cron)).toBe(label);
  });

  it.each([
    // Steps that restart each hour or day do not repeat evenly.
    '*/7 * * * *',
    '0 */5 * * *',
    // Either day field matches in cron, so neither label alone is true.
    '0 8 1 * 1',
    '0 8 1 6 *',
    '0 9-17 * * *',
    '0 99 * * *',
  ])('shows cron %s as written when no short sentence is true', (cron) => {
    expect(describeCadence(cron)).toBe(cron);
  });

  it('returns null when no schedule is set', () => {
    expect(describeCadence(undefined)).toBeNull();
    expect(describeCadence(null)).toBeNull();
    expect(describeCadence('')).toBeNull();
  });
});

describe('extractScheduleErrorMessage', () => {
  it('reads the NestJS error body message', () => {
    expect(
      extractScheduleErrorMessage(
        { message: 'Invalid cron expression "boom"', statusCode: 400 },
        'fallback',
      ),
    ).toBe('Invalid cron expression "boom"');
  });

  it('reads the first entry of a message array', () => {
    expect(
      extractScheduleErrorMessage({ message: ['first', 'second'] }, 'fallback'),
    ).toBe('first');
  });

  it('reads a JSON:API error detail', () => {
    expect(
      extractScheduleErrorMessage(
        { errors: [{ detail: 'Invalid timezone "Mars/Olympus"' }] },
        'fallback',
      ),
    ).toBe('Invalid timezone "Mars/Olympus"');
  });

  it('reads an Error message', () => {
    expect(extractScheduleErrorMessage(new Error('nope'), 'fallback')).toBe(
      'nope',
    );
  });

  it('falls back for unknown shapes', () => {
    expect(extractScheduleErrorMessage(undefined, 'fallback')).toBe('fallback');
  });
});
