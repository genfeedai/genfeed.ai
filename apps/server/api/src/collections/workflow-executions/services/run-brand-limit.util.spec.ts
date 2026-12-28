import {
  LOST_RUN_BRANDS_MESSAGE,
  resolveRunBrandLimit,
  runUnderStoredBrandLimit,
  withStoredBrandLimit,
} from '@api/collections/workflow-executions/services/run-brand-limit.util';
import { MemberRole, WorkflowExecutionTrigger } from '@genfeedai/contracts';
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
