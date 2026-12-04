import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAuthorizedMediaUrls } from './use-authorized-media-urls';

const { previewGrant, getService } = vi.hoisted(() => {
  const previewGrant = vi.fn();
  return {
    getService: vi.fn(async () => ({ previewGrant })),
    previewGrant,
  };
});

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', async () => ({
  useAuthIdentity: (await import('@app-tests/query-client.harness'))
    .useTestViewer,
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => getService,
}));

function ingredientWith(
  id: string,
  mediaDelivery: IIngredient['mediaDelivery'],
): IIngredient {
  return { cdnUrl: null, id, mediaDelivery } as unknown as IIngredient;
}

describe('useAuthorizedMediaUrls', () => {
  beforeEach(() => vi.clearAllMocks());

  it('uses the URL of a ready grant without reading it again', () => {
    const ingredients = {
      'image:a': ingredientWith('a', {
        expiresAt: null,
        id: 'a',
        purpose: 'preview',
        state: 'READY',
        url: 'https://signed.test/a',
      }),
    };
    const { result } = renderHook(() => useAuthorizedMediaUrls(ingredients), {
      wrapper: queryClientWrapper(createTestQueryClient()),
    });
    expect(result.current['image:a']).toBe('https://signed.test/a');
    expect(previewGrant).not.toHaveBeenCalled();
  });

  it('reads a pending grant until its URL is issued', async () => {
    previewGrant.mockResolvedValue({
      expiresAt: null,
      id: 'b',
      purpose: 'preview',
      state: 'READY',
      url: 'https://signed.test/b',
    });
    const ingredients = {
      'image:b': ingredientWith('b', {
        expiresAt: null,
        id: 'b',
        purpose: 'preview',
        state: 'PENDING',
        url: null,
      }),
    };
    const { result } = renderHook(() => useAuthorizedMediaUrls(ingredients), {
      wrapper: queryClientWrapper(createTestQueryClient()),
    });
    expect(result.current['image:b']).toBeUndefined();
    await waitFor(() =>
      expect(result.current['image:b']).toBe('https://signed.test/b'),
    );
    expect(previewGrant).toHaveBeenCalledWith('b', expect.any(AbortSignal));
  });

  it('has no URL for an unsupported grant and does not read it', () => {
    const ingredients = {
      'image:c': ingredientWith('c', {
        expiresAt: null,
        id: 'c',
        purpose: 'preview',
        state: 'UNSUPPORTED',
        url: null,
      }),
    };
    const { result } = renderHook(() => useAuthorizedMediaUrls(ingredients), {
      wrapper: queryClientWrapper(createTestQueryClient()),
    });
    expect(result.current['image:c']).toBeUndefined();
    expect(previewGrant).not.toHaveBeenCalled();
  });

  it('memoizes the returned urls object when resolved URLs are unchanged across rerenders', () => {
    const queryClient = createTestQueryClient();
    const { result, rerender } = renderHook(
      ({ ingredients }) => useAuthorizedMediaUrls(ingredients),
      {
        initialProps: {
          ingredients: {
            'image:a': ingredientWith('a', {
              expiresAt: null,
              id: 'a',
              purpose: 'preview',
              state: 'READY',
              url: 'https://signed.test/a',
            }),
          },
        },
        wrapper: queryClientWrapper(queryClient),
      },
    );

    const firstUrls = result.current;
    rerender({
      ingredients: {
        'image:a': ingredientWith('a', {
          expiresAt: null,
          id: 'a',
          purpose: 'preview',
          state: 'READY',
          url: 'https://signed.test/a',
        }),
      },
    });

    expect(result.current).toBe(firstUrls);
  });

  it('disables background refetching and enforces a 15-second minimum expiry refresh delay', () => {
    const queryClient = createTestQueryClient();
    const soonExpiring = new Date(Date.now() + 5_000).toISOString();
    renderHook(
      () =>
        useAuthorizedMediaUrls({
          'image:expiring': ingredientWith('expiring', {
            expiresAt: soonExpiring,
            id: 'expiring',
            purpose: 'preview',
            state: 'READY',
            url: 'https://signed.test/expiring',
          }),
        }),
      { wrapper: queryClientWrapper(queryClient) },
    );

    const query = queryClient.getQueryCache().getAll()[0];
    const observerOptions = query?.observers[0]?.options as {
      refetchInterval?: (q: unknown) => number | false;
      refetchIntervalInBackground?: boolean;
    };
    expect(observerOptions?.refetchIntervalInBackground).toBe(false);
    expect(observerOptions?.refetchInterval?.(query)).toBe(15_000);
  });
});
