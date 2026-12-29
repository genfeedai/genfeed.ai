import { AsyncLocalStorage } from 'node:async_hooks';
import { AgentArtifactReferenceService } from '@api/agent-artifacts/agent-artifact-reference.service';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import { AgentStrategyAutopilotService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.service';
import type { CadenceDraftGenerator } from '@api/collections/agent-strategies/services/agent-strategy-autopilot.types';
import { AgentStrategyAutopilotExecutionService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-execution.service';
import { AgentStrategyAutopilotPerformanceService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-performance.service';
import { AgentStrategyAutopilotPlanningService } from '@api/collections/agent-strategies/services/agent-strategy-autopilot-planning.service';
import { AgentStrategyOpportunitiesService } from '@api/collections/agent-strategies/services/agent-strategy-opportunities.service';
import { AgentStrategyReportsService } from '@api/collections/agent-strategies/services/agent-strategy-reports.service';
import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { ContentPerformanceService } from '@api/collections/content-performance/services/content-performance.service';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { PostAccountFanoutService } from '@api/collections/posts/services/post-account-fanout.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { PublishApprovalsService } from '@api/publish-approvals/publish-approvals.service';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  AgentAutonomyMode,
  CredentialPlatform,
  MemberRole,
  TargetExecutionState,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { LoggerService } from '@libs/logger/logger.service';

export const ORG = 'org-1';
export const BRAND = 'brand-1';
export const USER = 'user-1';
export const STRATEGY = 'strategy-1';

export interface AutopilotWorldOptions {
  /** Strategy settings, stored in its `config` column. */
  config?: Row;
  brandId?: string | null;
  publishPolicy?: Row;
  /** What the brand stores about auto-publishing. */
  brandAutoPublish?: Row;
  platforms?: CredentialPlatform[];
}

/**
 * The autopilot on its real planning, performance, execution, post, account and
 * publish-policy services over in-memory tables. What it asks the outside (the
 * writing and scoring models, trend and news providers, the credit ledger and
 * the review inbox) is faked.
 */
export function createAutopilotWorld({
  config = {},
  brandId = BRAND,
  publishPolicy = {},
  brandAutoPublish = { enabled: true },
  platforms = [CredentialPlatform.TWITTER],
}: AutopilotWorldOptions = {}) {
  const tables = createInMemoryTables({
    // The database derives these from the opportunity's JSON.
    computed: {
      agentStrategyOpportunity: (row) => {
        const data = (row.data ?? {}) as Row;
        return {
          priorityScore: data.priorityScore,
          sourceRef: data.sourceRef,
          sourceType: data.sourceType,
          status: data.status,
          topic: data.topic,
        };
      },
    },
    defaults: {
      post: {
        groupId: null,
        order: 0,
        parentId: null,
        publishedAt: null,
        reviewDecision: null,
        scheduledDate: null,
        status: 'DRAFT',
        targetExecutionState: TargetExecutionState.DRAFT,
      },
    },
    relations: {
      contentPerformance: {
        post: { from: 'postId', table: 'post', to: 'id' },
      },
      member: {
        brands: {
          from: 'id',
          isMany: true,
          table: 'memberBrand',
          to: 'memberId',
        },
        organization: {
          from: 'organizationId',
          table: 'organization',
          to: 'id',
        },
        role: { from: 'roleId', table: 'role', to: 'id' },
      },
      post: {
        children: { from: 'id', isMany: true, table: 'post', to: 'parentId' },
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredient',
          to: 'postId',
        },
      },
    },
  });
  // The real database gives a nested write its own connection; let it run.
  const insideTransaction = new AsyncLocalStorage<unknown>();
  const client = createInMemoryPrisma(tables, {
    methods: {
      $executeRaw: async () => 1,
      $queryRaw: async (
        statement: TemplateStringsArray | { strings: string[]; values: Row[] },
      ) => {
        if (!('strings' in statement)) return [{ isLocked: true }];
        if (!statement.strings.join('').includes('"priorityScore"'))
          return [{ isLocked: true }];
        // The ranked page of open opportunities; SQL orders what Prisma cannot.
        const values = statement.values as unknown[];
        const [organizationId, strategyId, statuses] = values;
        const [limit, offset] = values.slice(-2) as number[];
        return tables
          .table('agentStrategyOpportunity')
          .filter(
            (row) =>
              row.organizationId === organizationId &&
              row.strategyId === strategyId &&
              !row.isDeleted &&
              (statuses as string[]).includes(String(row.status)),
          )
          .sort(
            (a, b) =>
              Number(b.priorityScore ?? 0) - Number(a.priorityScore ?? 0),
          )
          .slice(offset, offset + limit)
          .map(({ id }) => ({ id }));
      },
    },
  }) as {
    $transaction: (work: (tx: unknown) => unknown) => Promise<unknown>;
  };
  const prisma = new Proxy(client as Row, {
    get: (known, name: string) =>
      name === '$transaction'
        ? async (work: (tx: unknown) => unknown) => {
            const open = insideTransaction.getStore();
            if (open) return work(open);
            return client.$transaction((tx) =>
              insideTransaction.run(tx, () => work(tx)),
            );
          }
        : known[name],
  }) as unknown as PrismaService;
  /** A stand-in typed by the constructor argument it fills. */
  const fake = <T>(parts: object = {}): T => parts as unknown as T;

  const warnings: { message: string; details: Row }[] = [];
  const logger = fake<LoggerService>({
    ...createMockLogger(),
    warn: (message: string, details: Row) => {
      warnings.push({ details, message });
    },
  });

  /** Trend charts, as the trend provider would return them. */
  const trends = {
    chart: [] as Row[],
    sources: [] as Row[],
    isDown: false,
    isSourceReadDown: false,
    /** Platforms whose chart was asked for. */
    asked: [] as string[],
  };
  const niche = { terms: [] as string[] };
  const news = { items: [] as Row[], isDown: false, isDiscoveryOn: true };
  /** What the ledger says was spent, and what running work holds today. */
  const ledger = { day: 0, week: 0, month: 0, heldToday: 0 };
  const writer = {
    text: 'Strong post draft. Reply with yours.',
    media: [] as string[],
    requests: [] as { skill: string; payload: Row }[],
  };
  const scorer = {
    /** Scores given in turn; the last one repeats. */
    scores: [95] as number[],
    rewrite: 'Revised post. Reply with yours.',
    imageScore: 91,
    scored: [] as string[],
    rewrites: [] as Row[],
  };
  const captions = { adapted: 'Adapted post. Reply with yours.' };
  const reviews: { input: Row & { items: Row[] }; organizationId: string }[] =
    [];
  const activities: Row[] = [];

  const agentStrategiesService = new AgentStrategiesService(prisma, logger);
  const opportunitiesService = new AgentStrategyOpportunitiesService(
    prisma,
    logger,
  );
  const postsService = new PostsService(
    prisma,
    logger,
    fake(),
    undefined,
    undefined,
    new PublishApprovalsService(
      prisma,
      new AgentArtifactReferenceService(prisma, logger),
      logger,
    ),
  );
  const spend = fake<AgentStrategySpendService>({
    readSpend: async () => {
      const period = (credits: number, held = 0) => ({
        committedCredits: credits + held,
        end: new Date(),
        spentCredits: credits,
        start: new Date(),
      });
      return {
        day: period(ledger.day, ledger.heldToday),
        month: period(ledger.month),
        week: period(ledger.week),
      };
    },
  });
  const performance = new AgentStrategyAutopilotPerformanceService(
    agentStrategiesService,
    new AgentStrategyReportsService(prisma, logger),
    postsService,
    opportunitiesService,
    new ContentPerformanceService(prisma, logger),
    spend,
  );
  const planning = new AgentStrategyAutopilotPlanningService(
    opportunitiesService,
    fake({
      fetchAndCachePlatformTrends: async (platform: string) => {
        trends.asked.push(platform);
        if (trends.isDown) throw new Error('Provider unavailable');
        return trends.chart;
      },
      getTrends: async (_org: string, _brand: string, platform: string) => {
        trends.asked.push(platform);
        return trends.chart;
      },
      getTrendSourceItems: async () => {
        if (trends.isSourceReadDown) throw new Error('Read failed');
        return trends.sources;
      },
    }),
    fake({ matchTerms: async () => niche.terms }),
    performance,
    fake({
      read: async () => {
        if (news.isDown) throw new Error('news down');
        return { items: news.items };
      },
    }),
    fake({ canStartWork: async () => news.isDiscoveryOn }),
    logger,
    spend,
  );
  const execution = new AgentStrategyAutopilotExecutionService(
    opportunitiesService,
    fake({
      record: async (activity: Row) => {
        activities.push(activity);
        return { id: 'activity-1' };
      },
    }),
    fake({
      processManualRequest: async (
        organizationId: string,
        brand: string,
        skill: string,
        payload: Row,
      ) => {
        writer.requests.push({ payload, skill });
        const draft = tables.insert('post', {
          brandId: brand,
          category: skill === 'image-generation' ? 'IMAGE' : 'TEXT',
          description: writer.text,
          id: `draft-${writer.requests.length}`,
          organizationId,
          targetAttachments: writer.media,
          targetSettings: {},
        });
        return { posts: [{ ...draft }], runs: ['run-1'] };
      },
    }),
    fake({
      analyzeContent: async ({ content }: { content: string }) => {
        scorer.scored.push(content);
        const score =
          scorer.scores.length > 1 ? scorer.scores.shift() : scorer.scores[0];
        return {
          metadata: { hasCallToAction: true },
          overallScore: score,
        };
      },
      optimizeContent: async (request: Row) => {
        scorer.rewrites.push(request);
        return { optimized: scorer.rewrite };
      },
    }),
    fake({
      evaluateImage: async () => ({ overallScore: scorer.imageScore }),
    }),
    postsService,
    new PostAccountFanoutService(
      new CredentialsService(
        prisma,
        logger,
        fake(),
        fake(),
        fake(),
        fake(),
        fake(),
      ),
      fake({
        generateContent: async () => [{ content: captions.adapted }],
      }),
      logger,
    ),
    fake({
      createManualReviewTurboRun: async (
        input: Row & { items: Row[] },
        _userId: string,
        organizationId: string,
      ) => {
        reviews.push({ input, organizationId });
        const id = `batch-${reviews.length}`;
        return {
          id,
          items: [{ id: `${id}-item`, postId: `${id}-post` }],
        };
      },
    }),
    new AutonomousPublishPolicyService(prisma, fake()),
    logger,
  );
  const service = new AgentStrategyAutopilotService(
    agentStrategiesService,
    opportunitiesService,
    performance,
    planning,
    execution,
  );

  // Cloud only publishes for an organization that is past its paid start.
  tables.insert('organization', { id: ORG, isProactiveOnboarding: true });
  tables.insert('role', { id: 'role-owner', key: MemberRole.OWNER });
  tables.insert('member', {
    id: 'member-1',
    isActive: true,
    organizationId: ORG,
    roleId: 'role-owner',
    userId: USER,
  });
  tables.insert('brand', {
    agentConfig: { autoPublish: brandAutoPublish },
    id: BRAND,
    organizationId: ORG,
  });
  const strategyRow = tables.insert('agentStrategy', {
    brandId,
    config: {
      agentType: 'general',
      autonomyMode: AgentAutonomyMode.AUTO_PUBLISH,
      budgetPolicy: {
        monthlyCreditBudget: 500,
        reserveTrendBudget: 125,
      },
      contentMix: { threadPercent: 0 },
      dailyCreditBudget: 100,
      goalProfile: 'reach_traffic',
      isEnabled: true,
      label: 'Autopilot',
      opportunitySources: {
        evergreenCadenceEnabled: false,
        trendWatchersEnabled: false,
      },
      platforms: ['twitter'],
      postsPerWeek: 3,
      topics: ['AI hooks'],
      weeklyCreditBudget: 300,
      ...config,
    },
    id: STRATEGY,
    isActive: true,
    organizationId: ORG,
    policies: {
      publishPolicy: { autoPublishEnabled: true, ...publishPolicy },
    },
  });
  for (const platform of platforms)
    tables.insert('credential', {
      brandId: BRAND,
      id: `credential-${platform.toLowerCase()}`,
      isConnected: true,
      organizationId: ORG,
      platform: toPrismaCredentialPlatform(platform),
    });

  const insertPost = (columns: Row) =>
    tables.insert('post', {
      agentStrategyId: STRATEGY,
      brandId: BRAND,
      category: 'TEXT',
      organizationId: ORG,
      targetSettings: {},
      ...columns,
    });

  /** Stands in for the billed draft workflow of a cadence run. */
  const createGenerator = ({
    text = writer.text,
    creditsUsed = 2,
    media = [] as string[],
    heldReason = '',
    replies = [] as string[],
    evaluationCredits = 0,
    spendShare = false,
  } = {}) => {
    const calls: { format: string; platform: string; creditShare: number }[] =
      [];
    const evaluated: string[] = [];
    const draftGenerator: CadenceDraftGenerator = async (input) => {
      calls.push(input);
      if (heldReason) return fake({ creditsUsed: 0, heldReason });
      const draft = insertPost({
        description: text,
        id: `generated-${calls.length}`,
        targetAttachments: media,
      });
      replies.forEach((description, index) => {
        insertPost({
          description,
          id: `reply-${index + 1}`,
          order: index + 1,
          parentId: draft.id,
        });
      });
      return fake({
        creditsUsed: spendShare ? input.creditShare : creditsUsed,
        draft: { ...draft },
        ...(evaluationCredits
          ? {
              evaluateQuality: async (caption: string) => {
                evaluated.push(caption);
                return {
                  analysis: {
                    metadata: { hasCallToAction: true },
                    overallScore: 95,
                  },
                  creditsUsed: evaluationCredits,
                };
              },
            }
          : {}),
      });
    };
    return { calls, draftGenerator, evaluated };
  };

  const posts = () => tables.table('post');

  /** A post of the strategy, in the state the spec gives it, and one reading of its results. */
  const measure = (id: string, result: Row = {}, post: Row = {}) => {
    if (!posts().some((row) => row.id === id))
      insertPost({
        id,
        platform: 'TWITTER',
        publishedAt: new Date(),
        ...post,
      });
    return tables.insert('contentPerformance', {
      clicks: 0,
      contentType: 'text',
      engagementRate: null,
      hookUsed: null,
      measuredAt: new Date(),
      organizationId: ORG,
      performanceScore: 1,
      platform: 'twitter',
      postId: id,
      views: 0,
      ...result,
    });
  };

  return {
    activities,
    captions,
    createGenerator,
    execution,
    insertPost,
    ledger,
    measure,
    news,
    niche,
    performance,
    planning,
    posts,
    reviews,
    scorer,
    service,
    strategyRow,
    tables,
    trends,
    warnings,
    writer,
    post: (id: string) => posts().find((post) => post.id === id),
    scheduled: () =>
      posts().filter(
        (post) => post.targetExecutionState === TargetExecutionState.SCHEDULED,
      ),
    /** The strategy as the services load it. */
    strategy: () =>
      agentStrategiesService.findOneById(STRATEGY, ORG).then((strategy) => {
        if (!strategy) throw new Error('The strategy is not stored');
        return strategy;
      }),
    /** The stored opportunities, as their JSON reads. */
    opportunities: () =>
      tables
        .table('agentStrategyOpportunity')
        .map((row): Row & { id: string } => ({
          ...(row.data as Row),
          id: String(row.id),
        })),
    reports: () =>
      tables.table('agentStrategyReport').map((row) => row.data as Row),
    queue: (data: Row = {}, columns: Row = {}) =>
      tables.insert('agentStrategyOpportunity', {
        brandId: BRAND,
        data: {
          estimatedCreditCost: 10,
          expectedTrafficScore: 50,
          formatCandidates: ['text'],
          metadata: {},
          platformCandidates: ['twitter'],
          priorityScore: 90,
          sourceType: 'evergreen',
          status: 'queued',
          topic: 'AI hooks',
          ...data,
        },
        organizationId: ORG,
        strategyId: STRATEGY,
        ...columns,
      }),
    run: (
      input: {
        creditBudget?: number;
        draftGenerator?: CadenceDraftGenerator;
      } = {},
    ) =>
      service.executeQueuedRun({
        organizationId: ORG,
        runId: 'run-1',
        strategyId: STRATEGY,
        userId: USER,
        ...input,
      }),
  };
}
