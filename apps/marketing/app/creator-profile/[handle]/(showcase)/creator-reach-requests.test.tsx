import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CreatorProfile } from './creator-view';
import CreatorProfilePage from './page';

const { get } = vi.hoisted(() => ({ get: vi.fn() }));

vi.mock('@data/profile-claim', () => ({
  fetchProfileClaimable: async () => false,
}));
vi.mock('@data/public-views', () => ({ trackPublicView: async () => null }));
vi.mock('@services/core/interceptor.service', () => ({
  HTTPBaseService: class {
    instance = { get };
  },
}));

const totals = { engagements: 12, followers: null, views: 300 };
const analyticsPath = 'brands/brand-1/analytics';
const reachPath = 'brands/brand-1/reach';

async function renderProfile(
  analytics: 'enabled' | 'hidden' | 'failed',
  reachAvailable = true,
) {
  get.mockReset().mockImplementation(async (path: string) => {
    if (path === 'brands/slug') {
      return {
        data: {
          data: {
            id: 'brand-1',
            type: 'brands',
            attributes: { label: 'Acme', slug: 'acme' },
          },
        },
      };
    }
    if (path === analyticsPath) {
      if (analytics === 'failed') throw new Error('analytics unavailable');
      return {
        data: {
          data: analytics === 'hidden' ? null : { platforms: [], totals },
        },
      };
    }
    if (path === reachPath) {
      if (!reachAvailable) throw new Error('reach unavailable');
      return { data: { data: totals } };
    }
    return { data: { data: [] } };
  });

  const element = await CreatorProfilePage({
    params: Promise.resolve({ handle: 'acme' }),
  });
  render(await CreatorProfile(element.props));
  return get.mock.calls
    .map(([path]) => path)
    .filter((path) => /\/(analytics|reach)$/.test(path));
}

describe('creator profile public reach requests', () => {
  it('shows the same public totals and link with one analytics read', async () => {
    const reads = await renderProfile('enabled');
    const reach = screen.getByTestId('creator-reach');
    expect(reach).toHaveTextContent('300 views');
    expect(reach).toHaveTextContent('12 engagements');
    expect(reach).not.toHaveTextContent('followers');
    expect(screen.getByRole('link', { name: 'Analytics' })).toHaveAttribute(
      'href',
      '/@acme/analytics',
    );
    expect(reads).toEqual([analyticsPath]);
  });

  it('keeps hidden analytics private even if reach could serve stale totals', async () => {
    const reads = await renderProfile('hidden');
    expect(screen.queryByTestId('creator-reach')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(reads).toEqual([analyticsPath]);
  });

  it('falls back to public reach only if analytics fails', async () => {
    const reads = await renderProfile('failed');
    expect(screen.getByTestId('creator-reach')).toHaveTextContent('300 views');
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(reads).toEqual([analyticsPath, reachPath]);
  });

  it('keeps the profile when both public reads fail', async () => {
    const reads = await renderProfile('failed', false);
    expect(screen.getByText('Nothing here yet')).toBeVisible();
    expect(screen.queryByTestId('creator-reach')).toBeNull();
    expect(screen.queryByRole('link', { name: 'Analytics' })).toBeNull();
    expect(reads).toEqual([analyticsPath, reachPath]);
  });
});
