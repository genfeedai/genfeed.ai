import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findInboxReadState: vi.fn(),
}));
const scope = vi.hoisted(() => ({
  orgId: 'org-1' as string | null,
  workspaceOrganizationId: 'workspace-a',
}));
const viewer = vi.hoisted(() => ({ canReadBrandData: true }));
vi.mock(
  '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand',
  () => ({ useCanReadBrandData: () => viewer.canReadBrandData }),
);
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrand: () => ({ organizationId: scope.workspaceOrganizationId }),
}));
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({
    getToken: vi.fn(),
    orgId: scope.orgId,
    userId: 'user-1',
  }),
}));
vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: async () => 'token',
}));
vi.mock('@services/management/tasks.service', () => ({
  TasksService: {
    getInstance: () => ({ findInboxReadState: mocks.findInboxReadState }),
  },
}));

import { useWorkspaceInboxCount } from './use-workspace-inbox-count';

function createClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function createWrapper(client = createClient()) {
  return ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children);
}

describe('useWorkspaceInboxCount', () => {
  it('shows no indicator until the count is loaded', () => {
    mocks.findInboxReadState.mockReturnValue(new Promise(() => undefined));
    const { result } = renderHook(() => useWorkspaceInboxCount(), {
      wrapper: createWrapper(),
    });
    expect(result.current).toBe(0);
  });

  it('asks for nothing while the viewer has no brand', async () => {
    mocks.findInboxReadState.mockResolvedValue({ reads: [], unreadCount: 3 });
    viewer.canReadBrandData = false;
    const client = createClient();
    const { rerender, result } = renderHook(() => useWorkspaceInboxCount(), {
      wrapper: createWrapper(client),
    });
    expect(client.isFetching()).toBe(0);

    viewer.canReadBrandData = true;
    rerender();
    await waitFor(() => expect(result.current).toBe(3));
  });

  it('uses the server count and asks for it without the receipt list', async () => {
    mocks.findInboxReadState.mockResolvedValue({ reads: [], unreadCount: 52 });
    const { result } = renderHook(() => useWorkspaceInboxCount(), {
      wrapper: createWrapper(),
    });
    await waitFor(() => expect(result.current).toBe(52));
    expect(mocks.findInboxReadState).toHaveBeenCalledWith(expect.anything(), {
      countOnly: true,
    });
  });

  it('reads once, under the real scope, while the organization is still unknown', async () => {
    mocks.findInboxReadState.mockReset();
    mocks.findInboxReadState.mockResolvedValue({ reads: [], unreadCount: 3 });
    scope.orgId = null;
    scope.workspaceOrganizationId = '';
    const { rerender, result } = renderHook(() => useWorkspaceInboxCount(), {
      wrapper: createWrapper(),
    });
    expect(mocks.findInboxReadState).not.toHaveBeenCalled();

    scope.workspaceOrganizationId = 'workspace-a';
    rerender();

    await waitFor(() => expect(result.current).toBe(3));
    expect(mocks.findInboxReadState).toHaveBeenCalledTimes(1);

    scope.orgId = 'org-1';
  });
});
