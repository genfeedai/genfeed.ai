import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { TargetExecutionState } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PlatformWorkflowSchedulesService } from '@workers/scheduling/platform-workflow-schedules.service';
import { describe, expect, it } from 'vitest';

const NOW = Date.UTC(2026, 10, 24, 10);
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const LATER = '2099-01-01T00:00:00.000Z';

const RELATIONS = {
  member: {
    role: { from: 'roleId', table: 'role', to: 'id' },
    user: { from: 'userId', table: 'user', to: 'id' },
  },
  organization: {
    members: {
      from: 'id',
      isMany: true,
      table: 'member',
      to: 'organizationId',
    },
    user: { from: 'userId', table: 'user', to: 'id' },
  },
  user: {
    sessions: { from: 'id', isMany: true, table: 'session', to: 'userId' },
  },
} as const;

type Template = Parameters<PlatformWorkflowSchedulesService['sweep']>[0];

/** The sweep on stored organizations; `jobs` are the workflow runs it queued. */
function createWorld() {
  const tables = createInMemoryTables({ relations: RELATIONS });
  const jobs: Array<{ input: Row; options: Row }> = [];
  const reads: Array<{ statement: string; take: unknown }> = [];
  const reconciled: string[] = [];
  const withoutDiscovery = new Set<string>();
  const world = {
    onQuery: (_statement: string): void => {},
    onQueue: (_input: Row): void => {},
  };
  const logger = createMockLogger();
  const record = (name: string) => async () => {
    reconciled.push(name);
  };
  const service = new PlatformWorkflowSchedulesService(
    asPrismaService(
      createInMemoryPrisma(tables, {
        onQuery: (statement, { take }) => {
          reads.push({ statement, take });
          world.onQuery(statement);
        },
      }) as object,
    ),
    {
      enqueueWorkflow: async (input: Row, options: Row) => {
        world.onQueue(input);
        jobs.push({ input, options });
      },
    } as never,
    logger,
    { reconcile: record('continuations') } as never,
    { reconcile: record('pending executions') } as never,
    {
      recoverStalledRollups: async () => {
        reconciled.push('task rollups');
        return 2;
      },
    } as never,
    {
      canStartWork: async (id: string, module: string) =>
        module === 'discovery' && !withoutDiscovery.has(id),
    } as never,
    { wakeWaitingEvents: record('waiting agents') } as never,
    { recoverOverdueDelays: record('delays') } as never,
  );
  tables.insert('role', { id: 'role-admin', key: 'admin' });
  tables.insert('role', { id: 'role-owner', key: 'owner' });
  const addMember = (organizationId: string, userId: string, columns: Row) => {
    tables.insert('user', { id: userId });
    return tables.insert('member', {
      isActive: true,
      organizationId,
      roleId: 'role-owner',
      userId,
      ...columns,
    });
  };
  return Object.assign(world, {
    addMember,
    /** An organization every sweep has work for; returns its rows. */
    addOrganization: (id: string) => ({
      organization: tables.insert('organization', {
        id,
        userId: `${id}-owner`,
      }),
      owner: addMember(id, `${id}-owner`, {}),
      post: tables.insert('post', {
        analyticsNextCollectAt: new Date(NOW),
        externalId: 'external-1',
        organizationId: id,
        targetExecutionState: TargetExecutionState.PUBLISHED,
      }),
      session: tables.insert('session', {
        updatedAt: new Date(NOW),
        userId: `${id}-owner`,
      }),
      strategy: tables.insert('agentStrategy', {
        config: {},
        isActive: true,
        organizationId: id,
      }),
    }),
    /** The organizations a sweep queued a run for. */
    dispatched: async (template: Template, timestamp = NOW) => {
      const from = jobs.length;
      await service.sweep(template, timestamp);
      return jobs.slice(from).map(({ input }) => input.organizationId);
    },
    jobs,
    logger,
    reads,
    reconciled,
    service,
    tables,
    withoutDiscovery,
  });
}

const EVERY_TEMPLATE = [
  'content-learning.reconcile',
  'content-learning.retention',
  'analytics-collect',
  'analytics-sync',
  'content-loop-autopilot',
  'proactive-agent-strategies',
] as const;
const MEASURING = [
  'analytics-collect',
  'analytics-sync',
  'content-loop-autopilot',
] as const;
const only = (...names: Template[]) =>
  EVERY_TEMPLATE.map((name) => [name, names.includes(name)] as const);

describe('PlatformWorkflowSchedulesService', () => {
  it('queues one run per organization and time slot, with an expiry', async () => {
    const world = createWorld();
    world.addOrganization('org-1');

    await world.dispatched('proactive-agent-strategies', 120_001);
    await world.dispatched('proactive-agent-strategies', 120_002);
    await world.dispatched('analytics-collect');

    const [first, sameSlot, collect] = world.jobs;
    expect(first).toEqual({
      input: expect.objectContaining({
        canonicalId: 'agent.autopilot.proactive',
        idempotencyKey: 'platform:proactive-agent-strategies:org-1:2',
        organizationId: 'org-1',
        trigger: 'scheduled',
        userId: 'org-1-owner',
      }),
      options: {
        dispatchClass: SystemWorkflowDispatchClass.BACKGROUND,
        expireAfterMs: 10 * MINUTE,
      },
    });
    expect(sameSlot).toEqual(first);
    expect(collect).toMatchObject({
      input: {
        canonicalId: 'analytics.organization-refresh',
        idempotencyKey: `platform:analytics-collect:org-1:${NOW / (30 * MINUTE)}`,
      },
      options: { expireAfterMs: 30 * MINUTE },
    });
  });

  describe('an organization nobody signed in to for two days (#5634)', () => {
    it.each(only('content-learning.reconcile'))(
      '%s waits for a session: %s',
      async (template, isGated) => {
        const world = createWorld();
        const { session } = world.addOrganization('org-1');
        session.updatedAt = new Date(NOW - 48 * HOUR - 1);

        expect(await world.dispatched(template)).toEqual(
          isGated ? [] : ['org-1'],
        );
      },
    );

    it('counts the session of any member who is still in', async () => {
      const world = createWorld();
      for (const id of ['org-1', 'org-2']) {
        const { session } = world.addOrganization(id);
        session.updatedAt = new Date(0);
        world.addMember(id, `${id}-editor`, { isDeleted: id === 'org-2' });
        world.tables.insert('session', {
          updatedAt: new Date(NOW - 47 * HOUR),
          userId: `${id}-editor`,
        });
      }

      expect(await world.dispatched('content-learning.reconcile')).toEqual([
        'org-1',
      ]);
    });

    it('needs Discovery access too', async () => {
      const world = createWorld();
      world.addOrganization('org-1');
      world.addOrganization('org-2');
      world.withoutDiscovery.add('org-1');

      expect(await world.dispatched('content-learning.reconcile')).toEqual([
        'org-2',
      ]);
    });
  });

  describe('an organization without a post to measure (#11097)', () => {
    it.each(only(...MEASURING))(
      '%s waits for a published post: %s',
      async (template, isGated) => {
        const world = createWorld();
        world.addOrganization('org-1').post.isDeleted = true;

        expect(await world.dispatched(template)).toEqual(
          isGated ? [] : ['org-1'],
        );
      },
    );

    it.each([
      { externalId: null },
      { targetExecutionState: TargetExecutionState.SCHEDULED },
      { organizationId: 'org-2' },
    ])('measures no post with %o', async (columns) => {
      const world = createWorld();
      Object.assign(world.addOrganization('org-1').post, columns);

      expect(await world.dispatched('analytics-sync')).toEqual([]);
    });

    it('asks the platforms only when a collection is due', async () => {
      const world = createWorld();
      const { post } = world.addOrganization('org-1');
      post.analyticsNextCollectAt = new Date(NOW + 1);

      expect(await world.dispatched('analytics-collect')).toEqual([]);
      expect(await world.dispatched('analytics-sync')).toEqual(['org-1']);
      expect(await world.dispatched('analytics-collect', NOW + 1)).toEqual([
        'org-1',
      ]);
    });
  });

  describe('an organization without a due agent (#5162)', () => {
    it.each(only('proactive-agent-strategies'))(
      '%s waits for a due agent: %s',
      async (template, isGated) => {
        const world = createWorld();
        world.addOrganization('org-1').strategy.isActive = false;

        expect(await world.dispatched(template)).toEqual(
          isGated ? [] : ['org-1'],
        );
      },
    );

    it.each([
      ['was deleted', { isDeleted: true }],
      ['failed five times in a row', { config: { consecutiveFailures: 5 } }],
      [
        'must be switched on by hand',
        { config: { requiresManualReactivation: true } },
      ],
      ['runs later', { config: { nextRunAt: LATER } }],
    ])('does not run an agent that %s', async (_, columns) => {
      const world = createWorld();
      Object.assign(world.addOrganization('org-1').strategy, columns);

      expect(await world.dispatched('proactive-agent-strategies')).toEqual([]);
    });

    it.each([
      ['picks up accepted work of an agent that runs later', {}, {}, true],
      ['ignores work that already started', {}, { status: 'RUNNING' }, false],
      ['ignores work of another source', {}, { source: 'manual' }, false],
      ['ignores work of another agent', {}, { strategyId: 'other' }, false],
      [
        'ignores work of a failing agent',
        { consecutiveFailures: 5 },
        {},
        false,
      ],
      [
        'ignores work of an agent that was switched off',
        { requiresManualReactivation: true },
        {},
        false,
      ],
    ])('%s', async (_, config, run, isDispatched) => {
      const world = createWorld();
      const { strategy } = world.addOrganization('org-1');
      strategy.config = { ...config, nextRunAt: LATER };
      world.tables.insert('workflowExecution', {
        idempotencyKey: 'proactive:1',
        organizationId: 'org-1',
        source: 'proactive',
        status: 'PENDING',
        strategyId: strategy.id,
        ...run,
      });

      expect(await world.dispatched('proactive-agent-strategies')).toEqual(
        isDispatched ? ['org-1'] : [],
      );
    });
  });

  describe('an organization with its own copy of the workflow', () => {
    // Paused and deleted copies stay a way to switch the job off, except for
    // the measurement the platform always runs itself (#14875).
    it.each(
      EVERY_TEMPLATE.flatMap((template) => {
        const isPlatformOwned =
          template === 'analytics-sync' ||
          template === 'content-loop-autopilot';
        return [{}, { isDeleted: true }].map(
          (columns) => [template, columns, isPlatformOwned] as const,
        );
      }),
    )('%s with a copy %o runs: %s', async (template, columns, isRun) => {
      const world = createWorld();
      world.addOrganization('org-1');
      world.addOrganization('org-2');
      world.tables.insert('workflow', {
        organizationId: 'org-1',
        sourceTemplateId: template,
        ...columns,
      });

      expect(await world.dispatched(template)).toEqual(
        isRun ? ['org-1', 'org-2'] : ['org-2'],
      );
    });

    it('recognizes a copy by its workflow id', async () => {
      const world = createWorld();
      world.addOrganization('org-1');
      world.tables.insert('workflow', {
        organizationId: 'org-1',
        systemWorkflowCanonicalId: 'agent.autopilot.proactive',
      });

      expect(await world.dispatched('proactive-agent-strategies')).toEqual([]);
    });
  });

  describe('an organization whose previous run is not finished (#5252)', () => {
    it.each([
      ['PENDING', {}, ['org-2']],
      ['RUNNING', {}, ['org-2']],
      ['COMPLETED', {}, ['org-1', 'org-2']],
      ['RUNNING', { isDeleted: true }, ['org-1', 'org-2']],
      ['RUNNING', { canonicalId: 'another' }, ['org-1', 'org-2']],
    ])('%s %o leaves %o to dispatch', async (status, columns, expected) => {
      const world = createWorld();
      world.addOrganization('org-1');
      world.addOrganization('org-2');
      world.tables.insert('workflowExecution', {
        canonicalId: 'analytics-sync',
        createdAt: new Date(NOW),
        organizationId: 'org-1',
        status,
        ...columns,
      });

      expect(await world.dispatched('analytics-sync')).toEqual(expected);
    });

    it.each([
      // Twice the interval of the job, but never less than an hour.
      ['analytics-sync', 'analytics-sync', 12 * HOUR],
      ['proactive-agent-strategies', 'agent.autopilot.proactive', HOUR],
    ] as const)(
      'stops waiting for a crashed %s run',
      async (template, canonicalId, window) => {
        const world = createWorld();
        world.addOrganization('org-1');
        world.tables.insert('workflowExecution', {
          canonicalId,
          createdAt: new Date(NOW - window),
          organizationId: 'org-1',
          status: 'RUNNING',
        });

        expect(await world.dispatched(template)).toEqual([]);
        expect(await world.dispatched(template, NOW + 1)).toEqual(['org-1']);
      },
    );
  });

  it('measures as an active admin while the owner is away, but never runs agents as one (#14652)', async () => {
    const world = createWorld();
    world.addOrganization('org-1').owner.isActive = false;
    world.addMember('org-1', 'admin-1', { roleId: 'role-admin' });

    await world.dispatched('analytics-sync');
    await world.dispatched('proactive-agent-strategies');

    expect(
      world.jobs.map(({ input: { metadata, userId } }) => ({
        metadata,
        userId,
      })),
    ).toEqual([
      { metadata: { actingForOwnerUserId: 'org-1-owner' }, userId: 'admin-1' },
      { metadata: {}, userId: 'org-1-owner' },
    ]);
  });

  it('goes on with other organizations and reports the one that failed', async () => {
    const world = createWorld();
    world.addOrganization('org-1');
    world.addOrganization('org-2');
    world.onQueue = ({ organizationId }) => {
      if (organizationId === 'org-1') throw new Error('queue unavailable');
    };

    await expect(world.dispatched('analytics-sync')).rejects.toMatchObject({
      errors: [
        expect.objectContaining({
          message: expect.stringContaining('organization org-1'),
        }),
      ],
      message: 'Platform workflow analytics-sync sweep failed',
    });
    expect(world.jobs.map(({ input }) => input.organizationId)).toEqual([
      'org-2',
    ]);
  });

  it.each([
    ['analytics-collect', 'post.groupBy'],
    ['content-learning.reconcile', 'member.findMany'],
  ] as const)(
    'queues nothing for %s when %s fails',
    async (template, broken) => {
      const world = createWorld();
      world.addOrganization('org-1');
      world.onQuery = (statement) => {
        if (statement === broken) throw new Error('database unavailable');
      };

      await expect(world.dispatched(template)).rejects.toThrow(
        'database unavailable',
      );
      expect(world.jobs).toEqual([]);
    },
  );

  it('reads organizations and agents a hundred at a time and misses none', async () => {
    const world = createWorld();
    const ids = Array.from(
      { length: 201 },
      (_, index) => `org-${String(index).padStart(3, '0')}`,
    );
    for (const id of [...ids].reverse()) world.addOrganization(id);
    world.tables.insert('organization', { id: 'org-gone', isDeleted: true });
    // More failing agents than fit one page, before the one that is due.
    for (let index = 0; index < 150; index += 1)
      world.tables.insert('agentStrategy', {
        config: { consecutiveFailures: 5 },
        id: `a-${index}`,
        isActive: true,
        organizationId: 'org-000',
      });

    for (const template of EVERY_TEMPLATE)
      expect(await world.dispatched(template)).toEqual(ids);

    const pages = world.reads.filter(({ statement }) =>
      ['agentStrategy.findMany', 'organization.findMany'].includes(statement),
    );
    expect(Math.max(...pages.map(({ take }) => Number(take)))).toBe(100);
  });

  it('hands each recovery job to the service that does it', async () => {
    const { reconciled, service } = createWorld();

    await service.reconcileContinuations();
    await service.reconcilePendingExecutions();
    await service.wakeWaitingAgentEvents();
    await service.recoverDelayedRuns();
    await service.recoverWorkspaceTaskRollups();

    expect(reconciled).toEqual([
      'continuations',
      'pending executions',
      'waiting agents',
      'delays',
      'task rollups',
    ]);
  });
});
