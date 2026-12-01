import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import OverviewPage from './overview-page';

vi.mock('next/dynamic', () => ({
  default: () =>
    function DynamicStub() {
      return null;
    },
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../tests/next-intl.stub'
  );

  return { useTranslations: translateFromCatalog };
});

vi.mock('@/hooks/data/analytics/use-admin-stats/use-admin-stats', () => ({
  useAdminStats: () => ({
    isError: false,
    isLoading: false,
    isRefreshing: false,
    leaderboard: [
      {
        growth: 100,
        organization: { id: 'org-1', logo: '', name: 'Acme Inc' },
        rank: 1,
        totalPosts: 8,
      },
    ],
    refresh: vi.fn(),
    stats: {
      activeBots: 0,
      activeWorkflows: 146,
      pendingPosts: 1,
      recentActivities: 0,
      totalBrands: 111,
      totalModels: 307,
      totalOrganizations: 88,
      totalPosts: 140,
      totalSubscriptions: 3,
      totalUsers: 93,
    },
    timeseries: [],
  }),
}));

describe('Admin overview page', () => {
  it.each([
    ['Total Users', '93'],
    ['Organizations', '88'],
    ['Active Brands', '111'],
    ['Subscriptions', '3'],
    ['Total Posts', '140'],
    ['Pending Posts', '1'],
    ['Active Workflows', '146'],
    ['AI Models', '307'],
  ])('shows %s as a tile in the one stats grid', (label, value) => {
    render(<OverviewPage />);

    const tile = screen.getByText(label).closest('[data-testid="metric-card"]');

    expect(tile).toHaveTextContent(value);
  });

  it.each([
    'Quick Stats',
    'Quick Actions',
    'Running Bots',
    'Recent Activities',
    'Operational Snapshot',
    'Command Deck',
    'Performance Trend',
    'Volume Ranking',
  ])('does not show %s', (text) => {
    render(<OverviewPage />);

    expect(screen.queryByText(text)).not.toBeInTheDocument();
  });

  it('puts the Top organizations title and View all above the list', () => {
    render(<OverviewPage />);

    expect(
      screen.getByRole('heading', { name: 'Top organizations' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      '/admin/customers/organizations',
    );
    expect(screen.getByRole('link', { name: /Acme Inc/ })).toHaveAttribute(
      'href',
      '/admin/customers/organizations/org-1',
    );
  });
});
