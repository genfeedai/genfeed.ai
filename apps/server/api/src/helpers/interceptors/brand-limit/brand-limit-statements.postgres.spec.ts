/**
 * The raw statements that filter on brands themselves, run against a real
 * database: each returns the other brand's rows to everybody else and leaves
 * them out for an API key limited to one brand (#14151).
 */

import { randomUUID } from 'node:crypto';
import { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import {
  readAgentRunCandidateThreadIds,
  readThreadAssetCandidates,
} from '@api/collections/agent-threads/utils/agent-thread-list-reads.util';
import { readThreadWorkflowSnapshot } from '@api/collections/agent-threads/utils/reconcile-thread-workflow-snapshot';
import { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import { PerformanceSummaryService } from '@api/collections/content-performance/services/performance-summary.service';
import { ContextEmbeddingWriteService } from '@api/collections/contexts/services/context-embedding-write.service';
import { softDeleteContextEntries } from '@api/collections/contexts/utils/knowledge-chunk.util';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { EvaluationsService } from '@api/collections/evaluations/services/evaluations.service';
import { NewsletterAnalyticsService } from '@api/collections/newsletter-analytics/services/newsletter-analytics.service';
import { latestWinnerAnalyticsIds } from '@api/collections/outliers/services/winner-latest-analytics.query';
import { buildReleaseListPageSql } from '@api/collections/post-groups/services/post-group-release-list.query';
import { AnalyticsAggregationService } from '@api/collections/posts/services/analytics-aggregation.service';
import { listPublicationInsights } from '@api/collections/posts/services/post-publication-insights.read';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { WorkspaceInboxReadService } from '@api/collections/tasks/services/workspace-inbox-read.service';
import { LinkResultsService } from '@api/collections/tracked-links/services/link-results.service';
import { TrackedLinksService } from '@api/collections/tracked-links/services/tracked-links.service';
import { TrendReferenceCorpusService } from '@api/collections/trends/services/trend-reference-corpus.service';
import { readTotalWorkflowExecutionCharges } from '@api/collections/workflow-executions/services/workflow-execution-charges.util';
import { writeWorkflowPollState } from '@api/collections/workflows/services/workflow-poll-state';
import { AccountAnalyticsService } from '@api/endpoints/analytics/account-analytics.service';
import { AnalyticsService } from '@api/endpoints/analytics/analytics.service';
import { AnalyticsExportService } from '@api/endpoints/analytics/analytics-export.service';
import { EntityLeaderboardService } from '@api/endpoints/analytics/entity-leaderboard.service';
import { CostReportingService } from '@api/endpoints/cost-reporting/cost-reporting.service';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { Prisma, PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import {
  runHandledRawSql,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { PrismaService } from '@libs/prisma/prisma.service';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { PrismaPg } from '@prisma/adapter-pg';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.BRAND_DELETE_SAFETY_TEST_DATABASE_URL;

const DAY = 24 * 60 * 60 * 1000;

describe.skipIf(!connectionString)(
  'brand-filtered raw statements on PostgreSQL',
  () => {
    const env: Record<string, string | undefined> = {
      DATABASE_URL: connectionString,
      GENFEED_CLOUD: '1',
    };
    const prisma = connectionString
      ? new PrismaService(
          asConfigService({
            get: (key: string) => env[key],
            mediaUrlConfig: { cdnUrl: 'https://cdn.test' },
          }),
        )
      : null;
    const bare = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const db = () => prisma as PrismaService;
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as never;

    const suffix = randomUUID().slice(0, 8);
    const id = (label: string) => `${label}-${suffix}`;
    const organizationId = id('org');
    const userId = id('user');
    const day = new Date(
      new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10),
    );
    const startDate = new Date(day.getTime() - 3 * DAY)
      .toISOString()
      .slice(0, 10);
    const endDate = new Date().toISOString().slice(0, 10);

    beforeAll(async () => {
      const raw = bare as PrismaClient;
      await raw.user.create({ data: { handle: userId, id: userId } });
      await raw.organization.create({
        data: {
          id: organizationId,
          label: 'Brand limit statements',
          slug: organizationId,
          userId,
        },
      });

      for (const [side, views] of [
        ['a', 111],
        ['b', 700_000_000],
      ] as const) {
        const brandId = id(`brand-${side}`);
        const base = { brandId, organizationId };
        await raw.brand.create({
          data: {
            id: brandId,
            label: `brand-${side}-label`,
            organizationId,
            slug: brandId,
            userId,
          },
        });
        await raw.credential.create({
          data: {
            ...base,
            externalHandle: id(`handle-${side}`),
            externalId: id(`external-${side}`),
            id: id(`credential-${side}`),
            isConnected: true,
            platform: 'TWITTER',
            userId,
          },
        });
        await raw.postGroup.create({
          data: {
            ...base,
            baseContent: 'content',
            id: id(`group-${side}`),
            ownerId: userId,
            title: id(`group-${side}`),
          },
        });
        await raw.post.create({
          data: {
            ...base,
            groupId: id(`group-${side}`),
            category: 'TEXT',
            credentialId: id(`credential-${side}`),
            description: id(`post-${side}`),
            id: id(`post-${side}`),
            label: id(`post-${side}`),
            platform: 'TWITTER',
            publicationDate: day,
            publishedAt: day,
            status: 'PUBLIC',
            targetExecutionState: 'published',
            userId,
          },
        });
        await raw.postAnalytics.create({
          data: {
            ...base,
            id: id(`analytics-${side}`),
            credentialId: id(`credential-${side}`),
            date: day,
            engagementRate: 3,
            platform: 'TWITTER',
            postId: id(`post-${side}`),
            totalLikes: views,
            totalViews: views,
            userId,
          },
        });
        await raw.accountAnalyticsSnapshot.create({
          data: {
            ...base,
            credentialId: id(`credential-${side}`),
            date: day,
            followers: views,
            platform: 'TWITTER',
          },
        });
        await raw.trackedLink.create({
          data: {
            ...base,
            campaignName: id(`campaign-${side}`),
            id: id(`link-${side}`),
            originalUrl: 'https://example.test',
            platform: 'twitter',
            postId: id(`post-${side}`),
            shortCode: id(`code-${side}`),
            shortUrl: `https://s.test/${id(side)}`,
          },
        });
        await raw.linkClick.create({
          data: {
            linkId: id(`link-${side}`),
            sessionId: id(`session-${side}`),
          },
        });
        await raw.task.create({
          data: {
            ...base,
            id: id(`task-${side}`),
            identifier: id(`identifier-${side}`),
            title: id(`task-${side}`),
          },
        });
        await raw.agentThread.create({
          data: {
            ...base,
            id: id(`thread-${side}`),
            title: 'thread',
            userId,
          },
        });
        await raw.agentThreadSnapshot.create({
          data: {
            data: { activeRun: { status: 'running' } },
            organizationId,
            threadId: id(`thread-${side}`),
          },
        });
        await raw.agentStrategyOpportunity.count().then(() => undefined);
        await raw.agentMemory.create({
          data: {
            ...base,
            content: id(`memory-${side}`),
            id: id(`memory-${side}`),
            userId,
          },
        });
        await raw.brandSubscriber.create({
          data: {
            ...base,
            confirmedAt: day,
            email: `${id(side)}@example.test`,
            emailHash: id(`hash-${side}`),
            source: id(`source-${side}`),
          },
        });
        await raw.llmVendorCost.create({
          data: {
            ...base,
            id: id(`llm-cost-${side}`),
            model: id(`llm-model-${side}`),
            provider: 'fixture',
            vendorCostMicros: 1,
          },
        });
        // The older ledger row names its brand in its metadata only.
        for (const [age, brand] of [
          ['new', { brandId }],
          ['old', { metadata: { brandId } }],
        ] as const) {
          await raw.creditTransaction.create({
            data: {
              ...brand,
              amount: 1,
              category: CreditTransactionCategory.DEDUCT,
              id: id(`credit-${age}-${side}`),
              organizationId,
              source: id(`source-${age}-${side}`),
            },
          });
        }
        await raw.evaluation.create({
          data: {
            contentId: id(`post-${side}`),
            contentType: 'post',
            // Made under brand A, whichever brand's post it is about.
            data: { brandId: id('brand-a'), overallScore: 50 },
            id: id(`evaluation-${side}`),
            organizationId,
            userId,
          },
        });
        await raw.trendRemixLineage.create({
          data: {
            ...base,
            id: id(`lineage-${side}`),
            sourceReferences: {
              create: {
                authorHandle: id(`author-${side}`),
                canonicalUrl: `https://x.test/${id(side)}`,
                platform: 'twitter',
              },
            },
          },
        });
      }

      await raw.agentStrategy.create({
        data: { id: id('strategy'), organizationId, userId },
      });
      // One run of thread A that left a picture under each brand.
      await raw.$transaction(async (transaction) => {
        await transaction.workflow.create({
          data: {
            currentVersionId: id('workflow-version'),
            id: id('workflow'),
            organizationId,
            userId,
          },
        });
        await transaction.workflowVersion.create({
          data: {
            contentHash: 'sha256:v1:fixture',
            graph: { edges: [], lockedNodeIds: [], nodes: [] },
            id: id('workflow-version'),
            organizationId,
            userId,
            version: 1,
            workflowId: id('workflow'),
          },
        });
      });
      await raw.workflowExecution.create({
        data: {
          id: id('execution-a'),
          organizationId,
          result: { metadata: { threadId: id('thread-a') } },
          userId,
          workflowId: id('workflow'),
          workflowVersionId: id('workflow-version'),
        },
      });
      for (const side of ['a', 'b']) {
        await raw.ingredient.create({
          data: {
            brandId: id(`brand-${side}`),
            category: 'IMAGE',
            id: id(`picture-${side}`),
            organizationId,
            s3Key: `ingredients/images/${id(`picture-${side}`)}`,
            userId,
            workflowExecutionId: id('execution-a'),
          },
        });
      }
      for (const side of ['a', 'b']) {
        await raw.agentStrategyOpportunity.create({
          data: {
            brandId: id(`brand-${side}`),
            id: id(`opportunity-${side}`),
            organizationId,
            data: { status: 'approved' },
            strategyId: id('strategy'),
          },
        });
      }

      // A second run under brand B, and one ledger row for each run.
      await raw.$transaction(async (transaction) => {
        await transaction.workflow.create({
          data: {
            brandId: id('brand-b'),
            currentVersionId: id('workflow-version-b'),
            id: id('workflow-b'),
            organizationId,
            userId,
          },
        });
        await transaction.workflowVersion.create({
          data: {
            contentHash: 'sha256:v1:fixture',
            graph: { edges: [], lockedNodeIds: [], nodes: [] },
            id: id('workflow-version-b'),
            organizationId,
            userId,
            version: 1,
            workflowId: id('workflow-b'),
          },
        });
      });
      await raw.workflowExecution.create({
        data: {
          id: id('execution-b'),
          organizationId,
          userId,
          workflowId: id('workflow-b'),
          workflowVersionId: id('workflow-version-b'),
        },
      });
      for (const [side, amount] of [
        ['a', 5],
        ['b', 70],
      ] as const) {
        await raw.creditTransaction.create({
          data: {
            amount,
            category: CreditTransactionCategory.DEDUCT,
            organizationId,
            workflowExecutionId: id(`execution-${side}`),
          },
        });
      }
      await raw.contextBase.create({
        data: { id: id('context-base'), organizationId },
      });
      await raw.contextEntry.create({
        data: {
          contextBaseId: id('context-base'),
          data: { content: 'entry' },
          organizationId,
        },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      await bare?.$disconnect();
    });

    const analytics = () =>
      new AnalyticsService(db(), asConfigService({ get: () => '' }), logger);
    const range = () => ({ endDate, startDate });
    const creditTransactions = () =>
      new CreditTransactionsService(db(), logger, {} as never, {} as never);
    const costs = () => new CostReportingService(db());
    const evaluations = () => {
      const none = {} as never;
      return new EvaluationsService(db(), logger, none, none, none, none);
    };

    /** What each statement returns, and the text that shows brand A or B. */
    const statements: Array<
      [string, () => PromiseLike<unknown>, string, string]
    > = [
      [
        'period series',
        () => analytics().getTimeSeriesData(startDate, endDate, organizationId),
        '111',
        '700000',
      ],
      [
        'period overview',
        () =>
          analytics().getOverview(
            startDate,
            endDate,
            undefined,
            organizationId,
          ),
        '111',
        '700000',
      ],
      [
        'top content',
        () =>
          analytics().getTopContent(
            startDate,
            endDate,
            10,
            undefined,
            undefined,
            undefined,
            organizationId,
          ),
        'post-a-',
        'post-b-',
      ],
      [
        'viral hooks',
        () =>
          analytics().getViralHooks(
            startDate,
            endDate,
            undefined,
            organizationId,
          ),
        'post-a-',
        'post-b-',
      ],
      [
        'account snapshots',
        () =>
          new AccountAnalyticsService(db()).listAccounts(
            organizationId,
            range() as never,
          ),
        '111',
        '700000',
      ],
      [
        'brand leaderboard ranking',
        () =>
          new EntityLeaderboardService(
            db(),
            {} as never,
            {} as never,
            {} as never,
            logger,
          )['rankEntityIds'](
            'brand',
            {
              endDate: new Date(),
              previousEndDate: new Date(startDate),
              previousStartDate: new Date(startDate),
              startDate: new Date(startDate),
            },
            'engagement' as never,
            { limit: 10, offset: 0 },
            { organizationId },
          ),
        'brand-a-',
        'brand-b-',
      ],
      [
        'post analytics overview',
        () =>
          new AnalyticsAggregationService(db(), {
            count: async () => 0,
          } as never).getOverviewMetrics(
            organizationId,
            undefined,
            startDate,
            endDate,
          ),
        '111',
        '700000',
      ],
      [
        'performance summary of a named brand',
        () =>
          new PerformanceSummaryService(db() as never).getTopPerformers(
            organizationId,
            id('brand-b'),
            10,
            range(),
          ),
        '',
        'post-b-',
      ],
      [
        'release list',
        () =>
          runHandledRawSql('brand-filtered', () =>
            db().$queryRaw(
              buildReleaseListPageSql({ organizationId } as never, {
                limit: 10,
                offset: 0,
              }),
            ),
          ),
        'group-a-',
        'group-b-',
      ],
      [
        'winner analytics',
        () =>
          runHandledRawSql('brand-filtered', () =>
            db().$queryRaw(
              latestWinnerAnalyticsIds({ limit: 10, organizationId }),
            ),
          ),
        'analytics-a-',
        'analytics-b-',
      ],
      [
        'agent run candidates',
        () =>
          readAgentRunCandidateThreadIds(db(), {
            organizationId,
            recentSince: new Date(Date.now() - DAY),
            userId,
          }),
        'thread-a-',
        'thread-b-',
      ],
      [
        'tracked link results',
        () =>
          new LinkResultsService(db()).getResults(organizationId, {} as never),
        'campaign-a-',
        'campaign-b-',
      ],
      [
        'newsletter growth of a named brand',
        () =>
          new NewsletterAnalyticsService(db(), {
            assertUserCanAccessBrand: async () => undefined,
          } as never)['growthBySource'](
            organizationId,
            id('brand-b'),
            new Date(startDate),
            new Date(),
          ),
        '',
        'source-b-',
      ],
      [
        'trend remix accounts of a named brand',
        () =>
          new TrendReferenceCorpusService(
            db(),
            logger,
            {} as never,
            {} as never,
          )
            ['getBrandRemixCountsByAccount'](organizationId, id('brand-b'))
            .then((counts) => [...counts.keys()]),
        '',
        'author-b-',
      ],
      [
        'agent strategy opportunities',
        () =>
          new AgentStrategyOpportunitiesService(
            db(),
            logger,
          ).listOpenPageByStrategy(id('strategy'), organizationId, {
            limit: 10,
            page: 1,
          }),
        'opportunity-a-',
        'opportunity-b-',
      ],
      [
        'cost entries',
        () => costs().getEntries(organizationId, { limit: 100 }),
        'llm-model-a-',
        'llm-model-b-',
      ],
      [
        'cost entries of ledger rows with older brand data',
        () => costs().getEntries(organizationId, { limit: 100 }),
        'source-old-a-',
        'source-old-b-',
      ],
      [
        'cost summary',
        () => costs().getSummary(organizationId, {}),
        'brand-a-label',
        'brand-b-label',
      ],
      [
        'credit transactions',
        () => creditTransactions().getOrganizationTransactions(organizationId),
        'credit-new-a-',
        'credit-new-b-',
      ],
      [
        'credit transactions with older brand data',
        () => creditTransactions().getOrganizationTransactions(organizationId),
        'credit-old-a-',
        'credit-old-b-',
      ],
      [
        'evaluations',
        () =>
          evaluations().findAll(
            {
              orderBy: { updatedAt: 'desc' },
              where: { isDeleted: false, organizationId },
            },
            { limit: 10, page: 1 },
          ),
        'evaluation-a-',
        'evaluation-b-',
      ],
    ];

    const serialize = (value: unknown) =>
      JSON.stringify(value, (_key, part) =>
        typeof part === 'bigint' ? String(part) : part,
      );

    const limited = <T>(work: () => PromiseLike<T>) =>
      runWithTenantContext({ organizationId }, () =>
        runWithBrandLimit([id('brand-a')], async () => await work()),
      );
    const unlimited = <T>(work: () => PromiseLike<T>) =>
      runWithTenantContext({ organizationId }, async () => await work());

    it('exports only the assigned brand’s posts and gains when no brand is selected', async () => {
      const service = new AnalyticsExportService(
        new PostsService(db(), logger, {} as never),
        analytics(),
      );
      const download = () =>
        service.exportData('csv', ['id', 'views', 'likes'], {
          organizationId,
          startDate,
          endDate,
        });

      const all = String(await unlimited(download)).split('\n');
      expect(all).toContain(`${id('post-b')},700000000,700000000`);
      expect(await limited(download)).toBe(
        `id,views,likes\n${id('post-a')},111,111`,
      );
    });

    it.each(statements)(
      'keeps %s inside the limit',
      async (_name, run, allowed, foreign) => {
        const everything = serialize(await unlimited(run));
        const narrowed = serialize(await limited(run));

        expect(everything).toContain(foreign);
        expect(narrowed).not.toContain(foreign);
        if (allowed) {
          expect(narrowed).toContain(allowed);
        }
      },
    );

    it('finds no evaluation of content outside the limit', async () => {
      const read = (side: string) => () =>
        evaluations().findOne({ id: id(`evaluation-${side}`), organizationId });

      expect(await unlimited(read('b'))).not.toBeNull();
      expect(await limited(read('a'))).not.toBeNull();
      expect(await limited(read('b'))).toBeNull();
    });

    it('keeps ledger rows without a brand for a limited caller', async () => {
      const rows = await limited(() =>
        creditTransactions().getOrganizationTransactions(organizationId),
      );

      // The two run charges name no brand.
      expect(rows.filter((row) => !row.source)).toHaveLength(2);
    });

    it('counts only thread pictures inside the limit', async () => {
      const read = async () =>
        (
          await readThreadAssetCandidates(db(), organizationId, [
            id('thread-a'),
          ])
        ).get(id('thread-a'));

      expect(await unlimited(read)).toMatchObject({ count: 2 });
      const narrowed = await limited(read);
      expect(narrowed).toMatchObject({ count: 1 });
      expect(serialize(narrowed)).not.toContain('picture-b-');
    });

    it('totals only the run charges of workflows inside the limit', async () => {
      const total = () =>
        readTotalWorkflowExecutionCharges(
          db(),
          organizationId,
          Prisma.sql`"organizationId" = ${organizationId}`,
        );

      expect(await unlimited(total)).toBe(75);
      expect(await limited(total)).toBe(5);
    });

    it('still reads link click breakdowns for a limited key', async () => {
      const performance = () =>
        new TrackedLinksService(db()).getLinkPerformance(
          id('link-a'),
          organizationId,
        );

      const result = await limited(performance);
      expect(Object.values(result.clicksByDate)).toEqual([1]);
    });

    it('still reads a thread run state for a limited key', async () => {
      const snapshot = {
        organizationId,
        threadId: id('thread-a'),
      } as never;

      await expect(
        limited(() => readThreadWorkflowSnapshot(db(), snapshot)),
      ).resolves.toMatchObject({ threadId: id('thread-a') });
    });

    it('still removes knowledge entries for a limited key', async () => {
      await expect(
        limited(() =>
          softDeleteContextEntries(db(), organizationId, {
            contextBaseId: id('context-base'),
          }),
        ),
      ).resolves.toBe(1);
    });

    it('reads brand kit pictures of the key brands only', async () => {
      for (const side of ['a', 'b']) {
        await (bare as PrismaClient).asset.create({
          data: {
            category: 'LOGO',
            cloudObjectKey: id(`kit-${side}`),
            parentBrandId: id(`brand-${side}`),
            parentOrgId: organizationId,
            parentType: 'BRAND',
            userId,
          },
        });
      }
      const assets = new BrandKitAssetsService(
        db(),
        {} as never,
        {} as never,
        { cdnUrl: 'https://cdn.test' } as never,
      );
      const read = async () => [
        ...(await assets.resolveBrandKitAssetsForBrands(
          [id('brand-a'), id('brand-b')],
          organizationId,
        )),
      ];

      expect(serialize(await unlimited(read))).toContain(id('kit-b'));
      const narrowed = serialize(await limited(read));
      expect(narrowed).toContain(id('kit-a'));
      expect(narrowed).not.toContain(id('kit-b'));
    });

    it('still records a workflow poll for a limited key', async () => {
      await limited(() =>
        writeWorkflowPollState(db(), {
          lastEventId: 'event-1',
          nodeId: 'trigger',
          organizationId,
          polledAt: new Date().toISOString(),
          workflowId: id('workflow'),
        }),
      );

      const workflow = await (bare as PrismaClient).workflow.findUniqueOrThrow({
        select: { config: true },
        where: { id: id('workflow') },
      });
      expect(workflow.config).toMatchObject({
        metadata: { pollState: { trigger: 'event-1' } },
      });
    });

    it('counts and marks only inbox tasks inside the limit', async () => {
      const inbox = new WorkspaceInboxReadService(db());

      const all = await unlimited(() => inbox.list(organizationId, userId));
      const mine = await limited(() => inbox.list(organizationId, userId));
      expect([all.unreadCount, mine.unreadCount]).toEqual([2, 1]);

      await limited(() => inbox.markAllRead(organizationId, userId));
      const marked = await (bare as PrismaClient).workspaceInboxRead.findMany({
        select: { taskId: true },
        where: { organizationId },
      });
      expect(marked).toEqual([{ taskId: id('task-a') }]);
    });

    it('does not accept another brand memory as a context source', async () => {
      const snapshot = () =>
        db().$transaction((tx) =>
          ContextEmbeddingWriteService.prototype.memorySnapshot.call(
            {} as never,
            tx,
            { sourceMemoryId: id('memory-b') } as never,
            organizationId,
            id('memory-b'),
          ),
        );

      await expect(unlimited(snapshot)).resolves.toMatchObject({
        id: id('memory-b'),
      });
      await expect(limited(snapshot)).rejects.toThrow(
        'Context source identity changed',
      );
    });

    it('refuses publication insights of another brand', async () => {
      const list = () =>
        listPublicationInsights(
          db(),
          { brandId: id('brand-b') } as never,
          { brandId: id('brand-b'), organizationId, userId } as never,
        );

      await expect(unlimited(list)).resolves.toMatchObject({ page: 1 });
      await expect(limited(list)).rejects.toThrow(
        'Publication brand is unavailable in this organization',
      );
    });
  },
);
