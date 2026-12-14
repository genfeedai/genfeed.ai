import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NewsletterAnalyticsPage from './NewsletterAnalyticsPage';

const mocks = vi.hoisted(() => ({
  isError: false,
  refetch: vi.fn(),
  data: {
    sends: [],
    totals: {},
    growth: [] as {
      date: string;
      subscribed: number;
      unsubscribed: number;
      net: number;
    }[],
    topLinks: [],
    sources: [] as { source: string; ref: string; label: string }[],
    recentActivity: [],
  },
}));
vi.mock('@contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: () => ({
    dateRange: {
      startDate: new Date('2026-12-01'),
      endDate: new Date('2026-12-07'),
    },
    refreshTrigger: 0,
  }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ brandId: 'brand-1' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/brand${path}` }),
}));
vi.mock('@/features/newsletter/hooks/use-newsletter-module', () => ({
  useNewsletterAnalytics: () => ({ ...mocks, isLoading: false }),
}));
vi.mock('@ui/kpi/kpi-section/KPISection', () => ({
  default: () => <div>Metrics</div>,
}));
vi.mock('@ui/display/table/Table', () => ({
  default: () => <div>Report table</div>,
}));
vi.mock('next-intl', async () => ({
  useTranslations: (await import('../../../../tests/next-intl.stub'))
    .translateFromCatalog,
}));

beforeEach(() => {
  mocks.isError = false;
  vi.clearAllMocks();
});
describe('Newsletter reports', () => {
  it('shows daily net growth with no sends', () => {
    mocks.data.growth = [
      { date: '2026-12-01', subscribed: 2, unsubscribed: 1, net: 1 },
    ];
    mocks.data.sources = [
      { source: 'article', ref: 'article-1', label: 'Field Notes' },
    ];
    try {
      render(<NewsletterAnalyticsPage />);
      const source = screen.getByRole('combobox', { name: 'Source' });
      fireEvent.change(source, { target: { value: 'article/article-1' } });
      expect(source).toHaveDisplayValue('Article · Field Notes');
      expect(screen.getByRole('figure', { name: 'Net growth' })).toBeVisible();
    } finally {
      mocks.data.growth = [];
      mocks.data.sources = [];
    }
  });
  it('offers authoring when there are no sends in the selected range', () => {
    render(<NewsletterAnalyticsPage />);
    expect(screen.getByText('No issues sent in this period')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Write issue' })).toHaveAttribute(
      'href',
      '/acme/brand/newsletter/write',
    );
  });
  it('renders an empty response without a render exception', () => {
    const data = mocks.data;
    // Generic API fixtures and empty responses may omit report collections.
    mocks.data = [] as unknown as typeof data;
    try {
      render(<NewsletterAnalyticsPage />);
      expect(screen.getByText('No issues sent in this period')).toBeVisible();
      expect(screen.getAllByText('Report table')).toHaveLength(4);
    } finally {
      mocks.data = data;
    }
  });
  it('offers retry on a failed report without showing an empty report', () => {
    mocks.isError = true;
    render(<NewsletterAnalyticsPage />);
    expect(
      screen.queryByText('No issues sent in this period'),
    ).not.toBeInTheDocument();
    expect(screen.queryByText('Report table')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(mocks.refetch).toHaveBeenCalled();
  });
});
