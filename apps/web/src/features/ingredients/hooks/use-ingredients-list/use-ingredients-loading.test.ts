import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import {
  IngredientCategory,
  LibraryShelf,
  PageScope,
} from '@genfeedai/contracts';
import { LIBRARY_ASSETS_REFRESH_EVENT } from '@genfeedai/contracts/constants';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { useIngredientsLoading } from '@/features/ingredients/hooks/use-ingredients-list/use-ingredients-loading';

const mockGetIngredientsService = vi.fn();
const mockGetFoldersService = vi.fn();
const { cacheStore, mockLoggerError, mockNotificationError } = vi.hoisted(
  () => ({
    cacheStore: new Map<string, unknown>(),
    mockLoggerError: vi.fn(),
    mockNotificationError: vi.fn(),
  }),
);

vi.mock('@helpers/data/cache/cache.helper', () => ({
  createCacheKey: vi.fn((...args: string[]) => args.join(':')),
  createLocalStorageCache: vi.fn((config?: { prefix?: string }) => {
    const prefix = config?.prefix ?? '';
    return {
      get: vi.fn((key: string) => cacheStore.get(`${prefix}${key}`) ?? null),
      set: vi.fn((key: string, value: unknown) => {
        cacheStore.set(`${prefix}${key}`, value);
      }),
    };
  }),
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: vi.fn((fn: (token: string) => unknown) => {
    const service = fn('test-token') as {
      serviceKind?: 'folders' | 'ingredients';
    };
    if (service.serviceKind === 'ingredients') {
      return mockGetIngredientsService;
    }
    return mockGetFoldersService;
  }),
}));

vi.mock('@genfeedai/services/content/folders.service', () => ({
  FoldersService: {
    getInstance: vi.fn(() => ({
      findAll: vi.fn().mockResolvedValue([]),
      serviceKind: 'folders',
    })),
  },
}));

vi.mock('@genfeedai/services/content/ingredients.service', () => ({
  IngredientsService: {
    getInstance: vi.fn(() => ({
      findAll: vi.fn().mockResolvedValue([]),
      serviceKind: 'ingredients',
    })),
  },
}));

vi.mock('@genfeedai/services/core/notifications.service', () => {
  const service = {
    error: mockNotificationError,
    success: vi.fn(),
  };

  return {
    NotificationsService: {
      getInstance: vi.fn(() => service),
    },
  };
});

vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: {
    error: mockLoggerError,
    info: vi.fn(),
  },
}));

/** Wraps a rows-only mock as the paged read the Library now issues. */
function pageOf(
  rows: (query: unknown, signal?: AbortSignal) => Promise<IIngredient[]>,
  links: { hasNext?: boolean; nextCursor?: string | null; page?: number } = {},
) {
  return vi.fn(async (query: unknown, signal?: AbortSignal) => {
    const items = await rows(query, signal);
    return {
      hasNext: links.hasNext ?? false,
      hasPrevious: false,
      items,
      nextCursor: links.nextCursor,
      page: links.page ?? 1,
      pageSize: 30,
      total: items.length,
      totalPages: 1,
    };
  });
}

describe('useIngredientsLoading', () => {
  let ingredientsFindAllMock: Mock<
    (query: unknown, signal?: AbortSignal) => Promise<IIngredient[]>
  >;
  const baseProps = {
    brandId: 'brand-1',
    currentPage: 1,
    formatFilter: undefined,
    isScopeReady: true,
    loadFolders: true,
    onRefresh: vi.fn(),
    organizationId: 'org-1',
    parsedSearchParams: new URLSearchParams(),
    query: { category: '', format: '', search: '' },
    scope: PageScope.BRAND,
    setIsRefreshing: vi.fn(),
    singularType: IngredientCategory.VIDEO,
    type: 'videos',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    cacheStore.clear();
    ingredientsFindAllMock = vi
      .fn<(query: unknown, signal?: AbortSignal) => Promise<IIngredient[]>>()
      .mockResolvedValue([]);
    mockGetIngredientsService.mockResolvedValue({
      findAll: ingredientsFindAllMock,
      findAllPage: pageOf((query, signal) =>
        ingredientsFindAllMock(query, signal),
      ),
    });
    mockGetFoldersService.mockResolvedValue({
      findAll: vi.fn().mockResolvedValue([]),
    });
  });

  it('removes just the successfully moved rows from Unsorted', async () => {
    ingredientsFindAllMock.mockResolvedValue([
      { id: 'first' },
      { id: 'failed' },
    ] as IIngredient[]);
    const { result } = renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          query: { ...baseProps.query, shelf: LibraryShelf.UNSORTED },
        }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.ingredients).toHaveLength(2));
    act(() =>
      window.dispatchEvent(
        new CustomEvent(LIBRARY_ASSETS_REFRESH_EVENT, {
          detail: {
            isListRefresh: false,
            change: { kind: 'move', ids: ['first'], folderId: 'folder' },
          },
        }),
      ),
    );
    await waitFor(() =>
      expect(result.current.ingredients.map((asset) => asset.id)).toEqual([
        'failed',
      ]),
    );
  });

  it('keeps older rows on a same-list refresh, following fresh cursors', async () => {
    const findAllPage = vi
      .fn()
      .mockResolvedValueOnce({ items: [{ id: 'a' }], nextCursor: 'old' })
      .mockResolvedValueOnce({ items: [{ id: 'b' }], nextCursor: null })
      .mockResolvedValueOnce({
        items: [{ id: 'a', promptText: 'edited' }],
        nextCursor: 'new',
      })
      .mockImplementation(async ({ cursor }) => ({
        items: [{ id: cursor === 'new' ? 'b' : 'stale' }],
        nextCursor: null,
      }));
    mockGetIngredientsService.mockResolvedValue({ findAllPage });
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.hasMoreIngredients).toBe(true));
    await act(async () => result.current.loadMoreIngredients());
    await waitFor(() => expect(result.current.ingredients).toHaveLength(2));
    act(() => window.dispatchEvent(new Event(LIBRARY_ASSETS_REFRESH_EVENT)));
    await waitFor(() =>
      expect(result.current.ingredients[0]?.promptText).toBe('edited'),
    );
    expect(result.current.ingredients.map((item) => item.id)).toEqual([
      'a',
      'b',
    ]);
  });

  it('returns required fields', () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });

    expect(result.current).toHaveProperty('ingredients');
    expect(result.current).toHaveProperty('isLoading');
    expect(result.current).toHaveProperty('loadError');
    expect(result.current).toHaveProperty('folders');
    expect(result.current).toHaveProperty('findAllIngredientsByCategory');
    expect(result.current).toHaveProperty('findAllFolders');
    expect(result.current).toHaveProperty('setIngredients');
    expect(result.current).toHaveProperty('notificationsService');
    expect(result.current).toHaveProperty('selectedFolderId');
  });

  it('stays loading while the brand is still resolving, then stops when there is none', () => {
    const { rerender, result } = renderHook(
      ({ isScopeReady }) =>
        useIngredientsLoading({
          ...baseProps,
          brandId: undefined,
          isScopeReady,
        }),
      { wrapper: queryClientWrapper(), initialProps: { isScopeReady: false } },
    );

    expect(result.current.isLoading).toBe(true);
    expect(ingredientsFindAllMock).not.toHaveBeenCalled();

    rerender({ isScopeReady: true });

    expect(result.current.isLoading).toBe(false);
  });

  it('initializes with empty ingredients and folders', () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    expect(result.current.ingredients).toEqual([]);
    expect(result.current.folders).toEqual([]);
  });

  it('initializes isLoading state', () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    expect(typeof result.current.isLoading).toBe('boolean');
  });

  it('findAllIngredientsByCategory and findAllFolders are functions', () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    expect(typeof result.current.findAllIngredientsByCategory).toBe('function');
    expect(typeof result.current.findAllFolders).toBe('function');
  });

  it('adds lightweight=true for media list fetches', async () => {
    renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(ingredientsFindAllMock).toHaveBeenCalled();
    });

    const firstCallParams = ingredientsFindAllMock.mock.calls[0]?.[0] as {
      lightweight?: boolean;
    };
    expect(firstCallParams.lightweight).toBe(true);
  });

  it('lists every organization for the admin scope and turns the type into a category filter', async () => {
    renderHook(
      () =>
        useIngredientsLoading({ ...baseProps, scope: PageScope.SUPERADMIN }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(ingredientsFindAllMock).toHaveBeenCalled();
    });

    const params = ingredientsFindAllMock.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(params.allOrganizations).toBe(true);
    expect(params.organizationId).toBeUndefined();
    expect(params.categories).toEqual([IngredientCategory.VIDEO]);
  });

  it('narrows the admin list to the organization and brand picked in the subbar', async () => {
    renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          parsedSearchParams: new URLSearchParams(
            'organization=org-9&brand=b-9',
          ),
          scope: PageScope.SUPERADMIN,
          singularType: 'ingredient',
          type: 'ingredients',
        }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(ingredientsFindAllMock).toHaveBeenCalled();
    });

    const params = ingredientsFindAllMock.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(params.organizationId).toBe('org-9');
    expect(params.brandId).toBe('b-9');
    expect(params.allOrganizations).toBeUndefined();
    expect(params.categories).toBeUndefined();
  });

  it('loads every filtered Failed shelf page while preserving its brand and search', async () => {
    const findAllPages = vi
      .fn()
      .mockResolvedValue([{ id: 'last-page-failure' }]);
    mockGetIngredientsService.mockResolvedValue({
      findAll: ingredientsFindAllMock,
      findAllPages,
    });
    const { result } = renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          query: {
            shelf: LibraryShelf.FAILED,
            search: 'coffee',
            folder: 'folder-1',
          },
        }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => expect(result.current.ingredients).toHaveLength(1));
    expect(findAllPages).toHaveBeenCalledWith(
      expect.objectContaining({
        brand: 'brand-1',
        shelf: LibraryShelf.FAILED,
        search: 'coffee',
        folder: 'folder-1',
      }),
      expect.any(AbortSignal),
    );
    expect(ingredientsFindAllMock).not.toHaveBeenCalled();
  });

  it('lists the organization through the same ingredients list, across every brand', async () => {
    renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          query: {},
          scope: PageScope.ORGANIZATION,
          singularType: IngredientCategory.INGREDIENT,
          type: 'ingredients',
        }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(ingredientsFindAllMock).toHaveBeenCalled();
    });

    const params = ingredientsFindAllMock.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;
    expect(params).toMatchObject({ allBrands: true, paging: 'cursor' });
    expect(params).not.toHaveProperty('brand');
    expect(params).not.toHaveProperty('category');
  });

  it('strips empty query params before requesting ingredients', async () => {
    renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          query: {
            brand: '',
            favorite: '',
            format: 'landscape',
            provider: '',
            search: '',
            sort: '',
            status: ['generated', 'processing', 'validated'],
            type: '',
          },
        }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(ingredientsFindAllMock).toHaveBeenCalled();
    });

    const firstCallParams = ingredientsFindAllMock.mock.calls[0]?.[0] as Record<
      string,
      unknown
    >;

    expect(firstCallParams).toMatchObject({
      brand: 'brand-1',
      format: 'landscape',
      lightweight: true,
      page: 1,
      status: ['generated', 'processing', 'validated'],
    });
    expect(firstCallParams).not.toHaveProperty('favorite');
    expect(firstCallParams).not.toHaveProperty('model');
    expect(firstCallParams).not.toHaveProperty('provider');
    expect(firstCallParams).not.toHaveProperty('search');
    expect(firstCallParams).not.toHaveProperty('sort');
    expect(firstCallParams).not.toHaveProperty('type');
  });

  it('exposes a recoverable error when the query fails without cached assets', async () => {
    ingredientsFindAllMock.mockRejectedValue(new Error('network unavailable'));

    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.ingredients).toEqual([]);
    expect(result.current.loadError).toBe('Failed to load videos');
    expect(mockNotificationError).toHaveBeenCalledWith('Failed to load videos');
    expect(mockLoggerError).toHaveBeenCalled();
  });

  it('normalizes a rejected JSON:API object payload on the unsorted shelf', async () => {
    ingredientsFindAllMock.mockRejectedValue({
      errors: [
        {
          code: '500',
          detail: 'Failed for user@example.com with token secret-token',
          meta: { email: 'user@example.com', token: 'secret-token' },
          title: 'Ingredient query failed',
        },
      ],
      request: { body: { password: 'super-secret' } },
    });

    const { result } = renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          query: { shelf: 'unsorted' },
          singularType: IngredientCategory.INGREDIENT,
          type: 'ingredients',
        }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    expect(result.current.loadError).toBe('Failed to load ingredients');
    expect(mockNotificationError).toHaveBeenCalledWith(
      'Failed to load ingredients',
    );

    const ingredientsLog = mockLoggerError.mock.calls.find(
      (call) => call[0] === 'GET /ingredients failed',
    );
    expect(ingredientsLog).toEqual([
      'GET /ingredients failed',
      expect.objectContaining({
        error: expect.objectContaining({
          category: 'Ingredient query failed',
          message: 'Ingredient query failed',
          name: 'ServiceOperationError',
        }),
        reportToSentry: true,
        tags: expect.objectContaining({
          error_category: 'Ingredient query failed',
          operation: 'GET /ingredients',
          surface: 'library',
        }),
      }),
    ]);

    expect(JSON.stringify(ingredientsLog?.[1])).not.toContain(
      'user@example.com',
    );
    expect(JSON.stringify(ingredientsLog?.[1])).not.toContain('secret-token');
    expect(JSON.stringify(ingredientsLog?.[1])).not.toContain('super-secret');
  });

  it('reports a generic service failure as one normalized Error', async () => {
    ingredientsFindAllMock.mockRejectedValue(new Error('Network error'));

    const { result } = renderHook(
      () =>
        useIngredientsLoading({
          ...baseProps,
          query: { shelf: 'unsorted' },
          singularType: IngredientCategory.INGREDIENT,
          type: 'ingredients',
        }),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });

    const ingredientsLogs = mockLoggerError.mock.calls.filter(
      (call) => call[0] === 'GET /ingredients failed',
    );
    expect(ingredientsLogs.length).toBeGreaterThan(0);
    for (const call of ingredientsLogs) {
      expect(call?.[1]).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({
            message: 'Network error',
            name: 'ServiceOperationError',
          }),
          reportToSentry: true,
          tags: expect.objectContaining({
            error_category: 'service_operation',
            operation: 'GET /ingredients',
            surface: 'library',
          }),
        }),
      );
    }
  });
  it('ignores an older refresh that resolves after the latest review refresh', async () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    let resolveOld: ((assets: IIngredient[]) => void) | undefined;
    ingredientsFindAllMock.mockImplementationOnce(
      () =>
        new Promise<IIngredient[]>((resolve) => {
          resolveOld = resolve;
        }),
    );
    ingredientsFindAllMock.mockResolvedValueOnce([]);
    act(() => window.dispatchEvent(new Event(LIBRARY_ASSETS_REFRESH_EVENT)));
    await waitFor(() => expect(resolveOld).toBeDefined());
    act(() => window.dispatchEvent(new Event(LIBRARY_ASSETS_REFRESH_EVENT)));
    await waitFor(() =>
      expect(baseProps.setIsRefreshing).toHaveBeenLastCalledWith(false),
    );
    await act(async () =>
      resolveOld?.([{ id: 'rejected-asset' } as IIngredient]),
    );
    expect(result.current.ingredients).toEqual([]);
  });

  it('skips a second list fetch when the sender already reloaded the list', async () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const callsAfterLoad = ingredientsFindAllMock.mock.calls.length;

    act(() => {
      window.dispatchEvent(
        new CustomEvent(LIBRARY_ASSETS_REFRESH_EVENT, {
          detail: { isListRefresh: false },
        }),
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(ingredientsFindAllMock).toHaveBeenCalledTimes(callsAfterLoad);

    act(() => {
      window.dispatchEvent(new Event(LIBRARY_ASSETS_REFRESH_EVENT));
    });
    await waitFor(() => {
      expect(ingredientsFindAllMock.mock.calls.length).toBeGreaterThan(
        callsAfterLoad,
      );
    });
  });

  it('preserves visible review decisions when a refresh fails', async () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const approved = { id: 'approved', status: 'VALIDATED' } as IIngredient;
    act(() => result.current.setIngredients([approved]));
    ingredientsFindAllMock.mockRejectedValueOnce(new Error('unavailable'));
    await act(async () => result.current.findAllIngredientsByCategory(true));
    // Cache writes reach the hook on the next tick, not inside this act.
    await waitFor(() => expect(result.current.ingredients).toEqual([approved]));
    expect(mockNotificationError).toHaveBeenCalledWith(
      'Failed to refresh videos',
    );
  });

  it('sends exactly one list request on mount', async () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await Promise.resolve();
    });

    expect(ingredientsFindAllMock).toHaveBeenCalledTimes(1);
  });

  it('sends exactly one list request per filter change', async () => {
    const { result, rerender } = renderHook(
      (props: typeof baseProps) => useIngredientsLoading(props),
      { wrapper: queryClientWrapper(), initialProps: baseProps },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    const callsAfterMount = ingredientsFindAllMock.mock.calls.length;

    rerender({ ...baseProps, query: { ...baseProps.query, search: 'cat' } });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await Promise.resolve();
    });

    expect(ingredientsFindAllMock).toHaveBeenCalledTimes(callsAfterMount + 1);
  });

  it('passes an abort signal so superseded list requests are cancelled on the wire', async () => {
    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    const signal = ingredientsFindAllMock.mock.calls[0]?.[1];
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it('requests keyset pages and appends the next page on demand', async () => {
    const first = [{ id: 'a' }, { id: 'b' }] as IIngredient[];
    const second = [{ id: 'b' }, { id: 'c' }] as IIngredient[];
    const findAllPage = vi
      .fn()
      .mockResolvedValueOnce({
        hasNext: true,
        hasPrevious: false,
        items: first,
        nextCursor: 'cursor-1',
        page: 1,
        pageSize: 30,
        total: 2,
        totalPages: 1,
      })
      .mockResolvedValueOnce({
        hasNext: false,
        hasPrevious: false,
        items: second,
        nextCursor: null,
        page: 1,
        pageSize: 30,
        total: 2,
        totalPages: 1,
      });
    mockGetIngredientsService.mockResolvedValue({ findAllPage });

    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(findAllPage.mock.calls[0]?.[0]).toMatchObject({ paging: 'cursor' });
    expect(result.current.hasMoreIngredients).toBe(true);

    await act(async () => {
      await result.current.loadMoreIngredients();
    });

    expect(findAllPage.mock.calls[1]?.[0]).toMatchObject({
      cursor: 'cursor-1',
      paging: 'cursor',
    });
    expect(result.current.ingredients.map((item) => item.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
    expect(result.current.hasMoreIngredients).toBe(false);
  });

  it('keeps older pages when the inspector selection changes in the URL', async () => {
    ingredientsFindAllMock
      .mockResolvedValueOnce([{ id: 'newer' } as IIngredient])
      .mockResolvedValueOnce([{ id: 'older' } as IIngredient]);
    mockGetIngredientsService.mockResolvedValue({
      findAllPage: pageOf(ingredientsFindAllMock, {
        hasNext: true,
        nextCursor: 'cursor-1',
      }),
    });
    const { result, rerender } = renderHook(
      (search: string) =>
        useIngredientsLoading({
          ...baseProps,
          query: { ...baseProps.query },
          parsedSearchParams: new URLSearchParams(search),
        }),
      { initialProps: '', wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.hasMoreIngredients).toBe(true));
    await act(async () => {
      await result.current.loadMoreIngredients();
    });
    await waitFor(() => expect(result.current.ingredients).toHaveLength(2));
    const loaded = result.current.ingredients;
    rerender('selected=older');
    expect(result.current.ingredients).toBe(loaded);
    expect(result.current.isLoading).toBe(false);
  });

  it('asks for the next page number when the API answers with page links', async () => {
    const findAllPage = pageOf(async () => [{ id: 'a' }] as IIngredient[], {
      hasNext: true,
      page: 1,
    });
    mockGetIngredientsService.mockResolvedValue({ findAllPage });

    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => {
      await result.current.loadMoreIngredients();
    });

    expect(findAllPage.mock.calls[1]?.[0]).toMatchObject({ page: 2 });
  });

  it('drops an older page that resolves after the list reloaded', async () => {
    let resolveOlder: ((rows: IIngredient[]) => void) | undefined;
    const findAllPage = vi
      .fn()
      .mockResolvedValueOnce({
        hasNext: true,
        hasPrevious: false,
        items: [{ id: 'a' }],
        nextCursor: 'cursor-1',
        page: 1,
        pageSize: 30,
        total: 1,
        totalPages: 1,
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOlder = (rows) =>
              resolve({
                hasNext: false,
                hasPrevious: false,
                items: rows,
                nextCursor: null,
                page: 1,
                pageSize: 30,
                total: 1,
                totalPages: 1,
              });
          }),
      )
      .mockResolvedValue({
        hasNext: false,
        hasPrevious: false,
        items: [{ id: 'fresh' }],
        nextCursor: null,
        page: 1,
        pageSize: 30,
        total: 1,
        totalPages: 1,
      });
    mockGetIngredientsService.mockResolvedValue({ findAllPage });

    const { result } = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    let pending: Promise<void> | undefined;
    act(() => {
      pending = result.current.loadMoreIngredients();
    });
    await waitFor(() => expect(resolveOlder).toBeDefined());
    await act(async () => result.current.findAllIngredientsByCategory(true));
    await act(async () => {
      resolveOlder?.([{ id: 'stale' }] as IIngredient[]);
      await pending;
    });

    expect(result.current.ingredients.map((item) => item.id)).toEqual([
      'fresh',
    ]);
  });

  it('paints the cached list at once when the Library is opened again', async () => {
    const client = createTestQueryClient();
    ingredientsFindAllMock.mockResolvedValueOnce([
      { id: 'cached-asset' },
    ] as IIngredient[]);
    const firstVisit = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(client),
    });
    await waitFor(() =>
      expect(firstVisit.result.current.ingredients).toEqual([
        { id: 'cached-asset' },
      ]),
    );
    firstVisit.unmount();

    ingredientsFindAllMock.mockImplementationOnce(() => new Promise(() => {}));
    const secondVisit = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(client),
    });

    expect(secondVisit.result.current.isLoading).toBe(false);
    expect(secondVisit.result.current.ingredients).toEqual([
      { id: 'cached-asset' },
    ]);
  });

  it("never paints one brand's cached list under another brand", async () => {
    const client = createTestQueryClient();
    ingredientsFindAllMock.mockResolvedValueOnce([
      { id: 'brand-1-asset' },
    ] as IIngredient[]);
    const firstVisit = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(client),
    });
    await waitFor(() =>
      expect(firstVisit.result.current.ingredients).toHaveLength(1),
    );
    firstVisit.unmount();

    ingredientsFindAllMock.mockImplementationOnce(() => new Promise(() => {}));
    const otherBrand = renderHook(
      () => useIngredientsLoading({ ...baseProps, brandId: 'brand-2' }),
      { wrapper: queryClientWrapper(client) },
    );

    expect(otherBrand.result.current.isLoading).toBe(true);
    expect(otherBrand.result.current.ingredients).toEqual([]);
  });

  it('debounces, caps, and compacts offline localStorage cache writes without losing offline fallback', async () => {
    const oversizedList = Array.from({ length: 85 }, (_, index) => ({
      generationEntry: { payload: 'x'.repeat(200) },
      id: `asset-${index}`,
      mediaDelivery: { state: 'READY', url: 'https://signed.test/v.mp4' },
      metadata: {
        duration: 12,
        height: 1080,
        rawExifBlob: 'large-exif',
        width: 1920,
      },
      metadataLabel: `Asset ${index}`,
      posts: [{ id: 'post-1' }],
      prompt: { text: 'very long prompt' },
      thumbnailUrl: `https://cdn.test/thumb-${index}.jpg`,
    })) as unknown as IIngredient[];

    ingredientsFindAllMock.mockResolvedValueOnce(oversizedList);

    const first = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() =>
      expect(first.result.current.ingredients).toHaveLength(85),
    );

    // Must not synchronously serialize and write during fetch resolution.
    expect(cacheStore.size).toBe(0);

    // Once the debounce window passes, the compact capped snapshot is persisted.
    await waitFor(
      () => {
        expect(cacheStore.size).toBeGreaterThan(0);
      },
      { timeout: 2000 },
    );

    const storedListEntry = [...cacheStore.entries()].find(
      ([key]) =>
        key.startsWith('ingredients:list:') &&
        !key.startsWith('ingredients:list:meta:'),
    );
    const storedItems = storedListEntry?.[1] as Array<Record<string, unknown>>;
    expect(storedItems).toHaveLength(60);
    expect(storedItems[0]).toMatchObject({
      id: 'asset-0',
      metadata: { duration: 12, height: 1080, width: 1920 },
      metadataLabel: 'Asset 0',
      thumbnailUrl: 'https://cdn.test/thumb-0.jpg',
    });
    expect(storedItems[0]).not.toHaveProperty('mediaDelivery');
    expect(storedItems[0]).not.toHaveProperty('generationEntry');
    expect(storedItems[0]).not.toHaveProperty('prompt');
    expect(storedItems[0]).not.toHaveProperty('posts');
    expect(storedItems[0]?.metadata).not.toHaveProperty('rawExifBlob');

    first.unmount();

    // A later offline load falls back to the compacted localStorage snapshot.
    ingredientsFindAllMock.mockRejectedValueOnce(new Error('offline'));
    const offline = renderHook(() => useIngredientsLoading(baseProps), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(offline.result.current.isLoading).toBe(false));
    expect(offline.result.current.isUsingCache).toBe(true);
    expect(offline.result.current.ingredients).toHaveLength(60);
    expect(offline.result.current.ingredients[0]?.id).toBe('asset-0');
  });
});
