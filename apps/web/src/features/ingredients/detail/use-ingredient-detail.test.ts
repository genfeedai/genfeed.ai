import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { QueryClient } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useIngredientDetail } from './use-ingredient-detail';

const mocks = vi.hoisted(() => {
  const service = { findAll: vi.fn(), findOne: vi.fn() };
  return {
    brandId: 'brand-1',
    ingredientActions: vi.fn<
      (config: {
        onRefresh: () => Promise<void>;
        onSeeDetails: (ingredient: { category: string; id: string }) => void;
      }) => {
        handlers: Record<string, never>;
        loadingStates: Record<string, never>;
      }
    >(() => ({ handlers: {}, loadingStates: {} })),
    caches: new Map<string, Map<string, unknown>>(),
    clipboard: { copyToClipboard: vi.fn() },
    getService: vi.fn(() => Promise.resolve(service)),
    getVideosService: vi.fn(),
    metadataService: { patchMetadata: vi.fn() },
    getMetadataService: vi.fn(),
    logger: { error: vi.fn(), info: vi.fn() },
    notifications: { error: vi.fn(), success: vi.fn() },
    openIngredientSidebar: vi.fn(),
    router: { push: vi.fn() },
    service,
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ brandId: mocks.brandId, credentials: [] }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => mocks.getService,
}));
vi.mock(
  '@hooks/data/ingredients/use-ingredient-services/use-ingredient-services',
  () => ({
    useIngredientServices: () => ({
      getVideosService: mocks.getVideosService,
      getIngredientsService: mocks.getMetadataService,
    }),
  }),
);
vi.mock(
  '@hooks/ui/ingredient/use-ingredient-actions/use-ingredient-actions',
  () => ({
    useIngredientActions: mocks.ingredientActions,
  }),
);
vi.mock(
  '@/hooks/ui/ingredient/use-ingredient-sidebar/use-ingredient-sidebar',
  () => ({
    useIngredientSidebar: () => ({
      closeIngredientSidebar: vi.fn(),
      openIngredientSidebar: mocks.openIngredientSidebar,
    }),
  }),
);
vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({
    usePostModal: () => ({ openPostBatchModal: vi.fn() }),
  }),
);
vi.mock('@services/content/ingredients.service', () => ({
  IngredientsService: { getInstance: vi.fn() },
}));
vi.mock('@services/core/clipboard.service', () => ({
  ClipboardService: { getInstance: () => mocks.clipboard },
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => mocks.notifications },
}));
vi.mock('@services/core/logger.service', () => ({ logger: mocks.logger }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/library/images/image-1',
  useRouter: () => mocks.router,
}));
vi.mock('@helpers/data/cache/cache.helper', () => ({
  createCacheKey: (...parts: string[]) => parts.join(':'),
  createLocalStorageCache: ({ prefix }: { prefix: string }) => {
    const values = mocks.caches.get(prefix) ?? new Map<string, unknown>();
    mocks.caches.set(prefix, values);
    return {
      get: (key: string) => values.get(key),
      set: (key: string, value: unknown) => values.set(key, value),
    };
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
}

function renderDetail(
  id = 'image-1',
  client: QueryClient = createTestQueryClient(),
) {
  return renderHook(
    ({ currentId }) => useIngredientDetail({ type: 'images', id: currentId }),
    { initialProps: { currentId: id }, wrapper: queryClientWrapper(client) },
  );
}

describe('useIngredientDetail loading', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.brandId = 'brand-1';
    mocks.caches.clear();
    mocks.service.findOne.mockReset().mockResolvedValue({ id: 'image-1' });
    mocks.service.findAll.mockReset().mockResolvedValue([{ id: 'child-1' }]);
  });

  it('updates metadata through the root ingredients service while keeping category reads', async () => {
    const updated = { id: 'image-1', metadataLabel: 'Updated' };
    mocks.getMetadataService.mockResolvedValue(mocks.metadataService);
    mocks.metadataService.patchMetadata.mockResolvedValue(updated);
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await result.current.handleUpdateMetadata('label', 'Updated');
    });
    expect(mocks.metadataService.patchMetadata).toHaveBeenCalledWith(
      'image-1',
      { label: 'Updated' },
    );
    expect(mocks.getMetadataService).toHaveBeenCalledTimes(1);
    expect(mocks.service.findOne).toHaveBeenCalledWith(
      'image-1',
      {},
      expect.any(AbortSignal),
    );
    await waitFor(() => expect(result.current.ingredient).toEqual(updated));
  });

  it('loads the ingredient and children and caches the result', async () => {
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ingredient?.id).toBe('image-1');
    expect(result.current.childIngredients).toEqual([{ id: 'child-1' }]);
    expect(
      mocks.caches.get('ingredients:detail:')?.get('ingredient:images:image-1'),
    ).toEqual({ id: 'image-1' });
  });

  it('refreshes the parent and children and replaces cached data', async () => {
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    mocks.service.findOne.mockResolvedValue({
      id: 'image-1',
      metadataLabel: 'Updated',
    });
    mocks.service.findAll.mockResolvedValue([{ id: 'child-2' }]);
    await act(async () => {
      await result.current.findIngredient();
    });
    await waitFor(() =>
      expect(result.current.ingredient?.metadataLabel).toBe('Updated'),
    );
    expect(result.current.childIngredients).toEqual([{ id: 'child-2' }]);
    expect(result.current.isUsingCache).toBe(false);
    expect(
      mocks.caches.get('ingredients:detail:')?.get('ingredient:images:image-1'),
    ).toMatchObject({ metadataLabel: 'Updated' });
  });

  it('uses cached data when the request fails', async () => {
    mocks.caches.set(
      'ingredients:detail:',
      new Map([['ingredient:images:image-1', { id: 'cached-image' }]]),
    );
    mocks.caches.set(
      'ingredients:detail:meta:',
      new Map([['ingredient:images:image-1', '2026-01-01T00:00:00Z']]),
    );
    mocks.service.findOne.mockRejectedValue(new Error('offline'));
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ingredient?.id).toBe('cached-image');
    expect(result.current.isUsingCache).toBe(true);
    expect(result.current.cachedLabel).not.toBe('');
    expect(mocks.notifications.error).not.toHaveBeenCalled();
  });

  it('reports an uncached failure and navigates back to the collection', async () => {
    mocks.service.findOne.mockRejectedValue(new Error('offline'));
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mocks.notifications.error).toHaveBeenCalledWith(
      'Failed to load ingredient',
    );
    expect(mocks.router.push).toHaveBeenCalledWith(
      '/admin/content/ingredients?type=image',
    );
  });

  it('keeps the parent when optional children fail', async () => {
    mocks.service.findAll.mockRejectedValue(new Error('children unavailable'));
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ingredient?.id).toBe('image-1');
    expect(mocks.notifications.error).not.toHaveBeenCalled();
  });

  it('finishes a manual refresh while the active brand is unavailable', async () => {
    const { result, rerender } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    mocks.brandId = '';
    rerender({ currentId: 'image-1' });
    mocks.service.findOne.mockResolvedValue({
      id: 'image-1',
      metadataLabel: 'Refreshed',
    });
    await act(async () => {
      await result.current.findIngredient();
    });
    await waitFor(() =>
      expect(result.current.ingredient?.metadataLabel).toBe('Refreshed'),
    );
    expect(result.current.isLoading).toBe(false);
  });

  it('opens a child with an admin page, and inspects any other child in the sidebar', async () => {
    const { result } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const onSeeDetails =
      mocks.ingredientActions.mock.lastCall?.[0].onSeeDetails;

    onSeeDetails?.({ category: 'IMAGE', id: 'child-1' });
    expect(mocks.router.push).toHaveBeenCalledWith(
      '/admin/content/ingredients/child-1?type=image',
    );
    expect(mocks.openIngredientSidebar).not.toHaveBeenCalled();

    const gif = { category: 'GIF', id: 'child-2' };
    onSeeDetails?.(gif);
    expect(mocks.openIngredientSidebar).toHaveBeenCalledWith(gif);
  });

  it('ignores an action refresh parent after the selected ID changes', async () => {
    const { result, rerender } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const old = deferred<{ id: string }>();
    mocks.service.findOne
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue({ id: 'image-2' });
    const onRefresh = mocks.ingredientActions.mock.lastCall?.[0].onRefresh;
    expect(onRefresh).toBeDefined();
    let refresh = Promise.resolve();
    act(() => {
      refresh = onRefresh?.() ?? Promise.resolve();
    });
    await waitFor(() => expect(mocks.service.findOne).toHaveBeenCalledTimes(2));
    rerender({ currentId: 'image-2' });
    await waitFor(() => expect(result.current.ingredient?.id).toBe('image-2'));
    await act(async () => {
      old.resolve({ id: 'old-action' });
      await refresh;
    });
    expect(result.current.ingredient?.id).toBe('image-2');
  });

  it('ignores action refresh children after the selected ID changes', async () => {
    const { result, rerender } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const old = deferred<{ id: string }[]>();
    mocks.service.findAll
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue([{ id: 'new-child' }]);
    const onRefresh = mocks.ingredientActions.mock.lastCall?.[0].onRefresh;
    expect(onRefresh).toBeDefined();
    let refresh = Promise.resolve();
    act(() => {
      refresh = onRefresh?.() ?? Promise.resolve();
    });
    await waitFor(() => expect(mocks.service.findAll).toHaveBeenCalledTimes(2));
    mocks.service.findOne.mockResolvedValue({ id: 'image-2' });
    rerender({ currentId: 'image-2' });
    await waitFor(() =>
      expect(result.current.childIngredients).toEqual([{ id: 'new-child' }]),
    );
    await act(async () => {
      old.resolve([{ id: 'old-action-child' }]);
      await refresh;
    });
    expect(result.current.childIngredients).toEqual([{ id: 'new-child' }]);
  });

  it('ignores a manual refresh after the selected ID changes', async () => {
    const { result, rerender } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const old = deferred<{ id: string }>();
    const current = deferred<{ id: string }>();
    mocks.service.findOne
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    let refresh = Promise.resolve();
    act(() => {
      refresh = result.current.findIngredient();
    });
    await waitFor(() => expect(mocks.service.findOne).toHaveBeenCalledTimes(2));
    rerender({ currentId: 'image-2' });
    await waitFor(() =>
      expect(mocks.service.findOne).toHaveBeenCalledWith(
        'image-2',
        {},
        expect.any(AbortSignal),
      ),
    );
    await act(async () => {
      old.resolve({ id: 'old-refresh' });
      await refresh;
    });
    // The next asset never shows the previous one, nor its late refresh.
    expect(result.current.ingredient).toBeNull();
    expect(result.current.isLoading).toBe(true);
    await act(async () => {
      current.resolve({ id: 'image-2' });
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.ingredient?.id).toBe('image-2');
  });

  it('ignores manual refresh children after the selected ID changes', async () => {
    const { result, rerender } = renderDetail();
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const old = deferred<{ id: string }[]>();
    mocks.service.findAll
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue([{ id: 'new-child' }]);
    let refresh = Promise.resolve();
    act(() => {
      refresh = result.current.findIngredient();
    });
    await waitFor(() => expect(mocks.service.findAll).toHaveBeenCalledTimes(2));
    mocks.service.findOne.mockResolvedValue({ id: 'image-2' });
    rerender({ currentId: 'image-2' });
    await waitFor(() =>
      expect(result.current.childIngredients).toEqual([{ id: 'new-child' }]),
    );
    await act(async () => {
      old.resolve([{ id: 'old-child' }]);
      await refresh;
    });
    expect(result.current.childIngredients).toEqual([{ id: 'new-child' }]);
  });

  it('ignores an old parent response after the selected ID changes', async () => {
    const old = deferred<{ id: string }>();
    mocks.service.findOne
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue({ id: 'image-2' });
    const { result, rerender } = renderDetail();
    await waitFor(() =>
      expect(mocks.service.findOne).toHaveBeenCalledWith(
        'image-1',
        {},
        expect.any(AbortSignal),
      ),
    );
    rerender({ currentId: 'image-2' });
    await waitFor(() => expect(result.current.ingredient?.id).toBe('image-2'));
    await act(async () => {
      old.resolve({ id: 'image-1' });
    });
    expect(result.current.ingredient?.id).toBe('image-2');
    expect(mocks.service.findAll).toHaveBeenCalledTimes(1);
  });

  it('ignores an old child response after the selected ID changes', async () => {
    const old = deferred<{ id: string }[]>();
    mocks.service.findAll
      .mockReturnValueOnce(old.promise)
      .mockResolvedValue([{ id: 'new-child' }]);
    const { result, rerender } = renderDetail();
    await waitFor(() => expect(mocks.service.findAll).toHaveBeenCalledTimes(1));
    mocks.service.findOne.mockResolvedValue({ id: 'image-2' });
    rerender({ currentId: 'image-2' });
    await waitFor(() =>
      expect(result.current.childIngredients).toEqual([{ id: 'new-child' }]),
    );
    await act(async () => {
      old.resolve([{ id: 'old-child' }]);
    });
    expect(result.current.childIngredients).toEqual([{ id: 'new-child' }]);
  });

  it('paints the cached ingredient and children at once when reopened', async () => {
    const client = createTestQueryClient();
    const first = renderDetail('image-1', client);
    await waitFor(() =>
      expect(first.result.current.childIngredients).toEqual([
        { id: 'child-1' },
      ]),
    );
    first.unmount();

    mocks.service.findOne.mockReturnValue(new Promise(() => undefined));
    mocks.service.findAll.mockReturnValue(new Promise(() => undefined));
    const { result } = renderDetail('image-1', client);

    expect(result.current.isLoading).toBe(false);
    expect(result.current.ingredient).toEqual({ id: 'image-1' });
    expect(result.current.childIngredients).toEqual([{ id: 'child-1' }]);
  });
});
