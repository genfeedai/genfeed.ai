import { WorkflowExecutionCancellationIntentService } from '@api/collections/workflow-executions/services/workflow-execution-cancellation-intent.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  PLATFORM_SCHEDULE_QUEUE,
  PUBLISH_SWEEP_QUEUE,
} from '@genfeedai/contracts/queue';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PlatformScheduleRegistryService } from '@workers/scheduling/platform-schedule-registry.service';
import {
  isPublishSweepTask,
  PLATFORM_SCHEDULE_CATALOG,
  type PlatformScheduledTaskName,
  platformSchedulerId,
} from '@workers/scheduling/platform-schedules.constants';
import { describe, expect, it } from 'vitest';

const ORG = 'org-1';
const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP = 'PlatformWorkflowSchedulesService';

/** A BullMQ queue that keeps its schedulers. */
function createSchedulerQueue(...keys: string[]) {
  const schedulers = new Map<string, Row>(keys.map((key) => [key, { key }]));
  return {
    getJobSchedulers: async () => [...schedulers.values()],
    removeJobScheduler: async (key: string) => schedulers.delete(key),
    schedulers,
    upsertJobScheduler: async (key: string, repeat: Row, template: Row) => {
      schedulers.set(key, { key, ...repeat, name: template.name });
    },
  };
}

type QueuedJob = {
  data: Row;
  id: string;
  remove: () => Promise<void>;
  timestamp: number;
};

/**
 * The registry with its queues, the once-ever marker and the workflow runs it
 * cancels. A job a worker holds refuses to be removed, as in BullMQ.
 */
function createWorld({
  publishSweeps = [] as string[],
  systemSweeps = [] as string[],
} = {}) {
  const tables = createInMemoryTables();
  const runs = tables.table('workflowExecution');
  const system = createSchedulerQueue(...systemSweeps);
  const publish = createSchedulerQueue(...publishSweeps);
  const markers = new Map<string, string>();
  const locked = new Set<string>();
  const logger = createMockLogger();
  let jobs: QueuedJob[] = [];
  const world = {
    areSchedulersEnabled: true,
    onCancel: (): void => {},
    onQuery: (_statement: string): void => {},
    onRead: async (): Promise<void> => {},
    onRedis: async (): Promise<void> => {},
  };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement) => world.onQuery(statement),
    }) as object,
  );
  const service = new PlatformScheduleRegistryService(
    system as never,
    publish as never,
    {
      getBackend: () => ({
        client: world.onRedis().then(() => ({
          set: async (key: string, value: string) => {
            if (markers.has(key)) return null;
            markers.set(key, value);
            return 'OK';
          },
        })),
      }),
      getJobs: async (_states: string[], start: number, end: number) => {
        await world.onRead();
        return jobs.slice(start, end + 1);
      },
    } as never,
    {
      cancelExecution: async (id: string, organizationId: string) => {
        world.onCancel();
        const run = runs.find(
          (row) => row.id === id && row.organizationId === organizationId,
        );
        if (run) run.status = 'CANCELLED';
      },
    } as never,
    new WorkflowExecutionCancellationIntentService(prisma, logger),
    {
      get isDevSchedulersEnabled() {
        return world.areSchedulersEnabled;
      },
    } as never,
    logger,
  );

  const addJob = (id: string, data: Row, ageMs = 0): void => {
    jobs.push({
      data,
      id,
      remove: async () => {
        if (locked.has(id)) throw new Error(`Job ${id} is locked`);
        jobs = jobs.filter((job) => job.id !== id);
      },
      timestamp: Date.now() - ageMs,
    });
  };
  return Object.assign(world, {
    addJob,
    /** A queued run of `source`, with the stored execution behind it. */
    addRun: (id: string, source = SWEEP) => {
      tables.insert('workflowExecution', {
        cancelRequestedAt: null,
        id,
        organizationId: ORG,
        status: 'PENDING',
      });
      addJob(id, {
        systemRun: {
          input: { organizationId: ORG, source },
          priorExecution: { executionId: id },
        },
        type: 'system-run',
      });
    },
    /** A sweep that was queued three days ago and never expires. */
    addSweep: (
      id: string,
      {
        ageMs = 3 * DAY_MS,
        canonicalId = 'tiktok.status.sweep',
        ...rest
      }: {
        ageMs?: number;
        canonicalId?: string;
        executionId?: string;
        expiresAt?: number;
        type?: string;
      } = {},
    ) => {
      const { executionId, expiresAt, type = 'system-run' } = rest;
      if (executionId)
        tables.insert('workflowExecution', {
          cancelRequestedAt: null,
          id: executionId,
          organizationId: ORG,
          status: 'PENDING',
        });
      addJob(
        id,
        {
          systemRun: {
            expiresAt,
            input: { canonicalId, organizationId: ORG },
            ...(executionId ? { priorExecution: { executionId } } : {}),
          },
          type,
        },
        ageMs,
      );
    },
    locked,
    logger,
    markers,
    publish,
    queued: () => jobs.map(({ id }) => id),
    run: (id: string) => runs.find((row) => row.id === id),
    service,
    system,
  });
}

describe('PlatformScheduleRegistryService', () => {
  it('registers every task once, publishing sweeps on their own queue', async () => {
    const world = createWorld();

    await world.service.reconcile();
    await world.service.reconcile();

    const tasks = Object.entries(PLATFORM_SCHEDULE_CATALOG);
    const expected = (isPublishing: boolean) =>
      tasks
        .filter(([name]) => isPublishSweepTask(name) === isPublishing)
        .map(([name, { pattern }]) => ({
          key: platformSchedulerId(name as PlatformScheduledTaskName),
          name,
          pattern,
          tz: 'UTC',
        }));
    expect(expected(true)).toHaveLength(4);
    expect([...world.publish.schedulers.values()]).toEqual(expected(true));
    expect([...world.system.schedulers.values()]).toEqual(expected(false));
  });

  it('removes retired and moved schedulers, never one of somebody else', async () => {
    const world = createWorld({
      publishSweeps: ['platform:posts-publish'],
      systemSweeps: [
        'posts-publish-sweep',
        'platform:removed-task',
        'external:scheduler',
        // A previous version kept the publishing sweeps on this queue.
        'platform:posts-publish',
        'platform:crun-task-reconcile',
      ],
    });

    await world.service.reconcile();

    const kept = [...world.system.schedulers.keys()];
    expect(kept).toContain('external:scheduler');
    expect(kept).toContain('platform:crun-task-reconcile');
    for (const gone of [
      'posts-publish-sweep',
      'platform:removed-task',
      'platform:posts-publish',
    ])
      expect(kept).not.toContain(gone);
    expect([...world.publish.schedulers.keys()]).toContain(
      'platform:posts-publish',
    );
  });

  it('touches nothing when local schedulers are off', async () => {
    const world = createWorld();
    world.areSchedulersEnabled = false;
    world.addRun('run-1');

    await world.service.onApplicationBootstrap();
    await new Promise((resolve) => setImmediate(resolve));

    expect(world.system.schedulers.size).toBe(0);
    expect(world.publish.schedulers.size).toBe(0);
    expect(world.queued()).toEqual(['run-1']);
    expect(world.markers.size).toBe(0);
  });

  it('starts without waiting for the clean-up of old jobs', async () => {
    const world = createWorld();
    world.addRun('run-1');
    let read = (): void => {};
    world.onRead = () =>
      new Promise((resolve) => {
        read = resolve;
      });

    await world.service.onApplicationBootstrap();
    expect(world.queued()).toEqual(['run-1']);

    world.onRead = async () => {};
    read();
    await vi.waitFor(() => expect(world.queued()).toEqual([]));
  });

  it('keeps the queue names other processes read', () => {
    expect([PLATFORM_SCHEDULE_QUEUE, PUBLISH_SWEEP_QUEUE]).toEqual([
      'system-sweeps',
      'publish-sweeps',
    ]);
  });
});

describe('clearing platform jobs from the interactive queue (#5162)', () => {
  it('removes sweeps and proactive turns and cancels their runs', async () => {
    const world = createWorld();
    world.addRun('sweep');
    world.addRun('proactive', 'proactive');
    world.addRun('user-turn', 'AgentTurnAcceptanceService.accept');
    world.addJob('trigger', { type: 'trigger' });

    await world.service.drainStalePlatformSourcedJobs();

    expect(world.queued()).toEqual(['user-turn', 'trigger']);
    expect(world.run('sweep')?.status).toBe('CANCELLED');
    expect(world.run('proactive')?.status).toBe('CANCELLED');
    expect(world.run('user-turn')).toMatchObject({
      cancelRequestedAt: null,
      status: 'PENDING',
    });
  });

  it.each([
    ['organization', { priorExecution: { executionId: 'run-1' } }, {}],
    ['execution', {}, { organizationId: ORG }],
  ])(
    'leaves a job without an %s, which nothing could cancel',
    async (_, run, input) => {
      const world = createWorld();
      world.addJob('job-1', {
        systemRun: { input: { source: 'proactive', ...input }, ...run },
        type: 'system-run',
      });

      await world.service.drainStalePlatformSourcedJobs();

      expect(world.queued()).toEqual(['job-1']);
    },
  );

  it('leaves a run alone that a worker took in the meantime', async () => {
    const world = createWorld();
    world.addRun('run-1');
    world.locked.add('run-1');

    await world.service.drainStalePlatformSourcedJobs();

    // The withdrawn request keeps the reconciler from cancelling it later.
    expect(world.queued()).toEqual(['run-1']);
    expect(world.run('run-1')).toMatchObject({
      cancelRequestedAt: null,
      status: 'PENDING',
    });
    expect(world.logger.error).not.toHaveBeenCalled();
  });

  it('keeps a job queued when the cancel request cannot be stored', async () => {
    const world = createWorld();
    world.addRun('run-1');
    world.onQuery = () => {
      throw new Error('db unavailable');
    };

    await world.service.drainStalePlatformSourcedJobs();

    expect(world.queued()).toEqual(['run-1']);
    expect(world.run('run-1')?.status).toBe('PENDING');
  });

  it.each([
    ['a short database fault', 2, 'CANCELLED'],
    // The stored request lets the reconciler cancel the run later (#5450).
    ['a long database outage', 3, 'PENDING'],
  ])('survives %s after the job is gone', async (_, faults, status) => {
    const world = createWorld();
    world.addRun('run-1');
    let left = faults;
    world.onCancel = () => {
      left -= 1;
      if (left >= 0) throw new Error('db unavailable');
    };

    await world.service.drainStalePlatformSourcedJobs();

    expect(world.queued()).toEqual([]);
    expect(world.run('run-1')).toMatchObject({
      cancelRequestedAt: expect.any(Date),
      status,
    });
  });
});

describe('clearing old sweeps that never expire (#5634)', () => {
  it('removes an old sweep and cancels the run behind it, when it has one', async () => {
    const world = createWorld();
    world.addSweep('cron-queued');
    world.addSweep('with-a-run', {
      canonicalId: 'lifecycle-email.organization',
      executionId: 'run-1',
    });

    await world.service.drainLegacyUnexpiredSweepJobs();

    expect(world.queued()).toEqual([]);
    expect(world.run('run-1')?.status).toBe('CANCELLED');
  });

  it.each([
    ['is younger than a day', { ageMs: DAY_MS / 2 }],
    ['expires by itself', { expiresAt: Date.now() }],
    ['is not a sweep', { canonicalId: 'user.run' }],
    ['is not a system run', { type: 'trigger' }],
  ])('leaves a job that %s', async (_, columns) => {
    const world = createWorld();
    world.addSweep('job-1', columns);

    await world.service.drainLegacyUnexpiredSweepJobs();

    expect(world.queued()).toEqual(['job-1']);
  });

  it('leaves a sweep a worker took in the meantime', async () => {
    const world = createWorld();
    world.addSweep('job-1');
    world.locked.add('job-1');

    await world.service.drainLegacyUnexpiredSweepJobs();

    expect(world.queued()).toEqual(['job-1']);
    expect(world.logger.error).not.toHaveBeenCalled();
  });

  it('reaches every sweep of a long list while the list gets shorter', async () => {
    const world = createWorld();
    for (let index = 0; index < 250; index += 1)
      world.addSweep(`job-${index}`, {
        canonicalId: index % 50 === 0 ? 'user.run' : undefined,
      });

    await world.service.drainLegacyUnexpiredSweepJobs();

    expect(world.queued()).toEqual([
      'job-0',
      'job-50',
      'job-100',
      'job-150',
      'job-200',
    ]);
  });
});

describe.each([
  [
    'drainStalePlatformSourcedJobs',
    (world: ReturnType<typeof createWorld>, id: string) => world.addRun(id),
  ],
  [
    'drainLegacyUnexpiredSweepJobs',
    (world: ReturnType<typeof createWorld>, id: string) => world.addSweep(id),
  ],
] as const)('%s', (drain, add) => {
  it('runs once ever, across all workers', async () => {
    const world = createWorld();
    add(world, 'first');
    await world.service[drain]();
    add(world, 'second');
    await world.service[drain]();

    expect(world.queued()).toEqual(['second']);
  });

  it('never stops a worker from starting', async () => {
    const world = createWorld();
    add(world, 'first');
    world.onRedis = async () => {
      throw new Error('redis unreachable');
    };

    await expect(world.service[drain]()).resolves.toBeUndefined();
    expect(world.queued()).toEqual(['first']);
  });
});
