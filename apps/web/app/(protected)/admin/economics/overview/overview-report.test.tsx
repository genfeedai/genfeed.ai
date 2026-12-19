import type { IEconomicsOverviewReport } from '@genfeedai/contracts/interfaces';
import { render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';
import EconomicsOverviewReport from './overview-report';

const totals = {
  activeOrganizations: 3,
  creditsConsumed: 2_000,
  creditValueUsd: 20,
  creditsPurchased: 5_000,
  grossMarginPercent: 80,
  grossMarginUsd: 16,
  llmCalls: 10,
  llmCostUsd: 1.25,
  mediaCostUsd: 2.75,
  mediaGenerations: 4,
  payingOrganizations: 1,
  pricingMarginPercent: 80,
  pricingMarginUsd: 16,
  providerCostUsd: 4,
  revenueEvents: 2,
  revenueUsd: 20,
};

const report: IEconomicsOverviewReport = {
  daily: [
    {
      creditValueUsd: 1,
      date: '2026-09-01',
      llmCostUsd: 0.5,
      mediaCostUsd: 0,
      revenueUsd: 10,
    },
  ],
  from: '2026-09-01',
  previousFrom: '2026-08-02',
  previousTo: '2026-08-31',
  previousTotals: { ...totals, revenueUsd: 0, creditValueUsd: 10 },
  to: '2026-09-30',
  totals,
};

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

vi.mock('../use-economics-report', () => ({
  useEconomicsReport: vi.fn(() => ({
    data: report,
    error: null,
    isFetching: false,
    isLoading: false,
    periodDays: '30',
    refetch: vi.fn(),
    setPeriodDays: vi.fn(),
  })),
}));

vi.mock('@/components/analytics/charts/series/series-chart', () => ({
  SeriesChart: ({ ariaLabel }: { ariaLabel: string }) => (
    <div role="img" aria-label={ariaLabel} />
  ),
}));

describe('EconomicsOverviewReport', () => {
  it('shows revenue, cost and both margins against the previous period', () => {
    render(<EconomicsOverviewReport />);

    expect(screen.getByText('Revenue')).toBeInTheDocument();
    expect(screen.getAllByText('$20.00').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Gross margin · 80.0%')).toBeInTheDocument();
    expect(screen.getByText('Pricing margin · 80.0%')).toBeInTheDocument();
    expect(screen.getByText('+100%')).toBeInTheDocument();
    expect(screen.getByText('vs $10.00')).toBeInTheDocument();
  });

  it('shows credits burned against credits purchased on one tile', () => {
    render(<EconomicsOverviewReport />);

    const tile = screen
      .getByText('Credits burned / purchased', { selector: 'p' })
      .closest('[data-testid="metric-card"]') as HTMLElement;
    expect(within(tile).getByText('2,000 / 5,000')).toBeInTheDocument();
  });

  it('leaves no tile alone on the last row with three or more columns', () => {
    render(<EconomicsOverviewReport />);

    const grid = screen.getByTestId('metric-card-grid')
      .firstElementChild as HTMLElement;
    const tileCount = within(grid).getAllByTestId('metric-card').length;
    const columnSteps = [...grid.className.matchAll(/grid-cols-(\d)/g)]
      .map((match) => Number(match[1]))
      .filter((columns) => columns > 2);

    expect(columnSteps.length).toBeGreaterThan(0);
    for (const columns of columnSteps) {
      expect(tileCount % columns).not.toBe(1);
    }
  });

  it('draws the revenue and credit charts', () => {
    render(<EconomicsOverviewReport />);

    expect(
      screen.getByRole('img', { name: 'Revenue and provider cost per day' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('img', {
        name: 'Credit value consumed and provider cost per day',
      }),
    ).toBeInTheDocument();
  });
});
