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
async function runTemplate(
  key: string,
  runInputs: Record<string, unknown> = {},
) {
  const template = WORKFLOW_TEMPLATES[key];
  if (!template) throw new Error(`${key} is not in the pinned catalog`);
  const inputValues: Record<string, unknown> = {
    ...Object.fromEntries(
      (template.inputVariables ?? []).map((variable) => [
        variable.key,
        variable.defaultValue ||
          (variable.type === 'image' || variable.type === 'video'
            ? `${MEDIA_URL}/${variable.key}`
            : `Sample ${variable.label}`),
      ]),
    ),
    ...runInputs,
  };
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
  const imageReferences: unknown[] = [];
  const startImages: Record<string, unknown> = {};
  const videoPrompts: unknown[] = [];
  const trims: unknown[] = [];
  engine.registerExecutor('process-trim', async (node, inputs) => {
    trims.push(buildActionExecutionInput(node.config, inputs));
    return effect(node);
  });
  engine.registerExecutor('videoFrameExtract', async (node) => ({
    image: `${MEDIA_URL}/${node.id}`,
    last_frame: `${MEDIA_URL}/${node.id}`,
    sourceVideo: `${MEDIA_URL}/video`,
  }));
  engine.registerExecutor('imageGen', async (node, inputs) => {
    const input = buildActionExecutionInput(node.config, inputs);
    imagePrompts.push(input.prompt);
    imageReferences.push(input.references);
    startImages[node.id] = input.image;
    return { ...generated(node), imageUrl: `${MEDIA_URL}/${node.id}` };
  });
  engine.registerExecutor('videoGen', async (node, inputs) => {
    const input = buildActionExecutionInput(node.config, inputs);
    videoPrompts.push(input.prompt);
    startImages[node.id] = input.image;
    return { ...generated(node), videoUrl: `${MEDIA_URL}/${node.id}` };
  });
  for (const actionId of [
    'effect-captions',
    'effect-label-composite',
    'effect-split-screen',
    'effect-text-overlay',
    'orbitBlockout',
  ]) {
    engine.registerExecutor(actionId, effect);
  }
  // The creator swap runs these after its start frame, which is all it is checked for.
  for (const actionId of ['lipSync', 'motionControl', 'textToSpeech']) {
    engine.registerExecutor(actionId, async () => {
      throw new Error(`${actionId} is not part of this check`);
    });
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
  return {
    errors,
    imagePrompts,
    imageReferences,
    result,
    startImages,
    stitches,
    trims,
    videoPrompts,
  };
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

  it.each([
    { key: 'ugc-product-demo', person: 'character' },
    { key: 'ugc-hook-test', person: 'opening-frame' },
  ])(
    '$key draws the start frame with and without a product photo',
    async ({ key, person }) => {
      const withPhoto = await runTemplate(key);
      const withoutPhoto = await runTemplate(key, { productImage: undefined });

      expect([...withPhoto.errors, ...withoutPhoto.errors]).toEqual([]);
      expect(withPhoto.imageReferences).toEqual([
        [`${MEDIA_URL}/${person}`, `${MEDIA_URL}/productImage`],
      ]);
      expect(withoutPhoto.imageReferences).toEqual([
        [`${MEDIA_URL}/${person}`],
      ]);
    },
  );

  it('ugc-creator-swap draws its start frame without the optional product photo', async () => {
    const { imageReferences, result } = await runTemplate('ugc-creator-swap', {
      productImage: undefined,
    });

    expect(result.nodeResults.get('still')?.error).toBeUndefined();
    expect(imageReferences).toEqual([[`${MEDIA_URL}/character`]]);
  });

  it.each([
    { hooks: [1, 2, 3, 4, 5], runInputs: {} },
    { hooks: [1, 2], runInputs: { variations: 2 } },
  ])(
    'ugc-hook-test joins hooks $hooks to the same rest of the ad',
    async ({ hooks, runInputs }) => {
      const { errors, result, stitches, trims } = await runTemplate(
        'ugc-hook-test',
        runInputs,
      );

      expect(errors).toEqual([]);
      expect(result.status).toBe('completed');
      expect(trims).toEqual([
        expect.objectContaining({
          startTime: 5,
          video: `${MEDIA_URL}/video`,
        }),
      ]);
      expect(
        Object.fromEntries(
          [...stitches].map(([id, params]) => [id, params.videoUrls]),
        ),
      ).toEqual(
        Object.fromEntries(
          hooks.map((hook) => [
            `hook-${hook}-join`,
            [`${MEDIA_URL}/hook-${hook}-captions`, `${MEDIA_URL}/body`],
          ]),
        ),
      );
    },
  );

  it.each([
    {
      key: 'ugc-talking-video',
      output: ['workflow-output-video', 'generate-ugc-video'],
      direction: 'Sample Pitch',
      startImages: {
        'generate-ugc-video': `${MEDIA_URL}/opening-frame`,
        'opening-frame': `${MEDIA_URL}/avatar`,
      },
    },
    {
      key: 'character-sheet-activity-video',
      output: ['output-video', 'video'],
      direction: 'Bodyweight squats',
      startImages: {
        frame: `${MEDIA_URL}/sheet`,
        sheet: `${MEDIA_URL}/photo`,
        video: `${MEDIA_URL}/frame`,
      },
    },
  ])(
    '$key films from the approved frame and returns the video',
    async ({ key, output: [outputId, videoId], direction, startImages }) => {
      const run = await runTemplate(key);

      expect(run.errors).toEqual([]);
      expect(run.result.status).toBe('completed');
      expect(run.startImages).toEqual(startImages);
      expect(run.videoPrompts).toEqual([expect.stringContaining(direction)]);
      expect(run.videoPrompts[0]).not.toContain('{{');
      expect(run.result.nodeResults.get(outputId)?.output).toMatchObject({
        value: `${MEDIA_URL}/${videoId}`,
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
