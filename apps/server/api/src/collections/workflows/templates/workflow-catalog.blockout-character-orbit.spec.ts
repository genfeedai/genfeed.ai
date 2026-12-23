import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { runVideoGenerationBrief } from '@api/services/generation-brief/run-video-generation-brief';
import {
  buildActionExecutionInput,
  type ExecutableNode,
  PromptConstructorExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

const KEY = 'blockout-character-orbit';
const MEDIA_URL = 'https://media.example.test';
const CAST = `${MEDIA_URL}/cast.png`;

/** Real converter, engine and prompt step; the renderer, gate and paid clip are faked. */
async function runWorkflow(inputValues: Record<string, unknown>) {
  const template = WORKFLOW_TEMPLATES[KEY];
  if (!template) throw new Error(`${KEY} is not in the pinned catalog`);
  const { workflow } = prepareWorkflowRunGraph(
    new WorkflowEngineConverterService(),
    {
      brandId: 'brand-1',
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
  const engine = new WorkflowEngine({
    maxConcurrency: 4,
    // Queued runs submit through a provider callback, which skips the pilot.
    videoGenerationGate: { isEnabled: false } as never,
  });
  const calls = new Map<
    string,
    { inputs: Record<string, unknown>; node: ExecutableNode }
  >();
  const record = (node: ExecutableNode, inputs: Map<string, unknown>) =>
    calls.set(node.id, { inputs: Object.fromEntries(inputs), node });

  engine.registerExecutor('orbitBlockout', async (node, inputs) => {
    record(node, inputs);
    return {
      id: node.id,
      status: 'generated',
      videoUrl: `${MEDIA_URL}/${node.id}`,
    };
  });
  engine.registerExecutor('reviewGate', async (node, inputs) => {
    record(node, inputs);
    return {
      caption: 'Edited at the gate.',
      media: inputs.get('media') ?? null,
    };
  });
  const promptConstructor = new PromptConstructorExecutor();
  engine.registerExecutor(
    'promptConstructor',
    async (node, inputs, context) =>
      (await promptConstructor.execute({ context, inputs, node })).data,
  );
  engine.registerExecutor('videoGen', async (node, inputs) => {
    record(node, inputs);
    return {
      generationBriefEvidence: {},
      generationSource: 'workflow',
      id: node.id,
      model: String(node.config.model),
      provider: 'fal',
      status: 'processing',
      videoUrl: `${MEDIA_URL}/${node.id}`,
    };
  });
  engine.registerExecutor('workflow.collect-output', async (node, inputs) =>
    buildActionExecutionInput(node.config, inputs),
  );

  const result = await engine.execute(workflow, { maxRetries: 0 });
  const errors = [...result.nodeResults.entries()].flatMap(([id, node]) =>
    node.error ? [`${id}: ${node.error}`] : [],
  );
  return { calls, errors, result };
}

describe('catalog workflow: blockout-character-orbit', () => {
  it('draws the chosen orbit, has it approved, then films the cast along it', async () => {
    const { calls, errors, result } = await runWorkflow({
      cameraMove: 'cuts',
      castImage: CAST,
      characters: '2',
      scene: 'Two dancers on a roof.',
    });

    expect(errors).toEqual([]);
    expect(calls.get('blockout')?.inputs).toEqual({
      characters: '2',
      move: 'cuts',
    });
    expect(calls.get('blockout')?.node.config.brandId).toBe('brand-1');
    expect(calls.get('review-blockout')?.inputs).toMatchObject({
      caption: 'Two dancers on a roof.',
      media: `${MEDIA_URL}/blockout`,
    });
    const video = calls.get('final-video');
    expect(video?.inputs).toMatchObject({
      image: CAST,
      videoReference: `${MEDIA_URL}/blockout`,
    });
    // The scene text the reviewer left at the gate, not the one submitted.
    expect(video?.inputs.prompt).toContain('Scene: Edited at the gate.');
    expect(video?.inputs.prompt).not.toContain('{{');
    expect(result.nodeResults.get('output-video')?.output).toEqual({
      outputName: 'video',
      video: `${MEDIA_URL}/final-video`,
    });
  });

  it('snaps around one character when only a picture is given', async () => {
    const { calls, errors } = await runWorkflow({ castImage: CAST });

    expect(errors).toEqual([]);
    expect(calls.get('blockout')?.inputs).toEqual({
      characters: '1',
      move: 'snap',
    });
  });

  it('sends the picture as a character reference, never as the first frame', async () => {
    const { calls } = await runWorkflow({ castImage: CAST });
    const video = calls.get('final-video');
    if (!video) throw new Error('no video step');
    const { duration, height, model, resolution, width } = video.node
      .config as Record<string, never>;

    const { dispatch } = runVideoGenerationBrief({
      durationSeconds: duration,
      height,
      model,
      objective: String(video.inputs.prompt),
      referenceIds: [],
      references: [{ assetId: 'cast', role: 'first_frame' }],
      resolution,
      surface: 'workflow',
      videoReferenceIds: ['blockout'],
      width,
    });

    expect(dispatch).toMatchObject({
      aspect_ratio: '9:16',
      duration: 10,
      image_urls: ['cast'],
      resolution: '720p',
      video_urls: ['blockout'],
    });
    expect(dispatch).not.toHaveProperty('image_url');
    expect(dispatch?.prompt).toContain('@Video1');
  });
});
