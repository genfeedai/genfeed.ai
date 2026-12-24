import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import {
  buildActionExecutionInput,
  createVideoStitchExecutor,
  type ExecutableNode,
  PromptConstructorExecutor,
  type VideoStitchProcessorParams,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

const MEDIA_URL = 'https://media.example.test';

/** Real converter, engine, prompt builder and stitch node; only paid I/O is faked. */
async function runTemplate(key: string) {
  const template = WORKFLOW_TEMPLATES[key];
  if (!template) throw new Error(`${key} is not in the pinned catalog`);
  const inputValues = Object.fromEntries(
    (template.inputVariables ?? []).map((variable) => [
      variable.key,
      variable.defaultValue ||
        (variable.type === 'image'
          ? `${MEDIA_URL}/${variable.key}`
          : `Sample ${variable.label}`),
    ]),
  );
  const { workflow } = prepareWorkflowRunGraph(
    new WorkflowEngineConverterService(),
    {
      edges: template.edges as never,
      id: 'workflow',
      inputVariables: template.inputVariables as never,
      nodes: template.nodes as never,
      organizationId: 'org',
      userId: 'user',
      versionId: 'version',
    },
    inputValues,
  );

  const engine = new WorkflowEngine({ maxConcurrency: 4 });
  const promptConstructor = new PromptConstructorExecutor();
  const stitches = new Map<string, VideoStitchProcessorParams>();
  const stitch = createVideoStitchExecutor(async (params) => {
    stitches.set(params.nodeId, params);
    return {
      jobId: `job-${params.nodeId}`,
      outputId: params.nodeId,
      outputVideoUrl: `${MEDIA_URL}/${params.nodeId}`,
    };
  });
  const generated = (node: ExecutableNode) => ({
    generationBriefEvidence: {},
    generationSource: 'workflow',
    id: node.id,
    model: String(node.config.model ?? 'model'),
    provider: 'replicate',
    status: 'processing',
  });
  const effect = async (node: ExecutableNode) => ({
    id: node.id,
    status: 'generated',
    videoUrl: `${MEDIA_URL}/${node.id}`,
  });

  engine.registerExecutor(
    'promptConstructor',
    async (node, inputs, context) =>
      (await promptConstructor.execute({ context, inputs, node })).data,
  );
  engine.registerExecutor(
    'videoStitch',
    async (node, inputs, context) =>
      (await stitch.execute({ context, inputs, node })).data,
  );
  engine.registerExecutor('llm', async (node) => ({
    content: `<${node.id}>`,
    model: 'model',
    text: `<${node.id}>`,
  }));
  const imagePrompts: unknown[] = [];
  engine.registerExecutor('imageGen', async (node, inputs) => {
    imagePrompts.push(buildActionExecutionInput(node.config, inputs).prompt);
    return { ...generated(node), imageUrl: `${MEDIA_URL}/${node.id}` };
  });
  engine.registerExecutor('videoGen', async (node) => ({
    ...generated(node),
    videoUrl: `${MEDIA_URL}/${node.id}`,
  }));
  for (const actionId of [
    'effect-captions',
    'effect-label-composite',
    'effect-split-screen',
    'effect-text-overlay',
    'orbitBlockout',
  ]) {
    engine.registerExecutor(actionId, effect);
  }
  // An approved gate passes on what it was shown.
  engine.registerExecutor('reviewGate', async (_node, inputs) => ({
    caption: inputs.get('caption') ?? null,
    media: inputs.get('media') ?? null,
  }));
  engine.registerExecutor('workflow.collect-output', async (node, inputs) =>
    buildActionExecutionInput(node.config, inputs),
  );

  const result = await engine.execute(workflow, { maxRetries: 0 });
  const errors = [...result.nodeResults.entries()].flatMap(([id, node]) =>
    node.error ? [`${id}: ${node.error}`] : [],
  );
  return { errors, imagePrompts, result, stitches };
}

const urls = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => `${MEDIA_URL}/${prefix}-${i + 1}`);

describe('catalog workflows that failed after paid steps', () => {
  it.each([
    {
      key: 'model-comparison',
      output: 'stitch',
      stitched: { stitch: urls('split', 3) },
    },
    {
      key: 'scripted-comedy-ad',
      output: 'stitch',
      stitched: { 'draft-reel': urls('draft', 4), stitch: urls('final', 4) },
    },
    {
      key: 'ugc-product-demo',
      output: 'add-captions',
      stitched: { 'draft-reel': urls('draft', 4), stitch: urls('final', 4) },
    },
  ])(
    '$key joins its clips in order and returns the finished video',
    async ({ key, output, stitched }) => {
      const { errors, result, stitches } = await runTemplate(key);

      expect(errors).toEqual([]);
      expect(result.status).toBe('completed');
      expect(
        Object.fromEntries(
          [...stitches].map(([id, params]) => [id, params.videoUrls]),
        ),
      ).toEqual(stitched);
      expect(result.nodeResults.get('output-video')?.output).toMatchObject({
        value: `${MEDIA_URL}/${output}`,
      });
    },
  );

  it('motivational-quote-image puts the written quote in the image prompt', async () => {
    const { errors, imagePrompts, result } = await runTemplate(
      'motivational-quote-image',
    );

    expect(errors).toEqual([]);
    expect(result.status).toBe('completed');
    expect(imagePrompts).toEqual([expect.stringContaining('<write-quote>')]);
  });
});
