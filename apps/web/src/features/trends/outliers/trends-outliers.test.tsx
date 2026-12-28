import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { Platform } from '@genfeedai/contracts';
import type {
  NicheCaptionOpenings,
  OutlierFormats,
  OutlierLibraryPostResponse,
} from '@genfeedai/contracts/interfaces';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  brandNiche: null as string | null,
  formats: { analysedCount: 0, groups: [] } as OutlierFormats,
  openings: null as NicheCaptionOpenings | null,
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

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/demo${path}` }),
}));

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
        captionOpenings: mocks.openings,
        docs: mocks.posts,
        formats: mocks.formats,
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

const sourceFacet = {
  key: 'source',
  label: 'Source',
  onChange: vi.fn(),
  options: [{ label: 'Outliers', value: 'outliers' }],
  selection: 'single',
  value: 'outliers',
} as const;

function post(
  id: string,
  overrides: Partial<OutlierLibraryPostResponse> = {},
): OutlierLibraryPostResponse {
  return {
    breakdown: null,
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
    matchedNiche: null,
    medianViews: 1_000,
    nicheMatch: null,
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
    mocks.openings = null;
    mocks.formats = { analysedCount: 0, groups: [] };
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
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    const row = screen.getByRole('row', { name: /Caption a/ });
    expect(within(row).getByText('12x')).toBeInTheDocument();
    expect(within(row).getByText('12.0k')).toBeInTheDocument();
    expect(within(row).getByText('1.0k (20)')).toBeInTheDocument();
    expect(
      screen.getByText(/the median of their last 20 posts/),
    ).toBeInTheDocument();
  });

  it('lists formats and names the format of each watched post', () => {
    mocks.params = { videoFormat: 'demo,made_up' };
    mocks.formats = {
      analysedCount: 5,
      groups: [
        {
          creatorCount: 4,
          examples: [
            {
              caption: 'Edit',
              countsReadAt: '2026-12-26T00:00:00Z',
              creator: 'pixel',
              id: 'one',
              multiple: 11,
              url: 'https://example.test/one',
            },
          ],
          format: 'demo',
          medianMultiple: 11.2,
        },
      ],
    };
    const analysedAt = '2026-12-26T00:00:00Z';
    mocks.posts = [
      post('a', {
        breakdown: {
          analysedAt,
          format: 'demo',
          guess: { whyItWorks: 'The result comes first.' },
          seen: { opening: 'The result', pacing: 'Fast', structure: [] },
          status: 'analysed',
        },
      }),
      post('b', {
        breakdown: {
          analysedAt,
          format: null,
          guess: null,
          seen: null,
          status: 'not_analysed',
        },
      }),
      post('c'),
    ];
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    const formats = screen.getByRole('table', { name: 'Formats' });
    expect(within(formats).getByText('Demo')).toBeInTheDocument();
    expect(
      within(formats).getByRole('link', { name: '@pixel' }),
    ).toHaveAttribute('href', 'https://example.test/one');
    expect(screen.getByText(/AI watched 5 videos/)).toBeInTheDocument();
    const rowOf = (id: string) =>
      within(screen.getByRole('row', { name: new RegExp(`Caption ${id}`) }));
    expect(rowOf('a').getAllByText('Demo').length).toBeGreaterThan(0);
    expect(rowOf('b').getAllByText('Not analysed').length).toBeGreaterThan(0);
    expect(rowOf('c').queryByText('Not analysed')).toBeNull();
    expect(mocks.listPosts.mock.lastCall?.[0]).toMatchObject({
      videoFormat: ['demo'],
    });
  });

  it('says so when no format has enough creators', () => {
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);
    expect(
      screen.getByText(/No format appears across 3 different creators/),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table', { name: 'Formats' })).toBeNull();
  });

  it('distinguishes no niche from too few independent creators', () => {
    const { unmount } = render(
      <TrendsOutliers sourceFacet={sourceFacet} title="Trends" />,
    );
    expect(screen.getByText(/Choose one niche/)).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Browse topics and videos' }),
    ).toHaveAttribute('href', '/acme/demo/discovery/trends?source=trends');
    unmount();
    mocks.brandNiche = 'ai';
    mocks.openings = { groups: [], niche: 'ai' };
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);
    expect(
      screen.getByText(/No opening type appears across 3/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('table', { name: 'Caption openings' }),
    ).toBeNull();
  });

  it('offers topics and videos when the brand niche has no matching posts', () => {
    mocks.brandNiche = 'ai';
    mocks.posts = [];
    mocks.openings = { groups: [], niche: 'ai' };
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);
    expect(
      screen.getByText(/No outlier posts match AI with these filters/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Browse topics and videos' }),
    ).toHaveAttribute('href', '/acme/demo/discovery/trends?source=trends');
  });

  it('shows dated examples and tier colours, guarding external links', () => {
    mocks.params = { niche: 'ai' };
    mocks.posts = [
      post('a', { matchedNiche: 'ai', nicheMatch: 'post', views: 1_000_000 }),
      post('b', { matchedNiche: 'ai', nicheMatch: 'creator', views: 100_000 }),
    ];
    const example = {
      caption: '3 AI tools',
      countsReadAt: '2026-12-26T00:00:00Z',
      creator: 'pixel',
      id: 'one',
      multiple: 11,
      url: 'https://example.test/one',
    };
    mocks.openings = {
      niche: 'ai',
      groups: [
        {
          creatorCount: 3,
          examples: [
            example,
            {
              ...example,
              creator: 'bad',
              id: 'two',
              url: 'javascript:alert(1)',
            },
          ],
          formula: '[Number] ways to [result]',
          medianMultiple: 8.4,
          newestCountsReadAt: example.countsReadAt,
          oldestCountsReadAt: '2026-12-09T00:00:00Z',
          type: 'list',
        },
      ],
    };
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);
    const table = within(
      screen.getByRole('table', { name: 'Caption openings' }),
    );
    expect(table.getByText('[Number] ways to [result]')).toBeInTheDocument();
    expect(table.getByRole('link', { name: '@pixel' })).toHaveAttribute(
      'href',
      example.url,
    );
    expect(table.queryByRole('link', { name: '@bad' })).toBeNull();
    expect(table.getByText('8.4x').closest('[data-slot="badge"]')).toHaveClass(
      'text-info',
    );
    expect(screen.getByText('Post match')).toBeInTheDocument();
    expect(screen.getByText('Creator only')).toBeInTheDocument();
    expect(screen.getByText('1.0M').closest('[data-slot="badge"]')).toHaveClass(
      'text-success',
    );
    expect(
      screen.getByText('100.0k').closest('[data-slot="badge"]'),
    ).toHaveClass('text-info');
    const row = screen.getByRole('row', { name: /Caption a/ });
    expect(
      row.querySelector('time[datetime="2026-11-27T06:00:00.000Z"]'),
    ).toBeInTheDocument();
  });

  it('counts one outlier in the singular', () => {
    mocks.posts = [post('a')];
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    expect(screen.getByText('1 outlier')).toBeInTheDocument();
  });

  it('reloads the outliers from the Refresh button', () => {
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));

    expect(mocks.refetch).toHaveBeenCalledTimes(1);
  });

  it('opens a row in its platform player with the read date, and remixes it from the library post', () => {
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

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
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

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
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    expect(mocks.listPosts).toHaveBeenCalledWith(
      { limit: 100, page: 1, platform: 'instagram' },
      expect.any(AbortSignal),
    );
  });

  it('never sends a platform the library does not list to the server', () => {
    mocks.params = { platform: 'youtube' };
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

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
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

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
    const { unmount } = render(
      <TrendsOutliers sourceFacet={sourceFacet} title="Trends" />,
    );
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, page: 1, postedBy: 'brand' },
      expect.any(AbortSignal),
    );
    unmount();

    mocks.params = { postedBy: 'creator,brand' };
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, page: 1 },
      expect.any(AbortSignal),
    );
  });

  it('starts on the brand’s own niche, and a cleared niche stays cleared', () => {
    mocks.brandNiche = 'beauty';
    const { unmount } = render(
      <TrendsOutliers sourceFacet={sourceFacet} title="Trends" />,
    );
    expect(mocks.listPosts).toHaveBeenLastCalledWith(
      { limit: 100, niche: ['beauty'], page: 1 },
      expect.any(AbortSignal),
    );
    unmount();

    mocks.params = { niche: 'all' };
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);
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
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    expect(
      within(screen.getByRole('row', { name: /Caption niched/ })).getByText(
        'Pets',
      ),
    ).toBeInTheDocument();
    // One dash for the niche, one for the format nobody has read yet.
    expect(
      within(screen.getByRole('row', { name: /Caption plain/ })).getAllByText(
        '–',
      ),
    ).toHaveLength(2);
  });

  it('shows what the server returned and hides the original link when the stored link is not a web page', () => {
    mocks.posts = [post('bad', { url: 'javascript:alert(1)' })];
    render(<TrendsOutliers sourceFacet={sourceFacet} title="Trends" />);

    fireEvent.click(screen.getByRole('row', { name: /Caption bad/ }));

    expect(
      screen.getByRole('button', { name: 'Remix for my brand' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: 'Open original' }),
    ).not.toBeInTheDocument();
  });
});
