import { IngredientStatus, WebSocketEventStatus } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { useVideoVersionRefresh } from '@hooks/ui/ingredient/use-video-version-refresh/use-video-version-refresh';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (event: { status: WebSocketEventStatus }) => void;

const listeners = new Map<string, Set<Handler>>();

function emit(path: string, status: WebSocketEventStatus) {
  for (const handler of [...(listeners.get(path) ?? [])]) {
    handler({ status });
  }
}

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => {
  const subscribe = (path: string, handler: Handler) => {
    const set = listeners.get(path) ?? new Set<Handler>();
    set.add(handler);
    listeners.set(path, set);
    return () => set.delete(handler);
  };
  return { useSocketManager: () => ({ subscribe }) };
});

const statuses = new Map<string, IngredientStatus>();
let afterStatusRead: (() => void) | null = null;

vi.mock(
  '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services',
  () => ({
    useIngredientServices: () => ({
      getVideosService: async () => ({
        findOne: async (id: string) => {
          const status = statuses.get(id);
          if (!status) {
            throw new Error('status unavailable');
          }
          afterStatusRead?.();
          return { id, status };
        },
      }),
    }),
  }),
);

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

const version = { id: 'version-1' } as IIngredient;
const path = (id: string) => `/videos/${id}`;

describe('useVideoVersionRefresh', () => {
  beforeEach(() => {
    listeners.clear();
    statuses.clear();
    afterStatusRead = null;
  });

  it('refreshes at once and again when the version finishes', () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    const { result } = renderHook(() => useVideoVersionRefresh({ onRefresh }));

    act(() => result.current.refreshWhenVersionsReady(version));
    expect(refreshes).toHaveLength(1);

    act(() => emit(path('version-1'), WebSocketEventStatus.PROGRESS));
    expect(refreshes).toHaveLength(1);

    act(() => emit(path('version-1'), WebSocketEventStatus.COMPLETED));
    expect(refreshes).toHaveLength(2);
    expect(listeners.get(path('version-1'))?.size).toBe(0);
  });

  it('refreshes once for several versions, then as each one finishes', () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    const { result } = renderHook(() => useVideoVersionRefresh({ onRefresh }));

    act(() =>
      result.current.refreshWhenVersionsReady(version, {
        id: 'version-2',
      } as IIngredient),
    );
    expect(refreshes).toHaveLength(1);

    act(() => emit(path('version-1'), WebSocketEventStatus.COMPLETED));
    expect(refreshes).toHaveLength(2);
    expect(listeners.get(path('version-2'))?.size).toBe(1);

    act(() => emit(path('version-2'), WebSocketEventStatus.COMPLETED));
    expect(refreshes).toHaveLength(3);
  });

  it('refreshes when the version fails, so the card stops showing it as processing', () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    const { result } = renderHook(() => useVideoVersionRefresh({ onRefresh }));

    act(() => result.current.refreshWhenVersionsReady(version));
    act(() => emit(path('version-1'), WebSocketEventStatus.FAILED));

    expect(refreshes).toHaveLength(2);
  });

  it('refreshes once and listens to nothing when the response has no version', () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    const { result } = renderHook(() => useVideoVersionRefresh({ onRefresh }));

    act(() => result.current.refreshWhenVersionsReady(undefined));

    expect(refreshes).toHaveLength(1);
    expect(listeners.size).toBe(0);
  });

  it('awaits versions until the last one has finished or failed', () => {
    const { result } = renderHook(() => useVideoVersionRefresh());
    expect(result.current.isAwaitingVersions).toBe(false);

    act(() =>
      result.current.refreshWhenVersionsReady(version, {
        id: 'version-2',
      } as IIngredient),
    );
    act(() => emit(path('version-1'), WebSocketEventStatus.COMPLETED));
    expect(result.current.isAwaitingVersions).toBe(true);

    act(() => emit(path('version-2'), WebSocketEventStatus.FAILED));
    expect(result.current.isAwaitingVersions).toBe(false);
  });

  it('releases a version that had already ended before it was listened to', async () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    statuses.set('version-1', IngredientStatus.GENERATED);
    statuses.set('version-2', IngredientStatus.PROCESSING);
    const { result } = renderHook(() => useVideoVersionRefresh({ onRefresh }));

    // A replayed answer still carries the status of the first answer.
    await act(async () =>
      result.current.refreshWhenVersionsReady(
        { ...version, status: IngredientStatus.PROCESSING },
        { id: 'version-2' } as IIngredient,
      ),
    );

    expect(refreshes).toHaveLength(2);
    expect(listeners.get(path('version-1'))?.size).toBe(0);
    expect(listeners.get(path('version-2'))?.size).toBe(1);
    expect(result.current.isAwaitingVersions).toBe(true);

    act(() => emit(path('version-2'), WebSocketEventStatus.COMPLETED));
    expect(result.current.isAwaitingVersions).toBe(false);
  });

  it('refreshes once when the end is both announced and read', async () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    statuses.set('version-1', IngredientStatus.FAILED);
    afterStatusRead = () =>
      emit(path('version-1'), WebSocketEventStatus.FAILED);
    const { result } = renderHook(() => useVideoVersionRefresh({ onRefresh }));

    await act(async () => result.current.refreshWhenVersionsReady(version));

    expect(refreshes).toHaveLength(2);
    expect(result.current.isAwaitingVersions).toBe(false);
  });

  it('keeps listening when the status cannot be read', async () => {
    const { result } = renderHook(() => useVideoVersionRefresh());

    await act(async () => result.current.refreshWhenVersionsReady(version));
    expect(result.current.isAwaitingVersions).toBe(true);

    act(() => emit(path('version-1'), WebSocketEventStatus.COMPLETED));
    expect(result.current.isAwaitingVersions).toBe(false);
  });

  it('stops listening when the list unmounts', () => {
    const refreshes: string[] = [];
    const onRefresh = () => {
      refreshes.push('refresh');
    };
    const { result, unmount } = renderHook(() =>
      useVideoVersionRefresh({ onRefresh }),
    );

    act(() => result.current.refreshWhenVersionsReady(version));
    unmount();
    act(() => emit(path('version-1'), WebSocketEventStatus.COMPLETED));

    expect(refreshes).toHaveLength(1);
    expect(listeners.get(path('version-1'))?.size).toBe(0);
  });
});
