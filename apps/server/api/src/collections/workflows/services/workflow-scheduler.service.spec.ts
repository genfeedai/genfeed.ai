import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { resolveRunBrandLimit } from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowSchedulerService } from '@api/collections/workflows/services/workflow-scheduler.service';
import { AD_AUTOMATION_WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/ad-automation-workflows.template';
import { ANALYTICS_SYNC_WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/analytics-sync-workflows.template';
import { CONTENT_LOOP_AUTOPILOT_WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/content-loop-autopilot-workflows.template';
import { getPlatformSeedContentHash } from '@api/collections/workflows/utils/workflow-platform-seed.util';
import { OrganizationModuleAccessService } from '@api/common/organization-modules/organization-module-access.service';
import { getOrganizationModuleExecutionContext } from '@api/common/organization-modules/organization-module-execution.context';
import {
  MemberRole,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const deployment = vi.hoisted(() => ({ isCloud: true }));
vi.mock('@genfeedai/config', async (original) => ({
  ...(await original<typeof import('@genfeedai/config')>()),
  hasOrganizationBilling: () => deployment.isCloud,
  isCloudDeployment: () => deployment.isCloud,
}));

const ORG = 'org-1';
const WORKFLOW = 'wf-1';
const CRON_ID = `workflow-schedule:${WORKFLOW}`;
const EVERY_MORNING = '0 7 * * *';
const NOW = new Date('2026-10-05T07:00:00.000Z');

const [TEMPLATE, OTHER_TEMPLATE] = AD_AUTOMATION_WORKFLOW_TEMPLATES;
const CANONICAL_HASH = getPlatformSeedContentHash(TEMPLATE);

type Row = Record<string, unknown>;

/** A signed-in person, as a schedule stores them. */
const person = (userId: string) => ({
  isApiKey: false,
  organizationId: ORG,
  scopes: [] as string[],
  userId,
});
/** The same person behind an API key. */
const keyOf = (userId: string) => ({
  ...person(userId),
  apiKeyId: 'key-1',
  isApiKey: true,
  scopes: ['workflows:write'],
});

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  !(value instanceof Date);

/** The part of a Prisma `where` these services use. */
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([field, wanted]) => {
    if (wanted === undefined) return true;
    if (field === 'OR')
      return (wanted as Row[]).some((option) => matches(row, option));
    const value = row[field] ?? null;
    if (wanted instanceof Date)
      return value instanceof Date && value.getTime() === wanted.getTime();
    if (!isRow(wanted)) return value === wanted;
    if ('is' in wanted) return isRow(value) && matches(value, wanted.is as Row);
    if ('in' in wanted) return (wanted.in as unknown[]).includes(value);
    if ('not' in wanted) return value !== wanted.not;
    if ('gt' in wanted)
      return value instanceof Date && value > (wanted.gt as Date);
    throw new Error(`Unsupported filter on ${field}`);
  });

/** Only the selected columns, as the database returns them. */
const pick = (row: Row, select?: Row): Row =>
  select
    ? Object.fromEntries(
        Object.entries(select).map(([field, choice]) => {
          const value = row[field];
          const nested = isRow(choice) ? (choice.select as Row) : undefined;
          return [
            field,
            nested && isRow(value)
              ? pick(value, nested)
              : structuredClone(value),
          ];
        }),
      )
    : structuredClone(row);

/**
 * The scheduler on in-memory tables and queue. Brand access, module access,
 * the queue service and the seed reconcile are the real ones; the workflow
 * engine only keeps the runs it is asked to start.
 */
function createWorld() {
  const workflows: Row[] = [];
  const brands: Row[] = [
    { id: 'brand-1', isDeleted: false, organizationId: ORG },
  ];
  const organizations: Row[] = [
    {
      id: ORG,
      isDeleted: false,
      settings: { id: 'settings-1' },
      userId: 'owner-1',
    },
  ];
  const members: Row[] = ['owner-1', 'member-1'].map((userId) => ({
    brandIds: [],
    id: `row-of-${userId}`,
    isActive: true,
    isDeleted: false,
    organization: organizations[0],
    organizationId: ORG,
    role: { isDeleted: false, key: MemberRole.ADMIN },
    userId,
  }));
  const apiKeys: Row[] = [
    {
      expiresAt: null,
      id: 'key-1',
      isRevoked: false,
      metadata: null,
      organizationId: ORG,
      scopes: ['workflows:write'],
      userId: 'member-1',
    },
  ];
  const crons = new Map<string, Row>();
  const runs: Row[] = [];
  /** Runs that ended before they started, with the reason. */
  const failedRuns: Row[] = [];
  const queries: string[] = [];
  const logs: Array<{ level: string; message: string }> = [];
  const world = {
    isDevSchedulersEnabled: true,
    /** Runs before a statement; throw to make the database fail. */
    onQuery: (_statement: string, _position: number) => {},
    /** Runs before the queue is written. */
    onQueue: (_id: string) => {},
    /** Runs while Automation access is checked. */
    onAccessCheck: () => {},
    /** What the workflow engine does with a run. */
    onRun: async (): Promise<unknown> => ({}),
    /** Platform switches, and whether they could be read. */
    platform: { flags: {} as Record<string, boolean>, isResolved: true },
  };

  const query = (statement: string) => {
    queries.push(statement);
    world.onQuery(
      statement,
      queries.filter((sent) => sent === statement).length,
    );
  };
  const write = (row: Row, data: Row) => {
    for (const [field, value] of Object.entries(data)) {
      if (value === undefined) continue;
      if (value === Prisma.DbNull) row[field] = null;
      else if (isRow(value) && 'increment' in value)
        row[field] = Number(row[field]) + Number(value.increment);
      else row[field] = value;
    }
    row.updatedAt = new Date();
  };
  const prisma = {
    brand: {
      findFirst: async ({ select, where }: { select?: Row; where: Row }) => {
        query('brand.findFirst');
        const { AND, ...rest } = where;
        const filters = [rest, ...((AND as Row[] | undefined) ?? [])];
        const brand = brands.find((row) =>
          filters.every((filter) => matches(row, filter)),
        );
        return brand ? pick(brand, select) : null;
      },
    },
    member: {
      findFirst: async ({ select, where }: { select: Row; where: Row }) => {
        query('member.findFirst');
        const member = members.find((row) => matches(row, where));
        if (!member) return null;
        const assigned = isRow(select.brands)
          ? brands.filter(
              (brand) =>
                (member.brandIds as unknown[]).includes(brand.id) &&
                matches(brand, (select.brands as { where: Row }).where),
            )
          : [];
        return { ...pick(member, select), brands: assigned };
      },
    },
    organization: {
      findFirst: async ({ select, where }: { select: Row; where: Row }) => {
        query('organization.findFirst');
        if (isRow(where.apiKeys)) {
          const key = apiKeys.find((row) =>
            matches(row, (where.apiKeys as { some: Row }).some),
          );
          return key ? { apiKeys: [key], id: key.organizationId } : null;
        }
        const found = organizations.find((row) => matches(row, where));
        return found ? pick(found, select) : null;
      },
    },
    workflow: {
      findFirst: async ({ select, where }: { select: Row; where: Row }) => {
        query('workflow.findFirst');
        const found = workflows.find((row) => matches(row, where));
        return found ? pick(found, select) : null;
      },
      findMany: async ({
        orderBy,
        select,
        where,
      }: {
        orderBy?: Array<{ createdAt?: 'asc' | 'desc' }>;
        select: Row;
        where: Row;
      }) => {
        query('workflow.findMany');
        const direction = orderBy?.[0]?.createdAt === 'desc' ? -1 : 1;
        return workflows
          .filter((row) => matches(row, where))
          .sort(
            (a, b) => direction * (Number(a.createdAt) - Number(b.createdAt)),
          )
          .map((row) => pick(row, select));
      },
      update: async ({ data, where }: { data: Row; where: Row }) => {
        query('workflow.update');
        const found = workflows.find((row) => matches(row, where));
        if (!found) throw new Error('Record to update not found');
        write(found, data);
        return pick(found);
      },
      updateMany: async ({ data, where }: { data: Row; where: Row }) => {
        query('workflow.updateMany');
        const found = workflows.filter((row) => matches(row, where));
        for (const row of found) write(row, data);
        return { count: found.length };
      },
    },
    workflowVersion: {
      // Asked only for a version that was saved by somebody with some brands.
      findFirst: async ({ where }: { where: Row }) => {
        query('workflowVersion.findFirst');
        const version = workflows
          .map((row) => row.currentVersion as Row)
          .find((row) => row.id === where.id);
        return (version?.graph as Row | undefined)?.brandLimit ? version : null;
      },
    },
  };

  const keep = (level: string) => (message: unknown) => {
    logs.push({ level, message: String(message) });
  };
  const logger = Object.assign(createMockLogger(), {
    error: keep('error'),
    warn: keep('warn'),
  });
  const moduleAccess = new OrganizationModuleAccessService(
    prisma as never,
    { isSubscriptionGatedFresh: async () => false } as never,
    {
      getFeatureSettingsState: async () => {
        world.onAccessCheck();
        const { flags, isResolved } = world.platform;
        return { isResolved, settings: { flags } };
      },
    } as never,
  );
  const unused = {} as never;
  const queue = new WorkflowExecutionQueueService(
    {
      removeJobScheduler: async (id: string) => {
        world.onQueue(id);
        return crons.delete(id);
      },
      upsertJobScheduler: async (id: string, repeat: Row, job: Row) => {
        world.onQueue(id);
        crons.set(id, { ...repeat, job });
      },
    } as never,
    unused,
    unused,
    unused,
    unused,
    logger as never,
    moduleAccess,
  );
  const service = new WorkflowSchedulerService(
    prisma as never,
    logger as never,
    {
      get isDevSchedulersEnabled() {
        return world.isDevSchedulersEnabled;
      },
    } as never,
    {
      executeManualWorkflowDocument: async (
        workflow: { id: string; nodes: unknown[] },
        userId: string,
        organizationId: string,
        inputs: Row,
        metadata: Row,
        trigger: string,
      ) => {
        // The context has to survive the engine's own waits.
        await Promise.resolve();
        runs.push({
          brandIds: (
            await resolveRunBrandLimit(prisma as never, organizationId, {
              metadata,
              trigger,
              workflowId: workflow.id,
              workflowVersionId: `${workflow.id}-version-1`,
            })
          )?.brandIds,
          context: getOrganizationModuleExecutionContext(),
          inputs,
          metadata,
          nodes: workflow.nodes,
          organizationId,
          trigger,
          userId,
          workflowId: workflow.id,
        });
        return world.onRun();
      },
    } as never,
    queue,
    moduleAccess,
    new BrandAccessService(prisma as never),
    {
      completeExecution: async (
        id: string,
        organizationId: string,
        error?: string,
        completion?: Row,
      ) => {
        query('workflowExecution.updateMany');
        const run = failedRuns.find(
          (row) => row.id === id && row.organizationId === organizationId,
        );
        Object.assign(run ?? {}, { error, ...completion });
      },
      createExecution: async (
        userId: string,
        organizationId: string,
        { trigger, workflowId, workflowVersionId }: Row,
      ) => {
        query('workflowExecution.create');
        const run = {
          id: `run-${failedRuns.length + 1}`,
          organizationId,
          trigger,
          userId,
          workflowId,
          workflowVersionId,
        };
        failedRuns.push(run);
        return run;
      },
    } as never,
  );

  /** A saved, active workflow whose cron is registered. */
  const addWorkflow = ({
    brandLimit,
    contentHash = 'sha256:v1:own',
    inputVariables = [],
    nodes = [],
    ...columns
  }: Row = {}) => {
    const id = String(columns.id ?? WORKFLOW);
    const row: Row = {
      brandId: null,
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
      currentVersion: {
        contentHash,
        graph: { brandLimit, edges: [], lockedNodeIds: [], nodes },
        id: `${id}-version-1`,
        inputSchema: inputVariables,
        version: 1,
      },
      currentVersionId: `${id}-version-1`,
      executionCount: 0,
      id,
      isDeleted: false,
      isScheduleEnabled: true,
      label: 'Morning post',
      lastExecutedAt: null,
      metadata: {},
      organizationId: ORG,
      platformSeedKey: null,
      schedule: EVERY_MORNING,
      scheduleInitiatingActor: person('member-1'),
      sourceTemplateId: null,
      status: WorkflowStatus.ACTIVE,
      templateInstantiationKey: null,
      timezone: 'Europe/Amsterdam',
      updatedAt: new Date('2026-09-01T00:00:00.000Z'),
      userId: 'creator-1',
      ...columns,
    };
    workflows.push(row);
    if (row.isScheduleEnabled)
      crons.set(`workflow-schedule:${id}`, { pattern: row.schedule });
    return row;
  };

  return Object.assign(world, {
    addWorkflow,
    apiKeys,
    brands,
    crons,
    failedRuns,
    /** Lets the cron go off, and waits until every retry has ended. */
    fire: async (jobId = 'fire-1', id = WORKFLOW) => {
      const fire = service.executeScheduledWorkflow(id, jobId);
      fire.catch(() => undefined);
      await vi.runAllTimersAsync();
      return fire;
    },
    logs,
    members,
    organizations,
    queries,
    runs,
    save: (
      schedule: string | null,
      {
        isEnabled = true,
        organizationId = ORG,
        principal,
        timezone = 'UTC',
      }: {
        isEnabled?: boolean;
        organizationId?: string;
        principal?: ReturnType<typeof person> & { apiKeyId?: string };
        timezone?: string;
      } = {},
    ) =>
      service.updateSchedule(
        WORKFLOW,
        organizationId,
        schedule,
        timezone,
        isEnabled,
        principal,
      ),
    service,
    workflows,
  });
}
type World = ReturnType<typeof createWorld>;

/** The workflow ran once, as this person, and stays scheduled. */
const expectRanAs = (world: World, userId: string) => {
  expect(world.runs).toMatchObject([
    { organizationId: ORG, userId, workflowId: WORKFLOW },
  ]);
  expect(world.workflows[0]).toMatchObject({
    executionCount: 1,
    isScheduleEnabled: true,
    lastExecutedAt: expect.any(Date),
  });
  expect(world.crons.has(CRON_ID)).toBe(true);
};

/** Paused and tied to nobody; the cron stays readable for whoever resumes it. */
const expectPaused = (world: World, reason: string) => {
  expect(world.runs).toEqual([]);
  expect(world.workflows[0]).toMatchObject({
    executionCount: 0,
    isScheduleEnabled: false,
    lastExecutedAt: null,
    platformSeedKey: null,
    schedule: EVERY_MORNING,
    scheduleInitiatingActor: null,
    timezone: 'Europe/Amsterdam',
  });
  expect(world.crons.has(CRON_ID)).toBe(false);
  expect(world.logs).toContainEqual({
    level: 'warn',
    message: expect.stringContaining(reason),
  });
};

/** Paused over access, with one failed run that says so to whoever can fix it. */
const expectHeld = (world: World, reason: string) => {
  expectPaused(world, reason);
  expect(world.failedRuns).toEqual([
    expect.objectContaining({
      error: expect.stringMatching(
        /^The schedule of “Morning post” was paused: .*turn the schedule back on.*: it stays off until you do\.$/i,
      ),
      isSchedulePause: true,
      trigger: WorkflowExecutionTrigger.SCHEDULED,
      workflowId: WORKFLOW,
    }),
  ]);
};

/** Nothing ran and nothing changed, so the next tick tries again. */
const expectUntouched = (world: World, before: Row) => {
  expect(world.runs).toEqual([]);
  expect(world.workflows[0]).toEqual(before);
  expect(world.crons.has(CRON_ID)).toBe(true);
};

describe('WorkflowSchedulerService', () => {
  beforeEach(() => {
    deployment.isCloud = true;
    vi.useFakeTimers({ now: NOW });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('saving a schedule', () => {
    it('stores it and registers one cron in its own timezone', async () => {
      const world = createWorld();
      world.addWorkflow({ isScheduleEnabled: false, schedule: null });

      const saved = await world.save(EVERY_MORNING, {
        timezone: 'Europe/Amsterdam',
      });
      await world.save('0 9 * * 1-5', { timezone: 'Asia/Tokyo' });

      expect(saved).toMatchObject({
        id: WORKFLOW,
        isScheduleEnabled: true,
        schedule: EVERY_MORNING,
        version: 1,
      });
      expect(world.workflows).toMatchObject([
        {
          isScheduleEnabled: true,
          schedule: '0 9 * * 1-5',
          timezone: 'Asia/Tokyo',
        },
      ]);
      expect([...world.crons]).toMatchObject([
        [
          CRON_ID,
          {
            job: {
              data: { type: 'scheduled-fire', workflowId: WORKFLOW },
              // The next tick covers a failed fire.
              opts: { attempts: 1 },
            },
            pattern: '0 9 * * 1-5',
            tz: 'Asia/Tokyo',
          },
        ],
      ]);
    });

    it.each([
      ['pausing it', EVERY_MORNING, false],
      ['clearing it', null, true],
    ])(
      'removes the cron and the person behind it when %s',
      async (_how, schedule, isEnabled) => {
        const world = createWorld();
        world.addWorkflow();

        await world.save(schedule, {
          isEnabled,
          principal: person('member-1'),
        });

        expect(world.workflows).toMatchObject([
          {
            isScheduleEnabled: false,
            schedule,
            scheduleInitiatingActor: null,
          },
        ]);
        expect(world.crons.size).toBe(0);
      },
    );

    it.each([
      ['a cron it cannot read', 'not a cron', 'UTC', 'not a cron'],
      ['an unknown timezone', EVERY_MORNING, 'Mars/Olympus', 'Mars/Olympus'],
    ])('refuses %s and names it', async (_what, schedule, timezone, named) => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow());

      await expect(world.save(schedule, { timezone })).rejects.toMatchObject({
        message: expect.stringContaining(`"${named}"`),
        status: 400,
      });

      expectUntouched(world, before);
    });

    it.each([
      ['another organization', { organizationId: 'org-2' }],
      ['the bin', { isDeleted: true }],
    ])('finds no workflow that is in %s', async (_where, columns) => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow(columns));

      expect(await world.save('0 9 * * *')).toBeNull();

      expectUntouched(world, before);
    });

    it('tells the person when the cron could not be registered', async () => {
      const world = createWorld();
      world.addWorkflow();
      world.onQueue = () => {
        throw new Error('redis down');
      };

      await expect(world.save('0 9 * * *')).rejects.toThrow('redis down');
    });

    describe('of a workflow that makes images', () => {
      const imageNode = (parameters: Row = {}) => ({
        data: {
          config: { actionId: 'imageGen', parameters },
          label: 'Image',
        },
        id: 'image',
        type: 'genfeedAction',
      });

      it('asks for a brand first, because every run would fail', async () => {
        const world = createWorld();
        const before = structuredClone(
          world.addWorkflow({ nodes: [imageNode()] }),
        );

        await expect(world.save('0 9 * * *')).rejects.toMatchObject({
          message: expect.stringContaining('Choose a brand'),
          status: 400,
        });

        expectUntouched(world, before);
      });

      it('needs none to pause it', async () => {
        const world = createWorld();
        world.addWorkflow({ nodes: [imageNode()] });

        await world.save(EVERY_MORNING, { isEnabled: false });

        expect(world.workflows).toMatchObject([{ isScheduleEnabled: false }]);
      });

      it('accepts the brand of the workflow', async () => {
        const world = createWorld();
        world.addWorkflow({ brandId: 'brand-1', nodes: [imageNode()] });

        await world.save('0 9 * * *');

        expect(world.crons.get(CRON_ID)).toMatchObject({
          pattern: '0 9 * * *',
        });
      });
    });

    describe('ties it to whoever saves it', () => {
      it('with only the fields that prove who that is', async () => {
        const world = createWorld();
        world.addWorkflow({ scheduleInitiatingActor: person('owner-1') });

        await world.save(EVERY_MORNING, {
          principal: {
            ...keyOf('member-1'),
            email: 'not stored',
            scopes: ['workflows:write', 'brands:read', 'brands:read'],
          } as never,
        });

        expect(world.workflows[0].scheduleInitiatingActor).toEqual({
          ...keyOf('member-1'),
          scopes: ['brands:read', 'workflows:write'],
        });
      });

      it('and to nobody when the caller names nobody', async () => {
        const world = createWorld();
        world.addWorkflow();

        await world.save(EVERY_MORNING);

        expect(world.workflows).toMatchObject([
          { isScheduleEnabled: true, scheduleInitiatingActor: null },
        ]);
      });

      it('but refuses somebody signed in to another organization', async () => {
        const world = createWorld();
        const before = structuredClone(world.addWorkflow());

        await expect(
          world.save('0 9 * * *', {
            principal: { ...person('member-1'), organizationId: 'org-2' },
          }),
        ).rejects.toBeInstanceOf(ForbiddenException);

        expectUntouched(world, before);
      });
    });
  });

  describe('starting the API', () => {
    it('registers the active schedules, and only those', async () => {
      const world = createWorld();
      world.addWorkflow();
      world.addWorkflow({
        id: 'wf-2',
        schedule: '*/10 * * * *',
        timezone: null,
      });
      world.addWorkflow({ id: 'paused', isScheduleEnabled: false });
      world.addWorkflow({ id: 'no-cron', schedule: null });
      world.addWorkflow({ id: 'binned', isDeleted: true });
      world.addWorkflow({ id: 'draft', status: WorkflowStatus.DRAFT });
      world.crons.clear();

      await world.service.onModuleInit();

      expect([...world.crons]).toMatchObject([
        [CRON_ID, { pattern: EVERY_MORNING, tz: 'Europe/Amsterdam' }],
        ['workflow-schedule:wf-2', { pattern: '*/10 * * * *', tz: 'UTC' }],
      ]);
    });

    it('registers none where schedulers are switched off', async () => {
      const world = createWorld();
      world.addWorkflow();
      world.crons.clear();
      world.isDevSchedulersEnabled = false;

      await world.service.onModuleInit();

      expect(world.crons.size).toBe(0);
    });

    it('goes on when one cron cannot be registered', async () => {
      const world = createWorld();
      world.addWorkflow();
      world.addWorkflow({ id: 'wf-2' });
      world.crons.clear();
      world.onQueue = (id) => {
        if (id === CRON_ID) throw new Error('redis down');
      };

      await world.service.onModuleInit();

      expect([...world.crons.keys()]).toEqual(['workflow-schedule:wf-2']);
      expect(world.logs).toContainEqual({
        level: 'error',
        message: `Failed to schedule workflow ${WORKFLOW}`,
      });
    });

    it('does not stop the API when the workflows cannot be read', async () => {
      const world = createWorld();
      world.onQuery = () => {
        throw new Error('db down');
      };

      await world.service.onModuleInit();

      expect(world.logs).toMatchObject([{ level: 'error' }]);
    });

    it('drops the cron of a workflow that is no longer scheduled', async () => {
      const world = createWorld();
      world.addWorkflow();
      const change = { id: WORKFLOW, schedule: EVERY_MORNING, timezone: 'UTC' };

      await world.service.scheduleWorkflow({
        ...change,
        isScheduleEnabled: false,
      } as never);

      expect(world.crons.size).toBe(0);
    });
  });

  describe('a cron going off', () => {
    it('runs the saved graph with its defaults and counts the run', async () => {
      const world = createWorld();
      const nodes = [{ id: 'read', type: 'socialRead' }];
      world.addWorkflow({
        inputVariables: [
          { defaultValue: 'news', key: 'topic', required: true },
          { defaultValue: 0, key: 'limit', required: true },
          { key: 'note', required: false },
        ],
        nodes,
      });

      await world.fire('fire-1');

      expect(world.runs).toEqual([
        {
          context: { moduleId: 'automation', organizationId: ORG },
          inputs: { limit: 0, topic: 'news' },
          metadata: { scheduledFireJobId: 'fire-1', triggeredBy: 'schedule' },
          nodes,
          organizationId: ORG,
          trigger: WorkflowExecutionTrigger.SCHEDULED,
          userId: 'member-1',
          workflowId: WORKFLOW,
        },
      ]);
      expect(world.workflows[0]).toMatchObject({
        executionCount: 1,
        lastExecutedAt: NOW,
      });
      expect(getOrganizationModuleExecutionContext()).toBeUndefined();
    });

    it('runs once per tick (#2664)', async () => {
      const world = createWorld();
      world.addWorkflow();

      for (const job of ['monday', 'tuesday', 'wednesday'])
        await world.fire(job);

      expect(
        world.runs.map(({ metadata }) => (metadata as Row).scheduledFireJobId),
      ).toEqual(['monday', 'tuesday', 'wednesday']);
      expect(world.workflows[0].executionCount).toBe(3);
    });

    it('is over once the run has started, whatever the run does', async () => {
      const world = createWorld();
      world.addWorkflow();
      world.onRun = async () => {
        throw new Error('node failed');
      };

      await world.fire();

      expectRanAs(world, 'member-1');
      expect(world.logs).toContainEqual({
        level: 'error',
        message: `Scheduled execution failed for workflow ${WORKFLOW}`,
      });
    });

    it.each([
      ['has no default', {}],
      ['has a blank default', { defaultValue: '  ' }],
      ['has an empty default', { defaultValue: null }],
    ])('pauses a workflow when a required input %s', async (_how, input) => {
      const world = createWorld();
      world.addWorkflow({
        inputVariables: [{ key: 'titleText', required: true, ...input }],
      });

      await world.fire();

      expectPaused(world, 'titleText');
      expect(world.failedRuns).toEqual([]);
    });

    it('runs a workflow that only lacks its brand input, as its own brand', async () => {
      const world = createWorld();
      world.addWorkflow({
        brandId: 'brand-1',
        inputVariables: [{ key: 'brandId', required: true }],
      });

      await world.fire();

      expect(world.runs).toHaveLength(1);
      expect(world.workflows).toMatchObject([{ isScheduleEnabled: true }]);
    });

    it.each([
      ['was deleted', { isDeleted: true }],
      ['was paused', { isScheduleEnabled: false }],
      ['is a draft again', { status: WorkflowStatus.DRAFT }],
      ['belongs to no organization', { organizationId: null }],
      ['belongs to no user', { userId: null }],
    ])('only drops the cron of a workflow that %s', async (_how, columns) => {
      const world = createWorld();
      const row = world.addWorkflow(columns);
      const before = structuredClone(row);
      world.crons.set(CRON_ID, {});

      await world.fire();

      expect(world.runs).toEqual([]);
      expect(row).toEqual(before);
      expect(world.crons.size).toBe(0);
    });

    it('is not failed by a cron that cannot be dropped', async () => {
      const world = createWorld();
      world.onQueue = () => {
        throw new Error('redis down');
      };

      await world.fire();

      expect(world.logs).toContainEqual({
        level: 'error',
        message: `Failed to unschedule workflow ${WORKFLOW}`,
      });
    });
  });

  describe('while Automation cannot be used', () => {
    it('runs nothing and keeps the schedule for when it is back', async () => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow());
      world.platform.flags = { automation: false };
      let checks = 0;
      world.onAccessCheck = () => {
        checks += 1;
        // A refusal is final for this fire, even when it is soon withdrawn.
        if (checks > 1) world.platform.flags = {};
      };

      await world.fire();

      expectUntouched(world, before);

      world.platform.flags = {};
      await world.fire();

      expectRanAs(world, 'member-1');
    });

    it('runs the same fire once when access could not be read for a moment (#14198)', async () => {
      const world = createWorld();
      world.addWorkflow();
      let checks = 0;
      world.onAccessCheck = () => {
        checks += 1;
        world.platform.isResolved = checks > 2;
      };

      await world.fire();

      expectRanAs(world, 'member-1');
    });

    it('fails the fire and changes nothing when access stays unreadable', async () => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow());
      world.platform.isResolved = false;

      await expect(world.fire()).rejects.toMatchObject({ status: 503 });

      expectUntouched(world, before);
    });

    it('does not run a workflow that was paused during the check', async () => {
      const world = createWorld();
      const row = world.addWorkflow();
      world.onAccessCheck = () => {
        row.isScheduleEnabled = false;
      };

      await world.fire();

      expect(world.runs).toEqual([]);
      expect(row.executionCount).toBe(0);
      expect(world.crons.size).toBe(0);
    });
  });

  describe('when the database fails before the run starts', () => {
    const failOn = (
      world: World,
      statement: string,
      error: Error,
      until = Number.POSITIVE_INFINITY,
    ) => {
      world.onQuery = (sent, position) => {
        if (sent === statement && position <= until) throw error;
      };
    };
    const conflict = Object.assign(new Error('write conflict'), {
      code: 'P2034',
    });

    it.each([
      'timeout exceeded when trying to connect',
      'Connection terminated due to connection timeout',
    ])(
      'still runs and counts the fire once after "%s" (#14293)',
      async (message) => {
        for (const statement of ['workflow.findFirst', 'workflow.update']) {
          const world = createWorld();
          world.addWorkflow();
          failOn(world, statement, new Error(message), 1);

          await world.fire();

          expectRanAs(world, 'member-1');
        }
      },
    );

    it('fails the fire when no connection comes free', async () => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow());
      failOn(
        world,
        'workflow.findFirst',
        new Error('timeout exceeded when trying to connect'),
      );

      await expect(world.fire()).rejects.toThrow('timeout exceeded');

      expectUntouched(world, before);
    });

    it('still runs and counts the fire once after a write conflict (#13558)', async () => {
      const world = createWorld();
      world.addWorkflow();
      failOn(world, 'workflow.update', conflict, 1);

      await world.fire();

      expectRanAs(world, 'member-1');
      // Only the write is repeated, not the whole preparation.
      expect(
        world.queries.filter((sent) => sent === 'workflow.findFirst'),
      ).toHaveLength(3); // Twice to prepare, once by the run for its brands.
    });

    it('fails the fire when the conflicts go on', async () => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow());
      failOn(world, 'workflow.update', conflict);

      await expect(world.fire()).rejects.toBe(conflict);

      expectUntouched(world, before);
    });

    it('does not repeat a write that may have been stored', async () => {
      const world = createWorld();
      world.addWorkflow();
      failOn(
        world,
        'workflow.update',
        new Error('Connection terminated unexpectedly'),
      );

      await expect(world.fire()).rejects.toThrow('terminated unexpectedly');

      expect(world.runs).toEqual([]);
      expect(
        world.queries.filter((sent) => sent === 'workflow.update'),
      ).toHaveLength(1);
    });
  });

  describe('who a run acts as', () => {
    it('is the person who saved the schedule, not the creator', async () => {
      const world = createWorld();
      world.addWorkflow();

      await world.fire();

      expectRanAs(world, 'member-1');
    });

    it('is the owner of an older schedule that was tied to them (#6706)', async () => {
      const world = createWorld();
      world.addWorkflow({
        scheduleInitiatingActor: person('owner-1'),
        userId: 'owner-1',
      });

      await world.fire();

      expectRanAs(world, 'owner-1');
    });

    it('is the owner of the API key that saved it', async () => {
      const world = createWorld();
      world.addWorkflow({ scheduleInitiatingActor: keyOf('member-1') });

      await world.fire();

      expectRanAs(world, 'member-1');
    });

    it.each([
      ['nobody', null],
      ['a column that was never set', undefined],
    ])(
      'is not guessed when the schedule is tied to %s',
      async (_who, actor) => {
        const world = createWorld();
        world.addWorkflow({ scheduleInitiatingActor: actor });

        await world.fire();

        expectHeld(world, 'no authenticated actor');
      },
    );

    it.each([
      [
        'somebody of another organization',
        { ...person('member-1'), organizationId: 'org-2' },
      ],
      ['an incomplete record', { userId: 'member-1' }],
      [
        'a record that does not say whether it is a key',
        { organizationId: ORG, scopes: [], userId: 'member-1' },
      ],
      ['a bare name', 'member-1'],
      ['somebody who never was a member', person('stranger')],
    ])('cannot be %s', async (_who, actor) => {
      const world = createWorld();
      world.addWorkflow({ scheduleInitiatingActor: actor });

      await world.fire();

      expectHeld(world, 'no longer has access');
    });

    it.each([
      ['left', { isActive: false }],
      ['was removed', { isDeleted: true }],
    ])('cannot be a member who %s', async (_how, change) => {
      const world = createWorld();
      world.addWorkflow();
      Object.assign(world.members[1], change);

      await world.fire();

      expectHeld(world, 'no longer has access');
    });

    it.each([
      ['revoked', { isRevoked: true }],
      ['expired', { expiresAt: new Date(NOW.getTime() - 1) }],
      ['given to somebody else', { userId: 'owner-1' }],
    ])('cannot be an API key that was %s', async (_how, change) => {
      const world = createWorld();
      world.addWorkflow({ scheduleInitiatingActor: keyOf('member-1') });
      Object.assign(world.apiKeys[0], change);

      await world.fire();

      expectHeld(world, 'no longer has access');
    });

    it('needs the brand of the workflow', async () => {
      const allowed = createWorld();
      allowed.addWorkflow({ brandId: 'brand-1' });
      Object.assign(allowed.members[1], {
        brandIds: ['brand-1'],
        role: { isDeleted: false, key: MemberRole.CREATOR },
      });
      await allowed.fire();
      expectRanAs(allowed, 'member-1');

      const refused = createWorld();
      refused.addWorkflow({ brandId: 'brand-1' });
      Object.assign(refused.members[1], {
        role: { isDeleted: false, key: MemberRole.CREATOR },
      });
      await refused.fire();
      expectHeld(refused, 'no longer has access');
    });

    it('is left open when it cannot be checked', async () => {
      const world = createWorld();
      const before = structuredClone(world.addWorkflow());
      world.onQuery = (statement) => {
        if (statement === 'member.findFirst') throw new Error('db down');
      };

      await expect(world.fire()).rejects.toThrow('db down');

      expectUntouched(world, before);
    });

    it.each([
      ['nobody', null],
      ['somebody who left', person('stranger')],
    ])(
      'is always the workflow owner when self-hosted, also when tied to %s',
      async (_who, actor) => {
        deployment.isCloud = false;
        const world = createWorld();
        world.addWorkflow({ scheduleInitiatingActor: actor });

        await world.fire();

        expectRanAs(world, 'creator-1');
      },
    );
  });

  describe('the brands of a member who has some', () => {
    /** The scheduled workflow of member-1, who has these brands today. */
    const setup = (
      brandIds: string[],
      { role = MemberRole.CREATOR, ...columns }: Row = {},
    ) => {
      const world = createWorld();
      world.brands.push({
        id: 'brand-2',
        isDeleted: false,
        organizationId: ORG,
      });
      Object.assign(world.members[1], {
        brandIds,
        role: { isDeleted: false, key: role },
      });
      world.addWorkflow(columns);
      return world;
    };

    it('limit a workflow that was saved without brands', async () => {
      const world = setup(['brand-1']);

      await world.fire();

      expectRanAs(world, 'member-1');
      expect(world.runs[0].brandIds).toEqual(['brand-1']);
    });

    it('limit the API key they scheduled it with', async () => {
      const world = setup(['brand-1'], {
        scheduleInitiatingActor: keyOf('member-1'),
      });
      world.apiKeys[0].metadata = { allowedBrandIds: ['brand-1', 'brand-2'] };

      await world.fire();

      expect(world.runs[0].brandIds).toEqual(['brand-1']);
    });

    it('let it run while they have every brand it was saved with', async () => {
      const world = setup(['brand-1', 'brand-2'], { brandLimit: ['brand-2'] });

      await world.fire();

      expectRanAs(world, 'member-1');
      expect(world.runs[0].brandIds).toEqual(['brand-2']);
    });

    it.each([
      [
        'one of the brands it was saved with is gone',
        ['brand-1'],
        { brandLimit: ['brand-1', 'brand-2'] },
      ],
      ['its own brand is gone', ['brand-2'], { brandId: 'brand-1' }],
      ['no brand is left', [], {}],
    ])('pause it once %s', async (_when, brandIds, columns) => {
      const world = setup(brandIds, columns);

      await world.fire();

      expectHeld(world, 'no longer has access to one of its brands');
      expect(world.failedRuns).toMatchObject([
        {
          error: expect.stringContaining(
            'Get the brand back from an owner or admin, or save the workflow with your own brands.',
          ),
          userId: 'member-1',
        },
      ]);
      // The person reading it may not know the brands that are gone.
      expect(world.failedRuns[0].error).not.toMatch(/brand-\d/);
    });

    it.each([
      [MemberRole.OWNER, 'saved without brands', undefined],
      [MemberRole.ADMIN, 'saved without brands', undefined],
      [MemberRole.OWNER, 'saved with brands', ['brand-1', 'brand-2']],
      [MemberRole.ADMIN, 'saved with brands', ['brand-1', 'brand-2']],
    ])('never pause it for an %s, %s', async (role, _how, brandLimit) => {
      const world = setup([], { brandId: 'brand-1', brandLimit, role });

      await world.fire();

      expectRanAs(world, 'member-1');
      expect(world.failedRuns).toEqual([]);
      expect(world.runs[0].brandIds).toEqual(brandLimit);
    });

    it('do not matter when self-hosted', async () => {
      deployment.isCloud = false;
      const world = setup([], { brandLimit: ['brand-1'] });

      await world.fire();

      expectRanAs(world, 'creator-1');
      expect(world.failedRuns).toEqual([]);
    });
  });

  describe('the failed run of a paused schedule', () => {
    it('is left once, however often the cron still goes off', async () => {
      const world = createWorld();
      world.addWorkflow({ scheduleInitiatingActor: null });

      await world.fire('fire-1');
      await world.fire('fire-2');

      expect(world.failedRuns).toHaveLength(1);
    });

    it('is still left when a connection comes free late', async () => {
      const world = createWorld();
      world.addWorkflow({ scheduleInitiatingActor: null });
      world.onQuery = (statement, position) => {
        if (statement.startsWith('workflowExecution.') && position === 1)
          throw new Error('timeout exceeded when trying to connect');
      };

      await world.fire();

      expectHeld(world, 'no authenticated actor');
    });
  });

  describe('a workflow that Genfeed set up', () => {
    const seeded = {
      contentHash: CANONICAL_HASH,
      platformSeedKey: TEMPLATE.id,
      scheduleInitiatingActor: null,
      userId: 'seed-user',
    };

    it.each(
      [
        ...ANALYTICS_SYNC_WORKFLOW_TEMPLATES,
        ...CONTENT_LOOP_AUTOPILOT_WORKFLOW_TEMPLATES,
      ].map((template) => [template.id, template] as const),
    )(
      'does not run a copy of %s, which the platform runs itself (#14875)',
      async (id, template) => {
        const world = createWorld();
        world.addWorkflow({
          ...seeded,
          contentHash: getPlatformSeedContentHash(template),
          platformSeedKey: id,
        });

        await world.fire();

        expect(world.runs).toEqual([]);
        expect(world.failedRuns).toEqual([]);
        expect(world.crons.has(CRON_ID)).toBe(false);
        expect(world.workflows[0]).toMatchObject({
          executionCount: 0,
          isScheduleEnabled: true,
        });
      },
    );

    it('has a template with a cron to compare with', () => {
      expect(TEMPLATE.schedule).toBeTruthy();
      expect(CANONICAL_HASH).toMatch(/^sha256:v1:/);
      expect(getPlatformSeedContentHash(OTHER_TEMPLATE)).not.toBe(
        CANONICAL_HASH,
      );
    });

    it.each([
      ['nobody', null],
      ['somebody who left', person('stranger')],
    ])(
      'runs for the platform while it is unchanged, tied to %s',
      async (_who, actor) => {
        const world = createWorld();
        world.addWorkflow({ ...seeded, scheduleInitiatingActor: actor });

        await world.fire();

        expectRanAs(world, 'seed-user');
        // Nothing in the run claims that a person started it.
        expect(world.runs[0].metadata).toEqual({
          scheduledFireJobId: 'fire-1',
          triggeredBy: 'schedule',
        });
        expect(world.workflows[0].platformSeedKey).toBe(TEMPLATE.id);
      },
    );

    it.each([
      ['its graph was edited', { contentHash: 'sha256:v1:edited' }],
      ['its version has no hash', { contentHash: null }],
      ['it names another template', { platformSeedKey: OTHER_TEMPLATE.id }],
      ['it names no known template', { platformSeedKey: 'forged-key' }],
      ['it was moved to a brand', { brandId: 'brand-1' }],
      [
        'it was edited, even by a member',
        {
          contentHash: 'sha256:v1:edited',
          scheduleInitiatingActor: person('member-1'),
        },
      ],
    ])('is paused as an ordinary one when %s', async (_why, change) => {
      const world = createWorld();
      world.addWorkflow({ ...seeded, ...change });

      await world.fire();

      expectHeld(world, 'no longer matches its seeded platform template');
    });

    it('is paused but stays ours when a required input has no default', async () => {
      const world = createWorld();
      world.addWorkflow({
        ...seeded,
        inputVariables: [{ key: 'accountId', required: true }],
      });

      await world.fire();

      expect(world.runs).toEqual([]);
      expect(world.workflows).toMatchObject([
        { isScheduleEnabled: false, platformSeedKey: TEMPLATE.id },
      ]);
      expect(world.crons.size).toBe(0);
    });

    it('runs as its owner when self-hosted, also after an edit', async () => {
      deployment.isCloud = false;
      const world = createWorld();
      world.addWorkflow({ ...seeded, contentHash: 'sha256:v1:edited' });

      await world.fire();

      expectRanAs(world, 'seed-user');
    });

    it.each([true, false])(
      'stays ours and tied to nobody when a member saves its schedule (enabled: %s)',
      async (isEnabled) => {
        const world = createWorld();
        world.addWorkflow(seeded);

        await world.save('0 9 * * *', {
          isEnabled,
          principal: person('member-1'),
        });

        expect(world.workflows).toMatchObject([
          {
            isScheduleEnabled: isEnabled,
            platformSeedKey: TEMPLATE.id,
            schedule: '0 9 * * *',
            scheduleInitiatingActor: null,
          },
        ]);
      },
    );

    it('becomes the member’s own when they schedule it after an edit', async () => {
      const world = createWorld();
      world.addWorkflow({ ...seeded, contentHash: 'sha256:v1:edited' });

      await world.save('0 9 * * *', { principal: person('member-1') });

      expect(world.workflows).toMatchObject([
        {
          platformSeedKey: null,
          scheduleInitiatingActor: person('member-1'),
        },
      ]);
    });
  });

  describe('one that Genfeed set up before it was marked as such (#6689)', () => {
    const unmarked = {
      contentHash: CANONICAL_HASH,
      metadata: {
        sourceTemplateId: TEMPLATE.id,
        sourceType: 'seeded-template',
      },
      scheduleInitiatingActor: null,
      sourceTemplateId: TEMPLATE.id,
      userId: 'owner-1',
    };

    it.each([
      ['nobody', null],
      ['its owner', person('owner-1')],
    ])('is marked and runs while tied to %s', async (_who, actor) => {
      const world = createWorld();
      world.addWorkflow({ ...unmarked, scheduleInitiatingActor: actor });

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(world.workflows).toMatchObject([
        { platformSeedKey: TEMPLATE.id, scheduleInitiatingActor: null },
      ]);
    });

    it.each([
      ['was edited', { contentHash: 'sha256:v1:edited' }],
      [
        'only says which template it is',
        { metadata: { sourceTemplateId: TEMPLATE.id } },
      ],
      [
        'was created from the template by hand',
        { metadata: { ...unmarked.metadata, createdFrom: 'template' } },
      ],
      ['was moved to a brand', { brandId: 'brand-1' }],
      ['was installed by a member', { templateInstantiationKey: 'attempt-1' }],
      ['is not the owner’s', { userId: 'member-1' }],
    ])('is paused like any other when it %s', async (_why, change) => {
      const world = createWorld();
      world.addWorkflow({ ...unmarked, ...change });

      await world.fire();

      expectHeld(world, 'no authenticated actor');
    });

    it('is paused when its owner has left', async () => {
      const world = createWorld();
      world.addWorkflow(unmarked);
      world.members[0].isActive = false;

      await world.fire();

      expectHeld(world, 'no authenticated actor');
    });

    it('stays with the member who scheduled it', async () => {
      const world = createWorld();
      world.addWorkflow({
        ...unmarked,
        scheduleInitiatingActor: person('member-1'),
      });

      await world.fire();

      expectRanAs(world, 'member-1');
      expect(world.workflows[0].platformSeedKey).toBeNull();
    });

    it('stays with the API key of its owner', async () => {
      const world = createWorld();
      world.addWorkflow({
        ...unmarked,
        scheduleInitiatingActor: keyOf('owner-1'),
      });
      world.apiKeys[0].userId = 'owner-1';

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(world.workflows).toMatchObject([
        { platformSeedKey: null, scheduleInitiatingActor: keyOf('owner-1') },
      ]);
    });

    it.each([
      ['was edited', { contentHash: 'sha256:v1:edited' }],
      ['was moved to a brand', { brandId: 'brand-1' }],
      ['belongs to a member', { userId: 'member-1' }],
      ['was installed by a member', { templateInstantiationKey: 'attempt-1' }],
    ])('is marked although an older copy %s', async (_how, change) => {
      const world = createWorld();
      world.addWorkflow(unmarked);
      world.addWorkflow({
        ...unmarked,
        ...change,
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        id: 'older',
      });

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(world.workflows.map((row) => row.platformSeedKey)).toEqual([
        TEMPLATE.id,
        null,
      ]);
    });

    it('marks only the oldest copy', async () => {
      const world = createWorld();
      world.addWorkflow({
        ...unmarked,
        scheduleInitiatingActor: person('owner-1'),
      });
      world.addWorkflow({
        ...unmarked,
        createdAt: new Date('2026-08-01T00:00:00.000Z'),
        id: 'older',
      });

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(world.workflows.map((row) => row.platformSeedKey)).toEqual([
        null,
        null,
      ]);
    });

    it('is not marked over an edit that came in between', async () => {
      const world = createWorld();
      const row = world.addWorkflow({
        ...unmarked,
        scheduleInitiatingActor: person('owner-1'),
      });
      world.onQuery = (statement) => {
        if (statement === 'workflow.updateMany')
          row.currentVersionId = 'wf-1-version-2';
      };

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(row).toMatchObject({
        platformSeedKey: null,
        scheduleInitiatingActor: person('owner-1'),
      });
    });

    it('runs as the member who scheduled it in between', async () => {
      const world = createWorld();
      const row = world.addWorkflow(unmarked);
      world.onQuery = (statement) => {
        if (statement === 'workflow.updateMany')
          Object.assign(row, {
            scheduleInitiatingActor: person('member-1'),
            updatedAt: new Date(),
          });
      };

      await world.fire();

      expectRanAs(world, 'member-1');
      expect(row).toMatchObject({
        platformSeedKey: null,
        scheduleInitiatingActor: person('member-1'),
      });
    });

    it('is not paused when another fire marked it in between', async () => {
      const world = createWorld();
      const row = world.addWorkflow(unmarked);
      world.onQuery = (statement) => {
        if (statement === 'workflow.updateMany')
          row.platformSeedKey = TEMPLATE.id;
      };

      await world.fire();

      expectRanAs(world, 'owner-1');
    });

    it('still runs as its owner when it cannot be marked', async () => {
      const world = createWorld();
      world.addWorkflow({
        ...unmarked,
        scheduleInitiatingActor: person('owner-1'),
      });
      world.onQuery = (statement) => {
        if (statement === 'workflow.findMany')
          throw new Error('connection lost');
      };

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(world.workflows[0].platformSeedKey).toBeNull();
      expect(world.logs).toContainEqual({
        level: 'warn',
        message: expect.stringContaining('Could not reconcile'),
      });
    });

    it('is never marked when self-hosted', async () => {
      deployment.isCloud = false;
      const world = createWorld();
      world.addWorkflow(unmarked);

      await world.fire();

      expectRanAs(world, 'owner-1');
      expect(world.workflows[0].platformSeedKey).toBeNull();
    });
  });
});
