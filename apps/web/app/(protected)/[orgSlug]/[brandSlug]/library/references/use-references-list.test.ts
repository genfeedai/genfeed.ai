// @vitest-environment jsdom
import { paginatedResponse } from '@app-tests/paginated-response';
import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { PageScope } from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useCharactersPage } from './use-characters-page';
import { useReferencesList } from './use-references-list';

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  searchParams: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/main/library/references',
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => navigation.searchParams,
}));

const mocks = vi.hoisted(() => ({
  brand: { brandId: 'brand-1', brands: [], organizationId: 'org-1' },
  listCharactersPage: vi.fn(),
  listPage: vi.fn(),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return {
    useTranslations: (namespace: string) => translateFromCatalog(namespace),
  };
});

vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => mocks.brand,
}));

vi.mock('@/hooks/auth/use-user-role/use-user-role', () => ({
  useUserRole: () => undefined,
}));

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));

vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => ({
  useSocketManager: () => ({ subscribe: vi.fn(() => vi.fn()) }),
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock('@services/content/personas.service', () => ({
  PersonasService: {
    getInstance: () => ({ listCharactersPage: mocks.listCharactersPage }),
  },
}));

vi.mock('@services/content/library-elements.service', () => ({
  LibraryElementsService: {
    getInstance: () => ({ listPage: mocks.listPage }),
  },
}));

const anna = {
  coverIngredientId: 'img-1',
  handle: 'anna',
  id: 'p1',
  kind: 'CHARACTER',
  label: 'Anna',
  referenceIngredientIds: ['img-1', 'img-2'],
};
const NO_KINDS: never[] = [];

function useList() {
  return useReferencesList(PageScope.BRAND, NO_KINDS, '');
}

describe('useReferencesList', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    navigation.searchParams = new URLSearchParams();
    mocks.brand = { ...mocks.brand, brandId: 'brand-1' };
    mocks.listPage.mockResolvedValue(
      paginatedResponse([anna], { totalDocs: 61, totalPages: 5 }),
    );
  });

  it("reads every brand's characters on the organization page", async () => {
    mocks.listCharactersPage.mockResolvedValue(
      paginatedResponse([
        { id: 'p9', label: 'Zoe', referenceIngredientIds: [] },
      ]),
    );
    const { result } = renderHook(
      () => useReferencesList(PageScope.ORGANIZATION, NO_KINDS, ''),
      { wrapper: queryClientWrapper() },
    );

    await waitFor(() =>
      expect(result.current.references).toMatchObject([
        { id: 'p9', kind: 'CHARACTER' },
      ]),
    );
    expect(mocks.listPage).not.toHaveBeenCalled();
  });

  it('shows edited pictures at once and keeps the totals', async () => {
    const { result } = renderHook(
      () => ({ characters: useCharactersPage(), list: useList() }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.list.isLoading).toBe(false));

    act(() => {
      result.current.characters.applyReferences('p1', [
        { ingredientId: 'img-2', position: 0 },
      ]);
    });

    await waitFor(() =>
      expect(result.current.list.references[0]).toMatchObject({
        avatarIngredientId: 'img-2',
        referenceIngredientIds: ['img-2'],
      }),
    );
    expect(result.current.list.pageTotals).toEqual({
      totalDocs: 61,
      totalPages: 5,
    });
  });

  it('re-reads the list after a character changes', async () => {
    const { result } = renderHook(
      () => ({ characters: useCharactersPage(), list: useList() }),
      { wrapper: queryClientWrapper() },
    );
    await waitFor(() => expect(result.current.list.isLoading).toBe(false));
    mocks.listPage.mockResolvedValue(
      paginatedResponse([{ ...anna, label: 'Anna renamed' }]),
    );

    await act(() => result.current.characters.refreshCharacters());

    await waitFor(() =>
      expect(result.current.list.references[0]?.label).toBe('Anna renamed'),
    );
  });

  it('paints the cached rows at once when the page is opened again', async () => {
    const wrapper = queryClientWrapper(createTestQueryClient());
    const first = renderHook(useList, { wrapper });
    await waitFor(() =>
      expect(first.result.current.references).toHaveLength(1),
    );
    first.unmount();

    mocks.listPage.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(useList, { wrapper });

    expect(result.current.isLoading).toBe(false);
    expect(result.current.references[0]?.label).toBe('Anna');
  });

  it('never shows another brand the rows cached for this one', async () => {
    const wrapper = queryClientWrapper(createTestQueryClient());
    const first = renderHook(useList, { wrapper });
    await waitFor(() =>
      expect(first.result.current.references).toHaveLength(1),
    );
    first.unmount();

    mocks.brand = { ...mocks.brand, brandId: 'brand-2' };
    mocks.listPage.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(useList, { wrapper });

    expect(result.current.isLoading).toBe(true);
    expect(result.current.references).toEqual([]);
  });

  it('keeps the current rows on screen while the next page loads', async () => {
    const { rerender, result } = renderHook(useList, {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.references).toHaveLength(1));

    mocks.listPage.mockReturnValue(new Promise(() => undefined));
    navigation.searchParams = new URLSearchParams('page=2');
    rerender();

    await waitFor(() =>
      expect(mocks.listPage.mock.lastCall?.[0]).toMatchObject({ page: 2 }),
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.references[0]?.label).toBe('Anna');
  });
});
