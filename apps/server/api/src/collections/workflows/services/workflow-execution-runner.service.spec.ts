import type { DelayResumeJobData } from '@api/collections/workflows/services/workflow-executor.types';
import {
  actionNode,
  createWorkflowRunWorld,
  link,
  stepNode,
} from '@api/collections/workflows/services/workflow-run.world.testing';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

/** A run that drafted, paused on a delay and queued its own resume. */
async function pausedRun({ brandId }: { brandId?: string } = {}) {
  const world = createWorkflowRunWorld({
    brandId,
    edges: [link('draft', 'wait'), link('wait', 'publish')],
    nodes: [
      actionNode('draft'),
      stepNode('wait', 'delay'),
      actionNode('publish', 'publish'),
    ],
    workflow: {
      metadata: { credits: { reservationId: 'hold-1', reservedCredits: 50 } },
    },
  });
  world.answers.set('draft', () => ({ creditsUsed: 7 }));
  world.answers.set('wait', () => ({
    output: {
      delayMs: 60_000,
      paused: true,
      resumeAt: new Date(Date.now() + 60_000).toISOString(),
    },
  }));
  /** The settlements of the credits held for the whole clip chain. */
  const settled: unknown[] = [];
  /** The funding renewals, and anything else a test records, in order. */
  const steps: string[] = [];
  const funding = { isClosed: false };
  const executor = world.createExecutor(
    undefined,
    undefined,
    undefined,
    undefined,
    {
      settleClipChainReservation: async (settlement: unknown) => {
        settled.push(settlement);
      },
    },
    {
      admitClaimedNode: async () => undefined,
      recordResume: async () => undefined,
      renewAdmission: async (executionId: string, organizationId: string) => {
        if (funding.isClosed) throw new Error('Funding is closed');
        steps.push(`renew ${executionId} ${organizationId}`);
      },
    },
  );
  await executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
  const job = world.delayed[0]?.data as unknown as DelayResumeJobData;
  const before = world.published.length;
  return {
    executor,
    funding,
    job,
    /** What the screens were told after the pause. */
    said: () => JSON.stringify(world.published.slice(before)),
    settled,
    steps,
    world,
  };
}

const RUN_FAILED = {
  error: 'Funding is closed',
  status: WorkflowExecutionStatus.FAILED,
};

describe('resuming a delayed workflow run', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('renews the funding before the next step, as the delay may outlast it', async () => {
    const { executor, job, steps, world } = await pausedRun();
    world.answers.set('publish', () => {
      steps.push('publish');
      return {};
    });

    const result = await executor.resumeAfterDelay(job);

    expect(steps).toEqual([`renew ${job.executionId} org-1`, 'publish']);
    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(world.run().status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(world.workflow.status).toBe(WorkflowStatus.COMPLETED);
    expect(world.ranIds()).toEqual(['draft', 'wait', 'publish']);
  });

  it('records that the delay is over before the run goes on (#14345)', async () => {
    const { executor, job, world } = await pausedRun();
    let delayStep: Record<string, unknown> = {};
    world.answers.set('publish', () => {
      delayStep = { ...world.step('wait') };
      return {};
    });

    await executor.resumeAfterDelay(job);

    expect(delayStep.status).toBe('COMPLETED');
    expect(delayStep.output).not.toHaveProperty('paused');
  });

  it('runs, settles and reports as the recorded actor, not the one on the queued job', async () => {
    const { executor, job, said, settled, world } = await pausedRun();
    const actor = ' recorded-delay-actor ';
    world.addMember(actor);
    world.run().userId = actor;
    const queued = {
      ...job,
      triggerEvent: { ...job.triggerEvent, userId: 'queue-event-actor' },
      userId: 'queue-actor',
    };

    await executor.resumeAfterDelay(queued);

    expect(world.ran.at(-1)).toMatchObject({
      actorUserId: actor,
      nodeId: 'publish',
    });
    expect(settled).toMatchObject([{ actorUserId: actor }]);
    expect(said()).toContain(actor);
    expect(said()).not.toContain('queue-');
    expect(queued.triggerEvent.userId).toBe('queue-event-actor');
    expect(world.workflow.userId).toBe('user-1');
    expect(world.version.userId).toBe('user-1');
  });

  it.each([undefined, null, 42, {}, '', '  \t'])(
    'blocks a resume whose recorded actor is %j and leaves the run as it is',
    async (actor) => {
      const { executor, job, said, settled, steps, world } = await pausedRun();
      world.run().userId = actor;

      await expect(executor.resumeAfterDelay(job)).rejects.toThrow(
        job.executionId,
      );

      expect(world.ranIds()).toEqual(['draft', 'wait']);
      expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
      expect(steps).toEqual([]);
      expect(settled).toEqual([]);
      expect(said()).toBe('[]');
    },
  );

  it('does not resume a run through another organization', async () => {
    const { executor, job, steps, world } = await pausedRun();

    await expect(
      executor.resumeAfterDelay({
        ...job,
        organizationId: 'org-2',
        triggerEvent: { ...job.triggerEvent, organizationId: 'org-2' },
      }),
    ).rejects.toThrow(job.executionId);

    expect(world.ranIds()).toEqual(['draft', 'wait']);
    expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
    expect(steps).toEqual([]);
  });

  it('fails the run of an actor who was removed from the organization (#5892)', async () => {
    const { executor, job, settled, steps, world } = await pausedRun();
    world.member.isActive = false;

    const result = await executor.resumeAfterDelay(job);

    expect(result).toMatchObject({
      error: expect.stringContaining('no longer an active member'),
      status: WorkflowExecutionStatus.FAILED,
      totalCreditsUsed: 7,
    });
    expect(world.run()).toMatchObject({
      error: result.error,
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.ranIds()).toEqual(['draft', 'wait']);
    expect(steps).toEqual([]);
    expect(settled).toEqual([
      {
        actorUserId: 'user-1',
        actualCredits: 7,
        organizationId: 'org-1',
        reservationId: 'hold-1',
        reservedCredits: 50,
      },
    ]);
  });

  it('stops before funding or running anything when the actor lost the brand (#14732)', async () => {
    const { executor, job, steps, world } = await pausedRun({
      brandId: 'brand-lost',
    });
    Object.assign(world.member, {
      brands: [{ id: 'brand-kept' }],
      roleId: 'creator',
    });
    vi.stubEnv('GENFEED_CLOUD', '1');

    const result = await executor.resumeAfterDelay(job);

    expect(result).toMatchObject({
      error: expect.stringContaining('no longer has access to a brand'),
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(steps).toEqual([]);
    expect(world.ranIds()).toEqual(['draft', 'wait']);
  });

  it('fails the run and its workflow when the resume breaks, and settles what the steps spent', async () => {
    const { executor, funding, job, said, settled, world } = await pausedRun();
    funding.isClosed = true;

    const result = await executor.resumeAfterDelay(job);

    expect(result).toMatchObject({ ...RUN_FAILED, totalCreditsUsed: 7 });
    expect(world.run()).toMatchObject(RUN_FAILED);
    expect(world.workflow.status).toBe(WorkflowStatus.FAILED);
    expect(world.ranIds()).toEqual(['draft', 'wait']);
    expect(settled).toMatchObject([
      { actualCredits: 7, actorUserId: 'user-1' },
    ]);
    expect(said()).toContain('"status":"failed"');
    expect(said()).toContain('Funding is closed');
  });

  it.each([
    [WorkflowExecutionTrigger.EVENT, WorkflowStatus.ACTIVE],
    [WorkflowExecutionTrigger.SCHEDULED, WorkflowStatus.ACTIVE],
    [WorkflowExecutionTrigger.MANUAL, WorkflowStatus.FAILED],
  ])(
    'leaves the workflow of a resumed %s run that breaks %s (#14337)',
    async (trigger, expected) => {
      const { executor, funding, job, world } = await pausedRun();
      world.run().trigger = trigger;
      funding.isClosed = true;

      await executor.resumeAfterDelay(job);

      expect(world.workflow.status).toBe(expected);
    },
  );

  it('fails the run and settles its credits when the pinned version is gone', async () => {
    const { executor, job, settled, world } = await pausedRun();
    world.version.workflowId = 'workflow-2';

    const result = await executor.resumeAfterDelay(job);

    expect(result).toMatchObject({
      error: 'Workflow workflow-1 not found for delay resume',
      status: WorkflowExecutionStatus.FAILED,
      totalCreditsUsed: 7,
    });
    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
    expect(settled).toMatchObject([{ actualCredits: 7 }]);
  });

  it('fails the run with the reason when its workflow was retired', async () => {
    const { executor, job, world } = await pausedRun();
    world.workflow.isDeleted = true;
    const reason =
      'Workflow workflow-1 is retired and cannot resume pinned version version-1';

    const result = await executor.resumeAfterDelay(job);

    expect(result).toMatchObject({
      error: reason,
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.run()).toMatchObject({
      error: reason,
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.ranIds()).toEqual(['draft', 'wait']);
  });

  it.each([
    WorkflowExecutionStatus.CANCELLED,
    WorkflowExecutionStatus.COMPLETED,
  ])(
    'runs nothing for a run that settled as %s while it waited (#14337)',
    async (status) => {
      const { executor, job, steps, world } = await pausedRun();
      Object.assign(world.run(), { completedAt: new Date(), status });

      const result = await executor.resumeAfterDelay(job);

      expect(result.status).toBe(status);
      expect(world.run().status).toBe(status);
      expect(world.ranIds()).toEqual(['draft', 'wait']);
      expect(steps).toEqual([]);
    },
  );
});
