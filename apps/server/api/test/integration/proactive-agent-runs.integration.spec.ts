import { randomUUID } from 'node:crypto';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import {
  createPostIngredientLinks,
  flattenPostTreeIngredients,
  orderedPostIngredientLinks,
} from '@api/collections/posts/services/post-ingredient-links.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import * as dispatchLock from '@api/collections/workflows/services/agent-autopilot-dispatch-lock.util';
import { AgentAutopilotScheduleService } from '@api/collections/workflows/services/agent-autopilot-schedule.service';
import { AgentAutopilotWorkflowService } from '@api/collections/workflows/services/agent-autopilot-workflow.service';
import { TurboRunCreationService } from '@api/services/turbo-run/turbo-run-creation.service';
import {
  turboRunItemRows,
  writtenTurboRunItems,
} from '@api/services/turbo-run/turbo-run-item-rows.testing';
import { TurboRunProcessingService } from '@api/services/turbo-run/turbo-run-processing.service';
import {
  ProactiveAgentRuntimeFixture,
  readRuntimeBrief,
  runtimeRecord,
} from '@api-test/fixtures/proactive-agent-runtime.fixture';
import { startMiddayClock } from '@api-test/helpers/midday-clock';
import {
  AgentPublishDecision,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { PLATFORM_SYSTEM_WORKFLOW_QUEUE } from '@genfeedai/contracts/queue';
import {
  CredentialPlatform,
  IngredientCategory,
  toPrismaJson,
} from '@genfeedai/prisma';
import { PLATFORM_SCHEDULE_CATALOG } from '@workers/scheduling/platform-schedules.constants';
import { PlatformSchedulesProcessor } from '@workers/scheduling/platform-schedules.processor';
import { PlatformWorkflowSchedulesService } from '@workers/scheduling/platform-workflow-schedules.service';
import type { Job } from 'bullmq';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

async function assertExpiredRuntimeReview(
  fixture: ProactiveAgentRuntimeFixture,
  postId: string,
  turboRunId: string,
  itemId: string,
) {
  const scope = { organizationId: fixture.organizationId, isDeleted: false };
  const beforePins = await fixture.prisma.contentVersionPin.count({
    where: {
      organizationId: fixture.organizationId,
      recordKind: 'post',
      recordId: postId,
    },
  });
  await fixture.review.approveItems(
    turboRunId,
    [itemId],
    fixture.organizationId,
    fixture.userId,
  );
  expect(
    await fixture.prisma.turboRunItem.findFirstOrThrow({
      where: { ...scope, id: itemId, turboRunId },
    }),
  ).toMatchObject({ status: 'SKIPPED', reviewDecision: 'REJECTED' });
  expect(
    await fixture.prisma.post.findFirstOrThrow({
      where: {
        id: postId,
        organizationId: fixture.organizationId,
        isDeleted: true,
      },
    }),
  ).toMatchObject({
    targetExecutionState: TargetExecutionState.CANCELLED,
    publishApprovalId: null,
  });
  expect(
    await fixture.prisma.publishApproval.count({
      where: {
        organizationId: fixture.organizationId,
        postId,
        status: 'approved',
      },
    }),
  ).toBe(0);
  expect(
    await fixture.prisma.contentVersionPin.count({
      where: {
        organizationId: fixture.organizationId,
        recordKind: 'post',
        recordId: postId,
      },
    }),
  ).toBe(beforePins);
  await expect(
    fixture.publish({
      organizationId: fixture.organizationId,
      postId,
      userId: fixture.userId,
      source: 'publish_now',
    }),
  ).rejects.toThrow();
  expect(fixture.published).not.toHaveBeenCalled();
}

async function assertRuntimeMediaExtension(
  fixture: ProactiveAgentRuntimeFixture,
) {
  const parentId = randomUUID();
  const childId = randomUUID();
  const ingredientId = randomUUID();
  const scope = {
    organizationId: fixture.organizationId,
    brandId: fixture.brandId,
    userId: fixture.userId,
  };
  const s3Key = `${fixture.namespace}/media-probe.png`;
  const select = {
    category: true,
    cdnUrl: true,
    fileSize: true,
    id: true,
    mimeType: true,
    s3Key: true,
    version: true,
  } as const;
  const query = {
    where: {
      id: parentId,
      organizationId: fixture.organizationId,
      isDeleted: false,
    },
    include: {
      ingredientLinks: orderedPostIngredientLinks({ select }),
      children: {
        where: { isDeleted: false },
        include: { ingredientLinks: orderedPostIngredientLinks({ select }) },
      },
    },
  };
  const rollback = new Error('Owned media probe rollback');
  let rolledBack = false;
  try {
    await fixture.prisma.$transaction(async (transaction) => {
      await transaction.ingredient.create({
        data: {
          ...scope,
          id: ingredientId,
          s3Key,
          fileSize: 123,
          mimeType: 'image/png',
          version: 1,
          category: IngredientCategory.IMAGE,
        },
      });
      await transaction.post.create({
        data: {
          ...scope,
          id: parentId,
          description: 'Owned media probe parent',
          ingredientLinks: createPostIngredientLinks([ingredientId]),
        },
      });
      await transaction.post.create({
        data: {
          ...scope,
          id: childId,
          description: 'Owned media probe child',
          parentId,
          ingredientLinks: createPostIngredientLinks([ingredientId]),
        },
      });
      const parent = flattenPostTreeIngredients(
        await transaction.post.findFirstOrThrow(query),
      );
      const expected = {
        id: ingredientId,
        s3Key,
        category: IngredientCategory.IMAGE,
        cdnUrl: `http://127.0.0.1/${s3Key}`,
        fileSize: 123,
        mimeType: 'image/png',
        version: 1,
      };
      expect(parent.ingredients).toHaveLength(1);
      expect(
        parent.ingredients.map(
          ({ category, cdnUrl, fileSize, id, mimeType, s3Key, version }) => ({
            category,
            cdnUrl,
            fileSize,
            id,
            mimeType,
            s3Key,
            version,
          }),
        ),
      ).toEqual([expected]);
      expect(parent.children).toHaveLength(1);
      expect(parent.children[0].id).toBe(childId);
      expect(parent.children[0].ingredients).toHaveLength(1);
      expect(
        parent.children[0].ingredients.map(
          ({ category, cdnUrl, fileSize, id, mimeType, s3Key, version }) => ({
            category,
            cdnUrl,
            fileSize,
            id,
            mimeType,
            s3Key,
            version,
          }),
        ),
      ).toEqual([expected]);
      throw rollback;
    });
  } catch (error) {
    if (error !== rollback) throw error;
    rolledBack = true;
  }
  expect(rolledBack).toBe(true);
  expect(await fixture.prisma.post.findFirst(query)).toBeNull();
  expect(
    await fixture.prisma.post.count({
      where: {
        id: childId,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
    }),
  ).toBe(0);
  expect(
    await fixture.prisma.ingredient.count({
      where: {
        id: ingredientId,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
    }),
  ).toBe(0);
}

// Real application services; deterministic in-memory persistence, queue and generation stubs.
// PostgreSQL transaction/concurrency guarantees are verified separately in the opt-in database suite.
describe('proactive organization to strategy run and attributed draft integration', () => {
  beforeEach(() => {
    vi.spyOn(dispatchLock, 'withProactiveDispatchLock').mockImplementation(
      async (_config, _organizationId, _strategyId, run) =>
        run({
          assertOwned: () => {},
          verifyOwned: async () => {},
        }),
    );
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it('dispatches the next minute, records exactly one consumed run and attributes generated drafts', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-24T08:00:00Z'));
    const organizations: Row[] = [];
    let strategy: Row | null = null;
    let turboRun: Row | null = null;
    const upsertTurboRunItem = vi.fn().mockResolvedValue({});
    const posts: Row[] = [];
    const executions = new Map<string, Row>();
    const slots = new Set<string>();
    let installed = false;
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      log: vi.fn(),
    };
    const prisma = {
      $queryRaw: vi.fn(async (query: unknown) =>
        Array.isArray(query) &&
        String(query[0]).includes('pg_try_advisory_xact_lock')
          ? [{ acquired: true }]
          : Array.isArray(query)
            ? []
            : // The ledger totals of the one run this test dispatches.
              [
                {
                  daySpent: 0.27,
                  monthSpent: 0.27,
                  reserved: 0,
                  strategyId: 'strategy',
                  weekSpent: 0.27,
                },
              ],
      ),
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(prisma),
      ),
      organization: {
        create: vi.fn(async ({ data }) => {
          organizations.push(data);
          return data;
        }),
        findMany: vi.fn(async () => organizations),
      },
      workflow: {
        // The sweep batches the installed-template lookup into one
        // groupBy per organization page (#14217).
        groupBy: vi.fn(async () =>
          installed ? [{ organizationId: 'org' }] : [],
        ),
      },
      agentStrategy: {
        create: vi.fn(async ({ data }) => {
          strategy = {
            id: 'strategy',
            brandId: 'brand',
            goalId: null,
            // #5136: recordProactiveRunCompletion reads these nested
            // relations (via `select`) to build the strategy's report and
            // source path.
            brand: { slug: 'brand' },
            organization: { slug: 'org' },
            ...data,
          };
          return strategy;
        }),
        findFirst: vi.fn(async ({ where }) =>
          strategy &&
          (!where.organizationId ||
            where.organizationId === strategy.organizationId) &&
          (!where.isActive || strategy.isActive)
            ? strategy
            : null,
        ),
        findMany: vi.fn(async () => (strategy?.isActive ? [strategy] : [])),
        update: vi.fn(async ({ data }) => {
          strategy = { ...strategy, ...data };
          return strategy;
        }),
      },
      workflowExecution: {
        // Which of the runs that charged today belong to the strategy.
        findMany: vi.fn(async ({ where }: { where: Row }) =>
          where.AND
            ? [...executions.values()].filter(
                (row) => row.strategyId === 'strategy',
              )
            : [],
        ),
        groupBy: vi.fn(async () => []),
        findFirst: vi.fn(async ({ where }: { where: Row }) => {
          const resultFilter = where.result as
            | { path?: string[]; equals?: unknown }
            | undefined;
          const dispatchId =
            resultFilter?.path?.[1] === 'dispatchId'
              ? resultFilter.equals
              : undefined;
          const id = typeof where.id === 'string' ? where.id : undefined;
          if (!id && !dispatchId) return null;
          for (const row of executions.values()) {
            if (
              row.organizationId !== where.organizationId ||
              (where.isDeleted !== undefined &&
                row.isDeleted !== where.isDeleted)
            )
              continue;
            if (id) {
              if (row.id === id) return row;
              continue;
            }
            const metadata = (row.result as Row | undefined)?.metadata as
              | Row
              | undefined;
            if (metadata?.dispatchId === dispatchId) {
              return { id: row.id };
            }
          }
          return null;
        }),
        findUnique: vi.fn(
          async ({ where }) => executions.get(where.id) ?? null,
        ),
        updateMany: vi.fn(async ({ where, data }) => {
          const row = executions.get(where.id);
          if (!row || !['PENDING', 'RUNNING'].includes(String(row.status)))
            return { count: 0 };
          Object.assign(row, data);
          return { count: 1 };
        }),
        update: vi.fn(async ({ where, data }) => {
          const row = executions.get(where.id);
          Object.assign(row ?? {}, data);
          return row;
        }),
      },
      agentThread: {
        findFirst: vi.fn(async () => null),
        create: vi.fn(async ({ data }: { data: Row }) => ({
          id: 'thread',
          ...data,
        })),
      },
      creditTransaction: {
        findMany: vi.fn(async () => [
          { amount: -0.3, category: 'deduct', id: 'debit' },
          { amount: 0.03, category: 'refund', id: 'refund' },
        ]),
      },
      post: { count: vi.fn(async () => 0) },
      turboRun: {
        create: vi.fn(async ({ data }) => {
          turboRun = { id: 'turboRun', ...data };
          return turboRun;
        }),
        findFirst: vi.fn(async () =>
          turboRun
            ? {
                ...turboRun,
                turboRunItems: turboRunItemRows(
                  writtenTurboRunItems(upsertTurboRunItem),
                ),
              }
            : null,
        ),
        updateMany: vi.fn(async ({ data }) => {
          turboRun = { ...turboRun, ...data };
          return { count: 1 };
        }),
      },
      turboRunItem: { upsert: upsertTurboRunItem },
      credential: { findMany: vi.fn().mockResolvedValue([]) },
      // #5136: buildSyntheticUserMessage looks up the strategy's brand for
      // its agentConfig (voice/strategy defaults) before dispatching.
      brand: {
        findFirst: vi.fn(async () => ({ agentConfig: {} })),
      },
      // #5136: recordProactiveRunCompletion upserts a daily strategy report
      // on the transaction as part of completing a proactive run.
      agentStrategyReport: {
        upsert: vi.fn().mockResolvedValue({}),
      },
    };
    const strategies = new AgentStrategiesService(
      prisma as never,
      logger as never,
    );
    const completion = new WorkflowExecutionsService(
      prisma as never,
      logger as never,
      { emitExecutionOutcome: vi.fn() } as never,
      {
        afterCommit: vi.fn(),
        recordInTransaction: vi.fn().mockResolvedValue(null),
      } as never,
      strategies,
      {} as never,
    );
    const jobs: Row[] = [];
    const runner = {
      enqueueWorkflow: vi.fn(async (input) => {
        if (
          input.canonicalId !== 'agent.turn.execute' &&
          input.idempotencyKey
        ) {
          if (slots.has(input.idempotencyKey)) return { executionId: 'sweep' };
          slots.add(input.idempotencyKey);
          jobs.push(input);
          return { executionId: 'sweep' };
        }
        const id = `turn-${executions.size + 1}`;
        executions.set(id, {
          id,
          strategyId: input.metadata?.strategyId,
          organizationId: input.organizationId,
          isDeleted: false,
          userId: input.userId,
          startedAt: new Date(),
          status: 'RUNNING',
          workflowId: 'workflow',
          workflow: { label: 'Agent', metadata: {}, userId: input.userId },
          creditsUsed: 0,
          result: {
            metadata: {
              ...input.metadata,
              canonicalId: input.canonicalId,
              source: input.source,
            },
          },
        });
        return { executionId: id };
      }),
    };
    const autopilot = new AgentAutopilotWorkflowService(
      prisma as never,
      {
        getPerformanceSnapshot: vi.fn().mockResolvedValue({
          bestPlatformFormatPairs: [],
          bestPostingWindows: [],
          clicks: 0,
          costPerVisit: null,
          creditsSpent: 0,
          ctr: 0,
          generatedCount: 0,
          impressions: 0,
          publishedCount: 0,
          topHooks: [],
          topTopics: [],
          visits: null,
        }),
      } as never,
      runner as never,
      {
        getOrganizationCreditsBalance: vi.fn().mockResolvedValue(1000),
      } as never,
      {} as never,
      {
        acquireLock: vi.fn().mockResolvedValue(true),
        releaseLock: vi.fn(),
      } as never,
      logger as never,
      { get: () => undefined },
      new AgentAutopilotScheduleService(prisma as never, {} as never),
      { distributionBrandIds: async () => undefined } as never,
      {
        readRemainingCredits: async () => 10,
        startWithinLimits: async (request: {
          requestedCredits?: number;
          start: (creditBudget: number | undefined) => Promise<unknown>;
        }) => request.start(request.requestedCredits),
      } as never,
    );
    const schedules = new PlatformWorkflowSchedulesService(
      prisma as never,
      runner as never,
      logger as never,
      { reconcile: vi.fn() } as never,
      { reconcile: vi.fn() } as never,
      { recoverStalledRollups: vi.fn() } as never,
      { canStartWork: vi.fn() } as never,
      { wakeWaitingEvents: vi.fn() } as never,
      { recoverOverdueDelays: vi.fn() } as never,
    );
    // The task groups are not exercised here; only the proactive-agent
    // strategy task (owned by workflowSchedules) runs.
    const emptyTaskGroup = { createHandlers: () => ({}) } as never;
    const processor = new PlatformSchedulesProcessor(
      { isDevSchedulersEnabled: true } as never,
      {} as never,
      {} as never,
      schedules as never,
      {} as never,
      emptyTaskGroup,
      emptyTaskGroup,
      emptyTaskGroup,
    );

    await prisma.organization.create({
      data: { id: 'org', userId: 'owner', isDeleted: false },
    });
    await strategies.createWithClient(
      {
        organizationId: 'org',
        userId: 'owner',
        brandId: 'brand',
        label: 'Agent',
        dailyCreditBudget: 10,
        isActive: false,
      },
      prisma as never,
    );
    await strategies.setActive('strategy', 'org', true);
    vi.advanceTimersByTime(60_000);
    expect(
      PLATFORM_SCHEDULE_CATALOG['proactive-agent-strategies'].pattern,
    ).toBe('* * * * *');
    const job = {
      name: 'proactive-agent-strategies',
      timestamp: Date.now(),
    } as Job;
    await processor.process(job);
    await processor.process(job);
    expect(jobs).toHaveLength(1);
    const state = await autopilot.beginProactiveStrategies('org');
    const discovered = await autopilot.discoverProactiveStrategies('org', {
      state,
    });
    for (const item of discovered.items as Row[])
      await autopilot.dispatchProactiveStrategy({
        item,
        organizationId: 'org',
      });
    expect(executions.size).toBe(1);
    expect(executions.get('turn-1')?.result).toMatchObject({
      metadata: { strategyId: 'strategy', canonicalId: 'agent.turn.execute' },
    });

    const summary = { toTurboRunSummary: (value: unknown) => value };
    const creation = new TurboRunCreationService(
      prisma as never,
      logger as never,
      { findOneSelect: vi.fn().mockResolvedValue({ id: 'brand' }) } as never,
      {} as never,
      {} as never,
      summary as never,
    );
    await creation.createTurboRun(
      {
        brandId: 'brand',
        count: 1,
        platforms: ['instagram'],
        dateRange: { start: '2026-09-24', end: '2026-09-25' },
      },
      'owner',
      'org',
      undefined,
      'strategy',
    );
    const processing = new TurboRunProcessingService(
      prisma as never,
      logger as never,
      {
        create: vi.fn(async (data) => {
          const post = { id: 'post', ...data };
          posts.push(post);
          return post;
        }),
      } as never,
      {
        generateContent: vi
          .fn()
          .mockResolvedValue([{ content: 'Deterministic generated caption' }]),
      } as never,
      summary as never,
      {
        resolveForPost: vi.fn().mockResolvedValue({
          result: { decision: AgentPublishDecision.DENIED },
        }),
      } as never,
      { approveItems: vi.fn() } as never,
    );
    await processing.processTurboRun('turboRun', 'org');
    expect(turboRun).toMatchObject({ agentStrategyId: 'strategy' });
    expect(posts).toHaveLength(1);
    expect(posts[0]).toMatchObject({
      agentStrategyId: 'strategy',
      targetExecutionState: 'draft',
    });
    await completion.completeExecution('turn-1', 'org');
    await completion.completeExecution('turn-1', 'org');
    expect(strategy).toMatchObject({
      config: {
        weeklyCreditBudget: 70,
        creditsUsedToday: 0.27,
        creditsUsedThisWeek: 0.27,
        lastRunAt: expect.any(String),
        runHistory: [
          expect.objectContaining({
            executionId: 'turn-1',
            contentGenerated: 0,
          }),
        ],
      },
    });
    installed = true;
    await processor.process({ ...job, timestamp: Date.now() + 60_000 } as Job);
    expect(jobs).toHaveLength(1);
  });
});

describe('isolated PostgreSQL/Redis proactive runtime', () => {
  let fixture: ProactiveAgentRuntimeFixture;
  beforeEach(async () => {
    startMiddayClock();
    fixture = new ProactiveAgentRuntimeFixture();
    await fixture.initialize();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        throw new Error('External HTTP forbidden in isolated agent runtime');
      }),
    );
  });
  afterEach(async () => {
    await fixture?.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('runs a native queued graph, requires approval, publishes, and learns its own measured hook in cycle two', async () => {
    await assertRuntimeMediaExtension(fixture);
    const agent = await fixture.createAgent();
    const firstSlot = Date.parse(
      String(
        runtimeRecord(
          (
            await fixture.prisma.agentStrategy.findUniqueOrThrow({
              where: { id: agent.id },
            })
          ).config,
        ).nextRunAt,
      ),
    );
    const paused = await fixture.createAgent(20, false);
    const controls = await fixture.seedLearningScopeControls(
      agent.id,
      paused.id,
    );
    fixture.runner.onApplicationBootstrap();
    fixture.runner.onApplicationBootstrap();
    fixture.startWorkers();
    await fixture.schedules.sweep('proactive-agent-strategies', Date.now());
    const sweep = await fixture.prisma.workflowExecution.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        isDeleted: false,
        idempotencyKey: { startsWith: 'platform:' },
      },
    });
    const sweepResult = await fixture.waitForExecution(sweep.id);
    expect(
      runtimeRecord(sweepResult).nodeResults,
      JSON.stringify(fixture.graphRuns.mock.calls),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          nodeId: 'finalize',
          output: expect.objectContaining({ enqueued: 1 }),
        }),
      ]),
    );
    const first = await fixture.prisma.workflowExecution.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        isDeleted: false,
        idempotencyKey: { startsWith: 'proactive:' },
      },
    });
    await fixture.waitForExecution(first.id);
    const post = await fixture.prisma.post.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        isDeleted: false,
        workflowExecutionId: first.id,
      },
    });
    expect(post).toMatchObject({
      agentStrategyId: agent.id,
      platform: 'linkedin',
      targetExecutionState: TargetExecutionState.DRAFT,
      publishApprovalId: null,
    });
    expect(fixture.generated).toHaveBeenCalledTimes(1);
    expect(fixture.published).not.toHaveBeenCalled();
    await fixture.stopWorkers();
    if (!post.reviewTurboRunId || !post.reviewItemId)
      throw new Error('Generated draft lost its review attribution');
    await fixture.review.approveItems(
      post.reviewTurboRunId,
      [post.reviewItemId],
      fixture.organizationId,
      fixture.userId,
    );
    const approved = await fixture.prisma.post.findFirstOrThrow({
      where: {
        id: post.id,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
      include: { publishApproval: true },
    });
    expect(approved.targetExecutionState).toBe(TargetExecutionState.SCHEDULED);
    const grant = approved.publishApproval;
    if (!grant) throw new Error('Approval did not mint a version-bound grant');
    expect(grant.artifactVersionPinId).toBeTruthy();
    const afterApproval = await fixture.prisma.agentStrategy.findUniqueOrThrow({
      where: { id: agent.id },
    });
    await fixture.review.approveItems(
      post.reviewTurboRunId,
      [post.reviewItemId],
      fixture.organizationId,
      fixture.userId,
    );
    expect(
      (
        await fixture.prisma.agentStrategy.findUniqueOrThrow({
          where: { id: agent.id },
        })
      ).policies,
    ).toEqual(afterApproval.policies);
    const publishInput = {
      approvalId: grant.id,
      operationId: grant.operationId,
      versionPinId: grant.artifactVersionPinId,
      postId: post.id,
      organizationId: fixture.organizationId,
      userId: fixture.userId,
      source: 'publish_now' as const,
    };
    fixture.startWorkers();
    await Promise.all([
      fixture.publish(publishInput),
      fixture.publish(publishInput),
    ]);
    expect(fixture.published).toHaveBeenCalledTimes(1);
    await fixture.stopWorkers();
    fixture.startWorkers();
    await expect(fixture.publish(publishInput)).rejects.toThrow();
    expect(fixture.published).toHaveBeenCalledTimes(1);
    expect(
      await fixture.prisma.post.findUnique({ where: { id: post.id } }),
    ).toMatchObject({ targetExecutionState: TargetExecutionState.PUBLISHED });
    await fixture.prisma.postAnalytics.create({
      data: {
        postId: post.id,
        organizationId: fixture.organizationId,
        userId: fixture.userId,
        brandId: fixture.brandId,
        platform: CredentialPlatform.LINKEDIN,
        date: new Date(),
        totalViews: 100,
        clicks: 1,
      },
    });
    await fixture.ingest();
    await fixture.prisma.postAnalytics.updateMany({
      where: {
        postId: post.id,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
      data: { totalViews: 200, clicks: 2 },
    });
    await fixture.ingest();
    expect(
      await fixture.prisma.contentPerformance.count({
        where: {
          postId: post.id,
          organizationId: fixture.organizationId,
          isDeleted: false,
        },
      }),
    ).toBe(1);
    const snapshot = await fixture.performance.getPerformanceSnapshot(
      agent.id,
      fixture.organizationId,
    );
    const winningHook = post.description?.split('\n')[0];
    expect(winningHook).not.toBe('craft');
    expect(snapshot.topHooks).toEqual([winningHook]);
    expect(snapshot.impressions).toBe(200);
    expect(snapshot.clicks).toBe(2);
    expect(snapshot.bestPlatformFormatPairs[0]?.platform).toBe(
      CredentialPlatform.LINKEDIN,
    );
    const current = await fixture.prisma.agentStrategy.findUniqueOrThrow({
      where: { id: agent.id },
    });
    await fixture.prisma.agentStrategy.update({
      where: {
        id: agent.id,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
      data: {
        config: toPrismaJson({
          ...runtimeRecord(current.config),
          // The dispatch key is the due slot, so the second slot must differ from
          // the first. `Date.now() - 1000` equals it when the first cycle takes
          // exactly one second, and the dispatch then returns the first run.
          nextRunAt: new Date(firstSlot + 1).toISOString(),
        }),
      },
    });
    const dispatched = await fixture.dispatch(agent.id);
    const secondId = String(dispatched.executionId);
    expect(secondId).not.toBe(first.id);
    await fixture.waitForExecution(secondId);
    const second = await fixture.prisma.workflowExecution.findUniqueOrThrow({
      where: { id: secondId },
    });
    const request = runtimeRecord(
      runtimeRecord(second.result).inputValues,
    ).request;
    expect(
      runtimeRecord(
        readRuntimeBrief(String(runtimeRecord(request).content))
          .weeklyPerformance,
      ).topHooks,
    ).toEqual([winningHook]);
    expect(fixture.generated.mock.calls[1][0]).toMatchObject({
      topic: winningHook,
      platform: 'linkedin',
    });
    expect(
      await fixture.prisma.agentThread.count({
        where: {
          agentStrategyId: agent.id,
          organizationId: fixture.organizationId,
          isDeleted: false,
        },
      }),
    ).toBe(1);
    expect(
      await fixture.prisma.creditTransaction.count({
        where: { organizationId: fixture.organizationId, isDeleted: false },
      }),
    ).toBe(2);
    expect(
      await fixture.prisma.agentStrategyReport.count({
        where: {
          strategyId: agent.id,
          organizationId: fixture.organizationId,
          isDeleted: false,
        },
      }),
    ).toBe(2);
    const settled = await fixture.prisma.agentStrategy.findUniqueOrThrow({
      where: { id: agent.id },
    });
    expect(runtimeRecord(settled.config)).toMatchObject({
      creditsUsedToday: 2,
    });
    const history = runtimeRecord(settled.config).runHistory;
    expect(history).toHaveLength(2);
    expect(history).toEqual([
      expect.objectContaining({ executionId: first.id }),
      expect.objectContaining({ executionId: secondId }),
    ]);
    expect(
      await fixture.prisma.agentStrategy.findUnique({
        where: { id: paused.id },
      }),
    ).toMatchObject({ isActive: false, config: paused.config });
    expect(
      await fixture.prisma.workflow.findUniqueOrThrow({
        where: { id: controls.pausedWorkflow.id },
      }),
    ).toMatchObject({
      status: 'draft',
      isScheduleEnabled: false,
      currentVersionId: controls.pausedWorkflow.currentVersionId,
    });
    expect(
      await fixture.prisma.workflowExecution.count({
        where: {
          organizationId: controls.foreignAgent.organizationId,
          isDeleted: false,
        },
      }),
    ).toBe(0);
    expect(
      await fixture.prisma.agentStrategy.findUniqueOrThrow({
        where: { id: controls.foreignAgent.id },
      }),
    ).toMatchObject({ config: controls.foreignAgent.config });
  }, 60_000);

  it('converges concurrent dispatch and recovers PENDING transport using the frozen request after restart', async () => {
    const agent = await fixture.createAgent();
    const slot = await fixture.makeDue(agent.id);
    let markEntered!: () => void;
    let releaseEnqueue!: () => void;
    const entered = new Promise<void>((resolve) => {
      markEntered = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseEnqueue = resolve;
    });
    const enqueue = fixture.runner.enqueueWorkflow.bind(fixture.runner);
    const heldEnqueue = vi
      .spyOn(fixture.runner, 'enqueueWorkflow')
      .mockImplementationOnce(async (...args) => {
        markEntered();
        await released;
        return enqueue(...args);
      });
    const firstDispatch = fixture.dispatch(agent.id);
    const results: Record<string, unknown>[] = [];
    try {
      await Promise.race([
        entered,
        firstDispatch.then(() => {
          throw new Error(
            'Dispatch settled before acquiring the enqueue barrier',
          );
        }),
      ]);
      const competing = await fixture.dispatch(agent.id);
      results.push(competing);
      expect(competing).toEqual({ status: 'skipped' });
    } finally {
      releaseEnqueue();
      try {
        results.push(await firstDispatch);
      } finally {
        heldEnqueue.mockRestore();
      }
    }
    const execution = await fixture.prisma.workflowExecution.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        isDeleted: false,
        idempotencyKey: { startsWith: 'proactive:' },
      },
    });
    expect(
      results.filter((result) => result?.executionId === execution.id),
    ).toHaveLength(1);
    expect(
      await fixture.prisma.workflowExecution.count({
        where: {
          organizationId: fixture.organizationId,
          isDeleted: false,
          idempotencyKey: execution.idempotencyKey,
        },
      }),
    ).toBe(1);
    const frozen = runtimeRecord(execution.result);
    const advanced = await fixture.prisma.agentStrategy.findUniqueOrThrow({
      where: { id: agent.id },
    });
    const nextRunAt = runtimeRecord(advanced.config).nextRunAt;
    expect(new Date(String(nextRunAt)).getTime()).toBeGreaterThan(Date.now());
    const queued = await fixture
      .getQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
      .getJob(`system-workflow-${execution.id}`);
    if (!queued) throw new Error('Missing actual pending transport job');
    await queued.remove();
    await fixture.prisma.agentStrategy.update({
      where: {
        id: agent.id,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
      data: {
        config: toPrismaJson({
          ...runtimeRecord(advanced.config),
          topics: ['Changed after acceptance'],
        }),
      },
    });
    fixture.restartDispatcher();
    let markRecoveryEntered!: () => void;
    let releaseRecovery!: () => void;
    const recoveryEntered = new Promise<void>((resolve) => {
      markRecoveryEntered = resolve;
    });
    const recoveryReleased = new Promise<void>((resolve) => {
      releaseRecovery = resolve;
    });
    const process = fixture.process.bind(fixture);
    const heldRecovery = vi
      .spyOn(fixture, 'process')
      .mockImplementation(async (job) => {
        if (job.data.systemRun?.priorExecution?.executionId === execution.id) {
          markRecoveryEntered();
          await recoveryReleased;
        }
        return process(job);
      });
    try {
      fixture.startWorkers();
      await fixture.schedules.sweep('proactive-agent-strategies', Date.now());
      const recoverySweep =
        await fixture.prisma.workflowExecution.findFirstOrThrow({
          where: {
            organizationId: fixture.organizationId,
            isDeleted: false,
            idempotencyKey: { startsWith: 'platform:' },
          },
        });
      await fixture.waitForExecution(recoverySweep.id);
      await recoveryEntered;
      const recoveredJob = await fixture
        .getQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
        .getJob(`system-workflow-${execution.id}`);
      if (!recoveredJob?.data.systemRun)
        throw new Error('Restart sweep did not restore lost pending transport');
      expect(recoveredJob.data.systemRun.input).toMatchObject({
        idempotencyKey: execution.idempotencyKey,
        userId: execution.userId,
      });
      expect(recoveredJob.data.systemRun.input.inputValues).toEqual(
        frozen.inputValues,
      );
      expect(recoveredJob.data.systemRun.input.metadata).toEqual(
        frozen.metadata,
      );
      const pendingExecution =
        await fixture.prisma.workflowExecution.findUniqueOrThrow({
          where: { id: execution.id },
        });
      expect(pendingExecution.status).toBe('PENDING');
      expect(runtimeRecord(pendingExecution.result).inputValues).toEqual(
        frozen.inputValues,
      );
      expect(runtimeRecord(pendingExecution.result).metadata).toEqual(
        frozen.metadata,
      );
    } finally {
      releaseRecovery();
      heldRecovery.mockRestore();
    }
    await fixture.waitForExecution(execution.id);
    const recoveredExecution =
      await fixture.prisma.workflowExecution.findUniqueOrThrow({
        where: { id: execution.id },
      });
    expect(recoveredExecution).toMatchObject({
      idempotencyKey: execution.idempotencyKey,
      userId: execution.userId,
    });
    expect(runtimeRecord(recoveredExecution.result).inputValues).toEqual(
      frozen.inputValues,
    );
    const { proactiveCreditsUsed, agentReport, ...preservedMetadata } =
      runtimeRecord(runtimeRecord(recoveredExecution.result).metadata);
    expect(preservedMetadata).toEqual(frozen.metadata);
    expect(proactiveCreditsUsed).toBe(1);
    expect(agentReport).toEqual({
      summary:
        '1 posts created; 0 published; 1 waiting for review. 1 credits used.',
      pendingReviewCount: 1,
      publishedCount: 0,
      generatedCount: 1,
      creditsUsed: 1,
      strategyId: agent.id,
      label: 'Craft agent',
      sourcePath: `/${encodeURIComponent(fixture.organizationId)}/${encodeURIComponent(fixture.brandId)}/automation/agents/${encodeURIComponent(agent.id)}`,
    });
    expect(
      runtimeRecord(
        (
          await fixture.prisma.agentStrategy.findUniqueOrThrow({
            where: { id: agent.id },
          })
        ).config,
      ).nextRunAt,
    ).toBe(nextRunAt);
    expect(fixture.generated.mock.calls[0][0]).toMatchObject({
      topic: 'craft',
    });
    expect(
      await fixture.prisma.workflowExecution.count({
        where: {
          organizationId: fixture.organizationId,
          isDeleted: false,
          idempotencyKey: { startsWith: 'proactive:' },
        },
      }),
    ).toBe(1);
    expect(
      await fixture.prisma.agentStrategyReport.count({
        where: {
          strategyId: agent.id,
          organizationId: fixture.organizationId,
          isDeleted: false,
        },
      }),
    ).toBe(1);
    expect(fixture.published).not.toHaveBeenCalled();
    expect(fixture.generated).toHaveBeenCalledTimes(1);
    expect(
      await fixture.prisma.creditTransaction.count({
        where: { organizationId: fixture.organizationId, isDeleted: false },
      }),
    ).toBe(1);
    await fixture.stopWorkers();
    const completed = await fixture
      .getQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
      .getJob(`system-workflow-${execution.id}`);
    await completed?.remove();
    await fixture.makeDue(agent.id, slot);
    expect(
      await fixture.dispatch(agent.id, fixture.restartDispatcher()),
    ).toMatchObject({ executionId: execution.id });
    expect(
      await fixture
        .getQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
        .getJob(`system-workflow-${execution.id}`),
    ).toBeUndefined();
    expect(fixture.generated).toHaveBeenCalledTimes(1);
  }, 60_000);

  it('accepts a lost enqueue response without counting a failure and never replays a failed slot', async () => {
    const agent = await fixture.createAgent();
    const slot = await fixture.makeDue(agent.id);
    const enqueue = fixture.runner.enqueueWorkflow.bind(fixture.runner);
    const lostResponse = vi
      .spyOn(fixture.runner, 'enqueueWorkflow')
      .mockImplementationOnce(async (...args) => {
        await enqueue(...args);
        throw new Error('Response lost after durable enqueue');
      });
    const result = await fixture.dispatch(agent.id);
    expect(result.executionId).toBeTruthy();
    expect(
      runtimeRecord(
        (
          await fixture.prisma.agentStrategy.findUniqueOrThrow({
            where: { id: agent.id },
          })
        ).config,
      ).consecutiveFailures,
    ).toBe(0);
    lostResponse.mockRestore();
    const executionId = String(result.executionId);
    await fixture.executions.completeExecution(
      executionId,
      fixture.organizationId,
      'Deterministic worker failure before inference',
    );
    const job = await fixture
      .getQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
      .getJob(`system-workflow-${executionId}`);
    await job?.remove();
    await fixture.makeDue(agent.id, slot);
    expect(
      await fixture.dispatch(agent.id, fixture.restartDispatcher()),
    ).toMatchObject({ executionId });
    expect(
      await fixture
        .getQueue(PLATFORM_SYSTEM_WORKFLOW_QUEUE)
        .getJob(`system-workflow-${executionId}`),
    ).toBeUndefined();
    expect(fixture.generated).not.toHaveBeenCalled();
    expect(fixture.published).not.toHaveBeenCalled();
  });

  it('refuses a zero budget and preserves archived strategy threads', async () => {
    const zero = await fixture.createAgent(0);
    expect(await fixture.dispatch(zero.id)).toMatchObject({
      status: 'skipped',
    });
    const agent = await fixture.createAgent();
    const first = await fixture.dispatch(agent.id);
    await fixture.executions.completeExecution(
      String(first.executionId),
      fixture.organizationId,
      'Fixture stops before inference',
    );
    await fixture.prisma.agentThread.updateMany({
      where: {
        agentStrategyId: agent.id,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
      data: { status: 'archived' },
    });
    await fixture.makeDue(agent.id);
    expect(await fixture.dispatch(agent.id)).toMatchObject({
      status: 'skipped',
    });
    expect(
      await fixture.prisma.agentThread.count({
        where: {
          agentStrategyId: agent.id,
          organizationId: fixture.organizationId,
          isDeleted: false,
        },
      }),
    ).toBe(1);
    expect(fixture.generated).not.toHaveBeenCalled();
    expect(fixture.published).not.toHaveBeenCalled();
  });

  it('serializes approval against expiry and never publishes an expired draft', async () => {
    const agent = await fixture.createAgent();
    const run = await fixture.dispatch(agent.id);
    fixture.startWorkers();
    await fixture.waitForExecution(String(run.executionId));
    const post = await fixture.prisma.post.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        agentStrategyId: agent.id,
        isDeleted: false,
      },
    });
    if (!post.reviewTurboRunId || !post.reviewItemId)
      throw new Error('Review attribution missing');
    const outcomes = await Promise.allSettled([
      fixture.review.expireAutonomousReviewTurboRun(
        post.reviewTurboRunId,
        fixture.organizationId,
        new Date(Date.now() + 169 * 3_600_000),
      ),
      fixture.review.approveItems(
        post.reviewTurboRunId,
        [post.reviewItemId],
        fixture.organizationId,
        fixture.userId,
      ),
    ]);
    const current = await fixture.prisma.post.findUniqueOrThrow({
      where: { id: post.id },
    });
    expect([
      TargetExecutionState.CANCELLED,
      TargetExecutionState.SCHEDULED,
    ]).toContain(current.targetExecutionState);
    if (current.isDeleted) {
      expect(current.targetExecutionState).toBe(TargetExecutionState.CANCELLED);
      expect(current.publishApprovalId).toBeNull();
      expect(outcomes[0]).toMatchObject({
        status: 'fulfilled',
        value: [post.id],
      });
      expect(outcomes[1].status).toBe('fulfilled');
      await assertExpiredRuntimeReview(
        fixture,
        post.id,
        post.reviewTurboRunId,
        post.reviewItemId,
      );
      await expect(
        fixture.publish({
          organizationId: fixture.organizationId,
          postId: post.id,
          userId: fixture.userId,
          source: 'publish_now',
        }),
      ).rejects.toThrow();
    } else {
      expect(current.publishApprovalId).toBeTruthy();
      expect(outcomes[1].status).toBe('fulfilled');
      expect(outcomes[0]).toMatchObject({ status: 'fulfilled', value: [] });
    }
    expect(fixture.published).not.toHaveBeenCalled();
    // Always execute the expiry-first path even when approval won the race.
    const expiryFirst = await fixture.createAgent();
    const expiryRun = await fixture.dispatch(expiryFirst.id);
    await fixture.waitForExecution(String(expiryRun.executionId));
    const expired = await fixture.prisma.post.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        agentStrategyId: expiryFirst.id,
        isDeleted: false,
      },
    });
    if (!expired.reviewTurboRunId || !expired.reviewItemId)
      throw new Error('Expiry-first review attribution missing');
    expect(
      await fixture.review.expireAutonomousReviewTurboRun(
        expired.reviewTurboRunId,
        fixture.organizationId,
        new Date(Date.now() + 169 * 3_600_000),
      ),
    ).toEqual([expired.id]);
    await assertExpiredRuntimeReview(
      fixture,
      expired.id,
      expired.reviewTurboRunId,
      expired.reviewItemId,
    );
  }, 60_000);

  // #7338: auto-publish is earned per platform. Once LinkedIn graduated, the
  // agent's next background text draft is scheduled by the publish gate with
  // no review card left for a human.
  async function runOptedInAgent(config: {
    autonomyMode?: string;
    isGraduated: boolean;
    organizationAutonomyDefault?: string;
  }) {
    const agent = await fixture.createAgent();
    const { autonomyMode: _stored, ...storedConfig } = runtimeRecord(
      agent.config,
    );
    await fixture.prisma.agentStrategy.update({
      where: {
        id: agent.id,
        organizationId: fixture.organizationId,
        isDeleted: false,
      },
      data: {
        config: toPrismaJson({
          ...storedConfig,
          ...(config.autonomyMode ? { autonomyMode: config.autonomyMode } : {}),
        }),
        policies: toPrismaJson({
          ...runtimeRecord(agent.policies),
          publishPolicy: {
            autoPublishEnabled: true,
            autoPublishAfterApprovals: 5,
            ...(config.isGraduated
              ? {
                  platformStates: {
                    linkedin: { approvalStreak: 5, autoPublishEnabled: true },
                  },
                }
              : {}),
          },
        }),
      },
    });
    await fixture.prisma.brand.update({
      where: { id: fixture.brandId, organizationId: fixture.organizationId },
      data: {
        agentConfig: toPrismaJson({
          voice: { tone: 'precise' },
          autoPublish: { enabled: true },
        }),
      },
    });
    if (config.organizationAutonomyDefault)
      await fixture.prisma.organizationSetting.upsert({
        where: { organizationId: fixture.organizationId },
        create: {
          organizationId: fixture.organizationId,
          agentPolicy: toPrismaJson({
            autonomyDefault: config.organizationAutonomyDefault,
          }),
        },
        update: {
          agentPolicy: toPrismaJson({
            autonomyDefault: config.organizationAutonomyDefault,
          }),
        },
      });
    const run = await fixture.dispatch(agent.id);
    fixture.startWorkers();
    await fixture.waitForExecution(String(run.executionId));
    return fixture.prisma.post.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        agentStrategyId: agent.id,
        isDeleted: false,
      },
      include: { publishApproval: true },
    });
  }

  async function expectScheduledWithoutReviewCard(
    post: Awaited<ReturnType<typeof runOptedInAgent>>,
  ) {
    expect(post).toMatchObject({
      platform: 'linkedin',
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    expect(post.publishApproval).toMatchObject({ status: 'approved' });
    if (!post.reviewTurboRunId || !post.reviewItemId)
      throw new Error('Scheduled draft lost its run attribution');
    expect(
      await fixture.prisma.turboRunItem.findFirstOrThrow({
        where: {
          id: post.reviewItemId,
          turboRunId: post.reviewTurboRunId,
          organizationId: fixture.organizationId,
          isDeleted: false,
        },
      }),
    ).toMatchObject({ reviewDecision: 'APPROVED' });
    expect(
      await fixture.prisma.mcpApproval.count({
        where: { organizationId: fixture.organizationId, isDeleted: false },
      }),
    ).toBe(0);
    expect(
      await fixture.prisma.agentPublishAudit.count({
        where: {
          organizationId: fixture.organizationId,
          decision: AgentPublishDecision.DENIED,
          isDeleted: false,
        },
      }),
    ).toBe(0);
  }

  it('schedules an AUTO_PUBLISH agent text draft on a graduated platform without a review card', async () => {
    await expectScheduledWithoutReviewCard(
      await runOptedInAgent({
        autonomyMode: 'AUTO_PUBLISH',
        isGraduated: true,
      }),
    );
  }, 60_000);

  // No platform has graduated here, so only the organization default can make
  // this agent publish on its own.
  it('uses the organization autonomy default for an agent with no mode of its own', async () => {
    await expectScheduledWithoutReviewCard(
      await runOptedInAgent({
        isGraduated: false,
        organizationAutonomyDefault: 'AUTO_PUBLISH',
      }),
    );
  }, 60_000);
});
