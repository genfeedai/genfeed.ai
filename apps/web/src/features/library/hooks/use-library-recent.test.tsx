import { queryClientWrapper } from '@app-tests/query-client.harness';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLibraryRecent } from './use-library-recent';

const mocks = vi.hoisted(() => ({
  scope: {
    brandId: 'brand-a' as string | undefined,
    organizationId: 'org-a',
    isReady: true,
    pageScope: 'brand' as 'brand' | 'org',
  },
  findAllPage: vi.fn(),
}));
vi.mock(
  '@hooks/navigation/use-collection-scope/use-collection-scope',
  async (original) => ({
    ...(await original<object>()),
    useCollectionScope: () => mocks.scope,
  }),
);
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: 'viewer', orgId: 'org-a' }),
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ findAllPage: mocks.findAllPage }),
}));

beforeEach(() => {
  mocks.scope = {
    brandId: 'brand-a',
    organizationId: 'org-a',
    isReady: true,
    pageScope: 'brand',
  };
  mocks.findAllPage.mockReset().mockResolvedValue({ items: [] });
});

describe('Library recent assets', () => {
  it('reads a bounded page in the active brand and rejects foreign or deleted assets', async () => {
    mocks.findAllPage.mockResolvedValue({
      items: [
        { id: 'owned', brandId: 'brand-a', organizationId: 'org-a' },
        { id: 'foreign-brand', brandId: 'brand-b', organizationId: 'org-a' },
        { id: 'foreign-org', brandId: 'brand-a', organizationId: 'org-b' },
        {
          id: 'deleted',
          brandId: 'brand-a',
          organizationId: 'org-a',
          isDeleted: true,
        },
      ],
    });
    const { result } = renderHook(() => useLibraryRecent(), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() =>
      expect(result.current.items.map((item) => item.id)).toEqual(['owned']),
    );
    expect(mocks.findAllPage).toHaveBeenCalledWith(
      { brandId: 'brand-a', limit: 6, page: 1, sort: 'createdAt: -1' },
      expect.any(AbortSignal),
    );
  });
  it('refreshes real assets after the Library summary changes', async () => {
    mocks.findAllPage.mockResolvedValue({
      items: [{ id: 'old', brandId: 'brand-a', organizationId: 'org-a' }],
    });
    const { result, rerender } = renderHook(
      ({ revision }) => useLibraryRecent(revision),
      { initialProps: { revision: 1 }, wrapper: queryClientWrapper() },
    );
    await waitFor(() =>
      expect(result.current.items.map((item) => item.id)).toEqual(['old']),
    );
    mocks.findAllPage.mockResolvedValue({
      items: [{ id: 'new', brandId: 'brand-a', organizationId: 'org-a' }],
    });
    rerender({ revision: 2 });
    await waitFor(() =>
      expect(result.current.items.map((item) => item.id)).toEqual(['new']),
    );
  });

  it('widens only the brand axis at organization scope', async () => {
    mocks.scope = { ...mocks.scope, brandId: undefined, pageScope: 'org' };
    mocks.findAllPage.mockResolvedValue({
      items: [
        { id: 'another-brand', brandId: 'brand-b', organizationId: 'org-a' },
      ],
    });
    const { result } = renderHook(() => useLibraryRecent(), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.items).toHaveLength(1));
    expect(mocks.findAllPage.mock.calls[0][0]).toEqual({
      allBrands: true,
      limit: 6,
      page: 1,
      sort: 'createdAt: -1',
    });
  });
  it('waits for collection scope readiness', () => {
    mocks.scope.isReady = false;
    const { result } = renderHook(() => useLibraryRecent(), {
      wrapper: queryClientWrapper(),
    });
    expect(result.current.items).toEqual([]);
    expect(mocks.findAllPage).not.toHaveBeenCalled();
  });
  it('does not turn a failed read into an empty Library', async () => {
    mocks.findAllPage.mockRejectedValue(new Error('Unavailable'));
    const { result } = renderHook(() => useLibraryRecent(), {
      wrapper: queryClientWrapper(),
    });
    await waitFor(() => expect(result.current.error).toBeTruthy());
    expect(result.current.items).toEqual([]);
  });
});
