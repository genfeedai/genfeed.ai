import { ReviewGateNotificationService } from '@api/collections/workflows/services/review-gate-notification.service';
import {
  actionNode,
  createWorkflowRunWorld,
  link,
  stepNode,
} from '@api/collections/workflows/services/workflow-run.world.testing';
import { buildHiddenSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import {
  ActivityKey,
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowStatus,
} from '@genfeedai/contracts';
import {
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { HttpService } from '@nestjs/axios';
import type { ModuleRef } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const SLIDES = [1, 2, 3].map((n) => `https://cdn.example/slide-${n}.png`);

type GateOptions = {
  config?: Record<string, unknown>;
  isLastStep?: boolean;
  media?: unknown;
  refresh?: (urls: string[]) => Promise<string[]>;
};

/** A run waiting at its review gate, with the real notifier. */
async function waitingRun({
  config = {},
  isLastStep = false,
  media = SLIDES,
  refresh,
}: GateOptions = {}) {
  const world = createWorkflowRunWorld({
    edges: [
      link('images', 'gate', 'media'),
      link('writer', 'gate', 'caption'),
      ...(isLastStep ? [] : [link('gate', 'publish', 'media')]),
    ],
    nodes: [
      actionNode('images'),
      actionNode('writer'),
      stepNode('gate', 'reviewGate', config),
      ...(isLastStep ? [] : [actionNode('publish', 'publish')]),
    ],
  });
  world.answers.set('images', () => ({ output: media }));
  world.answers.set('writer', () => ({ output: 'shot list' }));
  /** The review requests recorded for the bell and its channels. */
  const requests: Array<Record<string, unknown>> = [];
  /** The review tasks that were closed. */
  const closed: unknown[] = [];
  const hooks: { onTaskClose?: () => void } = {};
  const notifier = new ReviewGateNotificationService(
    createMockLogger(),
    world.prisma,
    {
      record: async (request: Record<string, unknown>) => {
        requests.push(request);
      },
    } as unknown as ActivityRecorderService,
    {} as HttpService,
    {
      get: () => ({
        closeReviewed: async (...task: unknown[]) => {
          closed.push(task);
          hooks.onTaskClose?.();
        },
        create: async () => ({ id: 'task-1' }),
      }),
    } as unknown as ModuleRef,
  );
  const executor = world.createExecutor(
    notifier,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    refresh ? { refresh } : undefined,
  );
  await executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
  const runId = String(world.run().id);
  const answer = (
    isApproved: boolean,
    { by = 'reviewer-1', reason }: { by?: string; reason?: string } = {},
  ) =>
    executor.submitReviewGateApproval(
      'workflow-1',
      runId,
      by,
      'org-1',
      'gate',
      isApproved,
      reason,
    );
  const expire = () =>
    executor.resolveTimedOutReviewGate('workflow-1', runId, 'org-1', 'gate');
  /** The stored metadata of the run. */
  const metadata = () =>
    (world.run().result as { metadata: Record<string, unknown> }).metadata;
  /** The open gate, or null once it is resolved. */
  const gate = () =>
    metadata().pendingApproval as Record<string, unknown> | null;
  return {
    answer,
    closed,
    executor,
    expire,
    gate,
    hooks,
    metadata,
    requests,
    runId,
    world,
  };
}

const published = (world: { ranIds: () => string[] }) =>
  world.ranIds().includes('publish');

describe('waiting at a review gate', () => {
  it('tells the owner a review is waiting when the step names no channel', async () => {
    const { gate, requests, runId, world } = await waitingRun();

    expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
    expect(published(world)).toBe(false);
    expect(gate()).toMatchObject({ nodeId: 'gate', inputCaption: 'shot list' });
    expect(requests).toMatchObject([
      {
        entityId: runId,
        key: ActivityKey.WORKFLOW_REVIEW_REQUESTED,
        organizationId: 'org-1',
        userId: 'user-1',
        value: 'Launch posts',
      },
    ]);
  });
});

describe('answering a review gate', () => {
  it('previews the first media item and hands all of them on with the caption', async () => {
    const { answer, gate, world } = await waitingRun();
    expect(gate()?.inputMedia).toBe(SLIDES[0]);

    await answer(true);

    expect(world.step('gate')?.output).toMatchObject({
      caption: 'shot list',
      inputMedia: SLIDES[0],
      inputMediaUrls: SLIDES,
      media: SLIDES,
      outputCaption: 'shot list',
      outputMedia: SLIDES,
    });
    expect(world.ran.at(-1)).toMatchObject({
      inputs: { media: SLIDES },
      nodeId: 'publish',
    });
    expect(world.run().status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(gate()).toBeNull();
  });

  it('does not answer a run through a workflow it does not belong to', async () => {
    const { executor, gate, runId, world } = await waitingRun();
    world.insert('workflow', { ...world.workflow, id: 'workflow-2' });

    await expect(
      executor.submitReviewGateApproval(
        'workflow-2',
        runId,
        'reviewer-1',
        'org-1',
        'gate',
        true,
      ),
    ).rejects.toMatchObject({
      message: expect.stringContaining(`Execution ${runId}`),
      status: 404,
    });

    expect(gate()).toMatchObject({ nodeId: 'gate' });
    expect(published(world)).toBe(false);
  });

  it('fails the run with the reason of a rejection', async () => {
    const { answer, gate, metadata, world } = await waitingRun();

    const result = await answer(false, { reason: 'not good enough' });

    expect(result).toMatchObject({
      rejectionReason: 'not good enough',
      status: 'rejected',
    });
    expect(world.step('gate')).toMatchObject({
      error: 'not good enough',
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.run()).toMatchObject({
      error: 'not good enough',
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(metadata().lastApproval).toMatchObject({
      approved: false,
      approvedBy: 'reviewer-1',
    });
    expect(published(world)).toBe(false);
    expect(gate()).toBeNull();
  });

  it.each(['human', 'timeout'] as const)(
    'runs the rest as the recorded actor after a %s approval, which names its own reviewer',
    async (reviewer) => {
      const { answer, expire, metadata, world } = await waitingRun({
        config: { autoApproveIfNoResponse: true },
      });
      const actor = ' recorded-review-actor ';
      world.addMember(actor);
      world.run().userId = actor;

      if (reviewer === 'human') await answer(true);
      else await expire();

      expect(world.ran.at(-1)).toMatchObject({
        actorUserId: actor,
        nodeId: 'publish',
      });
      expect(metadata().lastApproval).toMatchObject({
        approvedBy: reviewer === 'human' ? 'reviewer-1' : 'system',
      });
      expect(world.workflow.userId).toBe('user-1');
    },
  );

  it('signs the approved media again when the review outlived its presigned URLs', async () => {
    const url = 'https://bucket.s3.us-west-1.amazonaws.com/cover.jpg';
    const stale = `${url}?X-Amz-Signature=old`;
    const fresh = `${url}?X-Amz-Signature=new`;
    const { answer, world } = await waitingRun({
      media: [stale],
      refresh: async (urls) =>
        urls.map((given) => (given === stale ? fresh : given)),
    });

    await answer(true);

    expect(world.step('gate')?.output).toMatchObject({ outputMedia: [fresh] });
    expect(world.ran.at(-1)?.inputs).toEqual({ media: [fresh] });
  });

  it('keeps an explicit audio type through a decision', async () => {
    const audioUrl = 'https://cdn.example/extensionless-background';
    const { answer, world } = await waitingRun({
      media: { audioUrl, id: 'background' },
    });

    await answer(false);

    expect(world.step('gate')?.output).toMatchObject({ inputType: 'audio' });
  });

  it.each([undefined, null, 42, {}, '', '  \t'])(
    'blocks an approval whose recorded actor is %j and leaves the gate open',
    async (actor) => {
      const { answer, gate, runId, world } = await waitingRun();
      world.run().userId = actor;

      await expect(answer(true)).rejects.toThrow(runId);

      expect(gate()).toMatchObject({ nodeId: 'gate' });
      expect(gate()).not.toHaveProperty('resolutionClaim');
      expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
      expect(published(world)).toBe(false);
    },
  );

  it('reports a damaged actor to the timeout sweep instead of skipping the run', async () => {
    const { expire, gate, runId, world } = await waitingRun();
    world.run().userId = null;

    await expect(expire()).rejects.toThrow(runId);

    expect(gate()).toMatchObject({ nodeId: 'gate' });
    expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
  });

  it('refuses both a reviewer and the sweep while another resolver holds the gate', async () => {
    const { answer, expire, gate, world } = await waitingRun();
    const held = { claimToken: 'other', expiresAtMs: Date.now() + 60_000 };
    Object.assign(gate() ?? {}, { resolutionClaim: held });

    await expect(answer(false)).rejects.toMatchObject({ status: 400 });
    await expect(expire()).resolves.toBeNull();

    expect(gate()?.resolutionClaim).toEqual(held);
    expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
    expect(world.step('gate')?.status).toBe(WorkflowExecutionStatus.RUNNING);
  });

  it.each(['human', 'timeout'] as const)(
    'resolves the gate once when the %s gets there first and the other follows',
    async (winner) => {
      const { answer, closed, expire, hooks, world } = await waitingRun({
        config: { notifyChannels: ['task-inbox'] },
      });
      const resolve = {
        human: () => answer(false),
        timeout: () => expire(),
      };
      const loser = winner === 'human' ? 'timeout' : 'human';
      let late: Promise<unknown> = Promise.resolve();
      // The winner holds the gate by now and has not finished the run yet.
      hooks.onTaskClose = () => {
        hooks.onTaskClose = undefined;
        late = resolve[loser]().then(
          (value) => ({ value }),
          (error: { status?: number }) => ({ status: error.status }),
        );
      };

      await resolve[winner]();

      expect(await late).toEqual(
        loser === 'timeout' ? { value: null } : { status: 400 },
      );
      expect(closed).toHaveLength(1);
      expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
    },
  );

  it('answers a retired workflow as a request error and takes no claim', async () => {
    const { answer, gate, world } = await waitingRun();
    world.workflow.isDeleted = true;

    await expect(answer(true)).rejects.toMatchObject({
      message:
        'Workflow workflow-1 is retired and cannot resume pinned version version-1',
      status: 400,
    });

    expect(gate()).not.toHaveProperty('resolutionClaim');
    expect(published(world)).toBe(false);
  });

  it('frees the gate when finishing the run fails, so that it can be answered again', async () => {
    const { answer, gate, world } = await waitingRun();
    const fail = () => {
      throw new Error('temporary finalizer failure');
    };
    world.events.set('workflowExecution.update', fail);
    world.events.set('workflowExecution.updateMany', fail);

    await expect(answer(false)).rejects.toThrow('temporary finalizer failure');

    expect(gate()).toMatchObject({ nodeId: 'gate' });
    expect(gate()).not.toHaveProperty('resolutionClaim');

    world.events.clear();
    await answer(false);
    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
  });

  it.each([
    ['approved', true, WorkflowExecutionStatus.COMPLETED],
    ['rejected', false, WorkflowExecutionStatus.FAILED],
  ])(
    'closes the inbox task in the organization of the run when an expired gate is %s',
    async (resolution, isAutoApproved, status) => {
      const { closed, expire, runId, world } = await waitingRun({
        config: {
          autoApproveIfNoResponse: isAutoApproved,
          notifyChannels: ['task-inbox'],
        },
      });

      await expect(expire()).resolves.toEqual({
        executionId: runId,
        nodeId: 'gate',
        resolution,
      });

      expect(closed).toEqual([['org-1', 'task-1', isAutoApproved]]);
      expect(world.run().status).toBe(status);
    },
  );
});

describe('a recorded actor who was removed from the organization (#5892)', () => {
  it('fails the run and denies the approval without running the next step', async () => {
    const { answer, gate, world } = await waitingRun();
    world.member.isActive = false;

    await expect(answer(true)).rejects.toMatchObject({ status: 403 });

    expect(world.run()).toMatchObject({
      error: expect.stringContaining('no longer an active member'),
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(gate()).toBeNull();
    expect(published(world)).toBe(false);
  });

  it('fails the run instead of approving it on timeout', async () => {
    const { expire, runId, world } = await waitingRun({
      config: { autoApproveIfNoResponse: true },
    });
    world.member.isActive = false;

    await expect(expire()).resolves.toEqual({
      executionId: runId,
      nodeId: 'gate',
      resolution: 'rejected',
    });

    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
    expect(published(world)).toBe(false);
  });

  it('still lets a reviewer reject the paused run', async () => {
    const { answer } = await waitingRun();

    await expect(
      answer(false, { reason: 'not good enough' }),
    ).resolves.toMatchObject({
      rejectionReason: 'not good enough',
      status: 'rejected',
    });
  });
});

describe('the workflow a reviewed run leaves behind', () => {
  it.each([
    ['approved', WorkflowExecutionTrigger.SCHEDULED, WorkflowStatus.ACTIVE],
    ['refused', WorkflowExecutionTrigger.SCHEDULED, WorkflowStatus.ACTIVE],
    ['refused', WorkflowExecutionTrigger.EVENT, WorkflowStatus.ACTIVE],
    ['refused', WorkflowExecutionTrigger.MANUAL, WorkflowStatus.FAILED],
    ['approved', WorkflowExecutionTrigger.MANUAL, WorkflowStatus.COMPLETED],
  ])(
    'after a draft is %s in a %s run, the workflow is %s',
    async (decision, trigger, status) => {
      const { answer, world } = await waitingRun({ isLastStep: true });
      world.run().trigger = trigger;

      await answer(decision === 'approved');

      expect(world.workflow.status).toBe(status);
    },
  );

  it('stays active for the next schedule after a review nobody answered', async () => {
    const { expire, world } = await waitingRun({ isLastStep: true });
    world.run().trigger = WorkflowExecutionTrigger.SCHEDULED;

    await expire();

    expect(world.run().status).toBe(WorkflowExecutionStatus.FAILED);
    expect(world.workflow.status).toBe(WorkflowStatus.ACTIVE);
  });

  it.each([
    ['approved', true, WorkflowExecutionStatus.COMPLETED],
    ['refused', false, WorkflowExecutionStatus.FAILED],
  ])(
    'leaves a shared system workflow of Genfeed alone when one run of it is %s',
    async (_decision, isApproved, status) => {
      const { answer, gate, metadata, world } = await waitingRun({
        isLastStep: true,
      });
      metadata().isSystemAction = true;
      const owned = {
        organizationId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
        userId: SYSTEM_WORKFLOW_PRINCIPAL_ID,
      };
      Object.assign(world.version, owned);
      Object.assign(world.workflow, {
        ...owned,
        metadata: {
          sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
          systemWorkflow: buildHiddenSystemWorkflowMetadata({
            canonicalId: 'generate-image',
            sourceIssue: 1,
            version: 1,
          }),
        },
      });
      const before = { ...world.workflow };

      await expect(answer(isApproved)).resolves.toMatchObject({
        status: isApproved ? 'approved' : 'rejected',
      });

      expect(world.run().status).toBe(status);
      expect(gate()).toBeNull();
      expect(world.workflow).toEqual(before);
    },
  );
});
