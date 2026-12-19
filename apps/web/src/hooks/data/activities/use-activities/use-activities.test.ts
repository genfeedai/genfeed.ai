import { paginatedResponse } from '@app-tests/paginated-response';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { PageScope } from '@genfeedai/contracts';
import type { IActivity } from '@genfeedai/contracts/interfaces';
import { getPlaywrightAuthState } from '@helpers/auth/auth.helper';
import { createQueryWrapper } from '@hooks/tests/query-wrapper';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useActivities } from '@/hooks/data/activities/use-activities/use-activities';

const mockBulkPatch = vi.fn();
const mockPatch = vi.fn();
const mockRefresh = vi.fn();
const mockWithSilentOperation = vi.fn();
const mockGetActivitiesService = vi.fn();
const mockGetBrandsService = vi.fn();
const mockGetOrganizationsService = vi.fn();
const mockUseFilteredData = vi.fn();
const mockUseAuthIdentity = vi.fn();

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => mockUseAuthIdentity(),
}));

vi.mock(
  '@genfeedai/contexts/providers/access-state/access-state.provider',
  () => ({
    useAccessState: vi.fn(() => ({
      isSuperAdmin: false,
    })),
  }),
);

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: vi.fn(() => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
  })),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  getPlaywrightAuthState: vi.fn(() => null),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn((factory: (token: string) => unknown) => {
    const factoryStr = factory.toString();
    if (factoryStr.includes('ActivitiesService')) {
      return mockGetActivitiesService;
    }
    if (factoryStr.includes('BrandsService')) {
      return mockGetBrandsService;
    }
    if (factoryStr.includes('OrganizationsService')) {
      return mockGetOrganizationsService;
    }
    return vi.fn().mockResolvedValue({});
  }),
}));

vi.mock('@hooks/utils/use-filtered-data/use-filtered-data', () => ({
  useFilteredData: (...args: unknown[]) => mockUseFilteredData(...args),
}));

vi.mock('@hooks/utils/service-operation/service-operation.util', () => ({
  withSilentOperation: (...args: unknown[]) => mockWithSilentOperation(...args),
}));

vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: vi.fn(),
  },
}));

describe('useActivities', () => {
  const today = new Date();
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const activities: IActivity[] = [
    {
      createdAt: today.toISOString(),
      id: 'activity-1',
      isRead: false,
      key: 'alpha',
      value: 'created',
    } as IActivity,
    {
      createdAt: yesterday.toISOString(),
      id: 'activity-2',
      isRead: true,
      key: 'beta',
      value: 'updated',
    } as IActivity,
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockUseAuthIdentity.mockReturnValue({
      isLoaded: true,
      isSignedIn: true,
    });
    vi.mocked(getPlaywrightAuthState).mockReturnValue(null);
    mockBulkPatch.mockResolvedValue(undefined);
    mockPatch.mockResolvedValue(undefined);
    mockGetActivitiesService.mockResolvedValue({
      bulkPatch: mockBulkPatch,
      findAllPage: vi
        .fn()
        .mockResolvedValue(
          paginatedResponse(activities, { totalDocs: 61, totalPages: 5 }),
        ),
      patch: mockPatch,
    });
    mockGetBrandsService.mockResolvedValue({
      findBrandActivities: vi
        .fn()
        .mockResolvedValue(
          paginatedResponse(activities, { totalDocs: 61, totalPages: 5 }),
        ),
    });
    mockGetOrganizationsService.mockResolvedValue({
      findOrganizationActivities: vi
        .fn()
        .mockResolvedValue(
          paginatedResponse(activities, { totalDocs: 61, totalPages: 5 }),
        ),
    });
    mockRefresh.mockResolvedValue(undefined);
    mockUseFilteredData.mockImplementation(
      ({ data }: { data: IActivity[] }) => data,
    );
    mockWithSilentOperation.mockImplementation(
      async ({
        operation,
        onSuccess,
      }: {
        operation: () => Promise<unknown>;
        onSuccess?: () => void;
      }) => {
        await operation();
        onSuccess?.();
      },
    );
  });

  it('returns activities and stats', async () => {
    const { result } = renderHook(() => useActivities(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.activities).toEqual(activities);
    expect(result.current.activityStats.total).toBe(2);
    expect(result.current.pageTotals).toEqual({ totalDocs: 61, totalPages: 5 });
    expect(result.current.activityStats.todayCount).toBe(1);
    expect(result.current.activityStats.statusCounts).toEqual({
      created: 1,
      updated: 1,
    });
  });

  it('reads the organization list once when the super-admin flag hydrates', async () => {
    const findOrganizationActivities = vi
      .fn()
      .mockResolvedValue(
        paginatedResponse(activities, { totalDocs: 61, totalPages: 5 }),
      );
    mockGetOrganizationsService.mockResolvedValue({
      findOrganizationActivities,
    });
    const accessState = vi.mocked(useAccessState);
    accessState.mockReturnValue({ isSuperAdmin: false } as ReturnType<
      typeof useAccessState
    >);

    const { result, rerender } = renderHook(
      () => useActivities({ scope: PageScope.ORGANIZATION }),
      { wrapper: createQueryWrapper() },
    );
    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    accessState.mockReturnValue({ isSuperAdmin: true } as ReturnType<
      typeof useAccessState
    >);
    rerender();
    await act(async () => {
      await Promise.resolve();
    });

    expect(findOrganizationActivities).toHaveBeenCalledTimes(1);
    accessState.mockReturnValue({ isSuperAdmin: false } as ReturnType<
      typeof useAccessState
    >);
  });

  it('updates filter state', async () => {
    const { result } = renderHook(() => useActivities({ initialFilter: '' }), {
      wrapper: createQueryWrapper(),
    });

    act(() => {
      result.current.setFilter('alpha');
    });

    expect(result.current.filter).toBe('alpha');
  });

  it('marks all unread activities as read', async () => {
    const { result } = renderHook(() => useActivities(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.markActivitiesAsRead();
    });

    expect(mockWithSilentOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        errorMessage: 'Failed to mark activities as read',
        url: 'PATCH /activities/bulk [1 activities]',
      }),
    );
    expect(mockBulkPatch).toHaveBeenCalledWith({
      ids: ['activity-1'],
      isRead: true,
      type: 'activity-bulk-patch',
    });
  });

  describe('a post folded from several activities', () => {
    const postRow = {
      createdAt: today.toISOString(),
      id: 'post-row',
      isRead: false,
      key: 'post.lifecycle.transition',
      postGroup: {
        eventIds: ['event-3', 'event-2', 'event-1'],
        postId: 'post-1',
        status: 'published',
        steps: [],
      },
      value: '',
    } as unknown as IActivity;

    function serveRows(rows: IActivity[]) {
      const page = paginatedResponse(rows, { totalDocs: 1, totalPages: 1 });
      mockGetActivitiesService.mockResolvedValue({
        bulkPatch: mockBulkPatch,
        findAllPage: vi.fn().mockResolvedValue(page),
        patch: mockPatch,
      });
      mockGetBrandsService.mockResolvedValue({
        findBrandActivities: vi.fn().mockResolvedValue(page),
      });
      mockGetOrganizationsService.mockResolvedValue({
        findOrganizationActivities: vi.fn().mockResolvedValue(page),
      });
    }

    it('marks every activity behind the row as read', async () => {
      serveRows([postRow]);
      const { result } = renderHook(() => useActivities(), {
        wrapper: createQueryWrapper(),
      });
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      await act(async () => {
        await result.current.markActivitiesAsRead(['post-row']);
      });

      expect(mockBulkPatch).toHaveBeenCalledWith({
        ids: ['event-3', 'event-2', 'event-1'],
        isRead: true,
        type: 'activity-bulk-patch',
      });
    });

    it('toggles every activity behind the row together', async () => {
      serveRows([{ ...postRow, isRead: true } as IActivity]);
      const { result } = renderHook(() => useActivities(), {
        wrapper: createQueryWrapper(),
      });
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      await act(async () => {
        await result.current.toggleActivityRead('post-row');
      });

      expect(mockBulkPatch).toHaveBeenCalledWith({
        ids: ['event-3', 'event-2', 'event-1'],
        isRead: false,
        type: 'activity-bulk-patch',
      });
      expect(mockPatch).not.toHaveBeenCalled();
    });

    it('reaches the charges folded into a generation row', async () => {
      serveRows([
        {
          createdAt: today.toISOString(),
          foldedActivityIds: ['charge-1', 'charge-2'],
          id: 'generation-row',
          isRead: false,
          key: 'video-completed',
          value: '{"credits":78}',
        } as IActivity,
      ]);
      const { result } = renderHook(() => useActivities(), {
        wrapper: createQueryWrapper(),
      });
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });
      const everyRowRead = {
        ids: ['generation-row', 'charge-1', 'charge-2'],
        isRead: true,
        type: 'activity-bulk-patch',
      };

      await act(async () => {
        await result.current.markActivitiesAsRead(['generation-row']);
      });
      expect(mockBulkPatch).toHaveBeenLastCalledWith(everyRowRead);

      mockBulkPatch.mockClear();
      await act(async () => {
        await result.current.toggleActivityRead('generation-row');
      });
      expect(mockBulkPatch).toHaveBeenCalledWith(everyRowRead);
      expect(mockPatch).not.toHaveBeenCalled();
    });

    it('toggles a row of more than a hundred activities in API-sized chunks', async () => {
      const eventIds = Array.from(
        { length: 150 },
        (_, index) => `event-${index}`,
      );
      serveRows([
        {
          ...postRow,
          postGroup: { ...postRow.postGroup, eventIds },
        } as IActivity,
      ]);
      const { result } = renderHook(() => useActivities(), {
        wrapper: createQueryWrapper(),
      });
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });

      await act(async () => {
        await result.current.toggleActivityRead('post-row');
      });

      expect(mockBulkPatch.mock.calls.map(([body]) => body.ids.length)).toEqual(
        [100, 50],
      );
    });

    it('refreshes the list when a later chunk fails after an earlier one saved', async () => {
      const eventIds = Array.from(
        { length: 150 },
        (_, index) => `event-${index}`,
      );
      const page = paginatedResponse(
        [{ ...postRow, postGroup: { ...postRow.postGroup, eventIds } }],
        { totalDocs: 1, totalPages: 1 },
      );
      const findAllPage = vi.fn().mockResolvedValue(page);
      const findBrandActivities = vi.fn().mockResolvedValue(page);
      const findOrganizationActivities = vi.fn().mockResolvedValue(page);
      mockGetActivitiesService.mockResolvedValue({
        bulkPatch: mockBulkPatch,
        findAllPage,
        patch: mockPatch,
      });
      mockGetBrandsService.mockResolvedValue({ findBrandActivities });
      mockGetOrganizationsService.mockResolvedValue({
        findOrganizationActivities,
      });
      // The real helper reports a failure and resolves; the shared mock rethrows.
      mockWithSilentOperation.mockImplementation(
        async ({ operation }: { operation: () => Promise<unknown> }) => {
          await operation().catch(() => undefined);
        },
      );
      mockBulkPatch
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(new Error('second chunk failed'));
      const { result } = renderHook(() => useActivities(), {
        wrapper: createQueryWrapper(),
      });
      await waitFor(() => {
        expect(result.current.isLoading).toBe(false);
      });
      const loads = () =>
        findAllPage.mock.calls.length +
        findBrandActivities.mock.calls.length +
        findOrganizationActivities.mock.calls.length;
      const loadsBefore = loads();

      await act(async () => {
        await result.current.toggleActivityRead('post-row');
      });

      await waitFor(() => {
        expect(loads()).toBeGreaterThan(loadsBefore);
      });
    });
  });

  it('toggles activity read status', async () => {
    const { result } = renderHook(() => useActivities(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    await act(async () => {
      await result.current.toggleActivityRead('activity-1');
    });

    expect(mockWithSilentOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        errorMessage: 'Failed to update activity status',
        url: 'PATCH /activities/activity-1 [toggle read]',
      }),
    );
    expect(mockPatch).toHaveBeenCalledWith('activity-1', {
      id: 'activity-1',
      isRead: true,
    });
  });

  it('does not fetch activities before auth is ready', () => {
    mockUseAuthIdentity.mockReturnValue({
      isLoaded: false,
      isSignedIn: false,
    });

    const { result } = renderHook(() => useActivities(), {
      wrapper: createQueryWrapper(),
    });

    // When auth is not ready the query is disabled — activities should be empty
    expect(result.current.activities).toEqual([]);
    expect(result.current.pageTotals).toEqual({ totalDocs: 0, totalPages: 1 });
    expect(result.current.isLoading).toBe(true);
  });

  it('surfaces activity query errors for isolated retry states', async () => {
    mockGetBrandsService.mockResolvedValue({
      findBrandActivities: vi
        .fn()
        .mockRejectedValue(new Error('activity unavailable')),
    });

    const { result } = renderHook(() => useActivities(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isError).toBe(true);
    });

    expect(result.current.error).toEqual(new Error('activity unavailable'));
    expect(result.current.activities).toEqual([]);
  });
});
