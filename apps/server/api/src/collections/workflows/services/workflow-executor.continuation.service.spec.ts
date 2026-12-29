import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.types';
import type { WorkflowReviewGateFeedbackService } from '@api/collections/workflows/services/workflow-review-gate-feedback.service';
import {
  actionNode,
  createWorkflowRunWorld,
  link,
  stepNode,
  type WorkflowRunWorld,
  type WorkflowRunWorldOptions,
} from '@api/collections/workflows/services/workflow-run.world.testing';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { WorkflowFundingAdmissionClosedException } from '@api/exceptions/business-logic.exception';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const event = (type = 'resume'): TriggerEvent => ({
  data: {},
  organizationId: 'org-1',
  platform: 'manual',
  type,
  userId: 'resumer',
});

const storedRun = (world: WorkflowRunWorld, columns: object = {}) =>
  world.insert('workflowExecution', {
    organizationId: 'org-1',
    result: {},
    startedAt: new Date('2026-01-01T00:00:00.000Z'),
    status: WorkflowExecutionStatus.FAILED,
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
    ...columns,
  });

/** A run whose second step failed; the first one is done. */
async function failedRun(options: WorkflowRunWorldOptions = {}) {
  const world = createWorkflowRunWorld({
    edges: [link('draft', 'publish')],
    // A transient failure of a step that is safe to repeat.
    nodes: [actionNode('draft'), actionNode('publish', 'article.review')],
    ...options,
  });
  world.answers.set('publish', () => {
    throw new Error('503 provider down');
  });
  await world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
  world.answers.delete('publish');
  return { runId: String(world.run().id), world };
}

const viaProvider = (world: WorkflowRunWorld, executionId: string) =>
  world.executor.continueProviderCallbackExecution({
    executionId,
    organizationId: 'org-1',
    workflowVersionId: 'version-1',
  });

const continueBy = (
  entrypoint: 'manual' | 'provider',
  world: WorkflowRunWorld,
  runId: string,
) =>
  entrypoint === 'manual'
    ? world.executor.continueExistingExecution(runId, event())
    : viaProvider(world, runId);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('continuing an existing run (#2359)', () => {
  it.each(['manual', 'provider'] as const)(
    'runs only the unfinished step, under the same run, on %s continuation',
    async (entrypoint) => {
      const { runId, world } = await failedRun();

      const result = await continueBy(entrypoint, world, runId);

      expect(result).toMatchObject({
        executionId: runId,
        status: WorkflowExecutionStatus.COMPLETED,
        workflowId: 'workflow-1',
      });
      expect(world.ranIds()).toEqual(['draft', 'publish', 'publish']);
      expect(world.rows('workflowExecution')).toHaveLength(1);
    },
  );

  it.each(['manual', 'provider'] as const)(
    'runs as the recorded actor, not the one asking, on %s continuation',
    async (entrypoint) => {
      const { runId, world } = await failedRun();
      const actor = ' recorded-actor ';
      world.addMember(actor);
      world.run().userId = actor;
      const before = world.published.length;

      await continueBy(entrypoint, world, runId);

      expect(world.ran.at(-1)?.actorUserId).toBe(actor);
      const said = JSON.stringify(world.published.slice(before));
      expect(said).toContain(actor);
      expect(said).not.toContain('resumer');
      expect(world.version.userId).toBe('user-1');
    },
  );

  it('re-enters a pending run under the same id', async () => {
    const world = createWorkflowRunWorld();
    const run = storedRun(world, { status: WorkflowExecutionStatus.PENDING });

    const result = await world.executor.continueExistingExecution(
      String(run.id),
      event(),
    );

    expect(result).toMatchObject({ executionId: run.id });
    expect(world.run().status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(world.ranIds()).toEqual(['draft']);
    expect(world.rows('workflowExecution')).toHaveLength(1);
  });

  it('refuses a provider callback for another workflow version', async () => {
    const { runId, world } = await failedRun();

    await expect(
      world.executor.continueProviderCallbackExecution({
        executionId: runId,
        organizationId: 'org-1',
        workflowVersionId: 'wrong-version',
      }),
    ).rejects.toThrow('does not match its immutable workflow version');

    expect(world.ranIds()).toEqual(['draft', 'publish']);
    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
  });

  it.each(['manual', 'provider'] as const)(
    'fails the run on %s continuation once its actor left the organization (#5892)',
    async (entrypoint) => {
      const world = createWorkflowRunWorld();
      const runId = String(
        storedRun(world, { status: WorkflowExecutionStatus.PENDING }).id,
      );
      world.member.isActive = false;

      const result = await continueBy(entrypoint, world, runId);

      expect(result).toMatchObject({
        error: expect.stringContaining('no longer an active member'),
        status: WorkflowExecutionStatus.FAILED,
      });
      expect(world.run().error).toBe(result.error);
      expect(world.ran).toEqual([]);
    },
  );

  it('stops a retried run whose actor lost the brand it is held to (#14732)', async () => {
    const world = createWorkflowRunWorld();
    Object.assign(world.member, {
      brands: [{ id: 'brand-kept' }],
      roleId: 'creator',
    });
    const run = storedRun(world, {
      result: { metadata: { brandLimit: ['brand-lost'] } },
      status: WorkflowExecutionStatus.PENDING,
    });
    vi.stubEnv('GENFEED_CLOUD', '1');

    const result = await world.executor.continueExistingExecution(
      String(run.id),
      event(),
    );

    expect(result.error).toContain('no longer has access to a brand');
    expect(result.status).toBe(WorkflowExecutionStatus.FAILED);
    expect(world.ran).toEqual([]);
  });

  it('fails a run whose stand-in lost the role, though still a member (#14652)', async () => {
    const world = createWorkflowRunWorld();
    world.member.roleId = 'creator';
    const run = storedRun(world, {
      result: { metadata: { actingForOwnerUserId: 'owner-1' } },
      status: WorkflowExecutionStatus.PENDING,
    });

    const result = await world.executor.continueExistingExecution(
      String(run.id),
      event(),
    );

    expect(result.status).toBe(WorkflowExecutionStatus.FAILED);
    expect(world.ran).toEqual([]);
  });

  it.each([undefined, null, 42, {}, '', '  \t'])(
    'blocks a continuation whose recorded actor is %j and changes nothing',
    async (actor) => {
      const world = createWorkflowRunWorld();
      const run = storedRun(world, { userId: actor });

      await expect(
        world.executor.continueExistingExecution(String(run.id), event()),
      ).rejects.toThrow(String(run.id));

      expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
      expect(world.ran).toEqual([]);
      expect(world.published).toEqual([]);
    },
  );

  it.each([
    ['is missing', 'missing-run', 'org-1'],
    ['belongs to another organization', undefined, 'org-2'],
  ])('answers with a failed shell when the run %s', async (_why, id, org) => {
    const world = createWorkflowRunWorld();
    const runId = id ?? String(storedRun(world).id);

    const result = await world.executor.continueExistingExecution(runId, {
      ...event(),
      organizationId: org,
    });

    expect(result).toMatchObject({
      executionId: runId,
      status: WorkflowExecutionStatus.FAILED,
      workflowId: '',
    });
    expect(world.ran).toEqual([]);
  });

  it('fails the run with the reason when its workflow was retired', async () => {
    const { runId, world } = await failedRun();
    Object.assign(world.run(), {
      completedAt: null,
      status: WorkflowExecutionStatus.RUNNING,
    });
    world.workflow.isDeleted = true;
    const reason =
      'Workflow workflow-1 is retired and cannot resume pinned version version-1';

    const result = await world.executor.continueExistingExecution(
      runId,
      event(),
    );

    expect(result).toMatchObject({
      error: reason,
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.run().error).toBe(reason);
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });

  it.each([
    WorkflowExecutionStatus.COMPLETED,
    WorkflowExecutionStatus.CANCELLED,
  ])('leaves a %s run alone', async (status) => {
    const world = createWorkflowRunWorld();
    const run = storedRun(world, { status });

    const result = await world.executor.continueExistingExecution(
      String(run.id),
      event(),
    );

    expect(result).toMatchObject({
      executionId: run.id,
      status,
      workflowId: 'workflow-1',
    });
    expect(world.ran).toEqual([]);
    expect(world.run().status).toBe(status);
    expect(world.rows('workflowExecution')).toHaveLength(1);
  });

  it('runs no step when the run is cancelled between the retry and its start', async () => {
    const { runId, world } = await failedRun();
    const cancel = () => {
      world.events.clear();
      Object.assign(world.run(), {
        completedAt: new Date(),
        status: WorkflowExecutionStatus.CANCELLED,
      });
    };
    world.events.set('workflowExecution.update', cancel);
    world.events.set('workflowExecution.updateMany', cancel);

    const result = await world.executor.continueExistingExecution(
      runId,
      event(),
    );

    expect(result).toMatchObject({
      executionId: runId,
      nodeResults: [],
      status: WorkflowExecutionStatus.CANCELLED,
    });
    expect(world.run().status).toBe(WorkflowExecutionStatus.CANCELLED);
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });
});

describe('a run that only lost its claim bookkeeping', () => {
  const CLAIM_ABORT =
    'prisma.workflowNodeClaim.findFirst(): 25P02 current transaction is aborted';
  const avatars = ['landscape', 'portrait'];

  function abortedRun(savedOutputs = 2) {
    const world = createWorkflowRunWorld({
      nodes: avatars.map((id) => stepNode(id, 'aiAvatarVideo')),
    });
    const run = storedRun(world, { error: CLAIM_ABORT, totalNodes: 2 });
    for (const nodeId of avatars.slice(0, savedOutputs)) {
      const columns = {
        executionId: run.id,
        nodeId,
        organizationId: 'org-1',
        output: { video: { id: `video-${nodeId}` } },
      };
      world.insert('workflowExecutionNodeResult', {
        ...columns,
        nodeType: 'aiAvatarVideo',
        status: WorkflowExecutionStatus.COMPLETED,
      });
      world.insert('workflowNodeClaim', { ...columns, status: 'completed' });
    }
    return { runId: String(run.id), world };
  }

  it('completes from the saved outputs without running a step', async () => {
    const { runId, world } = abortedRun();

    const result = await viaProvider(world, runId);

    expect(result).toMatchObject({
      error: undefined,
      status: WorkflowExecutionStatus.COMPLETED,
    });
    expect(world.run()).toMatchObject({
      error: null,
      status: WorkflowExecutionStatus.COMPLETED,
    });
    expect(world.ran).toEqual([]);
  });

  it.each([
    ['an output is missing', 1, false],
    ['a claim holds a different video', 2, true],
  ])('stays failed when %s', async (_why, saved, isClaimChanged) => {
    const { runId, world } = abortedRun(saved);
    const [claim] = world.rows('workflowNodeClaim');
    if (isClaimChanged && claim) claim.output = { video: { id: 'other' } };

    const result = await viaProvider(world, runId);

    expect(result).toMatchObject({
      error: CLAIM_ABORT,
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
    expect(world.ran).toEqual([]);
  });

  it.each([
    [2, 'completed', 'Verified all saved workflow outputs.'],
    [1, 'failed', 'Some outputs could not be verified. No steps were rerun.'],
  ])(
    'tells the person who resumes it what was verified (%s outputs saved)',
    async (saved, status, message) => {
      const { runId, world } = abortedRun(saved);
      const control = new WorkflowRunControlService(
        new WorkflowsService(world.prisma, createMockLogger(), {
          get: () => world.executor,
        } as unknown as ModuleRef),
        world.executor,
        world.executions,
      );

      await expect(
        control.resumeFromFailed('workflow-1', runId, 'user-1', 'org-1'),
      ).resolves.toEqual({
        message,
        runId,
        status: status.toUpperCase(),
      });
    },
  );
});

describe('retrying a failed run of an agent strategy', () => {
  async function strategyRun(isBudgetUsedUp = false) {
    const set = await failedRun();
    set.world.insert('agentStrategy', {
      config: {},
      id: 'strategy-1',
      organizationId: 'org-1',
      policies: {},
    });
    set.world.run().strategyId = 'strategy-1';
    if (isBudgetUsedUp) {
      const result = set.world.run().result as object;
      set.world.run().result = {
        ...result,
        inputValues: { request: { creditBudget: 0 } },
      };
    }
    return set;
  }

  it('tells the person who asked that the limit is reached, and runs nothing', async () => {
    const { runId, world } = await strategyRun(true);

    await expect(
      world.executor.continueExistingExecution(runId, event('resume')),
    ).rejects.toThrow("The run's own credit budget is used up.");

    expect(world.ranIds()).toEqual(['draft', 'publish']);
    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
  });

  it('leaves the run failed when a queue delivers it over the limit', async () => {
    const { runId, world } = await strategyRun(true);

    await expect(
      world.executor.continueExistingExecution(runId, event('manual')),
    ).resolves.toMatchObject({
      executionId: runId,
      status: WorkflowExecutionStatus.FAILED,
    });

    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });

  it('runs the retry the limits admit', async () => {
    const { runId, world } = await strategyRun();

    await expect(
      world.executor.continueExistingExecution(runId, event()),
    ).resolves.toMatchObject({ status: WorkflowExecutionStatus.COMPLETED });

    expect(world.ranIds()).toEqual(['draft', 'publish', 'publish']);
  });

  it('runs nothing when another retry reopened the run first', async () => {
    const { runId, world } = await strategyRun();
    const reopenElsewhere = () => {
      world.events.clear();
      world.run().status = WorkflowExecutionStatus.RUNNING;
    };
    world.events.set('workflowExecution.updateMany', reopenElsewhere);

    await expect(
      world.executor.continueExistingExecution(runId, event()),
    ).resolves.toMatchObject({ status: WorkflowExecutionStatus.RUNNING });

    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });

  it('closes a reopened run that breaks before its first step', async () => {
    const { runId, world } = await strategyRun();
    // A run stored before estimates were kept gets one while it is prepared.
    Object.assign(world.run(), { costEstimate: null, startedAt: null });
    world.events.set('workflowExecution.updateMany', (args) => {
      if ('costEstimate' in (args.data as object))
        throw new Error('database went away');
    });

    await expect(
      world.executor.continueExistingExecution(runId, event()),
    ).rejects.toThrow('database went away');

    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });
});

describe('a run whose funding closed while it waited (#14410)', () => {
  const funding = () => {
    /** Whether each resumed run was reopened for its unpaid steps. */
    const resumes: unknown[] = [];
    const state = { isClosed: false };
    const billing = {
      admitClaimedNode: async () => undefined,
      recordResume: async (...resume: unknown[]) => {
        resumes.push(resume);
      },
      renewAdmission: async () => {
        if (state.isClosed) throw new WorkflowFundingAdmissionClosedException();
      },
    };
    return { billing, resumes, state };
  };
  const fundedExecutor = (world: WorkflowRunWorld, billing: unknown) =>
    world.createExecutor(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      billing,
    );

  it('fails a delayed run before it starts another step', async () => {
    const world = createWorkflowRunWorld({
      edges: [link('wait', 'publish')],
      nodes: [stepNode('wait', 'delay'), actionNode('publish', 'publish')],
    });
    world.answers.set('wait', () => ({
      output: {
        delayMs: 60_000,
        paused: true,
        resumeAt: new Date().toISOString(),
      },
    }));
    const { billing, state } = funding();
    const executor = fundedExecutor(world, billing);
    await executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
    state.isClosed = true;

    const result = await executor.resumeAfterDelay(
      world.delayed[0]?.data as unknown as DelayResumeJobData,
    );

    expect(result).toMatchObject({
      error: expect.stringContaining('Workflow funding admission is closed'),
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.ranIds()).toEqual(['wait']);
  });

  it.each([
    ['resume', true],
    ['provider-callback', false],
  ])(
    'reopens a failed run for its unpaid steps only when a person asks (%s)',
    async (type, isReopened) => {
      const { runId, world } = await failedRun();
      const { billing, resumes } = funding();

      await fundedExecutor(world, billing).continueExistingExecution(
        runId,
        event(type),
      );

      expect(resumes).toEqual([[runId, 'org-1', isReopened]]);
    },
  );

  it('keeps the gate open and tells the reviewer what to do', async () => {
    const world = createWorkflowRunWorld({
      edges: [link('gate', 'publish')],
      nodes: [stepNode('gate', 'reviewGate'), actionNode('publish', 'publish')],
    });
    const { billing, state } = funding();
    const executor = fundedExecutor(world, billing);
    await executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
    state.isClosed = true;

    await expect(
      executor.submitReviewGateApproval(
        'workflow-1',
        String(world.run().id),
        'user-1',
        'org-1',
        'gate',
        true,
      ),
    ).rejects.toMatchObject({
      response: {
        detail: expect.stringContaining('start the workflow again'),
      },
    });

    expect(world.ran).toEqual([]);
    expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
    expect(world.step('gate')?.status).toBe(WorkflowExecutionStatus.RUNNING);
  });
});

describe('review gate decision feedback (#7340)', () => {
  async function gated() {
    const world = createWorkflowRunWorld({
      nodes: [stepNode('gate', 'reviewGate')],
    });
    const decisions: unknown[] = [];
    const executor = world.createExecutor(
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        recordDecision: async (decision: unknown) => {
          decisions.push(decision);
        },
      } as unknown as WorkflowReviewGateFeedbackService,
    );
    await executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
    const runId = String(world.run().id);
    const answer = (isApproved: boolean, reason?: string) =>
      executor.submitReviewGateApproval(
        'workflow-1',
        runId,
        'user-1',
        'org-1',
        'gate',
        isApproved,
        reason,
      );
    return { answer, decisions, executor, runId };
  }

  it('records a human decision once the gate is resolved, and only once', async () => {
    const { answer, decisions, runId } = await gated();

    await answer(false, 'Off brand');
    await expect(answer(true)).rejects.toMatchObject({ status: 400 });

    expect(decisions).toEqual([
      {
        executionId: runId,
        isApproved: false,
        nodeId: 'gate',
        organizationId: 'org-1',
        rejectionReason: 'Off brand',
        userId: 'user-1',
      },
    ]);
  });

  it('never records a timeout resolution', async () => {
    const { decisions, executor, runId } = await gated();

    await expect(
      executor.resolveTimedOutReviewGate('workflow-1', runId, 'org-1', 'gate'),
    ).resolves.toMatchObject({ resolution: 'rejected' });

    expect(decisions).toEqual([]);
  });
});
