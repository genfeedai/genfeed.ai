import { AgentScopeContextService } from '@api/agent-context/agent-scope-context.service';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowExecutionController } from '@api/collections/workflows/controllers/workflow-execution.controller';
import { WorkflowExecutionAuthorizationService } from '@api/collections/workflows/services/workflow-execution-authorization.service';
import type { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import {
  actionNode,
  createWorkflowRunWorld,
  link,
  stepNode,
  type WorkflowRunWorldOptions,
} from '@api/collections/workflows/services/workflow-run.world.testing';
import { WorkflowRunControlService } from '@api/collections/workflows/services/workflow-run-control.service';
import { WorkflowRunVariationsService } from '@api/collections/workflows/services/workflow-run-variations.service';
import { WorkflowsService } from '@api/collections/workflows/services/workflows.service';
import { buildSystemWorkflowMetadata } from '@api/collections/workflows/system-workflow.contract';
import { IngredientCategory } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { ModuleRef } from '@nestjs/core';
import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const request = {} as Request;
const user = { organizationId: 'org-1', userId: 'user-1' } as unknown as User;
const stranger = {
  organizationId: 'org-1',
  userId: 'user-2',
} as unknown as User;
const outsider = {
  organizationId: 'org-2',
  userId: 'user-1',
} as unknown as User;
const thread = { expectedContextVersion: 4, threadId: 'thread-1' };

/** The controller on the real workflow services. */
function createController(options: WorkflowRunWorldOptions = {}) {
  const world = createWorkflowRunWorld(options);
  const logger = createMockLogger();
  const agentScope = new AgentScopeContextService(
    world.prisma,
    logger,
    new BrandAccessService(world.prisma),
  );
  const executor = world.createExecutor(undefined, agentScope);
  const workflows = new WorkflowsService(world.prisma, logger, {
    get: () => executor,
  } as unknown as ModuleRef);
  /** The runs the funding service was asked to price. */
  const quoted: unknown[] = [];
  const admissionPlan = {
    quoteRun: async (input: unknown) => {
      quoted.push(input);
      return { breakdown: [{ credits: 40, nodeId: 'image' }] };
    },
  } as unknown as WorkflowGenerationAdmissionPlanService;
  const controller = new WorkflowExecutionController(
    workflows,
    new WorkflowRunControlService(
      workflows,
      executor,
      world.executions,
      {
        getOrganizationCreditsBalance: async () => 30,
      } as unknown as CreditsUtilsService,
      admissionPlan,
    ),
    new WorkflowExecutionAuthorizationService(world.prisma, agentScope),
    executor,
    world.executions,
    logger,
    admissionPlan,
    new WorkflowRunVariationsService(world.prisma),
  );
  const locked = async () =>
    (await workflows.findOne({ id: 'workflow-1', organizationId: 'org-1' }))
      ?.lockedNodeIds ?? [];
  return { controller, locked, quoted, world };
}

/** A workflow of one brand, and the caller's conversation about that brand. */
function createBrandController(options: WorkflowRunWorldOptions = {}) {
  const set = createController({ brandId: 'brand-1', ...options });
  for (const id of ['brand-1', 'brand-2'])
    set.world.insert('brand', { id, organizationId: 'org-1' });
  const conversation = set.world.insert('agentThread', {
    brandId: 'brand-1',
    contextVersion: 4,
    id: 'thread-1',
    organizationId: 'org-1',
    userId: 'user-1',
  });
  return { ...set, conversation };
}

const twoSteps = {
  edges: [link('draft', 'publish')],
  nodes: [actionNode('draft'), actionNode('publish', 'publish')],
};

describe('locking workflow steps', () => {
  it('locks and unlocks the steps the owner names', async () => {
    const { controller, locked } = createController(twoSteps);
    const patch = (dto: { lock?: string[]; unlock?: string[] }) =>
      controller.patchNodes(request, 'workflow-1', dto, user);

    await patch({ lock: ['draft', 'publish'] });
    expect(await locked()).toEqual(['draft', 'publish']);

    await patch({ unlock: ['draft'] });
    expect(await locked()).toEqual(['publish']);

    const unchanged = await patch({});
    expect(await locked()).toEqual(['publish']);
    expect(unchanged.data).toMatchObject({ id: 'workflow-1' });
  });

  it.each([
    ['another member', stranger],
    ['another organization', outsider],
  ])('answers not found to %s and locks nothing', async (_who, caller) => {
    const { controller, locked } = createController(twoSteps);

    await expect(
      controller.patchNodes(request, 'workflow-1', { lock: ['draft'] }, caller),
    ).rejects.toMatchObject({ status: 404 });

    expect(await locked()).toEqual([]);
  });

  it('refuses to change a system workflow', async () => {
    const { controller, locked } = createController({
      ...twoSteps,
      workflow: {
        metadata: {
          systemWorkflow: buildSystemWorkflowMetadata({
            canonicalId: 'system.publish',
            sourceIssue: 1,
            version: 1,
          }),
        },
      },
    });

    await expect(
      controller.patchNodes(request, 'workflow-1', { lock: ['draft'] }, user),
    ).rejects.toMatchObject({ status: 403 });

    expect(await locked()).toEqual([]);
  });
});

describe('running a workflow from the canvas', () => {
  it('runs every step with the supplied values and answers with the stored run', async () => {
    const { controller, world } = createController({
      inputVariables: [{ key: 'visualAngle', type: 'text' }],
    });

    const response = await controller.execute(
      request,
      'workflow-1',
      { debugMode: true, inputValues: { visualAngle: 'high angle' } },
      user,
    );

    expect(world.ranIds()).toEqual(['draft']);
    expect(response.data).toMatchObject({ id: world.run().id });
    expect(world.run()).toMatchObject({
      organizationId: 'org-1',
      result: {
        inputValues: { visualAngle: 'high angle' },
        metadata: { debugMode: true },
      },
      status: 'COMPLETED',
      userId: 'user-1',
    });
  });

  it('runs only the selected steps, with the values supplied for them', async () => {
    const { controller, world } = createController({
      inputVariables: [{ key: 'visualAngle', type: 'text' }],
      nodes: [actionNode('draft'), actionNode('publish', 'publish')],
    });

    const response = await controller.execute(
      request,
      'workflow-1',
      {
        inputValues: { visualAngle: 'low angle' },
        selectedNodeIds: ['publish'],
      },
      user,
    );

    expect(world.ranIds()).toEqual(['publish']);
    expect(JSON.stringify(world.run())).toContain('low angle');
    expect(response.data).toMatchObject({ id: world.run().id });
  });

  it('runs for a conversation that is up to date with the workflow brand', async () => {
    const { controller, world } = createBrandController();

    await controller.execute(request, 'workflow-1', thread, user);

    expect(world.ranIds()).toEqual(['draft']);
    expect(world.run()).toMatchObject({
      result: {
        metadata: {
          agentScope: { brandId: 'brand-1', threadId: 'thread-1' },
        },
      },
    });
  });

  it.each([
    [
      'the conversation moved on',
      { expectedContextVersion: 3, threadId: 'thread-1' },
      409,
    ],
    ['no version is given', { threadId: 'thread-1' }, 400],
    [
      'the conversation is unknown',
      { expectedContextVersion: 4, threadId: 'thread-2' },
      404,
    ],
  ])('runs nothing when %s', async (_why, context, status) => {
    const { controller, world } = createBrandController();

    await expect(
      controller.execute(request, 'workflow-1', context, user),
    ).rejects.toMatchObject({ status });

    expect(world.ranIds()).toEqual([]);
    expect(world.rows('workflowExecution')).toEqual([]);
  });

  it('runs nothing for a conversation about another brand', async () => {
    const { controller, conversation, world } = createBrandController();
    conversation.brandId = 'brand-2';

    await expect(
      controller.execute(request, 'workflow-1', thread, user),
    ).rejects.toMatchObject({ status: 403 });

    expect(world.ranIds()).toEqual([]);
  });
});

describe('resuming a failed run', () => {
  async function failedRun() {
    // A transient failure of a step that is safe to repeat.
    const set = createBrandController({
      ...twoSteps,
      nodes: [actionNode('draft'), actionNode('publish', 'article.review')],
    });
    set.world.answers.set('publish', () => {
      throw new Error('503 provider down');
    });
    await set.controller.execute(request, 'workflow-1', {}, user);
    set.world.answers.delete('publish');
    return { ...set, runId: String(set.world.run().id) };
  }

  it('continues the same run for a conversation that is up to date', async () => {
    const { controller, runId, world } = await failedRun();

    const response = await controller.resumeExecution(
      'workflow-1',
      runId,
      thread,
      user,
    );

    expect(response.data).toMatchObject({ runId, status: 'COMPLETED' });
    expect(world.ranIds()).toEqual(['draft', 'publish', 'publish']);
    expect(world.rows('workflowExecution')).toHaveLength(1);
  });

  it('leaves the run failed when the conversation may not act on it', async () => {
    const { controller, conversation, runId, world } = await failedRun();
    conversation.userId = 'user-2';

    await expect(
      controller.resumeExecution('workflow-1', runId, thread, user),
    ).rejects.toMatchObject({ status: 404 });

    expect(world.run().status).toBe('FAILED');
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });
});

describe('answering a review gate', () => {
  async function waitingRun() {
    const set = createBrandController({
      edges: [link('draft', 'gate', 'caption'), link('gate', 'publish')],
      nodes: [
        actionNode('draft'),
        stepNode('gate', 'reviewGate'),
        actionNode('publish', 'publish'),
      ],
    });
    await set.controller.execute(request, 'workflow-1', {}, user);
    const runId = String(set.world.run().id);
    const approve = (dto = {}, caller = user) =>
      set.controller.submitApproval(
        'workflow-1',
        runId,
        { approved: true, nodeId: 'gate', ...dto },
        caller,
      );
    return { ...set, approve, runId };
  }

  it('records the reviewer and lets the run go on', async () => {
    const { approve, runId, world } = await waitingRun();
    expect(world.ranIds()).toEqual(['draft']);

    const response = await approve();

    expect(response.data).toMatchObject({
      approvedBy: 'user-1',
      executionId: runId,
      nodeId: 'gate',
      status: 'approved',
    });
    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });

  it('ends the run without publishing when the reviewer rejects it', async () => {
    const { approve, world } = await waitingRun();

    const response = await approve({
      approved: false,
      rejectionReason: 'off brand',
    });

    expect(response.data).toMatchObject({
      rejectionReason: 'off brand',
      status: 'rejected',
    });
    expect(world.run()).toMatchObject({ error: 'off brand', status: 'FAILED' });
    expect(world.ranIds()).toEqual(['draft']);
  });

  it('refuses a second answer as the request it is, not as a server fault', async () => {
    const { approve, world } = await waitingRun();
    await approve();

    await expect(approve()).rejects.toMatchObject({ status: 400 });

    expect(world.ranIds()).toEqual(['draft', 'publish']);
  });

  it('keeps another organization from answering', async () => {
    const { approve, world } = await waitingRun();

    await expect(approve({}, outsider)).rejects.toMatchObject({ status: 404 });

    expect(world.ranIds()).toEqual(['draft']);
  });

  it('takes no answer from a conversation that moved on', async () => {
    const { approve, world } = await waitingRun();

    await expect(
      approve({ expectedContextVersion: 3, threadId: 'thread-1' }),
    ).rejects.toMatchObject({ status: 409 });

    expect(world.ranIds()).toEqual(['draft']);
  });
});

describe('reading the variations of a run', () => {
  async function variationRun() {
    const set = createController({
      nodes: ['own', 'foreign', 'broken'].map((id, index) =>
        actionNode(id, 'llm', { variationIndex: index + 1 }),
      ),
    });
    for (const [id, organizationId] of [
      ['img-1', 'org-1'],
      ['img-2', 'org-2'],
    ])
      set.world.insert('ingredient', {
        category: IngredientCategory.IMAGE,
        id,
        organizationId,
      });
    set.world.answers.set('own', () => ({ output: { ingredientId: 'img-1' } }));
    set.world.answers.set('foreign', () => ({
      output: { ingredientId: 'img-2' },
    }));
    set.world.answers.set('broken', () => {
      throw new Error('provider down');
    });
    await set.controller.execute(request, 'workflow-1', {}, user);
    return { ...set, runId: String(set.world.run().id) };
  }

  it('returns each variation with its status and only assets of the organization', async () => {
    const { controller, runId } = await variationRun();

    const { data } = await controller.getRunVariations(
      'workflow-1',
      runId,
      user,
    );

    expect(data).toMatchObject({
      available: 3,
      runId,
      variations: [
        { assetId: 'img-1', status: 'completed', variationIndex: 1 },
        { status: 'completed', variationIndex: 2 },
        { error: 'provider down', status: 'failed', variationIndex: 3 },
      ],
    });
    expect(JSON.stringify(data)).not.toContain('img-2');
  });

  it.each([
    ['for another organization', 'workflow-1', outsider],
    ['under another workflow', 'workflow-2', user],
  ])('answers not found %s', async (_why, workflowId, caller) => {
    const { controller, runId } = await variationRun();

    await expect(
      controller.getRunVariations(workflowId, runId, caller),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('answers not found when the workflow declares no variations', async () => {
    const { controller, world } = createController();
    await controller.execute(request, 'workflow-1', {}, user);

    await expect(
      controller.getRunVariations('workflow-1', String(world.run().id), user),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe('estimating the credits of a run', () => {
  const images = {
    brandId: 'brand-1',
    nodes: [actionNode('image', 'imageGen'), actionNode('draft')],
  };

  it('prices the chosen steps for the caller and the scopes of their API key', async () => {
    const { controller, quoted } = createController(images);

    const { data } = await controller.getCreditsEstimate(
      'workflow-1',
      { nodeIds: ['image'] },
      {
        ...user,
        apiKeyId: 'key-1',
        scopes: ['workflows:read'],
      } as unknown as User,
    );

    expect(data).toMatchObject({
      availableCredits: 30,
      hasInsufficientCredits: true,
      totalCredits: 40,
    });
    expect(quoted).toMatchObject([
      {
        actorScopes: ['workflows:read'],
        actorUserId: 'user-1',
        apiKeyId: 'key-1',
        organizationId: 'org-1',
        selection: { requestedNodeIds: ['image'] },
      },
    ]);
  });

  it('prices the inputs a run is about to start with', async () => {
    const { controller, quoted } = createController(images);

    await controller.getCreditsEstimateForInputs(
      'workflow-1',
      { inputValues: { count: 2 }, selectedNodeIds: ['image'] },
      user,
    );

    expect(quoted).toMatchObject([
      {
        selection: { requestedNodeIds: ['image'] },
        trigger: { data: { count: 2 } },
      },
    ]);
  });

  it("does not price another organization's workflow", async () => {
    const { controller, quoted } = createController(images);

    await expect(
      controller.getCreditsEstimate('workflow-1', {}, outsider),
    ).rejects.toMatchObject({ status: 404 });

    expect(quoted).toEqual([]);
  });
});
