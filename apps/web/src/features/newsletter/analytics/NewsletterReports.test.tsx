import type { DateRange } from '@genfeedai/contracts/interfaces/utils/date.interface';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import NewsletterReports from './NewsletterReports';

const mocks = vi.hoisted(() => ({ provider: vi.fn(), replace: vi.fn() }));
vi.mock('@contexts/analytics/analytics-context', () => ({
  AnalyticsProvider: (props: unknown) => {
    mocks.provider(props);
    return null;
  },
  useAnalyticsContext: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () =>
    new URLSearchParams(
      'startDate=2026-01-01&endDate=2026-01-07&source=legacy',
    ),
  usePathname: () => '/acme/brand/newsletter/analytics',
  useRouter: () => ({ replace: mocks.replace }),
}));

describe('Newsletter analytics deep links', () => {
  it('restores date filters and preserves unrelated query parameters when dates change', () => {
    render(<NewsletterReports />);
    const props = mocks.provider.mock.calls[0][0] as {
      restoredDateRange: DateRange;
      onDateRangeChange: (range: DateRange) => void;
    };
    expect(props.restoredDateRange.startDate?.toISOString()).toContain(
      '2026-01-01',
    );
    expect(props.restoredDateRange.endDate?.toISOString()).toContain(
      '2026-01-07',
    );
    props.onDateRangeChange({
      startDate: new Date('2026-01-02T00:00:00Z'),
      endDate: new Date('2026-01-08T00:00:00Z'),
    });
    expect(mocks.replace).toHaveBeenCalledWith(
      '/acme/brand/newsletter/analytics?startDate=2026-01-02&endDate=2026-01-08&source=legacy',
      { scroll: false },
    );
  });
});
