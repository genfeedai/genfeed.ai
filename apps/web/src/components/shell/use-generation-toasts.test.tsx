import {
  createTestQueryClient,
  queryClientWrapper,
} from '@app-tests/query-client.harness';
import { ActivityKey } from '@genfeedai/contracts';
import type { IActivity } from '@genfeedai/contracts/interfaces';
import { useQuery } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Toaster, toast } from '@ui/primitives/toaster';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The server's activity rows, the socket and the address bar. */
const world = vi.hoisted(() => ({
  connectionState: 'connected',
  feed: [] as IActivity[],
  handlers: new Map<string, () => void>(),
  /** What each read asked the server for. */
  reads: [] as Array<Record<string, unknown>>,
  visited: [] as string[],
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => {
  const brands = [{ id: 'brand-1', slug: 'coffee' }];
  return { useBrand: () => ({ brands }) };
});
vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ userId: 'alice', isSignedIn: true }),
}));
vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  useCollectionScope: () => ({ organizationId: 'org-1', isReady: true }),
}));
vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ orgSlug: 'acme' }),
}));
vi.mock('next/navigation', () => {
  const router = { push: (href: string) => world.visited.push(href) };
  return { useRouter: () => router };
});
const EMPTY: IActivity[] = [];
vi.mock('@/hooks/data/activities/use-activities/use-activities', () => ({
  useActivities: ({ limit, sort, ...rest }: Record<string, unknown>) => {
    const { data = EMPTY, ...query } = useQuery({
      queryFn: async () => {
        world.reads.push({ activeOnly: rest.activeOnly, limit, sort });
        return world.feed;
      },
      queryKey: ['activities', 'alice', 'org-1'],
      refetchOnWindowFocus: false,
    });
    return { ...query, activities: data, filteredActivities: data };
  },
}));
vi.mock('@hooks/utils/use-socket-manager/use-socket-manager', () => {
  const subscribe = (name: string, handler: () => void) => {
    world.handlers.set(name, handler);
    return () => world.handlers.delete(name);
  };
  return {
    useSocketManager: () => ({
      connectionState: world.connectionState,
      isReady: true,
      subscribe,
    }),
  };
});
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');

  return { useTranslations: translateFromCatalog };
});
vi.mock('@/hooks/i18n/useActivityMessageFormatter', () => {
  const format = (descriptor: { key: string }) => descriptor.key;
  return { useActivityMessageFormatter: () => format };
});

import {
  clearUnseenGenerations,
  useUnseenGenerationCount,
} from './generation-unseen.store';
import {
  ACTIVITY_RECONCILE_MS,
  ACTIVITY_REFRESH_GAP_MS,
  useGenerationToasts,
} from './use-generation-toasts';

/** The signed URL the API puts on a populated ingredient. */
const SIGNED_IMAGE_URL = 'https://cdn.example/signed-image?sig=1';
const FEED_READ = { activeOnly: undefined, limit: 50, sort: 'updatedAt: -1' };

function row(overrides: Partial<IActivity> = {}): IActivity {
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

const finished = (overrides: Partial<IActivity> = {}): IActivity =>
  row({
    key: ActivityKey.IMAGE_GENERATED,
    updatedAt: '2026-09-09T10:01:00Z',
    ...overrides,
  });

function Shell() {
  useGenerationToasts();
  const unseen = useUnseenGenerationCount();
  return (
    <>
      <output aria-label="Unseen">{unseen}</output>
      <Toaster />
    </>
  );
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Opens the app on `feed`, with the first read already done. */
async function openApp(feed: IActivity[] = []) {
  world.feed = feed;
  const client = createTestQueryClient();
  // Other people's and other organizations' lists sit in the same cache.
  const others = [
    ['activities', 'bob', 'org-1'],
    ['activities', 'alice', 'org-2'],
    ['posts', 'alice', 'org-1'],
  ];
  for (const key of others) client.setQueryData(key, []);
  const view = render(<Shell />, { wrapper: queryClientWrapper(client) });
  await wait(50);
  return {
    ...view,
    staleOthers: () =>
      others.filter((key) => client.getQueryState(key)?.isInvalidated),
  };
}

/** The server's rows change and the socket says so. */
async function receive(feed: IActivity[], events = 1) {
  world.feed = feed;
  for (let event = 0; event < events; event++)
    world.handlers.get('background-task-update')?.();
  await wait(200);
}

const cards = () => screen.queryAllByTestId('generation-ready-toast');
const unseen = () => screen.getByLabelText('Unseen').textContent;

function setTabVisibility(state: DocumentVisibilityState): void {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-09T10:00:30Z'));
  setTabVisibility('visible');
  Object.assign(world, {
    connectionState: 'connected',
    reads: [],
    visited: [],
  });
  world.handlers.clear();
  clearUnseenGenerations();
});
afterEach(async () => {
  // The toast store outlives a test, and a burst folds into an open card.
  toast.dismiss();
  await wait(1_000);
  setTabVisibility('visible');
  vi.useRealTimers();
});

describe('keeping the activity list current', () => {
  it('reads one list for recent and running work', async () => {
    await openApp();

    expect(world.reads).toEqual([FEED_READ]);
  });

  it('reads once for a burst of socket updates, and leaves other lists alone', async () => {
    const { staleOthers, unmount } = await openApp([row()]);
    world.reads = [];

    await receive([row()], 2);

    expect(world.reads).toHaveLength(1);
    expect(staleOthers()).toEqual([]);
    unmount();
    expect(world.handlers.size).toBe(0);
  });

  it('reads a long stream of socket updates every few seconds, and still shows its last result', async () => {
    await openApp([row()]);
    world.reads = [];

    for (let elapsed = 0; elapsed < 9_000; elapsed += 100) {
      world.handlers.get('workflow-status')?.();
      await wait(100);
    }
    expect(world.reads.length).toBeLessThanOrEqual(4);

    world.feed = [finished()];
    world.handlers.get('workflow-status')?.();
    await wait(ACTIVITY_REFRESH_GAP_MS);
    expect(cards()).toHaveLength(1);
  });

  it('keeps an update that waits for its read when the socket state changes', async () => {
    const { rerender } = await openApp();
    await receive([]);
    world.reads = [];

    world.handlers.get('workflow-status')?.();
    world.connectionState = 'reconnecting';
    rerender(<Shell />);
    await wait(ACTIVITY_REFRESH_GAP_MS);

    expect(world.reads).toHaveLength(1);
  });

  it('finds a result whose socket update was missed while something runs', async () => {
    await openApp([row()]);
    world.feed = [finished()];

    await wait(ACTIVITY_RECONCILE_MS);

    expect(cards()).toHaveLength(1);
  });

  it('does not poll when nothing runs, and reads again on return to the tab', async () => {
    // Mounted on every page: a steady interval would poll forever.
    await openApp();
    world.reads = [];

    await wait(ACTIVITY_RECONCILE_MS * 4);
    expect(world.reads).toEqual([]);

    window.dispatchEvent(new Event('focus'));
    await wait(50);
    expect(world.reads).toHaveLength(1);
  });

  it('polls while the socket cannot deliver updates', async () => {
    world.connectionState = 'disconnected';
    await openApp();
    world.reads = [];

    await wait(ACTIVITY_RECONCILE_MS);

    expect(world.reads).toHaveLength(1);
  });

  it('catches up when the socket comes back', async () => {
    world.connectionState = 'disconnected';
    const { rerender } = await openApp();
    await wait(10_000);
    world.reads = [];

    world.connectionState = 'connected';
    rerender(<Shell />);
    await wait(50);

    expect(world.reads).toHaveLength(1);
  });

  it('stops polling in a hidden tab and starts again when it is shown', async () => {
    await openApp([row()]);
    world.reads = [];

    setTabVisibility('hidden');
    await wait(ACTIVITY_RECONCILE_MS * 4);
    expect(world.reads).toEqual([]);

    setTabVisibility('visible');
    await wait(50);
    world.reads = [];
    await wait(ACTIVITY_RECONCILE_MS);
    expect(world.reads).toHaveLength(1);
  });
});

describe('generation toasts', () => {
  it('shows a finished image once and opens it in the Library', async () => {
    await openApp([row()]);
    expect(cards()).toHaveLength(0);

    await receive([finished()]);
    await receive([finished()]);

    expect(screen.getByText('Image ready')).toBeTruthy();
    expect(cards()[0]?.querySelector('img')?.getAttribute('src')).toBe(
      SIGNED_IMAGE_URL,
    );
    expect(unseen()).toBe('1');

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(world.visited).toEqual([
      '/acme/coffee/library/assets?type=image&asset=image1',
    ]);
    expect(unseen()).toBe('0');
  });

  it('folds a burst into one card that opens the Library assets', async () => {
    await openApp([row(), row({ id: 'a2' }), row({ id: 'a3' })]);

    await receive([
      finished(),
      finished({ id: 'a2' }),
      // The card takes its words from the last result.
      finished({ id: 'a3', origin: 'mcp' } as Partial<IActivity>),
    ]);

    expect(cards()).toHaveLength(1);
    expect(screen.getByText('3 images ready')).toBeTruthy();
    expect(screen.queryByText('Started over MCP')).toBeNull();
    expect(unseen()).toBe('3');
    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(world.visited).toEqual(['/acme/coffee/library/assets']);
    expect(unseen()).toBe('0');
  });

  it('says when the generation was started over MCP', async () => {
    await openApp([row()]);

    await receive([finished({ origin: 'mcp' } as Partial<IActivity>)]);

    expect(screen.getByText('Started over MCP')).toBeTruthy();
  });

  it('uses the plain toast for a result with no picture', async () => {
    await openApp([row({ key: ActivityKey.MUSIC_PROCESSING })]);

    await receive([finished({ key: ActivityKey.MUSIC_GENERATED })]);

    expect(cards()).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'View' })).toBeTruthy();
    expect(unseen()).toBe('0');
  });

  it('warns about a failed generation without lighting the Library dot', async () => {
    await openApp([row()]);

    await receive([finished({ key: ActivityKey.IMAGE_FAILED })]);

    expect(cards()).toHaveLength(0);
    expect(
      screen.getByRole('button', { name: 'View' }).closest('[data-type]'),
    ).toHaveProperty('dataset.type', 'warning');
    expect(unseen()).toBe('0');
  });

  it('shows a long job that was not in the first list once it completes', async () => {
    await openApp();

    await receive([
      finished({ id: 'long-job', createdAt: '2026-09-09T08:00:00Z' }),
    ]);

    expect(cards()).toHaveLength(1);
  });

  it('stays silent about results that were ready before the app opened', async () => {
    await openApp([finished()]);

    await receive([finished()]);

    expect(cards()).toHaveLength(0);
    expect(unseen()).toBe('0');
  });

  it.each([ActivityKey.IMAGE_GENERATED, ActivityKey.IMAGE_FAILED])(
    'stays silent about %s for another person or organization',
    async (key) => {
      const bobs = { id: 'bobs', userId: 'bob' };
      const foreign = { id: 'foreign', organizationId: 'org-2' };
      await openApp([row(bobs), row(foreign)]);

      await receive([
        finished({ ...bobs, key }),
        finished({ ...foreign, key }),
      ]);

      expect(cards()).toHaveLength(0);
      expect(screen.queryByRole('button', { name: 'View' })).toBeNull();
      expect(unseen()).toBe('0');
    },
  );
});
