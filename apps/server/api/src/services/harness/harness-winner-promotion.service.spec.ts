import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type {
  PerformanceContentItem,
  PerformanceSummaryService,
} from '@api/collections/content-performance/services/performance-summary.service';
import type {
  ContextEmbeddingAdmissionPrincipal,
  ContextEmbeddingWriteInput,
} from '@api/collections/contexts/interfaces/context-embedding-write.interface';
import type { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { HarnessWinnerPromotionService } from '@api/services/harness/harness-winner-promotion.service';
import { guardTenant } from '@api/shared/testing/guard-tenant';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

const NOW = new Date('2026-08-05T09:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };
const PRINCIPAL: ContextEmbeddingAdmissionPrincipal = {
  origin: 'CODE_OWNED_WORKFLOW',
  provenance: {
    actionId: 'harness.winners.promote-item',
    executionId: 'run-1',
    nodeId: 'execute',
    organizationId: 'org-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  },
};

type Measured = Partial<PerformanceContentItem> & {
  data?: { authorClosedLoops: number };
  measuredAt?: Date;
};

/**
 * The real promotion on fake tables. The ranking of measured posts and the
 * embedding of an entry have their own specs and are stand-ins here.
 */
function createWorld(...posts: Measured[]) {
  const tables = createInMemoryTables();
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, { onQuery: guardTenant }) as object,
  );
  const principals: unknown[] = [];
  const writer = {
    write: async ({
      contextBaseId,
      dto,
      organizationId,
      principal,
    }: ContextEmbeddingWriteInput) => {
      principals.push(principal);
      return tables.insert('contextEntry', {
        contextBaseId,
        data: { ...dto },
        organizationId,
      });
    },
  } as unknown as ContextEmbeddingWriteService;
  const logger = createMockLogger();
  const service = new HarnessWinnerPromotionService(
    prisma,
    writer,
    {
      getWeeklySummary: async (
        organizationId: string,
        brandId: string,
        { startDate, topN }: { startDate: Date; topN: number },
      ) => ({
        topPerformers:
          organizationId === 'org-1' && brandId === 'brand-1'
            ? posts
                .filter(({ measuredAt = NOW }) => measuredAt >= startDate)
                .slice(0, topN)
            : [],
      }),
    } as unknown as PerformanceSummaryService,
    new ContextsService(
      prisma,
      logger,
      {} as unknown as ConstructorParameters<typeof ContextsService>[2],
      writer,
    ),
  );

  return {
    addBase: (values: Row = {}, purpose = 'harness-performance-winners') =>
      tables.insert('contextBase', {
        data: { brandId: 'brand-1', purpose },
        organizationId: 'org-1',
        ...values,
      }),
    /** A winner from before, promoted on this day. */
    addWinner: (base: Row, content: string, metadata: Row, values: Row = {}) =>
      tables.insert('contextEntry', {
        contextBaseId: base.id,
        createdAt: NOW,
        data: { content, metadata },
        organizationId: 'org-1',
        ...values,
      }),
    bases: () => tables.table('contextBase'),
    discover: (values: { limit?: number; platform?: string } = {}) =>
      service.discoverTopPerformers({ ...SCOPE, ...values }),
    list: (values = {}) =>
      service.listPromotedWinners({
        ...SCOPE,
        from: daysAgo(7),
        to: NOW,
        ...values,
      }),
    principals,
    /** Finds the winners and promotes each, as the workflow does. */
    promote: async (values: { limit?: number; platform?: string } = {}) => {
      const found = await service.discoverTopPerformers({
        ...SCOPE,
        ...values,
      });
      let promoted = 0;
      let { skipped } = found;
      for (const candidate of found.items) {
        const result = await service.promoteTopPerformer(
          'org-1',
          found.contextBaseId,
          candidate,
          PRINCIPAL,
        );
        promoted += result.promoted;
        skipped += result.skipped;
      }
      return { promoted, skipped };
    },
    winners: () => tables.table('contextEntry').map(({ data }) => data as Row),
  };
}

const post = (postId: string, values: Measured = {}): Measured => ({
  engagementRate: 4,
  platform: 'instagram',
  postId,
  title: `Title of ${postId}`,
  ...values,
});
const promotedIds = ({ winners }: ReturnType<typeof createWorld>) =>
  winners().map(({ metadata }) => (metadata as Row).postId);

describe('HarnessWinnerPromotionService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('promoting', () => {
    it('stores a winner for the brand, with where it came from', async () => {
      const world = createWorld(
        post('post-1', { engagementRate: 4.2, origin: 'imported' }),
      );

      await expect(world.promote()).resolves.toEqual({
        promoted: 1,
        skipped: 0,
      });

      expect(world.bases()).toMatchObject([
        {
          data: {
            brandId: 'brand-1',
            isActive: true,
            purpose: 'harness-performance-winners',
            type: 'content_library',
          },
          organizationId: 'org-1',
          sourceBrandId: 'brand-1',
        },
      ]);
      expect(world.winners()).toEqual([
        {
          content:
            'Winning post on instagram (imported from your account) (4.20% engagement): Title of post-1',
          metadata: {
            engagementRate: 4.2,
            kind: 'performance_winner',
            origin: 'imported',
            platform: 'instagram',
            postId: 'post-1',
            promotedAt: NOW.toISOString(),
            source: expect.any(String),
          },
          relevanceWeight: 1,
        },
      ]);
      expect(world.principals).toEqual([PRINCIPAL]);
    });

    it('adds each winner once, also over several runs', async () => {
      const world = createWorld(
        post('post-1'),
        post('post-1', { title: 'Another day of it' }),
        post('post-2', { title: 'Title of post-1' }),
        post('post-3'),
      );

      await expect(world.promote()).resolves.toEqual({
        promoted: 2,
        skipped: 2,
      });
      await expect(world.promote()).resolves.toEqual({
        promoted: 0,
        skipped: 4,
      });

      expect(promotedIds(world)).toEqual(['post-1', 'post-3']);
      expect(world.bases()).toHaveLength(1);
    });

    it('does not touch the winners of others, or a deleted list', async () => {
      const world = createWorld(post('post-1'));
      const others = [
        world.addBase({ organizationId: 'org-2' }),
        world.addBase({ isDeleted: true }),
        world.addBase({
          data: { brandId: 'brand-2', purpose: 'harness-performance-winners' },
        }),
        world.addBase({}, 'something-else'),
      ];

      const { contextBaseId } = await world.discover();

      expect(others.map(({ id }) => id)).not.toContain(contextBaseId);
      expect(world.bases()).toHaveLength(5);
    });

    it('looks back thirty days', async () => {
      const world = createWorld(
        post('recent', { measuredAt: daysAgo(30) }),
        post('old', { measuredAt: daysAgo(31) }),
      );

      await world.promote();

      expect(promotedIds(world)).toEqual(['recent']);
    });

    it.each<[string, Measured[], string]>([
      ['nothing was measured', [], 'no_measured_posts_in_window'],
      [
        'no post has text',
        [post('post-1', { description: ' ', title: '' })],
        'no_usable_content',
      ],
    ])('says why there is no winner when %s', async (_case, posts, reason) => {
      await expect(createWorld(...posts).discover()).resolves.toMatchObject({
        items: [],
        reason,
        skipped: posts.length,
      });
    });

    it('can be limited to a platform and to a number', async () => {
      const world = createWorld(
        post('post-1'),
        post('post-2', { platform: 'TikTok' }),
      );

      const { items } = await world.discover({ platform: 'tiktok' });
      expect(items.map(({ item }) => item.postId)).toEqual(['post-2']);

      await expect(world.promote({ limit: 1 })).resolves.toEqual({
        promoted: 1,
        skipped: 0,
      });
      expect(promotedIds(world)).toEqual(['post-1']);
    });

    it('cuts a long text', async () => {
      const world = createWorld(
        post('post-1', { description: 'x'.repeat(500), title: '' }),
      );

      await world.promote();

      expect(String(world.winners()[0].content).match(/x+$/)?.[0]).toHaveLength(
        400,
      );
    });
  });

  describe('the order of posts on X', () => {
    const onX = (postId: string, values: Measured) =>
      post(postId, {
        comments: 0,
        likes: 0,
        platform: 'twitter',
        saves: 0,
        shares: 0,
        views: 10_000,
        ...values,
      });
    const order = async (...posts: Measured[]) =>
      (await createWorld(...posts).discover()).items.map(
        ({ item }) => item.postId,
      );

    it('puts conversation above likes', async () => {
      await expect(
        order(
          onX('liked', { engagementRate: 12, likes: 500 }),
          onX('discussed', {
            comments: 40,
            engagementRate: 3,
            likes: 20,
            saves: 15,
            shares: 8,
            views: 5000,
          }),
        ),
      ).resolves.toEqual(['discussed', 'liked']);
    });

    it('puts answers by the author above likes', async () => {
      await expect(
        order(
          onX('liked', { comments: 5, likes: 500, saves: 2, shares: 2 }),
          onX('answered', {
            comments: 6,
            data: { authorClosedLoops: 4 },
            likes: 30,
            saves: 3,
            shares: 1,
          }),
        ),
      ).resolves.toEqual(['answered', 'liked']);
    });

    it('puts X first, and leaves other platforms by engagement', async () => {
      await expect(
        order(
          post('low', { engagementRate: 1 }),
          post('high', { engagementRate: 9 }),
          onX('on-x', { likes: 1 }),
        ),
      ).resolves.toEqual(['on-x', 'high', 'low']);
      await expect(
        order(
          post('first', { engagementRate: 1 }),
          post('second', { engagementRate: 9 }),
        ),
      ).resolves.toEqual(['first', 'second']);
    });
  });

  describe('listing', () => {
    const on = (days: number, values: Row = {}) => ({
      platform: 'tiktok',
      promotedAt: daysAgo(days).toISOString(),
      ...values,
    });

    it('returns the winners of the period, the best first', async () => {
      const world = createWorld();
      const base = world.addBase();
      world.addWinner(base, 'Good', on(2, { engagementRate: 4 }));
      world.addWinner(base, 'Best', on(0, { engagementRate: 9, postId: 'p' }));
      world.addWinner(base, 'Unknown', on(7));
      world.addWinner(base, 'Too old', on(8, { engagementRate: 9 }));
      world.addWinner(base, 'Not yet', on(-1, { engagementRate: 9 }));
      world.addWinner(base, 'No date', { engagementRate: 9 });
      world.addWinner(base, '', on(1));
      world.addWinner(base, 'Deleted', on(1), { isDeleted: true });

      const winners = await world.list();

      expect(winners.map(({ content }) => content)).toEqual([
        'Best',
        'Good',
        'Unknown',
      ]);
      expect(winners[0]).toEqual({
        content: 'Best',
        engagementRate: 9,
        platform: 'tiktok',
        postId: 'p',
        promotedAt: NOW.toISOString(),
      });
      await expect(world.list({ limit: 1 })).resolves.toHaveLength(1);
    });

    it.each<[string, Row]>([
      ['another organization', { organizationId: 'org-2' }],
      ['another brand', { brandId: 'brand-2' }],
    ])(
      'shows nothing to %s, and creates no list for it',
      async (_case, scope) => {
        const world = createWorld();
        world.addWinner(world.addBase(), 'Good', on(1));

        await expect(world.list(scope)).resolves.toEqual([]);
        expect(world.bases()).toHaveLength(1);
      },
    );

    it.each([
      ...OUTSIDE_CALLERS.map(
        ([name, origin]) => [name, origin, ['tiktok']] as const,
      ),
      ...IN_APP_CALLERS.map(
        ([name, origin]) => [name, origin, ['youtube', 'tiktok']] as const,
      ),
    ])('shows what %s may see', async (_caller, origin, expected) => {
      const world = createWorld();
      const base = world.addBase();
      world.addWinner(
        base,
        'Video',
        on(1, { engagementRate: 9, platform: 'youtube' }),
      );
      world.addWinner(base, 'Clip', on(1, { engagementRate: 4 }));

      const winners = await runWithActionOrigin(origin, () => world.list());

      expect(winners.map(({ platform }) => platform)).toEqual(expected);
    });
  });
});
