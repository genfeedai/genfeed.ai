import type { Brand } from '@models/organization/brand.model';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getPublicBrandBySlug = vi.hoisted(() => vi.fn());
const getPublicAnalytics = vi.hoisted(() => vi.fn());
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
);

vi.mock('next/navigation', () => ({ notFound }));
vi.mock('../creator-loader', () => ({
  getPublicAnalytics,
  getPublicBrandBySlug,
}));
vi.mock('@web-components/profile/ProfileSubscribe', () => ({
  default: () => null,
}));

const { default: CreatorAnalyticsPage } = await import('./page');

const brand = {
  id: 'brand-1',
  label: 'Vincent',
  slug: 'vincentshipsit',
  socials: [{ handle: 'vincent', platform: 'twitter' }],
};

const params = { params: Promise.resolve({ handle: 'vincentshipsit' }) };

describe('CreatorAnalyticsPage', () => {
  beforeEach(() => {
    getPublicBrandBySlug.mockReset();
    getPublicAnalytics.mockReset();
    notFound.mockClear();
  });

  it('shows the totals and one row per platform', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as unknown as Brand);
    getPublicAnalytics.mockResolvedValue({
      platforms: [
        { engagements: 40, followers: 1200, platform: 'twitter', views: 9000 },
        { engagements: 8, followers: null, platform: 'linkedin', views: 1000 },
      ],
      totals: { engagements: 48, followers: 1200, views: 10000 },
    });

    render(await CreatorAnalyticsPage(params));

    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'Analytics for Vincent',
    );
    expect(screen.getByText('Followers')).toBeTruthy();
    expect(screen.getByText('Views')).toBeTruthy();
    expect(screen.getByText('Engagements')).toBeTruthy();
    const rows = within(
      screen.getByRole('list', { name: 'Reach by platform' }),
    ).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent).toContain('@vincent');
    // A figure the platform never reported is a dash, not a zero.
    expect(rows[1]?.textContent).toContain('–');
  });

  it('is a 404 for a creator who turned Public analytics off', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as unknown as Brand);
    getPublicAnalytics.mockResolvedValue(null);

    await expect(CreatorAnalyticsPage(params)).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
  });

  it('is a 404 for an unknown handle', async () => {
    getPublicBrandBySlug.mockResolvedValue(null);

    await expect(CreatorAnalyticsPage(params)).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    expect(getPublicAnalytics).not.toHaveBeenCalled();
  });

  it('says so when nothing has been measured yet', async () => {
    getPublicBrandBySlug.mockResolvedValue(brand as unknown as Brand);
    getPublicAnalytics.mockResolvedValue({
      platforms: [],
      totals: { engagements: 0, followers: 0, views: 0 },
    });

    render(await CreatorAnalyticsPage(params));

    expect(screen.getByText('Nothing to show here')).toBeTruthy();
  });
});
