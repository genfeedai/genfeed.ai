import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import {
  buildActionExecutionInput,
  type ExecutableNode,
  PromptConstructorExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

const KEY = 'micro-drama-season';
const PREMISE = 'A cleaner inherits the hotel that fired her';
const MEDIA_URL = 'https://media.example.test';

function seasonDocument() {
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

/** Real converter, engine and prompt builder; only the paid I/O is faked. */
async function runSeason(inputValues: Record<string, unknown>) {
  const { workflow } = prepareWorkflowRunGraph(
    new WorkflowEngineConverterService(),
    seasonDocument(),
    inputValues,
  );
  const engine = new WorkflowEngine({ maxConcurrency: 4 });
  const promptConstructor = new PromptConstructorExecutor();
  const calls = new Map<string, Call>();
  const register = (
    actionId: string,
    output: (node: ExecutableNode, inputs: Map<string, unknown>) => unknown,
  ) =>
    engine.registerExecutor(actionId, async (node, inputs) => {
      calls.set(node.id, {
        actionId,
        inputs: Object.fromEntries(inputs),
        node,
      });
      return output(node, inputs);
    });
  const media = (node: ExecutableNode) => ({
    generationBriefEvidence: {},
    generationSource: 'workflow',
    id: node.id,
    model: String(node.config.model ?? 'model'),
    provider: 'replicate',
    status: 'processing',
  });

  engine.registerExecutor(
    'promptConstructor',
    async (node, inputs, context) =>
      (await promptConstructor.execute({ context, inputs, node })).data,
  );
  register('llm', (node) => ({
    content: `<${node.id}>`,
    model: 'model',
    text: `<${node.id}>`,
  }));
  register('imageGen', (node) => ({
    ...media(node),
    imageUrl: `${MEDIA_URL}/${node.id}`,
  }));
  register('videoGen', (node) => ({
    ...media(node),
    videoUrl: `${MEDIA_URL}/${node.id}`,
  }));
  register('videoStitch', (node) => ({
    ingredientId: node.id,
    video: `${MEDIA_URL}/${node.id}`,
    videoUrl: `${MEDIA_URL}/${node.id}`,
  }));
  register('effect-captions', (node) => ({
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
  const ran = (actionId: string) =>
    [...calls.values()].filter((call) => call.actionId === actionId);
  return { calls, errors, ran, result };
}

describe('catalog workflow: micro-drama-season', () => {
  it('turns one premise into six finished episodes', async () => {
    const { calls, errors, ran, result } = await runSeason({
      premise: PREMISE,
    });

    expect(errors).toEqual([]);
    expect(result.status).toBe('completed');
    expect(ran('videoGen')).toHaveLength(18);
    for (let episode = 1; episode <= 6; episode += 1) {
      expect(
        result.nodeResults.get(`episode-${episode}-output`)?.output,
      ).toMatchObject({
        value: `${MEDIA_URL}/episode-${episode}-captions`,
      });
      expect(calls.get(`episode-${episode}-stitch`)?.inputs.videos).toEqual(
        [1, 2, 3].map(
          (shot) => `${MEDIA_URL}/episode-${episode}-shot-${shot}-clip`,
        ),
      );
    }
  });

  it('fills every prompt from the premise and the optional defaults', async () => {
    const { calls, ran } = await runSeason({ premise: PREMISE });
    const prompts = ['llm', 'imageGen', 'videoGen']
      .flatMap(ran)
      .map(({ inputs, node }) => [node.id, inputs.prompt]);

    expect(ran('imageGen')).toHaveLength(20);
    expect(ran('videoGen')).toHaveLength(18);
    for (const [id, prompt] of prompts) {
      expect(prompt, String(id)).toEqual(expect.any(String));
      expect(prompt, String(id)).not.toMatch(/\{\{|undefined/);
    }
    expect(calls.get('season')?.inputs.prompt).toContain(PREMISE);
    expect(calls.get('season')?.inputs.prompt).toContain(
      'Romantic revenge drama',
    );
    const clipPrompt = calls.get('episode-2-shot-3-clip')?.inputs.prompt;
    expect(clipPrompt).toContain('<episode-2-shot-3-text>');
    expect(clipPrompt).toContain('Dialogue is in English.');
  });

  it('gives a shot only its own characters, never the whole cast', async () => {
    const { calls, ran } = await runSeason({ premise: PREMISE });

    expect(calls.get('episode-2-shot-3-text')?.inputs.prompt).toContain(
      '<cast-text>',
    );
    for (const { inputs, node } of [...ran('imageGen'), ...ran('videoGen')]) {
      if (!node.id.includes('-shot-')) continue;
      expect(inputs.prompt, node.id).not.toContain('<cast-text>');
    }
  });

  it('starts each clip from a frame drawn with the shared cast and location', async () => {
    const { ran } = await runSeason({ premise: PREMISE });

    expect(ran('videoGen')).toHaveLength(18);
    for (const { inputs, node } of ran('videoGen')) {
      expect(inputs.image).toBe(
        `${MEDIA_URL}/${node.id.replace(/-clip$/, '-frame')}`,
      );
    }
    for (const { inputs, node } of ran('imageGen')) {
      if (!node.id.endsWith('-frame')) continue;
      expect(inputs.references).toEqual([
        `${MEDIA_URL}/cast-sheet`,
        `${MEDIA_URL}/location-sheet`,
      ]);
    }
  });

  it('makes only the pilot when one episode is requested', async () => {
    const { errors, ran, result } = await runSeason({
      premise: PREMISE,
      variations: 1,
    });

    expect(errors).toEqual([]);
    expect(result.status).toBe('completed');
    expect(
      ran('videoGen')
        .map(({ node }) => node.id)
        .sort(),
    ).toEqual([
      'episode-1-shot-1-clip',
      'episode-1-shot-2-clip',
      'episode-1-shot-3-clip',
    ]);
    // Two shared sheets and three first frames.
    expect(ran('imageGen')).toHaveLength(5);
  });
});
