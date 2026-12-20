import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

import RunStatsStrip from './RunStatsStrip';

const stats = {
  active: 2,
  completed: 1200,
  failed: 4,
  total: 1206,
  completedToday: 0,
  failedToday: 0,
  totalCredits: 5500,
};

describe('RunStatsStrip', () => {
  it('accounts for cancellations across all result pages', () => {
    render(
      <RunStatsStrip isLoading={false} stats={{ ...stats, total: 1211 }} />,
    );
    expect(
      screen.getByText('Cancelled').closest('[data-testid="metric-card"]'),
    ).toHaveTextContent('5');
  });
  it('renders loading placeholders for every execution stat', () => {
    render(<RunStatsStrip isLoading stats={stats} />);

    expect(screen.getByText('Total')).toBeVisible();
    expect(screen.getByText('Active')).toBeVisible();
    expect(screen.queryByText('Credits')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(5);
  });

  it('renders formatted execution stats', () => {
    render(<RunStatsStrip isLoading={false} stats={stats} />);

    expect(screen.getByText('1,206')).toBeVisible();
    expect(screen.getByText('1,200')).toBeVisible();
    expect(screen.queryByText('5,500')).not.toBeInTheDocument();
    expect(document.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
  });

  it('shows one degraded note below the tiles, not a sentence inside each', () => {
    render(<RunStatsStrip isLoading={false} isStatsDegraded stats={stats} />);

    expect(
      screen.getAllByText('Statistics may be outdated; retrying.'),
    ).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Statistics may be outdated; retrying.',
    );
  });

  it('renders no degraded note when stats are fresh', () => {
    render(<RunStatsStrip isLoading={false} stats={stats} />);

    expect(
      screen.queryByText('Statistics may be outdated; retrying.'),
    ).not.toBeInTheDocument();
  });
});
