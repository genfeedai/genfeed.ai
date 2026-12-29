import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  service: { getWaitingCount: vi.fn() },
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ isSignedIn: true, userId: 'alice' }),
}));
vi.mock(
  '@hooks/navigation/use-collection-scope/use-collection-scope',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@hooks/navigation/use-collection-scope/use-collection-scope')
    >()),
    useCollectionScope: () => ({ isReady: true, organizationId: 'org-1' }),
  }),
);
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => mock.service,
}));

import {
  useApprovalsCount,
  useRefreshApprovalsCount,
} from './use-approvals-count';

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  vi.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mock.service.getWaitingCount.mockResolvedValue(4);
});
afterEach(() => client.clear());

describe('useApprovalsCount', () => {
  it('counts the given brand, and again after a decision', async () => {
    const { result } = renderHook(
      () => ({
        count: useApprovalsCount('brand-1', true),
        refresh: useRefreshApprovalsCount(),
      }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.count).toBe(4));
    expect(mock.service.getWaitingCount).toHaveBeenCalledWith(
      { brandId: 'brand-1' },
      expect.any(AbortSignal),
    );

    mock.service.getWaitingCount.mockResolvedValue(3);
    act(() => result.current.refresh());
    await waitFor(() => expect(result.current.count).toBe(3));
  });

  it('asks for nothing while it is off', async () => {
    const { result } = renderHook(() => useApprovalsCount(undefined, false), {
      wrapper,
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toBe(0);
    expect(mock.service.getWaitingCount).not.toHaveBeenCalled();
  });
});
