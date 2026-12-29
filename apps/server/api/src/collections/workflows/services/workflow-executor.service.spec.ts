import { AgentScopeContextService } from '@api/agent-context/agent-scope-context.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type {
  DelayResumeJobData,
  TriggerEvent,
} from '@api/collections/workflows/services/workflow-executor.types';
import {
  actionNode,
  createWorkflowRunWorld,
  link,
  stepNode,
  type WorkflowRunWorld,
} from '@api/collections/workflows/services/workflow-run.world.testing';
import { buildHiddenSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import {
  WorkflowExecutionStatus,
  WorkflowExecutionTrigger,
  WorkflowLifecycle,
  WorkflowStatus,
} from '@genfeedai/contracts';
import {
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
  SYSTEM_WORKFLOW_PRINCIPAL_ID,
  type ValidatedAgentScope,
} from '@genfeedai/contracts/interfaces';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const twoSteps = () =>
  createWorkflowRunWorld({
    edges: [link('draft', 'publish')],
    nodes: [actionNode('draft'), actionNode('publish', 'publish')],
  });

const runPinned = (
  { executor }: WorkflowRunWorld,
  { organizationId = 'org-1', versionId = 'version-1', key = '' } = {},
) =>
  executor.executePinnedManualWorkflow(
    'workflow-1',
    versionId,
    'user-1',
    organizationId,
    { ingredientId: 'ingredient-1' },
    { parentExecutionId: 'parent-1' },
    key || undefined,
  );

/** Fails the next write of the run row, once. */
const failNextRunUpdate = (world: WorkflowRunWorld, message: string) => {
  const fail = () => {
    world.events.clear();
    throw new Error(message);
  };
  world.events.set('workflowExecution.update', fail);
  world.events.set('workflowExecution.updateMany', fail);
};

describe('starting a manual run', () => {
  it('runs each step on the output of the one before and stores the outcome', async () => {
    const world = twoSteps();
    world.answers.set('draft', () => ({
      creditsUsed: 2,
      output: { draft: 'Ready to publish' },
    }));
    world.answers.set('publish', () => ({ creditsUsed: 1 }));
    const runIt = (topic: string) =>
      world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1', {
        topic,
      });

    const result = await runIt('launch');

    expect(result).toMatchObject({
      nodeResults: [
        { nodeId: 'draft', status: 'COMPLETED' },
        { nodeId: 'publish', status: 'COMPLETED' },
      ],
      status: WorkflowExecutionStatus.COMPLETED,
      totalCreditsUsed: 3,
    });
    expect(world.ran[1]?.inputs).toEqual({
      content: { draft: 'Ready to publish' },
    });
    expect(world.run()).toMatchObject({
      creditsUsed: 3,
      id: result.executionId,
      result: expect.objectContaining({ inputValues: { topic: 'launch' } }),
      organizationId: 'org-1',
      progress: 100,
      status: WorkflowExecutionStatus.COMPLETED,
      userId: 'user-1',
      workflowVersionId: 'version-1',
    });
    expect(world.workflow).toMatchObject({
      executionCount: 1,
      status: WorkflowStatus.COMPLETED,
    });
    expect(world.published.at(-1)).toMatchObject({
      kind: 'task',
      payload: [
        {
          progress: 100,
          resultId: result.executionId,
          status: 'completed',
          taskId: result.executionId,
        },
      ],
    });

    await runIt('second run');

    expect(world.rows('workflowExecution')).toHaveLength(2);
    expect(world.ran).toHaveLength(4);
    expect(world.workflow.executionCount).toBe(2);
  });

  it('records the result of a single step under its action, not the shared step type', async () => {
    const world = createWorkflowRunWorld({
      nodes: [
        actionNode('prompt', 'llm', {
          parameters: { prompt: 'Write a brief' },
        }),
      ],
    });

    await world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');

    expect(world.ran[0]?.node.config.parameters).toEqual({
      prompt: 'Write a brief',
    });
    expect(world.step('prompt')).toMatchObject({
      nodeType: 'llm',
      output: { from: 'prompt' },
      status: 'COMPLETED',
    });
  });

  it('does not start for a workflow of another organization', async () => {
    const world = twoSteps();

    await expect(
      world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-2'),
    ).rejects.toMatchObject({ status: 404 });

    expect(world.rows('workflowExecution')).toEqual([]);
    expect(world.ran).toEqual([]);
  });

  it('reports the existing run for a redelivered request instead of starting another', async () => {
    const world = twoSteps();
    const request = () =>
      world.executor.executeManualWorkflow(
        'workflow-1',
        'user-1',
        'org-1',
        {},
        undefined,
        WorkflowExecutionTrigger.API,
        undefined,
        'webhook:workflow-1:abc',
      );

    const first = await request();
    const second = await request();

    expect(second).toMatchObject({
      executionId: first.executionId,
      status: WorkflowExecutionStatus.COMPLETED,
      workflowId: 'workflow-1',
    });
    expect(world.run().idempotencyKey).toBe('webhook:workflow-1:abc');
    expect(world.rows('workflowExecution')).toHaveLength(1);
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });

  it('marks the run and its workflow failed when the run cannot start', async () => {
    const world = twoSteps();
    failNextRunUpdate(world, 'Failed to start execution');

    await expect(
      world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1'),
    ).rejects.toThrow('Failed to start execution');

    expect(world.run()).toMatchObject({
      error: 'Failed to start execution',
      status: WorkflowExecutionStatus.FAILED,
    });
    expect(world.workflow.status).toBe(WorkflowStatus.FAILED);
    expect(world.ran).toEqual([]);
  });

  it('reports the original failure when the workflow cannot be marked failed', async () => {
    const world = twoSteps();
    failNextRunUpdate(world, 'Replicate rejected the prompt');
    const failStart = world.events.get('workflowExecution.updateMany');
    world.events.set('workflow.update', () => {
      throw new Error('No record was found for an update');
    });
    world.events.set('workflowExecution.updateMany', (args) => {
      failStart?.(args);
    });

    await expect(
      world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1'),
    ).rejects.toThrow('Replicate rejected the prompt');
  });

  it('leaves the shared system workflow row untouched on a system action', async () => {
    const world = twoSteps();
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

    const result = await world.executor.executeManualWorkflowDocument(
      { ...world.workflow, currentVersion: world.version } as never,
      'user-1',
      'org-1',
      {},
      { canonicalId: 'generate-image', isSystemAction: true },
    );

    expect(result.status).toBe(WorkflowExecutionStatus.COMPLETED);
    expect(world.run().organizationId).toBe('org-1');
    expect(world.workflow).toEqual(before);
  });

  it('ends a run that can never go on with the reason it was given', async () => {
    const world = twoSteps();
    const stored = world.insert('workflowExecution', {
      organizationId: 'org-1',
      result: {},
      status: WorkflowExecutionStatus.RUNNING,
      userId: 'user-1',
      workflowId: 'workflow-1',
    });
    const ended = {
      error: 'Workflows is switched off.',
      status: WorkflowExecutionStatus.FAILED,
    };

    const result = await world.executor.failUnresumableExecution({
      errorMessage: ended.error,
      executionId: String(stored.id),
      organizationId: 'org-1',
      startedAt: new Date(),
      userId: 'user-1',
      workflowId: 'workflow-1',
    });

    expect(world.run()).toMatchObject(ended);
    expect(result).toMatchObject({ executionId: stored.id, ...ended });
  });
});

describe('running a pinned workflow version', () => {
  it('runs exactly that version, not the current one', async () => {
    const world = twoSteps();
    world.insert('workflowVersion', {
      ...world.version,
      graph: { edges: [], lockedNodeIds: [], nodes: [actionNode('newer')] },
      id: 'version-2',
      version: 2,
    });
    world.workflow.currentVersionId = 'version-2';

    const { execution, workflowLabel } = await runPinned(world);

    expect(world.ranIds()).toEqual(['draft', 'publish']);
    expect(workflowLabel).toBe('Launch posts');
    expect(world.run()).toMatchObject({
      id: execution.executionId,
      trigger: WorkflowExecutionTrigger.API,
      workflowVersionId: 'version-1',
    });
  });

  it.each([
    ['another version', { versionId: 'other-version' }],
    ['another organization', { organizationId: 'org-2' }],
  ])('refuses %s', async (_why, change) => {
    const world = twoSteps();

    await expect(runPinned(world, change)).rejects.toThrow(
      'is unavailable in organization',
    );

    expect(world.rows('workflowExecution')).toEqual([]);
  });

  it('refuses a new run of a retired workflow as a request error', async () => {
    const world = twoSteps();
    world.workflow.isDeleted = true;

    await expect(runPinned(world)).rejects.toMatchObject({ status: 400 });

    expect(world.rows('workflowExecution')).toEqual([]);
  });

  it('answers a repeated child run from the finished one under its key', async () => {
    const world = twoSteps();
    const key = 'workflow-for-each:stable-key';

    const first = await runPinned(world, { key });
    const second = await runPinned(world, { key });

    expect(second.execution).toMatchObject({
      executionId: first.execution.executionId,
      nodeResults: [
        { nodeId: 'draft', output: { from: 'draft' } },
        { nodeId: 'publish', output: { from: 'publish' } },
      ],
    });
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });
});

describe('a redelivered trigger (#14153)', () => {
  const event: TriggerEvent = {
    data: { postId: 'post-1' },
    organizationId: 'org-1',
    platform: 'twitter',
    type: 'mentionTrigger',
    userId: 'user-1',
  };
  const prefix = 'queued-trigger:workflow-execution:7:1800';
  const triggered = () =>
    createWorkflowRunWorld({
      edges: [link('listen', 'draft'), link('draft', 'publish')],
      nodes: [
        stepNode('listen', 'mentionTrigger'),
        actionNode('draft'),
        actionNode('publish', 'publish'),
      ],
      workflow: {
        lifecycle: WorkflowLifecycle.PUBLISHED,
        status: WorkflowStatus.ACTIVE,
      },
    });
  const deliver = (world: WorkflowRunWorld) =>
    world.executor.handleTriggerEvent(event, { idempotencyKeyPrefix: prefix });
  const actions = (world: WorkflowRunWorld) =>
    world.ranIds().filter((id) => id !== 'listen');

  /** The run a crashed worker left behind, its first action done. */
  function leftBehind(world: WorkflowRunWorld) {
    const run = world.insert('workflowExecution', {
      idempotencyKey: `${prefix}:workflow-1`,
      organizationId: 'org-1',
      result: {},
      startedAt: new Date(),
      status: WorkflowExecutionStatus.RUNNING,
      trigger: WorkflowExecutionTrigger.EVENT,
      userId: 'user-1',
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    });
    for (const [nodeId, nodeType] of [
      ['listen', 'mentionTrigger'],
      ['draft', 'llm'],
    ])
      world.insert('workflowExecutionNodeResult', {
        executionId: run.id,
        nodeId,
        nodeType,
        organizationId: 'org-1',
        output: {},
        status: 'completed',
      });
    return run;
  }

  it('gives a fresh run one key per workflow and reports it on redelivery', async () => {
    const world = triggered();

    const first = await deliver(world);
    const second = await deliver(world);

    expect(world.run().idempotencyKey).toBe(`${prefix}:workflow-1`);
    expect(world.rows('workflowExecution')).toHaveLength(1);
    expect(second[0]).toMatchObject({
      executionId: first[0]?.executionId,
      status: WorkflowExecutionStatus.COMPLETED,
    });
    expect(actions(world)).toEqual(['draft', 'publish']);
  });

  it('resumes the run a crashed worker left without repeating its steps', async () => {
    const world = triggered();
    const run = leftBehind(world);

    const results = await deliver(world);

    expect(results[0]?.executionId).toBe(run.id);
    expect(actions(world)).toEqual(['publish']);
    expect(world.rows('workflowExecution')).toHaveLength(1);
  });

  it('continues the keyed run of a manual document instead of creating another', async () => {
    const world = triggered();
    const run = leftBehind(world);

    const result = await world.executor.executeManualWorkflowDocument(
      { ...world.workflow, currentVersion: world.version } as never,
      'user-1',
      'org-1',
      {},
      undefined,
      WorkflowExecutionTrigger.API,
      String(run.idempotencyKey),
    );

    expect(result.executionId).toBe(run.id);
    expect(actions(world)).toEqual(['publish']);
    expect(world.rows('workflowExecution')).toHaveLength(1);
  });
});

describe('a held step claim', () => {
  it('reports when the lease of a running step ends, only to its organization', async () => {
    const world = twoSteps();
    const leaseExpiresAt = new Date('2030-01-01T00:00:00.000Z');
    world.insert('workflowNodeClaim', {
      executionId: 'exec-1',
      leaseExpiresAt,
      nodeId: 'publish',
      organizationId: 'org-1',
      status: 'running',
    });
    const held = (organizationId: string) =>
      world.executor.findHeldClaimExpiry({
        executionId: 'exec-1',
        organizationId,
      });

    await expect(held('org-1')).resolves.toEqual(leaseExpiresAt);
    await expect(held('org-2')).resolves.toBeNull();
  });
});

describe('a run started from an agent conversation', () => {
  async function conversation() {
    const world = createWorkflowRunWorld({
      brandId: 'brand-1',
      edges: [link('draft', 'wait'), link('wait', 'publish')],
      nodes: [
        actionNode('draft'),
        stepNode('wait', 'delay'),
        actionNode('publish', 'publish'),
      ],
    });
    world.answers.set('wait', () => ({
      output: {
        delayMs: 60_000,
        paused: true,
        resumeAt: new Date(Date.now() + 60_000).toISOString(),
      },
    }));
    world.insert('brand', { id: 'brand-1', organizationId: 'org-1' });
    const thread = world.insert('agentThread', {
      brandId: 'brand-1',
      contextVersion: 2,
      id: 'thread-1',
      organizationId: 'org-1',
      userId: 'user-1',
    });
    const executor = world.createExecutor(
      undefined,
      new AgentScopeContextService(
        world.prisma,
        createMockLogger(),
        new BrandAccessService(world.prisma),
      ),
    );
    const scope: ValidatedAgentScope = {
      brandId: 'brand-1',
      contextVersion: 2,
      isLegacyFallback: false,
      isVersionExplicit: true,
      organizationId: 'org-1',
      source: 'explicit',
      threadId: 'thread-1',
      userId: 'user-1',
    };
    const start = () =>
      executor.executeManualWorkflow(
        'workflow-1',
        'user-1',
        'org-1',
        {},
        undefined,
        undefined,
        scope,
      );
    return { executor, start, thread, world };
  }

  it('runs nothing once the conversation moved on', async () => {
    const { start, thread, world } = await conversation();
    thread.contextVersion = 3;

    await expect(start()).rejects.toMatchObject({ status: 409 });

    expect(world.rows('workflowExecution')).toEqual([]);
    expect(world.ran).toEqual([]);
  });

  it('checks the conversation again before a delayed run goes on', async () => {
    const { executor, start, thread, world } = await conversation();
    await start();
    thread.contextVersion = 3;

    await expect(
      executor.resumeAfterDelay(
        world.delayed[0]?.data as unknown as DelayResumeJobData,
      ),
    ).rejects.toMatchObject({ status: 409 });

    expect(world.ranIds()).toEqual(['draft', 'wait']);
  });
});

describe('a resumed delay', () => {
  it('keeps the estimate the run was given and queues its own next pause', async () => {
    const world = createWorkflowRunWorld({
      edges: [
        link('draft', 'wait'),
        link('wait', 'publish'),
        link('publish', 'again'),
        link('again', 'after'),
      ],
      nodes: [
        actionNode('draft'),
        stepNode('wait', 'delay'),
        actionNode('publish', 'publish'),
        stepNode('again', 'delay'),
        actionNode('after', 'publish'),
      ],
    });
    const pause = () => ({
      output: {
        delayMs: 60_000,
        paused: true,
        resumeAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    world.answers.set('wait', pause);
    world.answers.set('again', pause);
    await world.executor.executeManualWorkflow('workflow-1', 'user-1', 'org-1');
    world.run().estimatedDurationMs = 123_456;
    const before = world.published.length;

    await world.executor.resumeAfterDelay(
      world.delayed[0]?.data as unknown as DelayResumeJobData,
    );

    expect(JSON.stringify(world.published.slice(before))).toContain(
      '"estimatedDurationMs":123456',
    );
    expect(world.delayed[1]?.data).toMatchObject({
      delayNodeId: 'again',
      remainingNodeIds: ['after'],
      userId: 'user-1',
    });
    expect(world.run().status).toBe(WorkflowExecutionStatus.RUNNING);
    expect(world.ranIds()).not.toContain('after');
  });
});
