import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import {
  buildActionExecutionInput,
  type ExecutableNode,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

const KEY = 'product-label-video';
const MEDIA_URL = 'https://media.example.test';
const INPUTS = {
  labelImage: `${MEDIA_URL}/label.png`,
  markerImage: `${MEDIA_URL}/marker.png`,
  productImage: `${MEDIA_URL}/product.png`,
};

function workflowDocument() {
  const template = WORKFLOW_TEMPLATES[KEY];
  if (!template) throw new Error(`${KEY} is not in the pinned catalog`);
  return {
    edges: template.edges as never,
    id: 'workflow',
    inputVariables: template.inputVariables as never,
    nodes: template.nodes as never,
    organizationId: 'org',
    userId: 'user',
    versionId: 'version',
  };
}

type Call = {
  actionId: string;
  inputs: Record<string, unknown>;
  node: ExecutableNode;
};

/** Real converter and engine; only the paid clip and the compositor are faked. */
async function runWorkflow(inputValues: Record<string, unknown>) {
  const { workflow } = prepareWorkflowRunGraph(
    new WorkflowEngineConverterService(),
    workflowDocument(),
    inputValues,
  );
  const engine = new WorkflowEngine({ maxConcurrency: 4 });
  const calls = new Map<string, Call>();
  const register = (
    actionId: string,
    output: (node: ExecutableNode, inputs: Map<string, unknown>) => unknown,
  ) =>
    engine.registerExecutor(actionId, async (node, inputs) => {
      calls.set(actionId, {
        actionId,
        inputs: Object.fromEntries(inputs),
        node,
      });
      return output(node, inputs);
    });

  register('videoGen', (node) => ({
    generationBriefEvidence: {},
    generationSource: 'workflow',
    id: node.id,
    model: String(node.config.model ?? 'model'),
    provider: 'replicate',
    status: 'processing',
    videoUrl: `${MEDIA_URL}/${node.id}`,
  }));
  register('effect-label-composite', (node) => ({
    id: node.id,
    status: 'generated',
    videoUrl: `${MEDIA_URL}/${node.id}`,
  }));
  register('workflow.collect-output', (node, inputs) =>
    buildActionExecutionInput(node.config, inputs),
  );

  const result = await engine.execute(workflow, { maxRetries: 0 });
  const errors = [...result.nodeResults.entries()].flatMap(([id, node]) =>
    node.error ? [`${id}: ${node.error}`] : [],
  );
  return { calls, errors, result };
}

describe('catalog workflow: product-label-video', () => {
  it('animates the product still and paints the label over the marker', async () => {
    const { calls, errors, result } = await runWorkflow({
      ...INPUTS,
      shape: 'box',
    });

    expect(errors).toEqual([]);
    expect(result.status).toBe('completed');
    expect(calls.get('videoGen')?.inputs).toMatchObject({
      image: INPUTS.productImage,
      prompt: expect.stringContaining('Static locked-off camera'),
    });
    expect(calls.get('videoGen')?.node.config).toMatchObject({
      duration: 5,
      model: 'wan-video/wan-2.2-i2v-fast',
    });
    expect(calls.get('effect-label-composite')?.inputs).toEqual({
      label: INPUTS.labelImage,
      marker: INPUTS.markerImage,
      shape: 'box',
      video: `${MEDIA_URL}/product-clip`,
    });
    // The run ends on the composited video, not the raw clip.
    expect(result.nodeResults.get('output-video')?.output).toEqual({
      outputName: 'video',
      video: `${MEDIA_URL}/label-composite`,
    });
  });

  it('tracks a can and uses the tested motion when only the images are given', async () => {
    const { calls, errors } = await runWorkflow(INPUTS);

    expect(errors).toEqual([]);
    expect(calls.get('effect-label-composite')?.inputs.shape).toBe('can');
    expect(calls.get('videoGen')?.inputs.prompt).toEqual(
      expect.stringContaining('turns slowly a quarter turn'),
    );
  });

  it('uses the motion the person writes', async () => {
    const { calls } = await runWorkflow({
      ...INPUTS,
      motionPrompt: 'The box tilts toward the camera.',
    });

    expect(calls.get('videoGen')?.inputs.prompt).toBe(
      'The box tilts toward the camera.',
    );
  });
});
