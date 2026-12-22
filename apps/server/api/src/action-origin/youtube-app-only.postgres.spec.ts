import { randomUUID } from 'node:crypto';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { hasHiddenYoutubeHistory } from '@api/action-origin/youtube-app-only.records';
import { AgentMemoriesService } from '@api/collections/agent-memories/services/agent-memories.service';
import { BrandVoiceCorpusService } from '@api/collections/brands/services/brand-voice-corpus.service';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { buildMemorySourceSnapshotHashQuery } from '@api/collections/contexts/utils/context-embedding-claim-query.util';
import { CreativePatternsService } from '@api/collections/creative-patterns/creative-patterns.service';
import { InsightsService } from '@api/collections/insights/services/insights.service';
import { analyticsPeriodTotalsSql } from '@api/endpoints/analytics/analytics-period-sql';
import { ActionOrigin, TargetExecutionState } from '@genfeedai/contracts';
import { CONTEXT_EMBEDDING_DIMENSION } from '@genfeedai/contracts/constants';
import { CredentialPlatform, Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: use an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const EMBEDDING = Array.from({ length: CONTEXT_EMBEDDING_DIMENSION }, (_, i) =>
  i === 0 ? 1 : 0,
);

/**
 * Real Postgres, inside the CLOUD tenant guard: null platforms, missing JSON
 * keys and disconnected channels decide what an outside caller reads.
 */
describe.skipIf(!connectionString)(
  'saved summaries outside the app on PostgreSQL',
  () => {
    const db = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!db)
        throw new Error('BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL is required');
      return db;
    };
    let prisma: PrismaService;
    let organizationId: string;
    let brandId: string;
    let userId: string;

    const as = <T>(origin: ActionOrigin, read: () => Promise<T>): Promise<T> =>
      runWithTenantContext({ organizationId }, () =>
        runWithActionOrigin({ origin }, read),
      );
    const outside = <T>(read: () => Promise<T>) => as(ActionOrigin.MCP, read);
    const inApp = <T>(read: () => Promise<T>) => as(ActionOrigin.UI, read);

    /** A channel that was disconnected since: its summaries remain. */
    const addRemovedYoutubeChannel = () =>
      database().credential.create({
        data: {
          brandId,
          isDeleted: true,
          organizationId,
          platform: CredentialPlatform.YOUTUBE,
          userId,
        },
      });

    beforeAll(() => {
      prisma = new PrismaService({
        get: (key: string) =>
          ({ DATABASE_URL: connectionString, GENFEED_CLOUD: '1' })[
            key as 'DATABASE_URL' | 'GENFEED_CLOUD'
          ],
        mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
      } as never);
    });

    beforeEach(async () => {
      const suffix = randomUUID();
      userId = `yt-user-${suffix}`;
      organizationId = `yt-org-${suffix}`;
      brandId = `yt-brand-${suffix}`;
      await database().user.create({ data: { handle: userId, id: userId } });
      await database().organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await database().brand.create({
        data: {
          id: brandId,
          label: brandId,
          organizationId,
          slug: brandId,
          userId,
        },
      });
    });

    afterEach(async () => {
      const where = { organizationId };
      await database().contextEntry.deleteMany({ where });
      await database().contextBase.deleteMany({ where });
      await database().agentMemory.deleteMany({ where });
      await database().insight.deleteMany({ where });
      await database().creativePattern.deleteMany({ where });
      await database().contentPerformance.deleteMany({ where });
      await database().post.deleteMany({ where });
      await database().credential.deleteMany({ where });
      await database().brand.deleteMany({ where });
      await database().organization.deleteMany({
        where: { id: organizationId },
      });
      await database().user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await db?.$disconnect();
      await prisma?.$disconnect();
    });

    it.each([
      ['a removed channel', addRemovedYoutubeChannel],
      [
        'a deleted post',
        () =>
          database().post.create({
            data: {
              brandId,
              description: 'Episode',
              isDeleted: true,
              organizationId,
              platform: 'youtube',
              userId,
            },
          }),
      ],
      [
        'a measurement with no platform',
        () =>
          database().contentPerformance.create({
            data: { brandId, organizationId },
          }),
      ],
    ])('counts %s as YouTube history', async (_source, create) => {
      const read = () =>
        hasHiddenYoutubeHistory(prisma, organizationId, brandId);
      await expect(outside(read)).resolves.toBe(false);
      await create();
      await expect(outside(read)).resolves.toBe(true);
      await expect(inApp(read)).resolves.toBe(false);
    });

    it('keeps the insights of each audience apart', async () => {
      const service = new InsightsService(
        prisma,
        createMockLogger(),
        ...([{}, {}, {}, {}, {}] as [never, never, never, never, never]),
      );
      const add = (id: string, data: Prisma.InputJsonObject) =>
        database().insight.create({
          data: { data, id: `${id}-${organizationId}`, organizationId },
        });
      await add('app', { title: 'Views rose' });
      const read = async () =>
        (await service.getInsights(organizationId, 10)).map(
          ({ id }) => id.split('-')[0],
        );
      await expect(outside(read)).resolves.toEqual(['app']);

      await addRemovedYoutubeChannel();
      await add('outside', { isFromOutsideApp: true, title: 'Reels rose' });
      await expect(outside(read)).resolves.toEqual(['outside']);
      await expect(inApp(read)).resolves.toEqual(['app']);
    });

    it('leaves out patterns of YouTube and of no named platform', async () => {
      const service = new CreativePatternsService(prisma);
      for (const [label, platform] of [
        ['video', { platform: 'YOUTUBE' }],
        ['unknown', {}],
        ['empty', { platform: null }],
        ['unnamed', { platform: 'all' }],
        ['short', { platform: 'tiktok' }],
      ] as const)
        await database().creativePattern.create({
          data: {
            brandId,
            data: { label, scope: 'private', ...platform },
            organizationId,
          },
        });
      const read = async () =>
        (await service.findTopForBrand(organizationId, brandId))
          .map((pattern) => pattern.label)
          .sort();
      await expect(outside(read)).resolves.toEqual(['short']);
      await expect(inApp(read)).resolves.toEqual([
        'empty',
        'short',
        'unknown',
        'unnamed',
        'video',
      ]);
    });

    it('counts no post of a YouTube channel, even one without a platform', async () => {
      const channel = await addRemovedYoutubeChannel();
      const publishedAt = new Date('2026-01-03');
      for (const data of [
        { credentialId: channel.id },
        { platform: 'youtube' },
        { platform: 'linkedin' },
        {},
      ])
        await database().post.create({
          data: {
            brandId,
            description: 'a post',
            organizationId,
            publishedAt,
            userId,
            ...data,
          },
        });
      const read = async () => {
        const [totals] = await prisma.$queryRaw<
          Array<{ eligible_destinations: bigint; total_posts: bigint }>
        >(
          analyticsPeriodTotalsSql({
            brandFilter: Prisma.sql`AND "brandId" = ${brandId}`,
            endDate: new Date('2026-01-04'),
            orgFilter: Prisma.sql`AND "organizationId" = ${organizationId}`,
            startDate: new Date('2026-01-02'),
          }),
        );
        return [
          Number(totals?.eligible_destinations),
          Number(totals?.total_posts),
        ];
      };
      await expect(outside(read)).resolves.toEqual([2, 2]);
      await expect(inApp(read)).resolves.toEqual([4, 4]);
    });

    it('drafts a voice only from posts known to be off YouTube', async () => {
      const channel = await addRemovedYoutubeChannel();
      const add = (
        description: string,
        data: { credentialId?: string; platform?: string },
      ) =>
        database().post.create({
          data: {
            brandId,
            description,
            organizationId,
            targetExecutionState: TargetExecutionState.PUBLISHED,
            userId,
            ...data,
          },
        });
      await add('a video on the main channel', { credentialId: channel.id });
      await add('a video by platform name', { platform: 'youtube' });
      await add('a post from nowhere in particular', {});
      await add('a post on another network', { platform: 'linkedin' });
      const service = new BrandVoiceCorpusService(prisma, createMockLogger());
      const read = async () =>
        (await service.buildCorpus({ brandId, organizationId })).samples.map(
          ({ text }) => text,
        );
      await expect(outside(read)).resolves.toEqual([
        'a post on another network',
      ]);
      await expect(inApp(read)).resolves.toHaveLength(4);
    });

    describe('agent memories', () => {
      const memories = [
        ['note', {}],
        ['measured', { sourceType: 'campaign-winner-extraction' }],
        ['winner', { kind: 'winner', sourceType: 'agent-save' }],
        ['video', { platform: 'YOUTUBE' }],
        ['proven', { kind: 'winner', metadata: { isFromOutsideApp: true } }],
      ] as const;

      beforeEach(async () => {
        const base = await database().contextBase.create({
          data: { createdById: userId, data: {}, organizationId },
        });
        for (const [content, fields] of memories) {
          const memory = await database().agentMemory.create({
            data: {
              content,
              organizationId,
              scope: 'org',
              userId,
              ...fields,
            },
          });
          await database().contextEntry.create({
            data: {
              contextBaseId: base.id,
              data: { content },
              id: `${content}-${organizationId}`,
              organizationId,
              sourceAgentMemoryId: memory.id,
              sourceSnapshotHash: '0'.repeat(64),
            },
          });
        }
        for (const [content, metadata] of [
          ['promoted-video', { platform: 'youtube' }],
          ['promoted-unknown', { source: 'harness-winner-promotion' }],
          ['promoted-short', { platform: 'tiktok' }],
        ] as const)
          await database().contextEntry.create({
            data: {
              contextBaseId: base.id,
              data: { content, metadata },
              organizationId,
            },
          });
        await database().$executeRaw(Prisma.sql`
          UPDATE "context_entries" e
          SET "embedding" = ${`[${EMBEDDING.join(',')}]`}::vector,
              "sourceSnapshotHash" = (
                SELECT ${buildMemorySourceSnapshotHashQuery()}
                FROM "agent_memories" m WHERE m."id" = e."sourceAgentMemoryId")
          WHERE e."organizationId" = ${organizationId}`);
      });

      const listed = async () =>
        (
          await new AgentMemoriesService(
            prisma,
            createMockLogger(),
          ).listForUser(userId, organizationId)
        )
          .map(({ content }) => content)
          .sort();
      const searched = async () => {
        const bases = await database().contextBase.findMany({
          where: { organizationId },
        });
        const service = new ContextsService(
          prisma,
          createMockLogger(),
          {} as never,
          {} as never,
        );
        return (
          await service.findSimilarEntries(
            organizationId,
            bases.map(({ id }) => id),
            EMBEDDING,
            50,
            0,
          )
        )
          .map(({ content }) => content)
          .sort();
      };

      it('hides measured conclusions once there is YouTube history', async () => {
        await expect(outside(listed)).resolves.toEqual([
          'measured',
          'note',
          'proven',
        ]);
        await expect(outside(searched)).resolves.toEqual([
          'measured',
          'note',
          'promoted-short',
          'proven',
        ]);

        await addRemovedYoutubeChannel();
        await expect(outside(listed)).resolves.toEqual(['note', 'proven']);
        await expect(outside(searched)).resolves.toEqual([
          'note',
          'promoted-short',
          'proven',
        ]);
      });

      it('shows the app every memory', async () => {
        await addRemovedYoutubeChannel();
        await expect(inApp(listed)).resolves.toHaveLength(5);
        await expect(inApp(searched)).resolves.toHaveLength(8);
      });
    });
  },
);
