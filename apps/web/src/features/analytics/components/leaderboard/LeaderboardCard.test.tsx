import LeaderboardCard from '@/features/analytics/components/leaderboard/LeaderboardCard';
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@/../tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});

describe('LeaderboardCard', () => {
  it('puts the title and View all link above the listing', () => {
    render(
      <LeaderboardCard title="Top brands" viewAllHref="/brands">
        <p>Listing body</p>
      </LeaderboardCard>,
    );

    expect(screen.getByText('Top brands')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      '/brands',
    );
    expect(screen.getByText('Listing body')).toBeInTheDocument();
  });

  it('keeps the header as tall as one without a View all link', () => {
    render(
      <LeaderboardCard title="Top brands" viewAllHref="/brands">
        <p>Listing body</p>
      </LeaderboardCard>,
    );

    expect(screen.getByRole('link', { name: 'View all' })).toHaveClass(
      '-my-1.5',
    );
  });

  it('has no View all link without a destination', () => {
    render(
      <LeaderboardCard title="Top brands">
        <p>Listing body</p>
      </LeaderboardCard>,
    );

    expect(screen.queryByRole('link', { name: 'View all' })).toBeNull();
  });
});
