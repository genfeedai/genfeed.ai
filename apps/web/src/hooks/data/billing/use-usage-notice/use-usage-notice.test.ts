import type { UsageShare } from '@genfeedai/props/ui/feedback/usage-bar.props';
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useUsageNotice } from './use-usage-notice';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock(
  '@genfeedai/hooks/ui/use-viewer-time-zone/use-viewer-time-zone',
  () => ({ useViewerTimeZone: () => 'UTC' }),
);

function notice(usage: Partial<UsageShare>) {
  return renderHook(() =>
    useUsageNotice({
      direction: 'used',
      percent: 100,
      period: 'week',
      resetAt: '2026-11-23T08:27:00.000Z',
      status: 'empty',
      ...usage,
    }),
  ).result.current;
}

describe('useUsageNotice', () => {
  // The reset date shows its time only within the current year.
  beforeEach(() => {
    vi.useFakeTimers({
      now: new Date('2026-11-20T12:00:00.000Z'),
      toFake: ['Date'],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('names the weekly limit, when it resets and what to do', () => {
    expect(notice({})).toEqual({
      label: 'Weekly limit reached',
      message:
        "You've reached your weekly limit. It resets Nov 23, 8:27 AM. Upgrade your plan or add extra usage to keep going.",
    });
  });

  it('promises no reset when the plan is ending', () => {
    expect(notice({ period: 'year', resetAt: null })?.message).toBe(
      "You've reached your yearly limit. Upgrade your plan or add extra usage to keep going.",
    );
  });

  it('says how much is used before the limit', () => {
    expect(notice({ percent: 83, status: 'low' })?.message).toBe(
      "You've used 83% of your weekly limit. It resets Nov 23, 8:27 AM.",
    );
  });

  it('does not blame the limit when extra usage is what runs low', () => {
    expect(notice({ hasExtraUsage: true, status: 'low' })?.message).toBe(
      'Top up so generations and automations do not get blocked.',
    );
  });

  it('keeps the general text without a plan', () => {
    expect(notice({ period: undefined })?.label).toBe('No usage left');
  });

  it('is silent while there is enough usage or the balance is unknown', () => {
    expect(notice({ status: 'healthy' })).toBeNull();
    expect(notice({ status: 'unknown' })).toBeNull();
  });
});
