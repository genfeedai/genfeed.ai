import { ActivityKey } from '@genfeedai/contracts';
import type { IActivity } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  organizationId: 'org-1',
  userId: 'alice',
  connectionState: 'connected',
  recent: [] as IActivity[],
  useActivitiesOptions: [] as Array<Record<string, unknown>>,
  invalidate: vi.fn(),
  success: vi.fn(),
  showReady: vi.fn(),
  warning: vi.fn(),
  push: vi.fn(),
  handlers: new Map<string, () => void>(),
}));
vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brands: [{ id: 'brand-1', slug: 'coffee' }] }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: mock.userId, isSignedIn: true }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({
    organizationId: mock.organizationId,
    isReady: true,
  }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: 'acme' }),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: mock.push }) }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: mock.invalidate }),
}));
vi.mock('@/hooks/data/activities/use-activities/use-activities', () => ({
  useActivities: (options: Record<string, unknown>) => {
    mock.useActivitiesOptions.push(options);
    return {
      activities: mock.recent,
      filteredActivities: mock.recent,
      isLoading: false,
      isError: false,
    };
  },
}));
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({
    isReady: true,
    connectionState: mock.connectionState,
    subscribe: (name: string, handler: () => void) => {
      mock.handlers.set(name, handler);
      return () => mock.handlers.delete(name);
    },
  }),
}));
vi.mock('@genfeedai/services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ success: mock.success, warning: mock.warning }),
  },
}));
vi.mock('@/components/shell/GenerationReadyToast', () => ({
  showGenerationReadyToast: mock.showReady,
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});
vi.mock('@/hooks/i18n/useActivityMessageFormatter', () => ({
  useActivityMessageFormatter: () => (descriptor: { key: string }) =>
    descriptor.key,
}));

import {
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from './generation-unseen.store';
import {
  ACTIVITY_RECONCILE_MS,
  useGenerationToasts,
} from './use-generation-toasts';

/** The signed URL the API puts on a populated ingredient. */
const SIGNED_IMAGE_URL = 'https://cdn.example/signed-image?sig=1';

function fixture(overrides: Partial<IActivity> = {}): IActivity {
  return {
    id: 'a1',
    userId: 'alice',
    organizationId: 'org-1',
    brandId: 'brand-1',
    entityId: 'image1',
    entityModel: 'Ingredient',
    ingredient: { id: 'image1', ingredientUrl: SIGNED_IMAGE_URL },
    key: ActivityKey.IMAGE_PROCESSING,
    value: '',
    createdAt: '2026-09-09T10:00:00Z',
    updatedAt: '2026-09-09T10:00:00Z',
    ...overrides,
  } as IActivity;
}

function setDocumentVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-09T10:00:30Z'));
  setDocumentVisibility('visible');
  mock.organizationId = 'org-1';
  mock.userId = 'alice';
  mock.connectionState = 'connected';
  mock.recent = [];
  mock.useActivitiesOptions = [];
  mock.handlers.clear();
  clearUnseenGenerations();
  vi.clearAllMocks();
});
afterEach(() => {
  setDocumentVisibility('visible');
  vi.useRealTimers();
});

describe('generation toasts', () => {
  it('uses a single organization activities query instead of separate recent and activeOnly queries', () => {
    renderHook(() => useGenerationToasts());

    expect(mock.useActivitiesOptions).toHaveLength(1);
    expect(mock.useActivitiesOptions[0]).not.toHaveProperty('activeOnly', true);
    expect(mock.useActivitiesOptions[0]).toMatchObject({
      limit: 50,
      sort: 'updatedAt: -1',
    });
  });

  it('reads scoped durable records after socket updates and missed-event recovery', () => {
    mock.recent = [fixture()];
    const { unmount } = renderHook(() => useGenerationToasts());
    mock.invalidate.mockClear();
    act(() => {
      mock.handlers.get('background-task-update')?.();
      mock.handlers.get('background-task-update')?.();
      vi.advanceTimersByTime(150);
    });
    expect(mock.invalidate).toHaveBeenCalledTimes(1);
    const predicate = mock.invalidate.mock.calls[0][0].predicate;
    expect(predicate({ queryKey: ['activities', 'alice', 'org-1'] })).toBe(
      true,
    );
    expect(predicate({ queryKey: ['activities', 'bob', 'org-1'] })).toBe(false);
    expect(predicate({ queryKey: ['activities', 'alice', 'org-2'] })).toBe(
      false,
    );
    act(() => vi.advanceTimersByTime(ACTIVITY_RECONCILE_MS));
    expect(mock.invalidate).toHaveBeenCalledTimes(2);
    unmount();
    expect(mock.handlers.size).toBe(0);
  });

  it('stops polling once nothing is running and the socket is connected', () => {
    // Mounted on every page, so an unconditional interval would poll the
    // activity endpoint forever.
    renderHook(() => useGenerationToasts());
    mock.invalidate.mockClear();
    act(() => vi.advanceTimersByTime(ACTIVITY_RECONCILE_MS * 4));
    expect(mock.invalidate).not.toHaveBeenCalled();
    act(() => window.dispatchEvent(new Event('focus')));
    expect(mock.invalidate).toHaveBeenCalledTimes(1);
  });

  it('keeps polling while the socket cannot deliver updates', () => {
    mock.connectionState = 'disconnected';
    renderHook(() => useGenerationToasts());
    mock.invalidate.mockClear();
    act(() => vi.advanceTimersByTime(ACTIVITY_RECONCILE_MS));
    expect(mock.invalidate).toHaveBeenCalledTimes(1);
  });

  it('pauses polling while the document is hidden and resumes when visible again', () => {
    mock.recent = [fixture()];
    renderHook(() => useGenerationToasts());
    mock.invalidate.mockClear();

    act(() => setDocumentVisibility('hidden'));
    act(() => vi.advanceTimersByTime(ACTIVITY_RECONCILE_MS * 4));
    expect(mock.invalidate).not.toHaveBeenCalled();

    act(() => setDocumentVisibility('visible'));
    mock.invalidate.mockClear();
    act(() => vi.advanceTimersByTime(ACTIVITY_RECONCILE_MS));
    expect(mock.invalidate).toHaveBeenCalledTimes(1);
  });

  it('tracks active jobs in the single feed and shows each own completion once', () => {
    mock.recent = [fixture()];
    const { rerender } = renderHook(() => useGenerationToasts());
    expect(mock.success).not.toHaveBeenCalled();
    mock.recent = [
      fixture({
        key: ActivityKey.IMAGE_GENERATED,
        updatedAt: '2026-09-09T10:01:00Z',
      }),
    ];
    rerender();
    expect(mock.showReady).toHaveBeenCalledTimes(1);
    mock.recent = [...mock.recent];
    rerender();
    expect(mock.showReady).toHaveBeenCalledTimes(1);
    const [shown] = mock.showReady.mock.calls[0];
    expect(shown.kind).toBe('image');
    expect(shown.thumbnail).toBe(SIGNED_IMAGE_URL);
    shown.onOpen(1);
    expect(mock.push).toHaveBeenCalledWith(
      '/acme/coffee/library/assets?type=image&asset=image1',
    );
  });

  it('opens the Library assets when a burst of results is folded into one toast', () => {
    mock.recent = [fixture()];
    const { rerender, result } = renderHook(() => {
      useGenerationToasts();
      return useUnseenGenerationCount();
    });
    mock.recent = [
      fixture({
        key: ActivityKey.IMAGE_GENERATED,
        updatedAt: '2026-09-09T10:01:00Z',
      }),
    ];
    rerender();
    expect(result.current).toBe(1);
    act(() => mock.showReady.mock.calls[0][0].onOpen(3));
    expect(mock.push).toHaveBeenCalledWith('/acme/coffee/library/assets');
    expect(result.current).toBe(0);
  });

  it('says the generation was started over MCP, and lights the Library dot', () => {
    mock.recent = [fixture()];
    const { rerender, result } = renderHook(() => ({
      toasts: useGenerationToasts(),
      unseen: useUnseenGenerationCount(),
    }));
    expect(result.current.unseen).toBe(0);
    mock.recent = [
      fixture({
        key: ActivityKey.IMAGE_GENERATED,
        origin: 'mcp',
        updatedAt: '2026-09-09T10:01:00Z',
      } as Partial<IActivity>),
    ];
    rerender();
    const [shown] = mock.showReady.mock.calls[0];
    expect(shown.describe(1).subtitle).toBe('Started over MCP');
    expect(shown.describe(2).subtitle).toBe('');
    expect(result.current.unseen).toBe(1);
  });

  it('keeps the plain toast for results with no picture to show', () => {
    mock.recent = [fixture({ key: ActivityKey.MUSIC_PROCESSING })];
    const { rerender, result } = renderHook(() => ({
      toasts: useGenerationToasts(),
      unseen: useUnseenGenerationCount(),
    }));
    mock.recent = [
      fixture({
        key: ActivityKey.MUSIC_GENERATED,
        updatedAt: '2026-09-09T10:01:00Z',
      }),
    ];
    rerender();
    expect(mock.showReady).not.toHaveBeenCalled();
    expect(mock.success).toHaveBeenCalledTimes(1);
    expect(result.current.unseen).toBe(0);
  });

  it('toasts a long-running job that was outside the initial recent window once it completes', () => {
    const { rerender } = renderHook(() => useGenerationToasts());
    expect(mock.success).not.toHaveBeenCalled();
    mock.recent = [
      fixture({
        id: 'long-job',
        key: ActivityKey.IMAGE_GENERATED,
        createdAt: '2026-09-09T08:00:00Z',
        updatedAt: '2026-09-09T10:01:00Z',
      }),
    ];
    rerender();
    expect(mock.showReady).toHaveBeenCalledTimes(1);
  });

  it('drops foreign organization rows and never notifies another recipient', () => {
    mock.recent = [
      fixture({ userId: 'bob' }),
      fixture({ id: 'foreign', organizationId: 'org-2' }),
    ];
    const { rerender } = renderHook(() => useGenerationToasts());
    mock.recent = [
      fixture({ userId: 'bob', key: ActivityKey.IMAGE_FAILED }),
      fixture({
        id: 'foreign',
        organizationId: 'org-2',
        key: ActivityKey.IMAGE_FAILED,
      }),
    ];
    rerender();
    expect(mock.warning).not.toHaveBeenCalled();
  });
});
