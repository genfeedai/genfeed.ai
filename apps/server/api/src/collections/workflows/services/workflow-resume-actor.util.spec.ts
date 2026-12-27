import {
  isResumeRefusalMessage,
  requireRecordedWorkflowActor,
  WorkflowActorMembershipVerifier,
} from '@api/collections/workflows/services/workflow-resume-actor.util';
import { SYSTEM_WORKFLOW_PRINCIPAL_ID } from '@api/collections/workflows/system-workflow.contract';
import { MemberRole, WorkflowExecutionStatus } from '@genfeedai/contracts';
import {
  getBrandLimit,
  runWithBrandLimit,
} from '@libs/prisma/brand-limit.context';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('requireRecordedWorkflowActor', () => {
  it.each([undefined, null, 42, {}, [], '', ' \t\n'])(
    'blocks an invalid recorded actor %j with the execution identity',
    (actor) => {
      expect(() =>
        requireRecordedWorkflowActor('execution-corrupt', actor),
      ).toThrow(
        'Workflow execution execution-corrupt has no recorded actor; resume is blocked.',
      );
    },
  );

  it.each(['opaque-user-id', ' recorded-actor ', SYSTEM_WORKFLOW_PRINCIPAL_ID])(
    'preserves a nonempty opaque actor byte for byte: %s',
    (actor) => {
      expect(requireRecordedWorkflowActor('execution-valid', actor)).toBe(
        actor,
      );
    },
  );
});

describe('WorkflowActorMembershipVerifier', () => {
  const build = (member: unknown) => {
    const findFirst = vi.fn().mockResolvedValue(member);
    return {
      findFirst,
      verifier: new WorkflowActorMembershipVerifier({
        member: { findFirst },
      } as never),
    };
  };

  it('scopes the lookup to an active, non-deleted member of the organization', async () => {
    const { findFirst, verifier } = build({ id: 'member-1' });
    await expect(verifier.isActiveMember('org-1', 'user-1')).resolves.toBe(
      true,
    );
    expect(findFirst).toHaveBeenCalledWith({
      select: { id: true },
      where: {
        isActive: true,
        isDeleted: false,
        organizationId: 'org-1',
        userId: 'user-1',
      },
    });
  });

  it('denies an actor with no active membership in the organization', async () => {
    const { verifier } = build(null);
    await expect(verifier.isActiveMember('org-1', 'removed')).resolves.toBe(
      false,
    );
  });

  it('denies a blank organization without querying', async () => {
    const { findFirst, verifier } = build({ id: 'member-1' });
    await expect(verifier.isActiveMember(' ', 'user-1')).resolves.toBe(false);
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('treats the hidden system principal as a platform actor, not a member', async () => {
    const { findFirst, verifier } = build(null);
    await expect(
      verifier.isActiveMember('org-1', SYSTEM_WORKFLOW_PRINCIPAL_ID),
    ).resolves.toBe(true);
    expect(findFirst).not.toHaveBeenCalled();
  });
});

describe('WorkflowActorMembershipVerifier.findResumeRefusal', () => {
  const LOST = /no longer has access to a brand this run works in/;

  beforeEach(() => vi.stubEnv('GENFEED_CLOUD', '1'));
  afterEach(() => vi.unstubAllEnvs());

  const refusalFor = (
    current: {
      brandIds: string[];
      role?: MemberRole;
      workflowBrandId?: string;
    },
    run: {
      metadata?: Record<string, unknown>;
      status?: WorkflowExecutionStatus;
      userId?: string;
    },
  ) => {
    const { brandIds, role = MemberRole.CREATOR, workflowBrandId } = current;
    const verifier = new WorkflowActorMembershipVerifier({
      member: {
        findFirst: async () => ({
          // As the database answers: only the brands the caller may read.
          brands: brandIds
            .filter((id) => getBrandLimit()?.includes(id) ?? true)
            .map((id) => ({ id })),
          id: 'member-1',
          role: { key: role },
        }),
      },
      workflow: {
        findFirst: async () => ({ brandId: workflowBrandId ?? null }),
      },
    } as never);
    return verifier.findResumeRefusal(
      {
        id: 'run-1',
        metadata: run.metadata,
        status: (run.status ?? WorkflowExecutionStatus.RUNNING) as never,
        workflowId: 'workflow-1',
      },
      'org-1',
      run.userId ?? 'user-1',
    );
  };

  it.each([
    ['the only brand stored on the run', { brandLimit: ['brand-a'] }],
    ['one of two brands', { brandLimit: ['brand-a', 'brand-b'] }],
    ['the brand the run was started for', { brandId: 'brand-a' }],
  ])('refuses a run whose actor lost %s', async (_what, metadata) => {
    const refusal = await refusalFor({ brandIds: ['brand-b'] }, { metadata });
    expect(refusal).toMatch(LOST);
    expect(isResumeRefusalMessage(refusal)).toBe(true);
  });

  it('refuses a run whose actor lost the brand of the workflow', async () => {
    await expect(
      refusalFor({ brandIds: ['brand-b'], workflowBrandId: 'brand-a' }, {}),
    ).resolves.toMatch(LOST);
  });

  it('refuses a former admin who is now a member without the brand', async () => {
    await expect(
      refusalFor({ brandIds: [], workflowBrandId: 'brand-a' }, {}),
    ).resolves.toMatch(LOST);
  });

  it('lets a run continue while its brands are still assigned', async () => {
    await expect(
      refusalFor(
        { brandIds: ['brand-a', 'brand-b'], workflowBrandId: 'brand-a' },
        { metadata: { brandId: 'brand-a', brandLimit: ['brand-a'] } },
      ),
    ).resolves.toBeUndefined();
  });

  it.each([MemberRole.OWNER, MemberRole.ADMIN])(
    'lets the run of an %s held to a key continue',
    async (role) => {
      await expect(
        refusalFor(
          { brandIds: [], role },
          { metadata: { brandId: 'brand-a', brandLimit: ['brand-a'] } },
        ),
      ).resolves.toBeUndefined();
    },
  );

  it('lets every run continue on a self-hosted install', async () => {
    vi.stubEnv('GENFEED_CLOUD', '');
    await expect(
      refusalFor({ brandIds: [] }, { metadata: { brandId: 'brand-a' } }),
    ).resolves.toBeUndefined();
  });

  it('lets the hidden system principal continue in any brand', async () => {
    await expect(
      refusalFor(
        { brandIds: [] },
        {
          metadata: { brandId: 'brand-a' },
          userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        },
      ),
    ).resolves.toBeUndefined();
  });

  it('holds a run that has not begun to its stored brands only', async () => {
    const status = WorkflowExecutionStatus.PENDING;
    await expect(
      refusalFor(
        { brandIds: ['brand-b'], workflowBrandId: 'brand-a' },
        { status },
      ),
    ).resolves.toBeUndefined();
    await expect(
      refusalFor(
        { brandIds: ['brand-b'] },
        { metadata: { brandLimit: ['brand-a'] }, status },
      ),
    ).resolves.toMatch(LOST);
  });

  it('answers about the actor, not about the reviewer who approves', async () => {
    await expect(
      runWithBrandLimit(['brand-b'], () =>
        refusalFor(
          { brandIds: ['brand-a', 'brand-b'] },
          { metadata: { brandLimit: ['brand-a'] } },
        ),
      ),
    ).resolves.toBeUndefined();
  });
});
