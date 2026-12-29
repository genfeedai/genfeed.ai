import { render, screen } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PublishedPostPerformance from './PublishedPostPerformance';

vi.mock('next-intl', async () => ({
  useLocale: () => 'en',
  useTranslations: (await import('@app-tests/next-intl.stub'))
    .translateFromCatalog,
}));

const state = vi.hoisted(() => ({
  search: 'startDate=2026-01-01&endDate=2026-01-07',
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
  useSearchParams: () => new URLSearchParams(state.search),
}));
vi.mock('./PostDetailAnalytics', () => ({
  default: ({
    stats,
  }: {
    stats: Array<{ label: string; unavailableLabel?: string; value: string }>;
  }) => (
    <div>
      {stats.map((stat) => (
        <p key={stat.label}>
          {stat.label}: {stat.unavailableLabel ?? stat.value}
        </p>
      ))}
    </div>
  ),
}));

beforeEach(() => {
  state.search = 'startDate=2026-01-01&endDate=2026-01-07';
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
    expect(
      screen.getByText(metaLineText(/youtube · Views unavailable/)),
    ).toBeVisible();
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
  it('marks views as unavailable when no destination reports them', () => {
    state.query.data = {
      overview: {
        totalViews: 0,
        totalEngagement: 2,
        totalImpressions: null,
        viewDestinations: 0,
        coveredDestinations: 1,
        publishedDestinations: 1,
        eligibleDestinations: 1,
      },
      destinations: [],
    };
    render(<PublishedPostPerformance postId="post" />);
    expect(screen.getByText('Views: Unavailable')).toBeVisible();
    expect(screen.getByText('Engagement: 2')).toBeVisible();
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
  it('binds query identity, both reads and the return URL to network and account', async () => {
    state.search += '&platform=twitter&credentialId=caccount000000000000000001';
    render(<PublishedPostPerformance postId="outside-top-50" />);
    const service = {
      getOverview: vi.fn().mockResolvedValue({}),
      getTopContent: vi.fn().mockResolvedValue([]),
    };
    const options = state.options as {
      queryKey: unknown[];
      queryFn: (service: unknown) => Promise<unknown>;
    };
    await options.queryFn(service);
    const selected = expect.objectContaining({
      platform: 'twitter',
      credentialId: 'caccount000000000000000001',
      postId: 'outside-top-50',
    });
    expect(service.getOverview).toHaveBeenCalledWith(selected);
    expect(service.getTopContent).toHaveBeenCalledWith(selected);
    expect(options.queryKey).toEqual(
      expect.arrayContaining(['twitter', 'caccount000000000000000001']),
    );
    expect(screen.getByText(/twitter · caccount/)).toBeVisible();
    expect(screen.getByRole('link')).toHaveAttribute(
      'href',
      '/org/brand/analytics/posts?postId=outside-top-50&startDate=2026-01-01&endDate=2026-01-07&platform=twitter&credentialId=caccount000000000000000001',
    );
  });
  it('disables invalid account selections rather than requesting all accounts', () => {
    state.search += '&credentialId=invalid';
    render(<PublishedPostPerformance postId="post" />);
    expect((state.options as { enabled: boolean }).enabled).toBe(false);
    expect(screen.getByRole('alert')).toHaveTextContent('selection is invalid');
  });
});
