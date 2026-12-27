import { AnalyticsMetric } from '@genfeedai/contracts';
import { createQueryWrapper } from '@hooks/tests/query-wrapper';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useTopPosts } from '@/hooks/data/analytics/use-top-posts/use-top-posts';

const mockGetTopContent = vi.fn();
const mockGetAnalyticsService = vi.fn();

vi.mock('@genfeedai/contexts/analytics/analytics-context', () => ({
  useAnalyticsContext: vi.fn(),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn(),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@helpers/data/cache/cache.helper', () => ({
  createCacheKey: vi.fn((...args: unknown[]) => args.join(':')),
  createLocalStorageCache: vi.fn(() => ({
    get: vi.fn().mockReturnValue(null),
    set: vi.fn(),
  })),
}));

import { useAnalyticsContext } from '@genfeedai/contexts/analytics/analytics-context';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';

describe('useTopPosts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTopContent.mockResolvedValue([]);
    mockGetAnalyticsService.mockResolvedValue({
      getTopContent: mockGetTopContent,
    });
    (useAuthedService as ReturnType<typeof vi.fn>).mockReturnValue(
      mockGetAnalyticsService,
    );
    (useAnalyticsContext as ReturnType<typeof vi.fn>).mockReturnValue({
      dateRange: {
        endDate: new Date('2025-01-07T00:00:00.000Z'),
        startDate: new Date('2025-01-01T00:00:00.000Z'),
      },
      refreshTrigger: 0,
    });
  });

  it('loads the requested page for each literal query under the selected brand', async () => {
    mockGetTopContent.mockImplementation(async ({ page, search, brandId }) => [
      { postId: [brandId, search, page].join('/') },
    ]);
    const { result, rerender } = renderHook(
      ({ page, query }) => useTopPosts({ brandId: 'brand-1', page, query }),
      {
        initialProps: { page: 1, query: 'launch' },
        wrapper: createQueryWrapper(),
      },
    );
    await waitFor(() =>
      expect(result.current.topPosts[0]?.postId).toBe('brand-1/launch/1'),
    );
    rerender({ page: 2, query: 'launch' });
    await waitFor(() =>
      expect(result.current.topPosts[0]?.postId).toBe('brand-1/launch/2'),
    );
    rerender({ page: 2, query: 'release' });
    await waitFor(() =>
      expect(result.current.topPosts[0]?.postId).toBe('brand-1/release/2'),
    );
  });
  it('returns top posts data from the service', async () => {
    const mockPosts = [{ platform: 'x', postId: 'post-1', totalViews: 10 }];
    mockGetTopContent.mockResolvedValue(mockPosts);

    const { result } = renderHook(
      () => useTopPosts({ limit: 5, metric: AnalyticsMetric.VIEWS }),
      {
        wrapper: createQueryWrapper(),
      },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.topPosts).toEqual(mockPosts);
    expect(typeof result.current.refetch).toBe('function');
  });

  it('fetches top posts with formatted date keys', async () => {
    const { result } = renderHook(
      () =>
        useTopPosts({
          brandId: 'brand-1',
          limit: 5,
          metric: AnalyticsMetric.VIEWS,
        }),
      { wrapper: createQueryWrapper() },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(mockGetAnalyticsService).toHaveBeenCalledTimes(1);
    expect(mockGetTopContent).toHaveBeenCalledWith({
      brandId: 'brand-1',
      endDate: '2025-01-07',
      limit: 5,
      metric: 'views',
      startDate: '2025-01-01',
    });
  });

  it('only sends the source when one is requested', async () => {
    const { result, rerender } = renderHook(
      ({ source }: { source?: 'extension' }) =>
        useTopPosts({ limit: 5, source }),
      { initialProps: {}, wrapper: createQueryWrapper() },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockGetTopContent.mock.calls[0][0]).not.toHaveProperty('source');

    rerender({ source: 'extension' });
    await waitFor(() =>
      expect(mockGetTopContent).toHaveBeenLastCalledWith(
        expect.objectContaining({ source: 'extension' }),
      ),
    );
    expect(mockGetTopContent).toHaveBeenCalledTimes(2);
  });

  it('disables fetching when date range is missing', () => {
    (useAnalyticsContext as ReturnType<typeof vi.fn>).mockReturnValue({
      dateRange: {
        endDate: null,
        startDate: null,
      },
      refreshTrigger: 0,
    });

    const { result } = renderHook(() => useTopPosts(), {
      wrapper: createQueryWrapper(),
    });

    // Query should be disabled — service should not be called
    expect(mockGetAnalyticsService).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.topPosts).toEqual([]);
  });

  it('returns empty array when no data is fetched', async () => {
    mockGetTopContent.mockResolvedValue([]);

    const { result } = renderHook(() => useTopPosts(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.topPosts).toEqual([]);
  });
  it('re-reads a changed brand and platform', async () => {
    const { result, rerender } = renderHook(
      ({ brandId, platform }) => useTopPosts({ brandId, platform }),
      {
        initialProps: { brandId: 'brand-1', platform: 'instagram' },
        wrapper: createQueryWrapper(),
      },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    rerender({ brandId: 'brand-2', platform: 'youtube' });
    await waitFor(() =>
      expect(mockGetTopContent).toHaveBeenCalledWith(
        expect.objectContaining({ brandId: 'brand-2', platform: 'youtube' }),
      ),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
  });

  it('on Refresh re-reads in the background and keeps the posts on screen', async () => {
    const first = [{ platform: 'x', postId: 'post-1', totalViews: 10 }];
    const refreshed = [{ platform: 'x', postId: 'post-1', totalViews: 25 }];
    mockGetTopContent.mockResolvedValue(first);
    const { result, rerender } = renderHook(() => useTopPosts(), {
      wrapper: createQueryWrapper(),
    });
    await waitFor(() => expect(result.current.topPosts).toEqual(first));

    mockGetTopContent.mockResolvedValue(refreshed);
    (useAnalyticsContext as ReturnType<typeof vi.fn>).mockReturnValue({
      dateRange: {
        endDate: new Date('2025-01-07T00:00:00.000Z'),
        startDate: new Date('2025-01-01T00:00:00.000Z'),
      },
      refreshTrigger: 1,
    });
    rerender();

    expect(result.current.isLoading).toBe(false);
    expect(result.current.topPosts).toEqual(first);
    await waitFor(() => expect(result.current.topPosts).toEqual(refreshed));
  });
  it('retrieves a focused post outside the ranked slice with the exact brand/network/account selection', async () => {
    (useAnalyticsContext as ReturnType<typeof vi.fn>).mockReturnValue({
      dateRange: {
        startDate: new Date('2026-01-02'),
        endDate: new Date('2026-01-04'),
      },
      refreshTrigger: 0,
      filters: {
        platform: 'twitter',
        credentialId: 'caccount000000000000000001',
      },
    });
    mockGetTopContent.mockResolvedValue([
      {
        postId: 'cfocused00000000000000001',
        platform: 'twitter',
        totalViews: 1,
      },
    ]);
    const { result } = renderHook(
      () =>
        useTopPosts({
          brandId: 'brand-1',
          limit: 50,
          postId: 'cfocused00000000000000001',
        }),
      { wrapper: createQueryWrapper() },
    );
    await waitFor(() =>
      expect(result.current.topPosts[0]?.postId).toBe(
        'cfocused00000000000000001',
      ),
    );
    expect(mockGetTopContent).toHaveBeenCalledWith(
      expect.objectContaining({
        postId: 'cfocused00000000000000001',
        brandId: 'brand-1',
        platform: 'twitter',
        credentialId: 'caccount000000000000000001',
        startDate: '2026-01-02',
        endDate: '2026-01-04',
      }),
    );
  });
});
