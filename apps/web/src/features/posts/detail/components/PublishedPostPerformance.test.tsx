import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublishedPostPerformance from './PublishedPostPerformance';

const state = vi.hoisted(() => ({
  query: {
    data: undefined as unknown,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  },
  options: undefined as unknown,
}));
vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: (options: unknown) => {
    state.options = options;
    return state.query;
  },
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ organizationId: 'org', brandId: 'brand' }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/org/brand${path}` }),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () =>
    new URLSearchParams('startDate=2026-01-01&endDate=2026-01-07'),
}));
vi.mock('./PostDetailAnalytics', () => ({
  default: ({ stats }: { stats: Array<{ label: string; value: string }> }) => (
    <div>
      {stats.map((stat) => (
        <p key={stat.label}>
          {stat.label}: {stat.value}
        </p>
      ))}
    </div>
  ),
}));

beforeEach(() => {
  state.query = {
    data: undefined,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  };
});
describe('published destination performance', () => {
  it('keeps observed zero, impressions and partial destination coverage distinct', async () => {
    state.query.data = {
      overview: {
        totalViews: 0,
        totalEngagement: 2,
        totalImpressions: 800,
        viewDestinations: 1,
        coveredDestinations: 1,
        publishedDestinations: 2,
        eligibleDestinations: 2,
      },
      destinations: [
        {
          postId: 'post',
          platform: 'instagram',
          totalViews: 0,
          measuredAt: '2026-01-06',
        },
        { postId: 'other', platform: 'youtube', totalViews: null },
      ],
    };
    render(<PublishedPostPerformance postId="post" />);
    expect(screen.getByText('Views: 0')).toBeVisible();
    expect(screen.getByText(/1 of 2 destinations/)).toHaveTextContent(
      'Impressions: 800',
    );
    expect(screen.getByText(/youtube · Views unavailable/)).toBeVisible();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      '/org/brand/analytics/posts?postId=post&startDate=2026-01-01&endDate=2026-01-07',
    );
    const service = {
      getOverview: vi.fn().mockResolvedValue({}),
      getTopContent: vi.fn().mockResolvedValue([]),
    };
    await (
      state.options as { queryFn: (service: unknown) => Promise<unknown> }
    ).queryFn(service);
    expect(service.getOverview).toHaveBeenCalledWith({
      organizationId: 'org',
      brandId: 'brand',
      postId: 'post',
      startDate: '2026-01-01',
      endDate: '2026-01-07',
    });
  });
  it('shows an explicit load failure and retry', () => {
    state.query.isError = true;
    render(<PublishedPostPerformance postId="post" />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Couldn’t load performance',
    );
    screen.getByRole('button', { name: 'Retry' }).click();
    expect(state.query.refetch).toHaveBeenCalled();
    expect(screen.queryByText('Views: 0')).not.toBeInTheDocument();
  });
});
