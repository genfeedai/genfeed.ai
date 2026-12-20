import type {
  ICreditsBreakdown,
  UsagePeriod,
} from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWeeklyUsageWarning } from './use-weekly-usage-warning';

const { brand, warning } = vi.hoisted(() => ({
  brand: { organizationId: 'org_1' },
  warning: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brand,
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ warning }) },
}));

const THIS_WEEK = '2026-11-23T08:27:00.000Z';
const NEXT_WEEK = '2026-11-30T08:27:00.000Z';

function openPage({
  extraUsageUsd = 0,
  percentUsed = 85,
  period = 'week',
  resetsAt = THIS_WEEK,
  total = 70,
}: {
  extraUsageUsd?: number;
  percentUsed?: number;
  period?: UsagePeriod;
  resetsAt?: string;
  total?: number;
} = {}) {
  const creditsBreakdown = {
    total,
    usage: { extraUsageUsd, included: { percentUsed, period, resetsAt } },
  } as ICreditsBreakdown;

  renderHook(() => useWeeklyUsageWarning(creditsBreakdown)).unmount();
}

describe('useWeeklyUsageWarning', () => {
  beforeEach(() => {
    brand.organizationId = 'org_1';
    warning.mockClear();
    window.localStorage.clear();
  });

  it('warns once a week', () => {
    openPage();
    openPage({ percentUsed: 92 });
    expect(warning.mock.calls).toEqual([
      [expect.stringMatching(/^You've used 85% of your weekly limit\./)],
    ]);

    openPage({ resetsAt: NEXT_WEEK });
    expect(warning).toHaveBeenCalledTimes(2);
  });

  it('warns each organization separately', () => {
    openPage();
    brand.organizationId = 'org_2';
    openPage();

    expect(warning).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['below 80%', { percentUsed: 79 }],
    ['when the limit is already reached', { percentUsed: 100, total: 0 }],
    ['when extra usage is left', { extraUsageUsd: 5, total: 570 }],
    ['for a monthly plan', { period: 'month' as const }],
  ])('stays silent %s', (_case, usage) => {
    openPage(usage);
    expect(warning).not.toHaveBeenCalled();
  });

  it('stays silent when the browser refuses storage, rather than repeat', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
    });
    openPage();
    vi.unstubAllGlobals();

    expect(warning).not.toHaveBeenCalled();
  });
});
