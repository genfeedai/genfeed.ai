import type { ITurboRunSummary } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { useMemo, useSyncExternalStore } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useReviewQueueContent } from './useReviewQueueContent';

const { router, turboRunsService } = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  const router = {
    href: '',
    navigate(href: string) {
      router.href = href;
      for (const listener of listeners) listener();
    },
    // The address changes after the write returns, as in the App Router.
    replace(href: string) {
      router.writes.push(href);
      queueMicrotask(() => {
        void Promise.resolve().then(() => router.navigate(href));
      });
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    writes: [] as string[],
  };
  return {
    router,
    turboRunsService: { getTurboRun: vi.fn(), getTurboRuns: vi.fn() },
  };
});

function useHref(): string {
  return useSyncExternalStore(router.subscribe, () => router.href);
}

vi.mock('next/navigation', () => ({
  usePathname: () => useHref().split('?')[0],
  useRouter: () => router,
  useSearchParams: () => {
    const query = useHref().split('?')[1] ?? '';
    return useMemo(() => new URLSearchParams(query), [query]);
  },
}));

vi.mock(
  '@hooks/navigation/use-collection-scope/use-collection-scope',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@hooks/navigation/use-collection-scope/use-collection-scope')
    >()),
    useCollectionScope: () => ({
      brandId: 'brand-a',
      isReady: true,
      organizationId: 'org-1',
      pageScope: 'brand' as const,
    }),
  }),
);

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => turboRunsService,
}));

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: vi.fn() }) }),
);

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: { getInstance: () => ({ info: vi.fn() }) },
}));

vi.mock('@services/core/logger.service', () => ({
  logger: { error: vi.fn(), warn: vi.fn() },
}));

vi.mock('./useTurboRewriteJob', () => ({
  useTurboRewriteJob: () => ({
    isRewriteStarting: false,
    rewriteProgress: null,
    rewritingIds: new Set<string>(),
    startRewrite: vi.fn(),
  }),
}));

vi.mock('@/lib/workspace-shell/workspace-shell-telemetry', () => ({
  captureWorkspaceShellApproval: vi.fn(),
}));

const BASE = '/acme/main/publishing/approvals';
const run = {
  id: 'run-a',
  items: ['item-1', 'item-2'].map((id) => ({
    createdAt: '2026-01-01T00:00:00.000Z',
    format: 'image',
    id,
    postId: `post-${id}`,
    status: 'completed',
  })),
  status: 'completed',
} as unknown as ITurboRunSummary;

const settle = () => vi.advanceTimersByTimeAsync(200);

function Queue() {
  const { activeItem } = useReviewQueueContent();
  return <output>{activeItem?.id ?? 'none'}</output>;
}

function openQueue(path: string) {
  router.href = `${BASE}${path}`;
  router.writes = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <Queue />
    </QueryClientProvider>,
  );
}

describe('useReviewQueueContent address', () => {
  beforeEach(() => {
    // `act` holds updates back until it ends, which hides a redirect loop.
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
    turboRunsService.getTurboRuns.mockResolvedValue([run]);
    turboRunsService.getTurboRun.mockResolvedValue(run);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens a link to a draft without leaving its address', async () => {
    const view = openQueue('/run-a/item-2?filter=all');
    await settle();

    expect(view.getByRole('status').textContent).toBe('item-2');
    expect(router.href).toBe(`${BASE}/run-a/item-2?filter=all`);
    expect(router.writes).toEqual([]);
  });

  it('follows Back to another draft instead of redirecting without end', async () => {
    const view = openQueue('/run-a/item-1?filter=all');
    await settle();
    router.writes = [];

    router.navigate(`${BASE}/run-a/item-2?filter=all`);
    await settle();

    expect(view.getByRole('status').textContent).toBe('item-2');
    expect(router.href).toBe(`${BASE}/run-a/item-2?filter=all`);
    expect(router.writes).toEqual([]);
  });

  it('puts the open draft in an address that names only the run', async () => {
    openQueue('/run-a?filter=all');
    await settle();

    expect(router.writes).toEqual([`${BASE}/run-a/item-1?filter=all`]);
  });

  it('moves to a visible draft once when the linked one is gone', async () => {
    const view = openQueue('/run-a/deleted?filter=all');
    await settle();

    expect(view.getByRole('status').textContent).toBe('item-1');
    expect(router.writes).toEqual([`${BASE}/run-a/item-1?filter=all`]);
  });

  it('keeps the linked draft in the address when the run cannot load', async () => {
    turboRunsService.getTurboRun.mockRejectedValue(new Error('429'));
    openQueue('/run-a/item-2?filter=all');
    await settle();

    expect(router.href).toBe(`${BASE}/run-a/item-2?filter=all`);
    expect(router.writes).toEqual([]);
  });
});
