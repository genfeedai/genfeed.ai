import { AnalyticsSocialCollectionService } from '@api/analytics/services/analytics-social-collection.service';
import { AnalyticsTwitterCollectionService } from '@api/analytics/services/analytics-twitter-collection.service';
import { ContentGeneratorService } from '@api/collections/content-intelligence/services/content-generator.service';
import { createContentTextLedger } from '@api/collections/content-intelligence/services/content-text-charge.fixture';
import { ContentTextChargeService } from '@api/collections/content-intelligence/services/content-text-charge.service';
import { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { PostsService } from '@api/collections/posts/services/posts.service';
import { TrendsService } from '@api/collections/trends/services/trends.service';
import { DailyPublishingService } from '@api/collections/workflows/services/daily-publishing.service';
import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import {
  executeAwaitedForEach,
  parseForEachOptions,
} from '@api/collections/workflows/system-workflow-for-each.util';
import {
  type SystemWorkflowActionExecutor,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import {
  DAILY_PUBLISHING_TEMPLATE,
  dailyPublishingAccountDefinition,
} from '@api/collections/workflows/templates/daily-publishing-workflow.template';
import { ContentQualityScorerService } from '@api/services/content-quality/content-quality-scorer.service';
import {
  buildActionExecutionInput,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { ModuleRef } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The scheduled-parent actor chain is covered by its own specs; this graph run only needs to
// say whether the account is bound (resolves an authorization) or denied (rejects).
const scheduledActor = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('@api/analytics/analytics-collection-actor', async (original) => ({
  ...(await original<
    typeof import('@api/analytics/analytics-collection-actor')
  >()),
  resolveDailyPublishingAuthorization: scheduledActor.resolve,
}));

type Row = Record<string, unknown> & { id: string };
type Query = { where: Record<string, unknown> };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected && typeof expected === 'object' && !Array.isArray(expected)) {
      const filter = expected as Record<string, unknown>;
      if ('in' in filter) return (filter.in as unknown[]).includes(row[key]);
      if ('gte' in filter)
        return (
          new Date(String(row[key])).getTime() >=
          new Date(String(filter.gte)).getTime()
        );
      if ('not' in filter) return row[key] !== filter.not;
    }
    return row[key] === expected;
  });
}

function harness({ balance = 100 }: { balance?: number } = {}) {
  const credits = createContentTextLedger({ balance });
  const rows: Row[] = [];
  const accounts: Row[] = [
    {
      id: 'account-x',
      platform: 'TWITTER',
      externalHandle: 'founder',
      organizationId: 'org',
      brandId: 'brand',
      isDeleted: false,
      isConnected: true,
    },
    {
      id: 'account-linkedin',
      platform: 'LINKEDIN',
      externalHandle: 'company',
      organizationId: 'org',
      brandId: 'brand',
      isDeleted: false,
      isConnected: true,
    },
  ];
  const findPost = ({ where }: Query) =>
    rows.find((row) => matches(row, where)) ?? null;
  const prisma = {
    $transaction: vi.fn(),
    brand: {
      findFirst: vi.fn(async ({ where }: Query) =>
        where.id === 'brand' && where.organizationId === 'org'
          ? { id: 'brand' }
          : null,
      ),
    },
    credential: {
      findFirst: vi.fn(
        async ({ where }: Query) =>
          accounts.find((row) => matches(row, where)) ?? null,
      ),
      findMany: vi.fn(async ({ where }: Query) =>
        accounts.filter((row) => matches(row, where)),
      ),
    },
    post: {
      findFirst: vi.fn(async (query: Query) => findPost(query)),
      findFirstOrThrow: vi.fn(async (query: Query) => {
        const post = findPost(query);
        if (!post) throw new Error('Post not found');
        return post;
      }),
      findMany: vi.fn(async ({ where }: Query) =>
        rows.filter((row) => matches(row, where)),
      ),
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => {
        const existing = rows.find(
          (row) =>
            row.organizationId === create.organizationId &&
            row.targetIdempotencyKey === create.targetIdempotencyKey,
        );
        if (existing) return existing;
        const row = {
          ...create,
          id: `post-${rows.length + 1}`,
          createdAt: new Date(),
          isDeleted: false,
        };
        rows.push(row);
        return row;
      }),
      updateMany: vi.fn(
        async ({ where, data }: Query & { data: Record<string, unknown> }) => {
          const selected = rows.filter((row) => matches(row, where));
          selected.forEach((row) => {
            Object.assign(row, data);
          });
          return { count: selected.length };
        },
      ),
    },
    postAnalytics: { findMany: vi.fn(async () => []) },
    workflowExecution: { findFirst: vi.fn(async () => null) },
  };
  prisma.$transaction.mockImplementation(
    async (
      execute: (transaction: {
        post: typeof prisma.post;
        $queryRaw: ReturnType<typeof vi.fn>;
      }) => Promise<unknown>,
    ) =>
      execute({ post: prisma.post, $queryRaw: vi.fn().mockResolvedValue([]) }),
  );
  const bodies = [
    'Start with the customer question your team keeps answering. That is the useful idea to publish today.',
    'We turned support notes into a weekly editorial meeting. Our rule: each draft must explain one decision readers can make.',
    'Your last product mistake can teach more than a launch announcement. Explain what you changed and why.',
    'A practical research habit: record the evidence behind a recommendation before writing its headline. Readers deserve the reasoning.',
  ];
  let generatedCount = 0;
  const ledger = {
    collected: [] as { collector: string; postIds: string[]; actor: unknown }[],
    outlierRefreshes: 0,
    scheduledBatches: [] as string[],
  };
  const generator = {
    generateContentWorkflow: vi.fn(async () => [
      { content: bodies[generatedCount++] },
    ]),
  };
  const trends = { refreshTrends: vi.fn(async () => []) };
  const scorer = {
    scoreContent: vi.fn(async () => ({
      score: 9,
      feedback: ['Useful and supported'],
      suggestions: [],
    })),
  };
  const posts = {
    batchSchedule: vi.fn(
      async (
        items: Array<{ postId: string }>,
        organizationId: string,
        target: { credentialId: string; platform: string },
      ) => {
        const selected = rows.filter(
          (row) =>
            items.some((item) => item.postId === row.id) &&
            row.organizationId === organizationId &&
            row.credentialId === target.credentialId,
        );
        selected.forEach((row) => {
          row.targetExecutionState = 'scheduled';
        });
        ledger.scheduledBatches.push(target.credentialId);
        return { missingPostIds: [], posts: selected };
      },
    ),
  };
  const outliers = {
    refresh: vi.fn(async () => {
      ledger.outlierRefreshes += 1;
      return [];
    }),
  };
  const collect =
    (collector: string) =>
    async (input: { posts: { id: string }[] }, actor: unknown) => {
      ledger.collected.push({
        actor,
        collector,
        postIds: input.posts.map((post) => post.id),
      });
    };
  const twitterAnalytics = { collect: vi.fn(collect('twitter')) };
  const socialAnalytics = { collect: vi.fn(collect('social')) };
  const actions = new Map<string, SystemWorkflowActionExecutor>();
  const runner = {
    registerWorkflow: vi.fn(),
    registerAction: (id: string, action: SystemWorkflowActionExecutor) =>
      actions.set(id, action),
  };
  const providers = new Map<unknown, unknown>([
    [SystemWorkflowRunnerService, runner],
    [OutliersService, outliers],
    [ContentGeneratorService, generator],
    [ContentTextChargeService, credits.contentTextCharge],
    [TrendsService, trends],
    [ContentQualityScorerService, scorer],
    [PostsService, posts],
    [AnalyticsTwitterCollectionService, twitterAnalytics],
    [AnalyticsSocialCollectionService, socialAnalytics],
  ]);
  new DailyPublishingService(asPrismaService(prisma), {
    get: (token: unknown) => providers.get(token),
  } as ModuleRef).onModuleInit();
  const converter = new WorkflowEngineConverterService();
  const accountDefinition = dailyPublishingAccountDefinition();

  const runGraph = async (
    kind: 'parent' | 'child',
    values: Record<string, unknown>,
    executionId: string,
  ) => {
    const definition =
      kind === 'parent'
        ? DAILY_PUBLISHING_TEMPLATE
        : accountDefinition.definition;
    const document = {
      ...definition,
      inputVariables: definition.inputVariables?.map((variable) => ({
        ...variable,
        required: variable.required ?? false,
      })),
      id:
        kind === 'parent'
          ? DAILY_PUBLISHING_TEMPLATE.id
          : accountDefinition.canonicalId,
      versionId: 'version',
      brandId: 'brand',
      organizationId: 'org',
      userId: 'user',
    };
    const executable = converter.applyRuntimeInputValues(
      document,
      converter.convertToExecutableWorkflow(document),
      values,
    );
    const engine = new WorkflowEngine({ maxConcurrency: 1 });
    for (const [id, action] of actions) {
      engine.registerExecutor(id, async (node, inputs, context) =>
        action({
          input: buildActionExecutionInput(node.config, inputs),
          context,
          provenance: {
            executionId,
            nodeId: node.id,
            workflowId: document.id,
            workflowLabel: 'Daily',
          },
        }),
      );
    }
    engine.registerExecutor(
      'workflow.for-each',
      async (node, inputs, context) => {
        const options = parseForEachOptions(
          buildActionExecutionInput(node.config, inputs),
        );
        return executeAwaitedForEach({
          ...options,
          childContexts: options.items.map(() => ({
            organizationId: context.organizationId,
            userId: context.userId,
          })),
          executeItem: async (index) => {
            const childId = `${executionId}:account:${index}`;
            const child = await runGraph(
              'child',
              { [options.itemInputKey]: options.items[index] },
              childId,
            );
            if (child.status !== 'completed')
              throw new Error(
                child.error ?? JSON.stringify([...child.nodeResults.values()]),
              );
            return {
              provenance: {
                executionId: childId,
                workflowId: options.childWorkflowId,
                workflowLabel: 'Daily account',
              },
              result: child.nodeResults.get('schedule')?.output,
            };
          },
        });
      },
    );
    return engine.execute(executable, { executionId, maxRetries: 0 });
  };
  return {
    credits,
    ledger,
    generatedCount: () => generatedCount,
    rows,
    prisma,
    posts,
    generator,
    trends,
    scorer,
    twitterAnalytics,
    outliers,
    socialAnalytics,
    run: (executionId: string, inputs: Record<string, unknown> = {}) =>
      runGraph(
        'parent',
        {
          brandId: 'brand',
          topics: ['Content research', 'Product lessons'],
          timezone: 'Europe/Malta',
          autoPublish: true,
          ...inputs,
        },
        executionId,
      ),
  };
}

function expectCompleted(
  result: Awaited<ReturnType<ReturnType<typeof harness>['run']>>,
) {
  expect(result.status, JSON.stringify([...result.nodeResults.values()])).toBe(
    'completed',
  );
}

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  // This in-memory run persists no execution rows, so an account is genuinely unbound.
  scheduledActor.resolve.mockReset();
  scheduledActor.resolve.mockResolvedValue(undefined);
});
describe('daily publishing executable graph', () => {
  it('runs two account slots once per day across retries and tomorrow’s recurrence', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-06T08:00:00Z'));
    const fixture = harness();
    expectCompleted(await fixture.run('first'));
    expect(fixture.ledger.scheduledBatches).toHaveLength(2);
    expect(fixture.rows).toHaveLength(2);
    expect(
      fixture.rows.every((row) => row.targetExecutionState === 'scheduled'),
    ).toBe(true);
    expect(new Set(fixture.rows.map((row) => row.description)).size).toBe(2);
    expect(fixture.generatedCount()).toBe(2);
    expectCompleted(await fixture.run('same-day-rerun'));
    expect(fixture.ledger.scheduledBatches).toHaveLength(2);
    expect(fixture.generatedCount()).toBe(2);
    vi.setSystemTime(new Date('2026-09-07T08:00:00Z'));
    expectCompleted(await fixture.run('tomorrow'));
    expect(fixture.rows).toHaveLength(4);
    expect(fixture.ledger.scheduledBatches).toHaveLength(4);
    expect(
      new Set(fixture.rows.map((row) => row.targetIdempotencyKey)).size,
    ).toBe(4);
    expect(
      fixture.rows.every((row) => row.sourceActionId && row.promptUsed),
    ).toBe(true);
  });

  it('refreshes multiple published posts individually before generating each account', async () => {
    const fixture = harness();
    for (const credentialId of ['account-x', 'account-linkedin']) {
      for (let index = 0; index < 2; index++) {
        fixture.rows.push({
          id: `${credentialId}-published-${index}`,
          organizationId: 'org',
          brandId: 'brand',
          credentialId,
          platform: credentialId === 'account-x' ? 'twitter' : 'linkedin',
          isDeleted: false,
          isAnalyticsEnabled: true,
          targetExecutionState: 'published',
          externalId: `external-${index}`,
          publishedAt: new Date(),
          createdAt: new Date(),
          description: `Historical account evidence ${credentialId} ${index}`,
        });
      }
    }
    expectCompleted(await fixture.run('with-history'));
    // No persisted schedule binding in this in-memory run: ordinary actor-less collection,
    // one post per collection request.
    expect(fixture.ledger.collected).toHaveLength(4);
    expect(fixture.ledger.collected).toEqual(
      expect.arrayContaining([
        {
          actor: undefined,
          collector: 'twitter',
          postIds: ['account-x-published-0'],
        },
        {
          actor: undefined,
          collector: 'twitter',
          postIds: ['account-x-published-1'],
        },
        {
          actor: undefined,
          collector: 'social',
          postIds: ['account-linkedin-published-0'],
        },
        {
          actor: undefined,
          collector: 'social',
          postIds: ['account-linkedin-published-1'],
        },
      ]),
    );
    expect(fixture.ledger.outlierRefreshes).toBe(2);
    expect(fixture.ledger.scheduledBatches).toHaveLength(2);
  });

  it('holds every account instead of generating actor-less when the bound principal is denied', async () => {
    const fixture = harness();
    for (const credentialId of ['account-x', 'account-linkedin']) {
      fixture.rows.push({
        id: `${credentialId}-published`,
        organizationId: 'org',
        brandId: 'brand',
        credentialId,
        platform: credentialId === 'account-x' ? 'twitter' : 'linkedin',
        isDeleted: false,
        isAnalyticsEnabled: true,
        targetExecutionState: 'published',
        externalId: 'external-1',
        publishedAt: new Date(),
        createdAt: new Date(),
        description: `Historical account evidence ${credentialId}`,
      });
    }
    scheduledActor.resolve.mockRejectedValue(new Error('Brand access denied'));

    const result = await fixture.run('revoked');

    expectCompleted(result);
    expect(fixture.ledger).toEqual({
      collected: [],
      outlierRefreshes: 0,
      scheduledBatches: [],
    });
    expect(fixture.generatedCount()).toBe(0);
    // Only the two pre-existing published rows: no slot post was claimed.
    expect(fixture.rows).toHaveLength(2);
    const outcomes = [...result.nodeResults.values()].flatMap((node) =>
      JSON.stringify(node.output).includes('actor-held') ? ['actor-held'] : [],
    );
    expect(outcomes).not.toHaveLength(0);
  });

  it('holds low quality output for review without scheduling it', async () => {
    const fixture = harness();
    fixture.scorer.scoreContent.mockResolvedValue({
      score: 5,
      feedback: ['Unsupported claim'],
      suggestions: [],
    });
    expectCompleted(await fixture.run('held'));
    expect(
      fixture.rows.every(
        (row) =>
          typeof row.description === 'string' && row.description.length > 0,
      ),
    ).toBe(true);
    expect(fixture.ledger.scheduledBatches).toEqual([]);
    expect(fixture.rows).toHaveLength(2);
    expect(
      fixture.rows.every((row) => row.targetExecutionState === 'draft'),
    ).toBe(true);
  });

  it('preserves other account slots when one generation fails', async () => {
    const fixture = harness();
    fixture.generator.generateContentWorkflow.mockRejectedValueOnce(
      new Error('Generation unavailable'),
    );
    expectCompleted(await fixture.run('partial'));
    expect(fixture.ledger.scheduledBatches).toHaveLength(1);
    expect(
      fixture.rows.filter((row) => row.targetExecutionState === 'scheduled'),
    ).toHaveLength(1);
    expect(fixture.rows.some((row) => row.targetError)).toBe(true);
  });

  it('charges two credits for each post it writes, once a day', async () => {
    const fixture = harness();
    expectCompleted(await fixture.run('first'));
    expectCompleted(await fixture.run('same-day-rerun'));

    expect(fixture.generatedCount()).toBe(2);
    expect(fixture.credits.charges).toEqual([2, 2]);
    expect(fixture.credits.heldCredits()).toBe(0);
  });

  it('does not charge for a post that repeats an earlier one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-06T08:00:00Z'));
    const fixture = harness();
    fixture.generator.generateContentWorkflow.mockResolvedValue([
      { content: 'The same words every day, for every account we publish to.' },
    ]);
    expectCompleted(await fixture.run('first'));
    expect(fixture.credits.charges).toEqual([2, 2]);

    vi.setSystemTime(new Date('2026-09-07T08:00:00Z'));
    expectCompleted(await fixture.run('tomorrow'));

    expect(fixture.rows).toHaveLength(4);
    expect(fixture.credits.charges).toEqual([2, 2]);
    expect(fixture.credits.heldCredits()).toBe(0);
  });

  it('writes nothing without usage left and records why on the post', async () => {
    const fixture = harness({ balance: 0 });
    expectCompleted(await fixture.run('no-usage'));

    expect(fixture.generatedCount()).toBe(0);
    expect(fixture.ledger.scheduledBatches).toEqual([]);
    expect(fixture.rows.map((row) => row.targetError)).toEqual([
      {
        message: 'Insufficient credits: 2 required, 0 available',
        node: 'generate',
      },
      {
        message: 'Insufficient credits: 2 required, 0 available',
        node: 'generate',
      },
    ]);
  });
});
