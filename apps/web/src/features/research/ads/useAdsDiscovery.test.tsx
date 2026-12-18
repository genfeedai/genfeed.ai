import { AdsChannel, AdsPlatform } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAdsDiscovery } from './useAdsDiscovery';

const state = vi.hoisted(() => ({
  brandId: 'brand',
  isReady: true,
  organizationId: 'org',
}));
const discover = vi.hoisted(() => vi.fn());
const params = vi.hoisted(() => ({ values: {} as Record<string, string> }));

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => state,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ discover }),
}));
vi.mock('@services/ads/ads-research.service', () => ({
  AdsResearchService: { getInstance: vi.fn() },
}));
vi.mock('@/features/research/work-surface/ResearchWorkSurfaceProvider', () => ({
  useResearchSearchParamState: ({
    defaultValue,
    key,
  }: {
    defaultValue: string;
    key: string;
  }) => [params.values[key] ?? defaultValue, vi.fn()],
}));

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient();
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function render(
  overrides: Partial<Parameters<typeof useAdsDiscovery>[0]> = {},
) {
  return renderHook(
    () =>
      useAdsDiscovery({
        channel: AdsChannel.ALL,
        isSourceIncluded: true,
        keyword: 'coffee',
        platform: 'all',
        ...overrides,
      }),
    { wrapper },
  );
}

describe('useAdsDiscovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    params.values = {};
    state.brandId = 'brand';
    state.isReady = true;
    state.organizationId = 'org';
    discover.mockResolvedValue({
      advertisers: [],
      sampleCount: 0,
      status: 'empty',
    });
  });

  it('searches the Meta archive from the page search, without an owned credential', async () => {
    const { result } = render();

    await waitFor(() => expect(result.current.status).toBe('empty'));
    expect(discover).toHaveBeenCalledWith(
      expect.objectContaining({
        brandId: 'brand',
        keyword: 'coffee',
        limit: 24,
        mediaType: 'visual',
        platform: 'meta',
      }),
      expect.any(AbortSignal),
    );
    expect(discover.mock.calls[0][0].credentialId).toBeUndefined();
    expect(discover.mock.calls[0][0].countries).toBeUndefined();
  });

  it.each([
    { keyword: '' },
    { keyword: ' a ' },
    { isSourceIncluded: false },
    { platform: AdsPlatform.X as const },
  ])('does not search for %o', async (overrides) => {
    const { result } = render(overrides);

    expect(result.current.status).toBe('idle');
    expect(result.current.isActive).toBe(false);
    expect(discover).not.toHaveBeenCalled();
  });

  it('reads the YouTube archive from the Google channel and passes format and country', async () => {
    params.values = { country: 'FR', format: 'video' };
    const { result } = render({
      channel: AdsChannel.YOUTUBE,
      platform: AdsPlatform.GOOGLE as const,
    });

    await waitFor(() => expect(result.current.status).toBe('empty'));
    expect(discover).toHaveBeenCalledWith(
      expect.objectContaining({
        countries: 'FR',
        mediaType: 'video',
        platform: 'youtube',
      }),
      expect.any(AbortSignal),
    );
  });

  it('drops a country the TikTok archive does not cover', async () => {
    params.values = { country: 'US' };
    const { result } = render({ platform: AdsPlatform.TIKTOK });

    await waitFor(() => expect(result.current.status).toBe('empty'));
    expect(result.current.country).toBe('all');
    expect(discover.mock.calls[0][0].countries).toBeUndefined();
  });

  it('flattens advertisers into tiles when the archive answers', async () => {
    discover.mockResolvedValue({
      advertisers: [
        {
          id: 'meta:1',
          name: 'Example',
          samples: [{ id: 'a' }, { id: 'b' }],
        },
      ],
      sampleCount: 2,
      status: 'ready',
    });
    const { result } = render();

    await waitFor(() => expect(result.current.tiles).toHaveLength(2));
    expect(result.current.tiles.map((tile) => tile.key)).toEqual([
      'discovery-meta:1-a',
      'discovery-meta:1-b',
    ]);
    expect(result.current.sampleCount).toBe(2);
  });

  it('reports a failed search once and does not replay it', async () => {
    discover.mockRejectedValue(new Error('down'));
    const { result } = render();

    await waitFor(() => expect(result.current.status).toBe('failed'));
    expect(discover).toHaveBeenCalledTimes(1);
  });

  it('waits for the brand scope before searching', () => {
    state.isReady = false;
    const { result } = render();

    expect(result.current.isActive).toBe(false);
    expect(discover).not.toHaveBeenCalled();
  });
});
