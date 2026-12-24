import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Platform } from '@genfeedai/contracts';
import type { OutlierLibraryPostResponse } from '@genfeedai/contracts/interfaces';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  brandNiche: null as string | null,
  listPosts: vi.fn(),
  openRemix: vi.fn().mockResolvedValue(undefined),
  params: {} as Record<string, string>,
  posts: [] as OutlierLibraryPostResponse[],
  refetch: vi.fn(),
  setSearch: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useFormatter: () => ({
      dateTime: (value: Date) => value.toISOString().slice(0, 10),
    }),
    useTranslations: translateFromCatalog,
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: 'brand-1' }),
}));

vi.mock('@hooks/auth/use-authed-query/use-authed-query', () => ({
  useAuthedQuery: (options: {
    queryFn: (
      service: {
        getPreferences: () => Promise<unknown>;
        listPosts: typeof mocks.listPosts;
      },
      signal: AbortSignal,
    ) => Promise<unknown>;
    queryKey: readonly unknown[];
  }) => {
    if (options.queryKey[1] === 'brand-niche') {
      return { data: mocks.brandNiche };
    }
    void options.queryFn(
      { getPreferences: vi.fn(), listPosts: mocks.listPosts },
      new AbortController().signal,
    );
    return {
      data: {
        docs: mocks.posts,
        limit: 100,
        page: 1,
        total: mocks.posts.length,
      },
      isError: false,
      isFetching: false,
      isLoading: false,
      refetch: mocks.refetch,
    };
  },
}));

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () => ({ openRemix: mocks.openRemix }),
}));

vi.mock('@/features/research/work-surface/ResearchWorkSurfaceProvider', () => ({
  useResearchQueryState: () => ['', mocks.setSearch],
  useResearchSearchParamState: ({
    defaultValue,
    key,
  }: {
    defaultValue: string;
    key: string;
  }) => [mocks.params[key] ?? defaultValue, vi.fn()],
}));

vi.mock('@/components/analytics/trends/social-media-player', () => ({
  default: ({ sourceUrl }: { sourceUrl?: string | null }) => (
    <p>Player at {sourceUrl}</p>
  ),
}));

import TrendsOutliers from '@/features/trends/outliers/trends-outliers';

function post(
  id: string,
  overrides: Partial<OutlierLibraryPostResponse> = {},
): OutlierLibraryPostResponse {
  return {
    captionExcerpt: `Caption ${id}`,
    comments: null,
    countsReadAt: '2026-11-27T06:00:00.000Z',
    coverUrl: null,
    creator: {
      avatarUrl: null,
      displayName: null,
      followersCount: null,
      handle: `creator-${id}`,
      id: `creator-${id}`,
      nicheTags: [],
      postedBy: null,
    },
    externalId: id,
    format: null,
    hashtags: [],
    id,
    likes: null,
    medianViews: 1_000,
    outlierRatio: 12,
    outlierTier: 'breakout',
    platform: Platform.TIKTOK,
    publishedAt: '2026-11-20T09:00:00.000Z',
    sampleSize: 20,
    saves: null,
    shares: null,
    soundId: null,
    url: `https://www.tiktok.com/@creator-${id}/video/7300000000000000000`,
    views: 12_000,
    ...overrides,
  };
}

describe('TrendsOutliers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.params = {};
    mocks.brandNiche = null;
    mocks.posts = [
      post('a'),
      post('b', {
        outlierRatio: 4,
        outlierTier: 'outlier',
        platform: Platform.INSTAGRAM,
        url: 'https://www.instagram.com/reel/Cabc123/',
      }),
    ];
    mocks.listPosts.mockResolvedValue(undefined);
  });

  it('lists each outlier with its multiple, typical post and sample size', () => {
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    const row = screen.getByRole('row', { name: /Caption a/ });
    expect(within(row).getByText('12x')).toBeInTheDocument();
    expect(within(row).getByText('12.0k')).toBeInTheDocument();
    expect(within(row).getByText('1.0k (20)')).toBeInTheDocument();
    expect(
      screen.getByText(/the median of their last 20 posts/),
    ).toBeInTheDocument();
  });

  it('counts one outlier in the singular', () => {
    mocks.posts = [post('a')];
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    expect(screen.getByText('1 outlier')).toBeInTheDocument();
  });

  it('reloads the outliers from the Refresh button', () => {
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it('opens a row in its platform player with the read date, and remixes it from the library post', () => {
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('row', { name: /Caption a/ }));

    expect(
      screen.getByText(
        'Player at https://www.tiktok.com/@creator-a/video/7300000000000000000',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Numbers read on 2026-11-27/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open original' })).toHaveAttribute(
      'href',
      'https://www.tiktok.com/@creator-a/video/7300000000000000000',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remix for my brand' }));
    expect(mocks.openRemix).toHaveBeenCalledWith({
      kind: 'outlier_post',
      outlierPostId: 'a',
    });
  });

  it('shows an X post as its text and creator, with no player and a way to the original', () => {
    mocks.posts = [
      post('x', {
        captionExcerpt: 'We deleted half the product and sales went up',
        platform: Platform.TWITTER,
        url: 'https://x.com/creator-x/status/1990000000000000000',
      }),
    ];
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('row', { name: /We deleted half/ }));

    expect(screen.queryByText(/^Player at/)).not.toBeInTheDocument();
    const quote = screen.getByRole('figure');
    expect(
      within(quote).getByText('We deleted half the product and sales went up'),
    ).toBeInTheDocument();
    expect(within(quote).getByText('@creator-x')).toBeInTheDocument();
    expect(screen.getByText(/X posts open on X/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open original' })).toHaveAttribute(
      'href',
      'https://x.com/creator-x/status/1990000000000000000',
    );
  });

  it('asks the server for one platform only when exactly one is chosen', () => {
    mocks.params = { platform: 'instagram', tier: 'outlier,breakout' };
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    expect(mocks.listPosts).toHaveBeenCalledWith(
      { limit: 100, page: 1, platform: 'instagram' },
      expect.any(AbortSignal),
    );
  });

  it('never sends a platform the library does not list to the server', () => {
    mocks.params = { platform: 'youtube' };
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    expect(mocks.listPosts).toHaveBeenCalledWith(
      { limit: 100, page: 1 },
      expect.any(AbortSignal),
    );
  });

  it('sends the niche, type and account size a person chose, and nothing for an unknown value', () => {
    mocks.params = {
      niche: 'pets,food,astrology',
      size: 'micro',
      type: 'reel,post',
    };
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    expect(mocks.listPosts).toHaveBeenCalledWith(
      {
        accountSize: ['micro'],
        limit: 100,
        niche: ['pets', 'food'],
        page: 1,
        type: ['reel', 'post'],
      },
      expect.any(AbortSignal),
    );
  });

  it('asks for brands or creators only when exactly one is chosen', () => {
    mocks.params = { postedBy: 'brand' };
    const { unmount } = render(<TrendsOutliers onSourceChange={vi.fn()} />);
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, page: 1, postedBy: 'brand' },
      expect.any(AbortSignal),
    );
    unmount();

    mocks.params = { postedBy: 'creator,brand' };
    render(<TrendsOutliers onSourceChange={vi.fn()} />);
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, page: 1 },
      expect.any(AbortSignal),
    );
  });

  it('starts on the brand’s own niche, and a cleared niche stays cleared', () => {
    mocks.brandNiche = 'beauty';
    const { unmount } = render(<TrendsOutliers onSourceChange={vi.fn()} />);
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, niche: ['beauty'], page: 1 },
      expect.any(AbortSignal),
    );
    unmount();

    mocks.params = { niche: 'all' };
    render(<TrendsOutliers onSourceChange={vi.fn()} />);
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, page: 1 },
      expect.any(AbortSignal),
    );
  });

  it('shows each creator’s niche in its own column, and a dash when there is none', () => {
    mocks.posts = [
      post('niched', {
        creator: {
          avatarUrl: null,
          displayName: null,
          followersCount: 12_000,
          handle: 'dogperson',
          id: 'c1',
          nicheTags: ['pets'],
          postedBy: null,
        },
      }),
      post('plain'),
    ];
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    expect(
      within(screen.getByRole('row', { name: /Caption niched/ })).getByText(
        'Pets',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByRole('row', { name: /Caption plain/ })).getByText('–'),
    ).toBeInTheDocument();
  });

  it('shows what the server returned and hides the original link when the stored link is not a web page', () => {
    mocks.posts = [post('bad', { url: 'javascript:alert(1)' })];
    render(<TrendsOutliers onSourceChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('row', { name: /Caption bad/ }));

    expect(
      screen.getByRole('button', { name: 'Remix for my brand' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open original' }),
    ).not.toBeInTheDocument();
  });
});
