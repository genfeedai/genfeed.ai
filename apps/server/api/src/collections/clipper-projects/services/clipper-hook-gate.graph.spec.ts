import type { ClipperProjectsService } from '@api/collections/clipper-projects/clipper-projects.service';
import { ClipperFactoryWorkflowService } from '@api/collections/clipper-projects/services/clipper-factory-workflow.service';
import { buildClipperFactoryWorkflowDefinition } from '@api/collections/clipper-projects/services/clipper-factory-workflow-definition';
import {
  buildClipperGenerationWorkflowDefinition,
  CLIPPER_HOOK_REVIEW_NODE_ID,
} from '@api/collections/clipper-projects/services/clipper-generation-workflow-definition';
import type { ClipperResultsService } from '@api/collections/clipper-results/clipper-results.service';
import { WorkflowCoreExecutorRegistrarService } from '@api/collections/workflows/services/workflow-core-executor-registrar.service';
import { WorkflowEngineConverterService } from '@api/collections/workflows/services/workflow-engine-converter.service';
import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import { WorkflowNodeGraphRunnerService } from '@api/collections/workflows/services/workflow-node-graph-runner.service';
import type {
  SystemWorkflowActionExecutor,
  SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import {
  buildActionExecutionInput,
  type ExecutableNode,
  type ExecutableWorkflow,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it } from 'vitest';

const HIGHLIGHTS = ['hook', 'story', 'tip'].map((clipType, index) => ({
  clip_type: clipType,
  end_time: 40 * (index + 1),
  id: `moment-${index}`,
  start_time: 40 * index,
  summary: 'Quality beats volume.',
  tags: [],
  title: `Clip ${index}`,
  virality_score: 80,
}));

const REQUEST = {
  highlights: HIGHLIGHTS,
  mode: 'raw-cut',
  orgId: 'org-1',
  projectId: 'project-1',
  provider: 'heygen',
  sourceVideoS3Key: 'ingredients/videos/upload-1.mp4',
  sourceVideoUrl: 'https://cdn.example/ingredients/videos/upload-1.mp4',
  userId: 'user-1',
};

const AVATAR_REQUEST = {
  ...REQUEST,
  avatarId: 'look-1',
  mode: 'avatar',
  voiceId: 'voice-1',
};

/** The quick flow's analysis, and the handler for when it fails. */
const ANALYSIS_NODE_IDS = [
  'prepare-source',
  'transcribe',
  'detect-highlights',
  'fail-factory',
];

/**
 * Runs a published Clipper graph through the production graph runner, planner
 * and condition step. Only the clips themselves and the pause are stubbed.
 */
async function runGraph(
  definition: SystemWorkflowGraphDefinition,
  request: Record<string, unknown>,
) {
  const clips: Record<string, unknown> = {};
  const reviews: string[] = [];
  const engine = new WorkflowEngine({ maxConcurrency: 1 });
  const logger = createMockLogger();
  new WorkflowCoreExecutorRegistrarService(
    {
      wrapEngineExecutor: () => async () => undefined,
    } as unknown as WorkflowEngineExecutorHelperService,
    logger,
  ).register(engine);
  const actions = {
    registerAction: (
      actionId: string,
      executor: SystemWorkflowActionExecutor,
    ) => {
      engine.registerExecutor(actionId, async (node, inputs, context) =>
        executor({
          context,
          input: buildActionExecutionInput(node.config, inputs),
          provenance: {
            executionId: 'execution-1',
            idempotencyKey: `workflow:execution-1:${node.id}`,
            nodeId: node.id,
            workflowId: context.workflowId,
            workflowLabel: context.workflowId,
          },
        }),
      );
    },
    registerWorkflow: () => undefined,
    terminalFailures: { register: () => undefined },
  } as unknown as SystemWorkflowRunnerService;
  new ClipperFactoryWorkflowService(
    { patch: async () => undefined } as unknown as ClipperProjectsService,
    {} as ClipperResultsService,
    actions,
  ).onModuleInit();
  engine.registerExecutor('workflow.for-each', async (node, inputs) => {
    const items = inputs.get('items') as unknown[];
    clips[node.id] = items;
    return { count: items.length, results: [] };
  });

  const converter = new WorkflowEngineConverterService();
  const reviewed = buildClipperGenerationWorkflowDefinition().definition;
  // The quick flow plans from its analysis; here it takes the same request.
  const nodes = definition.definition.nodes
    .filter(({ id }) => !ANALYSIS_NODE_IDS.includes(id))
    .map((node) =>
      node.id === 'plan-generation'
        ? (reviewed.nodes.find(({ id }) => id === node.id) ?? node)
        : node,
    );
  const nodeIds = new Set(nodes.map(({ id }) => id));
  const document = {
    edges: definition.definition.edges.filter(
      ({ source, target }) => nodeIds.has(source) && nodeIds.has(target),
    ),
    id: definition.canonicalId,
    inputVariables: reviewed.inputVariables ?? [],
    nodes,
    organizationId: 'org-1',
    userId: 'user-1',
    versionId: 'version-1',
  };
  const workflow = converter.applyRuntimeInputValues(
    document,
    converter.convertToExecutableWorkflow(document),
    { request, reviewContext: { attempt: 1 } },
  );
  const runner = new WorkflowNodeGraphRunnerService(
    {
      executeNode: (
        node: ExecutableNode,
        inputs: Map<string, unknown>,
        executable: ExecutableWorkflow,
      ) => engine.executeNode(node, inputs, executable, { maxRetries: 0 }),
    } as never,
    new WorkflowExecutionGraphService(),
    {
      emitEvent: async () => undefined,
      trackNodeResult: async () => undefined,
    } as never,
    {
      injectTriggerNode: async () => undefined,
      trackNodeCompleted: async () => undefined,
      trackNodeFailed: async () => undefined,
      trackNodeStarted: async () => undefined,
    } as never,
    {
      pauseForReviewGate: async ({ node }: { node: ExecutableNode }) => {
        reviews.push(node.id);
        return { status: 'running' };
      },
    } as never,
  );
  const { error, status } = await runner.executeNodeGraph(
    workflow,
    {
      data: {},
      organizationId: 'org-1',
      platform: 'internal',
      type: 'manual',
      userId: 'user-1',
    },
    'execution-1',
    { startedAt: new Date(), workflowLabel: 'Clips' },
  );
  return { clips, error, reviews, status };
}

describe.each([
  ['reviewed', buildClipperGenerationWorkflowDefinition],
  ['quick', buildClipperFactoryWorkflowDefinition],
])('Clipper hook review in the %s flow', (_flow, buildDefinition) => {
  it('makes every raw cut without asking for a review', async () => {
    expect(await runGraph(buildDefinition(), REQUEST)).toEqual({
      clips: { 'generate-hook': [], 'generate-remaining': [0, 1, 2] },
      error: undefined,
      reviews: [],
      status: 'completed',
    });
  });

  it('makes every avatar clip when the hook review is turned off', async () => {
    const { clips, reviews } = await runGraph(buildDefinition(), {
      ...AVATAR_REQUEST,
      hookApprovalRequired: false,
    });

    expect(reviews).toEqual([]);
    expect(clips['generate-remaining']).toEqual([0, 1, 2]);
  });

  it('waits for the hook review before the other avatar clips', async () => {
    expect(await runGraph(buildDefinition(), AVATAR_REQUEST)).toMatchObject({
      clips: { 'generate-hook': [0] },
      reviews: [CLIPPER_HOOK_REVIEW_NODE_ID],
      status: 'running',
    });
  });
});
