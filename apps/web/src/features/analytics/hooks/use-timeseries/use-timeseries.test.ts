import { PageScope } from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { cacheStores, collectionScope } = vi.hoisted(() => ({
  cacheStores: new Map<string, Map<string, unknown>>(),
  collectionScope: { brandId: 'brand-1', organizationId: 'org-1' },
}));

const mockGetTimeSeries = vi.fn();
const mockGetAnalyticsService = vi.fn();

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => collectionScope,
}));

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

vi.mock('@helpers/data/cache/cache.helper', () => ({
  createCacheKey: (...parts: unknown[]) => parts.join(':'),
  createLocalStorageCache: ({ prefix }: { prefix: string }) => {
    const existing = cacheStores.get(prefix);
    const store = existing ?? new Map<string, unknown>();
    cacheStores.set(prefix, store);
    return {
      get: (key: string) => (store.has(key) ? store.get(key) : null),
      set: (key: string, value: unknown) => {
        store.set(key, value);
      },
    };
  },
}));

import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type { QueryClient } from '@tanstack/react-query';
import { type UseTimeseriesOptions, useTimeseries } from './use-timeseries';

let queryClient: QueryClient;

/** Every hook in a test shares one cache, as the app's provider does. */
function renderTimeseries(options: UseTimeseriesOptions) {
  return renderHook((props: UseTimeseriesOptions) => useTimeseries(props), {
    initialProps: options,
    wrapper: queryClientWrapper(queryClient),
  });
}

const DATE_RANGE = {
  endDate: new Date('2025-01-07T00:00:00.000Z'),
  startDate: new Date('2025-01-01T00:00:00.000Z'),
};

describe('useTimeseries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient = createTestQueryClient();
    for (const store of cacheStores.values()) {
      store.clear();
    }
    mockGetTimeSeries.mockReset().mockResolvedValue([]);
    collectionScope.brandId = 'brand-1';
    collectionScope.organizationId = 'org-1';
    mockGetAnalyticsService.mockResolvedValue({
      getTimeSeries: mockGetTimeSeries,
    });
    (useAuthedService as ReturnType<typeof vi.fn>).mockReturnValue(
      mockGetAnalyticsService,
    );
  });

  it('fetches and transforms timeseries data per platform', async () => {
    mockGetTimeSeries.mockResolvedValue([
      {
        date: '2025-01-01',
        instagram: { views: 12 },
        twitter: { views: 7 },
      },
    ]);

    const { result } = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.ORGANIZATION,
    });

    await waitFor(() => {
      expect(result.current.isTimeseriesLoading).toBe(false);
    });

    expect(mockGetTimeSeries).toHaveBeenCalledWith({
      organizationId: 'org-1',
      endDate: '2025-01-07',
      startDate: '2025-01-01',
    });
    expect(result.current.timeseriesData).toEqual([
      {
        date: '2025-01-01',
        facebook: null,
        instagram: 12,
        linkedin: null,
        medium: null,
        pinterest: null,
        reddit: null,
        tiktok: null,
        twitter: 7,
        youtube: null,
      },
    ]);
    expect(result.current.isTimeseriesUsingCache).toBe(false);
    expect(result.current.timeseriesCachedAt).toBeNull();
  });

  it('keeps additional network series instead of dropping their measured gains', async () => {
    mockGetTimeSeries.mockResolvedValue([
      { date: '2025-01-01', threads: { views: 25 }, instagram: { views: 0 } },
    ]);
    const { result } = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.ORGANIZATION,
    });
    await waitFor(() => expect(result.current.isTimeseriesLoading).toBe(false));
    expect(result.current.timeseriesData[0]).toMatchObject({
      threads: 25,
      instagram: 0,
      youtube: null,
    });
  });

  it('treats a non-array payload as empty data', async () => {
    mockGetTimeSeries.mockResolvedValue({ unexpected: true });

    const { result } = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.ORGANIZATION,
    });

    await waitFor(() => {
      expect(result.current.isTimeseriesLoading).toBe(false);
    });

    expect(result.current.timeseriesData).toEqual([]);
  });

  it('falls back to cached data when the fetch fails', async () => {
    const cachedPoint = {
      date: '2025-01-02',
      facebook: 3,
      instagram: 0,
      linkedin: 0,
      medium: 0,
      pinterest: 0,
      reddit: 0,
      tiktok: 0,
      twitter: 0,
      youtube: 0,
    };
    const cacheKey = `timeseries:org-1:${PageScope.ORGANIZATION}:brand-1:2025-01-01:2025-01-07:all:all`;
    const timeseriesStore =
      cacheStores.get('analytics:timeseries:') ?? new Map<string, unknown>();
    const timeseriesMetaStore =
      cacheStores.get('analytics:timeseries:meta:') ??
      new Map<string, unknown>();
    cacheStores.set('analytics:timeseries:', timeseriesStore);
    cacheStores.set('analytics:timeseries:meta:', timeseriesMetaStore);
    timeseriesStore.set(cacheKey, [cachedPoint]);
    timeseriesMetaStore.set(cacheKey, '2025-01-03T00:00:00.000Z');
    mockGetTimeSeries.mockRejectedValue(new Error('boom'));

    const { result } = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.ORGANIZATION,
    });

    await waitFor(() => {
      expect(result.current.isTimeseriesLoading).toBe(false);
    });

    expect(result.current.timeseriesData).toEqual([cachedPoint]);
    expect(result.current.isTimeseriesUsingCache).toBe(true);
    expect(result.current.timeseriesCachedAt).toBe('2025-01-03T00:00:00.000Z');
  });

  it('clears data when the fetch fails with no cache', async () => {
    mockGetTimeSeries.mockRejectedValue(new Error('boom'));

    const { result } = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.ORGANIZATION,
    });

    await waitFor(() => {
      expect(result.current.isTimeseriesLoading).toBe(false);
    });

    expect(result.current.timeseriesData).toEqual([]);
    expect(result.current.isTimeseriesUsingCache).toBe(false);
    expect(result.current.timeseriesCachedAt).toBeNull();
  });

  it('skips the old brand when a switch happens before service acquisition completes', async () => {
    const requested: string[] = [];
    mockGetTimeSeries.mockImplementation(async ({ brandId }) => {
      requested.push(brandId);
      return [{ date: '2025-01-02', instagram: { views: 22 } }];
    });
    const options = { dateRange: DATE_RANGE, scope: PageScope.BRAND };
    const { rerender, result } = renderTimeseries(options);
    collectionScope.brandId = 'brand-2';
    rerender({ ...options });

    await waitFor(() =>
      expect(result.current.timeseriesData[0]?.instagram).toBe(22),
    );
    expect(requested).toEqual(['brand-2']);
  });

  it('ignores a stale response after the brand changes', async () => {
    let resolveFirst: (
      value: Array<{ date: string; instagram: { views: number } }>,
    ) => void = () => undefined;
    mockGetTimeSeries
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValueOnce([
        { date: '2025-01-02', instagram: { views: 22 } },
      ]);

    const { rerender, result } = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.BRAND,
    });

    // This case needs a request in flight, not a cancelled service lookup.
    await waitFor(() =>
      expect(mockGetTimeSeries).toHaveBeenCalledWith(
        expect.objectContaining({ brandId: 'brand-1' }),
      ),
    );
    collectionScope.brandId = 'brand-2';
    rerender({ dateRange: DATE_RANGE, scope: PageScope.BRAND });

    await waitFor(() => {
      expect(result.current.timeseriesData[0]?.instagram).toBe(22);
    });

    await act(async () => {
      resolveFirst([{ date: '2025-01-01', instagram: { views: 11 } }]);
      await Promise.resolve();
    });

    expect(result.current.timeseriesData[0]?.instagram).toBe(22);
  });
  it('paints the cached series on the first render when the page is opened again', async () => {
    mockGetTimeSeries.mockResolvedValue([
      { date: '2025-01-01', instagram: { views: 12 } },
    ]);
    const firstVisit = renderTimeseries({
      dateRange: DATE_RANGE,
      scope: PageScope.ORGANIZATION,
    });
    await waitFor(() =>
      expect(firstVisit.result.current.timeseriesData).toHaveLength(1),
    );
    firstVisit.unmount();

    const firstRender: { isLoading: boolean; views?: number | null }[] = [];
    renderHook(
      () => {
        const state = useTimeseries({
          dateRange: DATE_RANGE,
          scope: PageScope.ORGANIZATION,
        });
        firstRender.push({
          isLoading: state.isTimeseriesLoading,
          views: state.timeseriesData[0]?.instagram,
        });
        return state;
      },
      { wrapper: queryClientWrapper(queryClient) },
    );

    expect(firstRender[0]).toEqual({ isLoading: false, views: 12 });
  });

  it('re-reads changed dates, and on Refresh keeps the series on screen', async () => {
    mockGetTimeSeries.mockResolvedValue([
      { date: '2025-01-01', instagram: { views: 12 } },
    ]);
    const { rerender, result } = renderTimeseries({
      dateRange: DATE_RANGE,
      refreshTrigger: 0,
      scope: PageScope.ORGANIZATION,
    });
    await waitFor(() =>
      expect(result.current.timeseriesData[0]?.instagram).toBe(12),
    );

    const changedDates = {
      ...DATE_RANGE,
      startDate: new Date('2025-01-03T00:00:00.000Z'),
    };
    rerender({
      dateRange: changedDates,
      refreshTrigger: 0,
      scope: PageScope.ORGANIZATION,
    });
    await waitFor(() =>
      expect(mockGetTimeSeries).toHaveBeenCalledWith(
        expect.objectContaining({ startDate: '2025-01-03' }),
      ),
    );
    await waitFor(() => expect(result.current.isTimeseriesLoading).toBe(false));

    mockGetTimeSeries.mockResolvedValue([
      { date: '2025-01-03', instagram: { views: 40 } },
    ]);
    rerender({
      dateRange: changedDates,
      refreshTrigger: 1,
      scope: PageScope.ORGANIZATION,
    });

    expect(result.current.isTimeseriesLoading).toBe(false);
    expect(result.current.timeseriesData[0]?.instagram).toBe(12);
    await waitFor(() =>
      expect(result.current.timeseriesData[0]?.instagram).toBe(40),
    );
  });
});
