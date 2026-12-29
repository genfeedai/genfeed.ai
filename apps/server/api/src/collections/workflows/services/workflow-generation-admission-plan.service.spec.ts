import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import type { WorkflowMediaAllocationInput } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { fixedStepCredits } from '@api/collections/workflows/utils/workflow-fixed-price-step.util';
import { captureWorkflowGenerationAdmissionSource } from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import { projectWorkflowAdmissionExecutable } from '@api/collections/workflows/utils/workflow-generation-admission-source.util';
import { createInitialWorkflowNodeState } from '@api/collections/workflows/utils/workflow-initial-node-state.util';
import type { WorkflowAdmissionAvailableSourceV1 } from '@api/collections/workflows/workflow-generation-admission.interface';
import { workflowAdmissionAvailableSourceSchema } from '@api/collections/workflows/workflow-generation-admission.schema';
import { BusinessLogicException } from '@api/exceptions/business-logic.exception';
import { ValidationException } from '@api/exceptions/validation.exception';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import type { GenerationKindAccessService } from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { Prisma } from '@genfeedai/prisma';
import type { ExecutableWorkflow } from '@genfeedai/workflows';
import { topologicalSort } from '@genfeedai/workflows/engine';
import { describe, expect, it, vi } from 'vitest';

function executable(
  extra?: ExecutableWorkflow['nodes'][number],
  extraEdges: ExecutableWorkflow['edges'] = [],
): ExecutableWorkflow {
  return {
    id: 'workflow',
    versionId: 'version',
    organizationId: 'org',
    userId: 'actor',
    brandId: 'brand',
    emitSharedEvents: true,
    isCustomerWorkflow: true,
    nodes: [
      {
        id: 'input',
        type: 'workflowInput',
        label: 'Input',
        config: {},
        inputs: [],
        isLocked: true,
        cachedOutput: 'owned-reference',
      },
      {
        id: 'media',
        type: 'genfeedAction',
        label: 'Image',
        config: {
          actionId: 'imageGen',
          parameters: { width: 512, height: 512 },
        },
        inputs: [],
        isLocked: false,
        cachedOutput: undefined,
      },
      ...(extra ? [extra] : []),
    ],
    edges: [
      {
        id: 'input-edge',
        source: 'input',
        target: 'media',
        sourceHandle: undefined,
        targetHandle: 'reference',
      },
      ...extraEdges,
    ],
    lockedNodeIds: ['input'],
  };
}

function available(
  extra?: ExecutableWorkflow['nodes'][number],
  extraEdges: ExecutableWorkflow['edges'] = [],
): WorkflowAdmissionAvailableSourceV1 {
  const workflow = projectWorkflowAdmissionExecutable(
    executable(extra, extraEdges),
  );
  const trigger = { type: 'manual', platform: 'internal', data: {} };
  const initial = createInitialWorkflowNodeState(workflow, trigger, {
    respectLocks: true,
  });
  const body = {
    version: 1 as const,
    state: 'available' as const,
    preparationVersion: 1 as const,
    requestHash: 'a'.repeat(64),
    organizationId: 'org',
    actorUserId: 'actor',
    workflowId: 'workflow',
    workflowVersionId: 'version',
    workflowVersionContentHash: `sha256:v1:${'b'.repeat(64)}`,
    brandId: 'brand',
    trigger,
    selection: { mode: 'full' as const, respectLocks: true },
    workflow,
    selectedNodeIds: topologicalSort(workflow.nodes, workflow.edges),
    initialNodeOutputs: Object.fromEntries(initial.nodeCache),
    initiallyCompletedNodeIds: [...initial.completedNodes],
  };
  return workflowAdmissionAvailableSourceSchema.parse({
    ...body,
    sourceHash: quoteSnapshotHash(body),
  });
}

function makeService(overrides?: {
  billing?: unknown;
  generationKinds?: GenerationKindAccessService;
  source?: unknown;
}) {
  const prisma = {
    workflowExecution: {
      findFirst: vi.fn().mockResolvedValue({
        generationAdmissionSource: overrides?.source ?? null,
        generationBilling: overrides?.billing ?? null,
      }),
    },
  };
  const billingPlan = {
    prepareAllocation: vi.fn(async (_input: WorkflowMediaAllocationInput) => ({
      allocation: { actionId: 'imageGen', nodeId: 'media' },
    })),
  };
  const generationBilling = {
    recoverPreparation: vi.fn().mockResolvedValue({}),
    assertRunAffordable: vi.fn(),
    prepareFunding: vi.fn().mockResolvedValue({}),
  };
  const service = new WorkflowGenerationAdmissionPlanService(
    overrides?.generationKinds ?? generationKindsWithOff(),
    prisma as never,
    billingPlan as never,
    generationBilling as never,
    { assert: vi.fn().mockResolvedValue(undefined) } as never,
    { estimateCredits: vi.fn() } as never,
  );
  return { billingPlan, generationBilling, prisma, service };
}

describe('WorkflowGenerationAdmissionPlanService', () => {
  it.each([
    { data: {}, ids: ['image-1', 'image-2', 'image-3'], credits: 21 },
    { data: { variations: 1 }, ids: ['image-1'], credits: 7 },
  ])(
    'quotes and funds the same variation branches ($credits credits)',
    async ({ data, ids, credits }) => {
      const version = {
        id: 'version',
        contentHash: `sha256:v1:${'b'.repeat(64)}`,
        organizationId: 'org',
        userId: 'actor',
        version: 1,
        inputSchema: [],
        graph: {
          nodes: [
            {
              id: 'script',
              type: 'genfeedAction',
              data: {
                label: 'Script',
                config: { actionId: 'talkingHeadScript' },
              },
            },
            ...[1, 2, 3].map((variationIndex) => ({
              id: `image-${variationIndex}`,
              type: 'genfeedAction',
              data: {
                label: 'Image',
                config: { actionId: 'imageGen', variationIndex },
              },
            })),
          ],
        },
        workflow: {
          id: 'workflow',
          organizationId: 'org',
          userId: 'actor',
          brandId: 'brand',
          isDeleted: false,
        },
      };
      const request = {
        actorUserId: 'actor',
        organizationId: 'org',
        selection: { mode: 'full' as const, respectLocks: false },
        trigger: { data, platform: 'manual', type: 'manual' },
        workflowId: 'workflow',
        workflowVersionId: 'version',
      };
      const workflowVersion = { findFirst: vi.fn().mockResolvedValue(version) };
      const source = await captureWorkflowGenerationAdmissionSource(
        { workflowVersion } as unknown as Prisma.TransactionClient,
        request,
      );
      const { prisma, billingPlan, generationBilling } = makeService({
        source,
      });
      billingPlan.prepareAllocation.mockImplementation(async ({ node }) => ({
        allocation: {
          actionId: 'imageGen',
          nodeId: node.id,
          quote: { credits: 7 },
        },
      }));
      const service = new WorkflowGenerationAdmissionPlanService(
        generationKindsWithOff(),
        { ...prisma, workflowVersion } as never,
        billingPlan as never,
        generationBilling as never,
        { assert: vi.fn() } as never,
        { estimateCredits: vi.fn() } as never,
      );
      const quote = await service.quoteVariations(request);
      expect(quote).toEqual({
        totalCredits: credits + fixedStepCredits('talkingHeadScript'),
        oneVariationCredits: 7 + fixedStepCredits('talkingHeadScript'),
        breakdown: [
          ...ids.map((nodeId) => ({ nodeId, credits: 7 })),
          { nodeId: 'script', credits: fixedStepCredits('talkingHeadScript') },
        ],
      });
      expect((await service.quoteRun(request)).totalCredits).toBe(
        credits + fixedStepCredits('talkingHeadScript'),
      );
      expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
      await service.fundExecution('execution-1', 'org');
      expect(generationBilling.prepareFunding).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          allocations: ids.map((nodeId) => ({
            actionId: 'imageGen',
            nodeId,
            quote: { credits: 7 },
          })),
        }),
      );
    },
  );

  it('prices a run per node and leaves a step without a known price open', async () => {
    const workflowVersion = {
      findFirst: vi.fn().mockResolvedValue({
        id: 'version',
        contentHash: `sha256:v1:${'b'.repeat(64)}`,
        organizationId: 'org',
        userId: 'actor',
        version: 1,
        inputSchema: [],
        graph: {
          nodes: ['quoted', 'own-key', 'unknown'].map((id) => ({
            id,
            type: 'genfeedAction',
            data: { label: 'Image', config: { actionId: 'imageGen' } },
          })),
        },
        workflow: {
          id: 'workflow',
          organizationId: 'org',
          userId: 'actor',
          brandId: 'brand',
          isDeleted: false,
        },
      }),
    };
    const { prisma, billingPlan, generationBilling } = makeService();
    const terms: Record<string, object> = {
      quoted: { billingMode: 'hosted', quote: { credits: 7 } },
      'own-key': { billingMode: 'byok' },
      unknown: { billingMode: 'hosted' },
    };
    billingPlan.prepareAllocation.mockImplementation(async ({ node }) => ({
      allocation: { actionId: 'imageGen', nodeId: node.id, ...terms[node.id] },
    }));
    const service = new WorkflowGenerationAdmissionPlanService(
      generationKindsWithOff(),
      { ...prisma, workflowVersion } as never,
      billingPlan as never,
      generationBilling as never,
      { assert: vi.fn() } as never,
      { estimateCredits: vi.fn() } as never,
    );

    const quote = await service.quoteRun({
      actorUserId: 'actor',
      organizationId: 'org',
      selection: { mode: 'full', respectLocks: false },
      trigger: { data: {}, platform: 'manual', type: 'manual' },
      workflowId: 'workflow',
      workflowVersionId: 'version',
    });

    expect(
      Object.fromEntries(
        quote.breakdown.map(({ credits, nodeId }) => [nodeId, credits]),
      ),
    ).toEqual({ 'own-key': 0, quoted: 7, unknown: null });
  });

  it('refuses a run with a switched-off kind before it holds credits', async () => {
    const lipSync = {
      cachedOutput: undefined,
      config: { actionId: 'lipSync' },
      id: 'lip-sync',
      inputs: [],
      isLocked: false,
      label: 'Lip sync',
      type: 'genfeedAction',
    };
    const refusedRun = (kind: 'image' | 'music' | 'video') => {
      const world = makeService({
        generationKinds: generationKindsWithOff(kind),
        source: available(lipSync),
      });
      return {
        ...world,
        funding: world.service.fundExecution('execution-1', 'org'),
      };
    };

    for (const kind of ['image', 'video'] as const) {
      const { funding, generationBilling } = refusedRun(kind);
      await expect(funding).rejects.toMatchObject({ kind, status: 403 });
      expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
    }
    const { funding, generationBilling } = refusedRun('music');
    await funding;
    expect(generationBilling.prepareFunding).toHaveBeenCalledOnce();
  });

  it('recovers an existing funded execution instead of rewriting the source', async () => {
    const { generationBilling, billingPlan, service } = makeService({
      billing: { state: 'funded' },
      source: available(),
    });

    await service.fundExecution('execution-1', 'org');

    expect(generationBilling.recoverPreparation).toHaveBeenCalledWith(
      'execution-1',
      'org',
    );
    expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
    expect(billingPlan.prepareAllocation).not.toHaveBeenCalled();
  });

  it('leaves a legacy execution without source or billing unfenced', async () => {
    const { generationBilling, service } = makeService();

    await service.fundExecution('execution-1', 'org');

    expect(generationBilling.recoverPreparation).not.toHaveBeenCalled();
    expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
  });

  it('compiles static imageGen allocations and skips stitch nodes', async () => {
    const source = available({
      id: 'stitch',
      type: 'genfeedAction',
      label: 'Stitch',
      config: { actionId: 'videoStitch', parameters: {} },
      inputs: [],
      isLocked: false,
      cachedOutput: undefined,
    });
    const { billingPlan, generationBilling, service } = makeService({ source });

    await service.fundExecution('execution-1', 'org');

    expect(billingPlan.prepareAllocation).toHaveBeenCalledTimes(1);
    expect(billingPlan.prepareAllocation.mock.calls[0]?.[0].node.id).toBe(
      'media',
    );
    expect(generationBilling.prepareFunding).toHaveBeenCalledWith(
      expect.objectContaining({
        allocations: [{ actionId: 'imageGen', nodeId: 'media' }],
        executionId: 'execution-1',
        organizationId: 'org',
      }),
    );
  });

  it('fails closed when every selected media node is unresolved', async () => {
    const { billingPlan, generationBilling, service } = makeService({
      source: available(),
    });
    billingPlan.prepareAllocation.mockRejectedValue(
      new BusinessLogicException('unresolved'),
    );

    await expect(service.fundExecution('execution-1', 'org')).rejects.toThrow(
      'Workflow selected media operations are unresolved',
    );
    expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
  });

  it('names the reason a media node could not be admitted', async () => {
    const { billingPlan, service } = makeService({ source: available() });
    billingPlan.prepareAllocation.mockRejectedValue(
      new BusinessLogicException(
        'Workflow generation brief contract is unresolved',
      ),
    );

    await expect(service.fundExecution('execution-1', 'org')).rejects.toThrow(
      '(Business Logic Error: Workflow generation brief contract is unresolved)',
    );
  });

  it.each([0, 1])(
    'does not create a partial hold when selected media allocation %s is unresolved',
    async (unresolvedIndex) => {
      const source = available({
        id: 'second-media',
        type: 'genfeedAction',
        label: 'Video',
        config: { actionId: 'videoGen', parameters: {} },
        inputs: [],
        isLocked: false,
        cachedOutput: undefined,
      });
      const { billingPlan, generationBilling, service } = makeService({
        source,
      });
      billingPlan.prepareAllocation.mockImplementation(async ({ node }) => {
        const unresolvedNodeId =
          unresolvedIndex === 0 ? 'media' : 'second-media';
        if (node.id === unresolvedNodeId)
          throw new BusinessLogicException('reviewed quote unavailable');
        return { allocation: { actionId: 'imageGen', nodeId: node.id } };
      });

      await expect(service.fundExecution('execution-1', 'org')).rejects.toThrow(
        'Workflow selected media operations are unresolved',
      );
      expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
      expect(generationBilling.recoverPreparation).not.toHaveBeenCalled();
    },
  );

  it('preserves an operational preparation failure before financial effects', async () => {
    const { billingPlan, generationBilling, service } = makeService({
      source: available(),
    });
    const failure = new Error('provider contract storage unavailable');
    billingPlan.prepareAllocation.mockRejectedValue(failure);

    await expect(service.fundExecution('execution-1', 'org')).rejects.toBe(
      failure,
    );
    expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
  });

  it('funds both selected media nodes when both preparation contracts resolve', async () => {
    const source = available({
      id: 'second-media',
      type: 'genfeedAction',
      label: 'Video',
      config: { actionId: 'videoGen', parameters: {} },
      inputs: [],
      isLocked: false,
      cachedOutput: undefined,
    });
    const { billingPlan, generationBilling, service } = makeService({ source });
    billingPlan.prepareAllocation.mockImplementation(async ({ node }) => ({
      allocation: {
        actionId: node.id === 'media' ? 'imageGen' : 'videoGen',
        nodeId: node.id,
      },
    }));

    await service.fundExecution('execution-1', 'org');

    expect(billingPlan.prepareAllocation).toHaveBeenCalledTimes(2);
    expect(generationBilling.prepareFunding).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        allocations: [
          { actionId: 'imageGen', nodeId: 'media' },
          { actionId: 'videoGen', nodeId: 'second-media' },
        ],
      }),
    );
  });

  it.each(['imageGen', 'videoGen'])(
    'gives a %s node whose prompt comes from upstream a placeholder prompt at admission',
    async (actionId) => {
      const mediaNode = (parameters: Record<string, unknown>) => ({
        id: 'fed-media',
        type: 'genfeedAction',
        label: 'Media',
        config: { actionId, parameters },
        inputs: [],
        isLocked: false,
        cachedOutput: undefined,
      });
      const promptEdge = {
        id: 'prompt-edge',
        source: 'input',
        target: 'fed-media',
        sourceHandle: undefined,
        targetHandle: 'prompt',
      };
      const promptsFor = async (
        node: ReturnType<typeof mediaNode>,
        edges: ExecutableWorkflow['edges'],
      ) => {
        const { billingPlan, service } = makeService({
          source: available(node, edges),
        });
        await service.fundExecution('execution-1', 'org');
        return new Map(
          billingPlan.prepareAllocation.mock.calls.map(([call]) => [
            call.node.id,
            call.inputs.get('prompt'),
          ]),
        );
      };

      // Fed by a node that has not run yet: the placeholder lets the brief compile.
      const unresolved = await promptsFor(mediaNode({}), []);
      expect(unresolved.get('fed-media')).toBeUndefined();
      const fed = await promptsFor(mediaNode({}), [
        { ...promptEdge, source: 'media' },
      ]);
      expect(fed.get('fed-media')).toEqual(expect.any(String));
      expect(String(fed.get('fed-media')).length).toBeGreaterThan(0);
      // A node without a prompt edge is never given one, and a static prompt is kept.
      expect(fed.get('media')).toBeUndefined();
      const authored = await promptsFor(
        mediaNode({ prompt: 'A real prompt' }),
        [{ ...promptEdge, source: 'media' }],
      );
      expect(authored.get('fed-media')).toBeUndefined();
    },
  );

  describe('a motion control image from an earlier step', () => {
    const motion = {
      id: 'motion',
      type: 'genfeedAction',
      label: 'Motion',
      config: { actionId: 'motionControl', parameters: {} },
      inputs: [],
      isLocked: false,
      cachedOutput: undefined,
    };
    const imageEdge = (source: string, targetHandle = 'image') => ({
      id: 'image-edge',
      source,
      target: 'motion',
      sourceHandle: undefined,
      targetHandle,
    });
    const pendingFor = async (source: WorkflowAdmissionAvailableSourceV1) => {
      const { billingPlan, service } = makeService({ source });
      await service.fundExecution('execution-1', 'org');
      return new Map(
        billingPlan.prepareAllocation.mock.calls.map(([call]) => [
          call.node.id,
          call.isImagePending,
        ]),
      );
    };

    it('is marked pending only while the step that makes it has not run', async () => {
      const fed = await pendingFor(available(motion, [imageEdge('media')]));
      expect(fed.get('motion')).toBe(true);
      expect(fed.get('media')).toBe(false);

      // No image edge, or an edge from a step that already finished.
      for (const edges of [
        [],
        [imageEdge('media', 'prompt')],
        [imageEdge('input')],
      ]) {
        const known = await pendingFor(available(motion, edges));
        expect(known.get('motion')).toBe(false);
      }
    });

    it('is not pending when it is a workflow input left empty', async () => {
      const emptyInput = { ...motion, id: 'empty', type: 'workflowInput' };
      const full = available(motion, [imageEdge('media')]);
      const workflow = {
        ...full.workflow,
        edges: full.workflow.edges.map((edge) =>
          edge.id === 'image-edge' ? { ...edge, source: 'empty' } : edge,
        ),
        nodes: [...full.workflow.nodes, { ...emptyInput, config: {} }],
      };
      const { sourceHash: _sourceHash, ...rest } = full;
      const body = {
        ...rest,
        selectedNodeIds: topologicalSort(workflow.nodes, workflow.edges),
        workflow: projectWorkflowAdmissionExecutable(workflow),
      };
      const source = workflowAdmissionAvailableSourceSchema.parse({
        ...body,
        sourceHash: quoteSnapshotHash(body),
      });

      expect((await pendingFor(source)).get('motion')).toBe(false);
    });
  });

  describe('a guide video drawn by an earlier step', () => {
    const step = (
      id: string,
      type: string,
      config: Record<string, unknown>,
    ) => ({
      id,
      type,
      label: id,
      config,
      inputs: [],
      isLocked: false,
      cachedOutput: undefined,
    });
    const wire = (
      source: string,
      sourceHandle: string,
      target: string,
      targetHandle: string,
    ) => ({
      id: `${source}-${target}`,
      source,
      sourceHandle,
      target,
      targetHandle,
    });
    const filmFor = async (
      guide: Record<string, unknown>,
      actionId = 'orbitBlockout',
      drawn?: { videoUrl: string },
    ) => {
      const { sourceHash: _sourceHash, ...rest } = available();
      const base = executable();
      const workflow = projectWorkflowAdmissionExecutable({
        ...base,
        nodes: [
          ...base.nodes,
          {
            ...step('guide', 'genfeedAction', { actionId, parameters: guide }),
            cachedOutput: drawn,
            isLocked: drawn !== undefined,
          },
          step('review', 'reviewGate', {}),
          step('film', 'genfeedAction', {
            actionId: 'videoGen',
            parameters: {},
          }),
        ],
        edges: [
          ...base.edges,
          wire('guide', 'videoUrl', 'review', 'media'),
          wire('review', 'media', 'film', 'videoReference'),
        ],
        lockedNodeIds: [...base.lockedNodeIds, ...(drawn ? ['guide'] : [])],
      });
      const initial = createInitialWorkflowNodeState(workflow, rest.trigger, {
        respectLocks: true,
      });
      const body = {
        ...rest,
        initialNodeOutputs: Object.fromEntries(initial.nodeCache),
        initiallyCompletedNodeIds: [...initial.completedNodes],
        selectedNodeIds: topologicalSort(workflow.nodes, workflow.edges),
        workflow,
      };
      const { billingPlan, service } = makeService({
        source: workflowAdmissionAvailableSourceSchema.parse({
          ...body,
          sourceHash: quoteSnapshotHash(body),
        }),
      });
      await service.fundExecution('execution-1', 'org');
      const film = billingPlan.prepareAllocation.mock.calls.find(
        ([call]) => call.node.id === 'film',
      );
      if (!film) throw new Error('The video step was not priced');
      return film[0];
    };

    it('is priced through the review gate at the length the step draws', async () => {
      expect(await filmFor({ duration: 10 })).toMatchObject({
        pendingGuideSeconds: 10,
      });
      expect(await filmFor({})).toMatchObject({ pendingGuideSeconds: 8 });
    });

    it('is not assumed for another kind of step', async () => {
      const film = await filmFor({ duration: 10 }, 'imageGen');
      expect(film.pendingGuideSeconds).toBeUndefined();
    });

    it('prices a locked guide from its own file while its review runs again', async () => {
      const videoUrl = 'https://api.test/videos/guide-1';
      const film = await filmFor({ duration: 10 }, 'orbitBlockout', {
        videoUrl,
      });
      expect(film.pendingGuideSeconds).toBeUndefined();
      expect(film.inputs.get('videoReference')).toBe(videoUrl);
    });
  });

  it('names the field problem that stops a media node from being admitted', async () => {
    const { billingPlan, generationBilling, service } = makeService({
      source: available(),
    });
    billingPlan.prepareAllocation.mockRejectedValue(
      new ValidationException('Connect the character image.', 'image'),
    );

    await expect(service.fundExecution('execution-1', 'org')).rejects.toThrow(
      'Connect the character image.',
    );
    expect(generationBilling.prepareFunding).not.toHaveBeenCalled();
  });
});
