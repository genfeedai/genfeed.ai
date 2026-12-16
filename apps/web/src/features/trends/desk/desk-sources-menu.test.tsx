import '@testing-library/jest-dom/vitest';
import { SocialSourcePlatform, SocialSourceType } from '@genfeedai/contracts';
import {
  AdsPlatform,
  type AdWatchedAdvertiser,
  type ISocialSource,
} from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { AdsResearchWatchlistApi } from '@/features/research/ads/useAdsResearchWatchlist';
import DeskSourcesMenu from './desk-sources-menu';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => vi.fn(),
}));

vi.mock('@/features/trends/following/FollowSourceModal', () => ({
  default: () => null,
}));

vi.mock('@/features/research/scans/ResearchScanBadge', () => ({
  default: ({
    status,
  }: {
    status?: { remaining: number | null; limit?: { maxScans: number } | null };
  }) =>
    status ? (
      <span data-testid="watchlist-scan-badge">
        {`${status.remaining} of ${status.limit?.maxScans ?? 0}`}
      </span>
    ) : null,
}));

vi.mock('@/features/research/scans/ResearchScanLimitAlert', () => ({
  default: ({ status }: { status?: { remaining: number | null } }) =>
    status?.remaining === 0 ? (
      <div data-testid="watchlist-scan-limit">No scans left</div>
    ) : null,
}));

function source(overrides: Partial<ISocialSource>): ISocialSource {
  return {
    handle: 'openai',
    id: 'source-1',
    platform: SocialSourcePlatform.TWITTER,
    sourceType: SocialSourceType.ACCOUNT,
    ...overrides,
  } as ISocialSource;
}

function StatefulSourcesWithWatchlist() {
  const [advertisers, setAdvertisers] = useState<AdWatchedAdvertiser[]>([
    {
      advertiserHandle: 'nike',
      advertiserName: 'Nike',
      freshnessState: 'fresh',
      id: 'watched-1',
      lastSnapshotRecordCount: 8,
      platform: AdsPlatform.META,
    },
  ]);
  const [polledIds, setPolledIds] = useState<string[]>([]);

  const watchlist: AdsResearchWatchlistApi = {
    addAdvertiser: async (input) => {
      setAdvertisers((previous) => [
        ...previous,
        {
          advertiserHandle: input.advertiserHandle.replace(/^@/, ''),
          advertiserName: input.advertiserHandle.replace(/^@/, ''),
          freshnessState: 'unavailable',
          id: `watched-${previous.length + 1}`,
          platform: input.platform,
        },
      ]);
      return true;
    },
    advertisers,
    isAdding: false,
    isLoading: false,
    pollAdvertiser: async (id) => {
      setPolledIds((previous) => [...previous, id]);
    },
    readiness: [],
    removeAdvertiser: async (id) => {
      setAdvertisers((previous) => previous.filter((entry) => entry.id !== id));
    },
    scanStatus: {
      hasPlan: false,
      library: 'ads',
      limit: { maxScans: 1, windowMs: 604_800_000 },
      nextAvailableAt: null,
      remaining: 1,
      used: 0,
    },
    suggestions: ['Allbirds'].filter(
      (name) =>
        !advertisers.some(
          (entry) =>
            entry.advertiserHandle.toLowerCase() === name.toLowerCase(),
        ),
    ),
  };

  return (
    <div>
      <output data-testid="polled-ids">{polledIds.join(',')}</output>
      <DeskSourcesMenu
        brandId="brand-1"
        onSourcesChanged={async () => undefined}
        sources={[]}
        watchlist={watchlist}
      />
    </div>
  );
}

describe('DeskSourcesMenu', () => {
  it('shows an X List and a search by name and an account by its handle', async () => {
    const user = userEvent.setup();
    render(
      <DeskSourcesMenu
        brandId="brand-1"
        onSourcesChanged={vi.fn()}
        sources={[
          source({}),
          source({
            displayName: 'AI founders',
            handle: '1234567890',
            id: 'source-2',
            sourceType: SocialSourceType.LIST,
          }),
          source({
            displayName: 'ai video',
            handle: 'ai video',
            id: 'source-3',
            platform: SocialSourcePlatform.THREADS,
            sourceType: SocialSourceType.SEARCH,
          }),
        ]}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Sources' }));
    await user.click(
      await screen.findByRole('menuitem', { name: 'Manage sources' }),
    );

    expect(await screen.findByText('AI founders')).toBeInTheDocument();
    expect(screen.getByText('List')).toBeInTheDocument();
    expect(screen.getByText('ai video')).toBeInTheDocument();
    expect(screen.getByText('Search')).toBeInTheDocument();
    expect(screen.getByText('@openai')).toBeInTheDocument();
    expect(screen.queryByText('@1234567890')).not.toBeInTheDocument();
  });

  it('opens the shared competitor watchlist modal from Sources and only polls when requested (#11560, #7372)', async () => {
    const user = userEvent.setup();
    render(<StatefulSourcesWithWatchlist />);

    expect(screen.getByTestId('polled-ids')).toHaveTextContent('');

    await user.click(screen.getByRole('button', { name: 'Sources' }));
    await user.click(
      await screen.findByRole('menuitem', { name: /Watch competitors/ }),
    );

    expect(await screen.findByText('Watched competitors')).toBeInTheDocument();
    expect(screen.getByTestId('watchlist-scan-badge')).toHaveTextContent(
      '1 of 1',
    );
    expect(screen.getByText('Nike')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Watch Allbirds' }));
    expect(await screen.findByText('Allbirds')).toBeInTheDocument();
    expect(screen.getByTestId('polled-ids')).toHaveTextContent('');

    await user.click(screen.getByRole('button', { name: 'Poll nike now' }));
    expect(screen.getByTestId('polled-ids')).toHaveTextContent('watched-1');
  });
});
