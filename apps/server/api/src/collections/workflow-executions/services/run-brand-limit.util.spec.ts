import {
  LOST_RUN_BRANDS_MESSAGE,
  resolveRunBrandLimit,
  runUnderStoredBrandLimit,
  withRunBrandLimit,
  withStoredBrandLimit,
} from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { MemberRole, WorkflowExecutionTrigger } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  getFullBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** The workflow version was last saved by a key limited to `brand-1`. */
const prisma = asPrismaService({
  workflowVersion: {
    findFirst: async () => ({ graph: { brandLimit: ['brand-1'] } }),
  },
});

/** A manual run started while the given stored run is executing. */
function limitOfManualRunInside(outer: {
  inputValues?: Record<string, unknown>;
  trigger: WorkflowExecutionTrigger;
}) {
  const executions = { findOne: async () => outer };
  return runUnderStoredBrandLimit(
    executions as never,
    { executionId: 'outer-1', organizationId: 'org-1' },
    () =>
      resolveRunBrandLimit(prisma, 'org-1', {
        trigger: WorkflowExecutionTrigger.MANUAL,
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      }),
  );
}

describe('the brand limit of a manual run started by another run', () => {
  it.each([
    {
      name: 'a scheduled run',
      outer: { trigger: WorkflowExecutionTrigger.SCHEDULED },
    },
    {
      name: 'an event run',
      outer: { trigger: WorkflowExecutionTrigger.EVENT },
    },
    {
      name: 'an agent turn nobody asked for',
      outer: {
        inputValues: { request: { source: 'proactive' } },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
    {
      name: "a scheduled conversation's fire",
      outer: {
        inputValues: {
          request: {
            clientRequestId: 'scheduled-conversation:schedule-1:job-1',
          },
        },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
  ])('inside $name keeps the saving key to its brands', async ({ outer }) => {
    await expect(limitOfManualRunInside(outer)).resolves.toEqual({
      brandIds: ['brand-1'],
    });
  });

  it.each([
    {
      name: "a person's agent turn",
      outer: {
        inputValues: { request: { source: 'agent' } },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
    {
      name: "a scheduled conversation's Run now",
      outer: {
        inputValues: {
          request: {
            clientRequestId: 'scheduled-conversation:schedule-1:run-now:run-1',
          },
        },
        trigger: WorkflowExecutionTrigger.API,
      },
    },
  ])('inside $name follows that person', async ({ outer }) => {
    await expect(limitOfManualRunInside(outer)).resolves.toBeUndefined();
  });
});

describe('shared characters in a run', () => {
  const run = {
    trigger: WorkflowExecutionTrigger.SCHEDULED,
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };
  const savedWith = (limit: Record<string, unknown>) =>
    asPrismaService({
      workflow: { findFirst: async () => null },
      workflowVersion: { findFirst: async () => ({ graph: limit }) },
    });
  const byMember = {
    brandLimit: ['brand-1', 'brand-2'],
    brandLimitSharedCharactersIn: 'org-1',
  };
  /** Stores the limit of a new run and reads it back when the run executes. */
  const limitInside = async (prismaService: typeof prisma) => {
    const metadata = withStoredBrandLimit(
      {},
      await resolveRunBrandLimit(prismaService, 'org-1', run),
    );
    return runUnderStoredBrandLimit(
      { findOne: async () => ({ metadata }) } as never,
      { executionId: 'run-1', organizationId: 'org-1' },
      async () => {
        const limit = getFullBrandLimit();
        return [limit?.brandIds, limit?.sharedCharactersIn];
      },
    );
  };

  it('stay with what a member or a limited key saves', async () => {
    await expect(limitInside(savedWith(byMember))).resolves.toEqual([
      ['brand-1', 'brand-2'],
      'org-1',
    ]);
  });

  it('stay left out of what a limited key saved without them', async () => {
    await expect(
      limitInside(savedWith({ brandLimit: ['brand-1'] })),
    ).resolves.toEqual([['brand-1'], undefined]);
    await expect(
      runWithBrandLimit(['brand-1'], () => limitInside(savedWith(byMember))),
    ).resolves.toEqual([['brand-1'], undefined]);
  });

  it('do not appear in a run that started without them', async () => {
    const started = { metadata: withStoredBrandLimit({}, { brandIds: ['b'] }) };
    const limit = await runWithBrandLimit(
      ['b'],
      () =>
        runUnderStoredBrandLimit(
          { findOne: async () => started } as never,
          { executionId: 'run-1', organizationId: 'org-1' },
          async () => getFullBrandLimit(),
        ),
      'org-1',
    );

    expect(limit?.brandIds).toEqual(['b']);
    expect(limit?.sharedCharactersIn).toBeUndefined();
  });

  it('are added for the limited key a queued turn acts for', async () => {
    const forKey = asPrismaService({
      apiKey: {
        findFirst: async () => ({ metadata: { allowedBrandIds: ['brand-1'] } }),
      },
      workflowVersion: { findFirst: async () => null },
    });

    await expect(
      resolveRunBrandLimit(forKey, 'org-1', {
        ...run,
        inputValues: { request: { initiatingPrincipal: { apiKeyId: 'key' } } },
        trigger: WorkflowExecutionTrigger.API,
      }),
    ).resolves.toEqual({ brandIds: ['brand-1'], sharedCharactersIn: 'org-1' });
  });
});

describe('the brands of a run whose starter lost some since', () => {
  beforeEach(() => vi.stubEnv('GENFEED_CLOUD', '1'));
  afterEach(() => vi.unstubAllEnvs());

  /** The brands a run held to brand-1 and brand-2 works in when it starts. */
  const brandsAtStart = (
    member: { brandIds?: string[]; role: MemberRole } | null,
    heldByUserId: string | undefined = 'user-1',
  ) => {
    const readMember = vi.fn(
      async (_query: { where: { organizationId: string; userId: string } }) =>
        member && {
          brands: (member.brandIds ?? []).map((id) => ({ id })),
          role: { key: member.role },
        },
    );
    const metadata = withStoredBrandLimit(
      {},
      {
        brandIds: ['brand-1', 'brand-2'],
        heldByUserId,
        sharedCharactersIn: 'org-1',
      },
    );
    const work = vi.fn(async () => getFullBrandLimit()?.brandIds);
    return {
      readMember,
      started: runUnderStoredBrandLimit(
        {
          findOne: async () => ({ metadata }),
          prisma: asPrismaService({ member: { findFirst: readMember } }),
        } as never,
        { executionId: 'run-1', organizationId: 'org-1' },
        work,
      ),
      work,
    };
  };

  it('are only those they still have', async () => {
    const { readMember, started } = brandsAtStart({
      brandIds: ['brand-2', 'brand-3'],
      role: MemberRole.CREATOR,
    });

    await expect(started).resolves.toEqual(['brand-2']);
    expect(readMember.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: 'org-1',
      userId: 'user-1',
    });
  });

  it.each([
    [
      'has other brands now',
      { brandIds: ['brand-3'], role: MemberRole.CREATOR },
    ],
    ['has no brand now', { brandIds: [], role: MemberRole.CREATOR }],
    ['left the organization', null],
  ])('stop the run when that person %s', async (_name, member) => {
    const { started, work } = brandsAtStart(member);

    await expect(started).rejects.toThrow(LOST_RUN_BRANDS_MESSAGE);
    expect(work).not.toHaveBeenCalled();
  });

  it('stay as they were for an owner, whose key had the limit', async () => {
    const { started } = brandsAtStart({ role: MemberRole.OWNER });

    await expect(started).resolves.toEqual(['brand-1', 'brand-2']);
  });

  it('are not checked against anybody when nobody is recorded', async () => {
    const { started } = brandsAtStart(null, '');

    await expect(started).resolves.toEqual(['brand-1', 'brand-2']);
  });
});

describe('a run an owner or admin starts, when their role changed since', () => {
  beforeEach(() => vi.stubEnv('GENFEED_CLOUD', '1'));
  afterEach(() => vi.unstubAllEnvs());

  type StarterRow = { brandIds?: string[]; role: MemberRole } | null;

  /** Stores the run while `queued` is the member, starts it with `started`. */
  const brandsAtStart = async (
    queued: StarterRow,
    started: StarterRow,
    {
      metadata = {},
      trigger = WorkflowExecutionTrigger.API,
      workflowBrandId = null,
    }: {
      metadata?: Record<string, unknown>;
      trigger?: WorkflowExecutionTrigger;
      workflowBrandId?: string | null;
    } = {},
  ) => {
    let row = queued;
    const forStarter = asPrismaService({
      member: {
        findFirst: async () =>
          row && {
            brands: (row.brandIds ?? []).map((id) => ({ id })),
            role: { key: row.role },
          },
      },
      workflow: {
        findFirst: async () => ({
          brandId: workflowBrandId,
          platformSeedKey: 'seed',
        }),
      },
      workflowVersion: { findFirst: async () => null },
    });
    const run = {
      trigger,
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    };
    const stored = await withRunBrandLimit(
      forStarter,
      { organizationId: 'org-1', userId: 'user-1' },
      run,
      metadata,
    );
    row = started;
    return runUnderStoredBrandLimit(
      {
        findOne: async () => ({ ...run, metadata: stored }),
        prisma: forStarter,
      } as never,
      { executionId: 'run-1', organizationId: 'org-1' },
      async () => getFullBrandLimit()?.brandIds ?? 'every brand',
    );
  };
  const owner = { role: MemberRole.OWNER };
  const creator = { brandIds: ['brand-1'], role: MemberRole.CREATOR };

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'reaches every brand while they are still %s',
    async (role) => {
      await expect(brandsAtStart({ role }, { role })).resolves.toBe(
        'every brand',
      );
    },
  );

  it('is held to the brands their new role has', async () => {
    await expect(
      brandsAtStart(owner, creator, { workflowBrandId: 'brand-1' }),
    ).resolves.toEqual(['brand-1']);
  });

  it.each([
    ['have no brand now', { ...creator, brandIds: [] }, {}],
    ['left the organization', null, {}],
    [
      'lost the brand of the run',
      creator,
      { metadata: { brandId: 'brand-2' }, workflowBrandId: 'brand-1' },
    ],
    ['lost the brand of the workflow', creator, { workflowBrandId: 'brand-2' }],
  ])('does not start when they %s', async (_name, started, run) => {
    await expect(brandsAtStart(owner, started, run)).rejects.toThrow(
      LOST_RUN_BRANDS_MESSAGE,
    );
  });

  it('does not follow the member behind a run nobody starts by hand', async () => {
    await expect(
      brandsAtStart(owner, creator, {
        trigger: WorkflowExecutionTrigger.SCHEDULED,
      }),
    ).resolves.toBe('every brand');
  });

  it('is left alone when the starter had no membership to lose', async () => {
    await expect(brandsAtStart(null, null)).resolves.toBe('every brand');
  });

  it('never takes the starter from what the caller sent', async () => {
    await expect(
      brandsAtStart(null, creator, {
        metadata: { everyBrandHeldByUserId: 'user-1' },
      }),
    ).resolves.toBe('every brand');
  });

  it('is recorded on the run it creates', async () => {
    let created: { result?: unknown } = {};
    const service = new WorkflowExecutionsService(
      asPrismaService({
        member: {
          findFirst: async () => ({ role: { key: MemberRole.OWNER } }),
        },
        workflow: { findFirst: async () => ({ platformSeedKey: 'seed' }) },
        workflowExecution: {
          create: async ({ data }: { data: { result: unknown } }) => {
            created = data;
            return { id: 'run-1', ...data };
          },
        },
        workflowVersion: { findFirst: async () => null },
      }),
      createMockLogger() as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await service.createExecution('user-1', 'org-1', {
      trigger: WorkflowExecutionTrigger.API,
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    });

    expect(created.result).toMatchObject({
      metadata: { everyBrandHeldByUserId: 'user-1' },
    });
  });
});
