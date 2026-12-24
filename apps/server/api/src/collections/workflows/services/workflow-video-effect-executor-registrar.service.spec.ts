import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowVideoEffectExecutorRegistrarService } from '@api/collections/workflows/services/workflow-video-effect-executor-registrar.service';
import { metadataTableWorld } from '@api-test/fixtures/metadata-row.world';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflows/services/workflow-engine-executor-helper.service',
  () => ({ WorkflowEngineExecutorHelperService: class {} }),
);
vi.mock('@api/services/files-microservice/client/files-client.service', () => ({
  FilesClientService: class {},
}));

const wrapEngineExecutor =
  (executor: INodeExecutor) =>
  async (...args: Parameters<NodeExecutor>) =>
    (
      await executor.execute({
        context: args[2],
        inputs: args[1],
        node: args[0],
      })
    ).data;

function getActionExecutor(
  engine: WorkflowEngine,
  actionId: string,
): NodeExecutor | undefined {
  const executor = engine.getExecutor('genfeedAction');
  return executor
    ? (node, inputs, context) =>
        executor(
          createExecutableActionNode({
            actionId,
            id: node.id,
            label: node.label,
            parameters: node.config,
          }),
          inputs,
          context,
        )
    : undefined;
}

describe('WorkflowVideoEffectExecutorRegistrarService', () => {
  const context = {
    organizationId: 'org-1',
    runId: 'run-1',
    userId: 'user-1',
    workflowId: 'workflow-1',
    workflowVersionId: 'version-1',
  };

  function registerEffects(overrides: { isFilesBroken?: boolean } = {}) {
    const state = {
      completed: [] as unknown[][],
      created: [] as unknown[],
      failed: [] as unknown[][],
      blockouts: [] as unknown[],
      labels: [] as unknown[],
      metadata: metadataTableWorld(),
      required: [] as unknown[][],
      overlays: [] as unknown[],
      trims: [] as unknown[],
      splits: [] as unknown[],
    };
    const helper = {
      buildVideoIngredientUrl: (id: string) => `https://api/videos/${id}`,
      completeOutput: async (...args: unknown[]) => {
        state.completed.push(args);
      },
      createWorkflowOutputIngredient: async (input: unknown) => {
        state.created.push(input);
        return { ingredientId: 'out-1', metadataId: 'meta-1' };
      },
      failOutput: async (...args: unknown[]) => {
        state.failed.push(args);
      },
      getOptionalNumberConfig: (
        source: Record<string, unknown>,
        key: string,
        fallback: number,
      ) => (typeof source[key] === 'number' ? source[key] : fallback),
      getOptionalStringInput: (inputs: Map<string, unknown>, key: string) => {
        const value = inputs.get(key);
        return typeof value === 'string' && value ? value : undefined;
      },
      patchMetadata: state.metadata.patch,
      getRequiredBrandId: (node: { config: Record<string, unknown> }) => {
        if (typeof node.config.brandId !== 'string')
          throw new Error('Workflow media nodes require a brandId');
        return node.config.brandId;
      },
      readConfigString: (source: Record<string, unknown>, key: string) =>
        typeof source[key] === 'string' ? source[key] : undefined,
      requireMediaAsset: async (
        id: string,
        _organizationId: string,
        categories: string[],
      ) => {
        state.required.push([id, categories]);
        return {
          brandId: id.startsWith('other-brand') ? 'brand-2' : 'brand-1',
          id,
          storageKey: `key-${id}`,
          storageType: 'videos',
        };
      },
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const done = {
      duration: 8,
      publicUrl: 'https://cdn/out.mp4',
      s3Key: 'ingredients/videos/out-1.mp4',
    };
    const files = {
      getPresignedDownloadUrl: async (id: string) => `https://cdn/${id}.mp4`,
      orbitBlockout: async (params: unknown) => {
        state.blockouts.push(params);
        if (overrides.isFilesBroken) throw new Error('encoder failed');
        return done;
      },
      labelComposite: async (params: unknown) => {
        state.labels.push(params);
        return done;
      },
      splitScreen: async (params: unknown) => {
        state.splits.push(params);
        if (overrides.isFilesBroken) throw new Error('encoder failed');
        return done;
      },
      textOverlay: async (params: unknown) => {
        state.overlays.push(params);
        return done;
      },
      trimVideo: async (params: unknown) => {
        state.trims.push(params);
        return done;
      },
    };
    const engine = new WorkflowEngine();
    new WorkflowVideoEffectExecutorRegistrarService(
      helper,
      { isAuthorizedMediaDeliveryEnabled: false } as never,
      files as never,
    ).register(engine);
    return { engine, state };
  }

  const run = (
    engine: WorkflowEngine,
    actionId: string,
    config: Record<string, unknown>,
    inputs: Map<string, unknown>,
  ) =>
    getActionExecutor(engine, actionId)?.(
      { config, id: 'node-1', inputs: [], label: actionId, type: actionId },
      inputs,
      context,
    );

  it('stacks two Library videos in the order given and returns the new video', async () => {
    const { engine, state } = registerEffects();

    const result = await run(
      engine,
      'effect-split-screen',
      { layout: 'vertical' },
      new Map([['videos', ['clip-a', 'clip-b']]]),
    );

    expect(state.splits).toEqual([
      {
        height: 1920,
        layout: 'vertical',
        outputKey: 'out-1.mp4',
        urls: ['https://cdn/key-clip-a.mp4', 'https://cdn/key-clip-b.mp4'],
        width: 1080,
      },
    ]);
    expect(state.created).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        parentIngredientId: 'clip-a',
        references: ['clip-a', 'clip-b'],
      }),
    ]);
    expect(state.completed).toEqual([
      ['out-1', 'org-1', { s3Key: 'ingredients/videos/out-1.mp4' }],
    ]);
    expect(state.metadata.rows).toEqual(new Map([['meta-1', { duration: 8 }]]));
    expect(result).toEqual({
      id: 'out-1',
      status: 'GENERATED',
      videoUrl: 'https://api/videos/out-1',
    });
  });

  it('refuses a split screen that does not get exactly two videos', async () => {
    const { engine, state } = registerEffects();

    await expect(
      run(engine, 'effect-split-screen', {}, new Map([['videos', ['clip-a']]])),
    ).rejects.toThrow('needs exactly two videos');
    await expect(
      run(
        engine,
        'effect-split-screen',
        { layout: 'diagonal' },
        new Map([['videos', ['clip-a', 'clip-b']]]),
      ),
    ).rejects.toThrow('Action contract input validation');
    expect(state.splits).toEqual([]);
  });

  it('refuses to stack videos of two brands', async () => {
    const { engine, state } = registerEffects();

    await expect(
      run(
        engine,
        'effect-split-screen',
        {},
        new Map([['videos', ['clip-a', 'other-brand-video']]]),
      ),
    ).rejects.toThrow('Every source must belong to the brand');
    expect(state.splits).toEqual([]);
  });

  it('fails the new video when the files service fails', async () => {
    const { engine, state } = registerEffects({ isFilesBroken: true });

    await expect(
      run(
        engine,
        'effect-split-screen',
        {},
        new Map([['videos', ['clip-a', 'clip-b']]]),
      ),
    ).rejects.toThrow('encoder failed');
    expect(state.failed).toEqual([['out-1', 'org-1']]);
    expect(state.completed).toEqual([]);
  });

  it('sets the label from the text input on one video', async () => {
    const { engine, state } = registerEffects();

    await run(
      engine,
      'effect-text-overlay',
      { position: 'top', text: 'configured', textColor: '#FFFFFF' },
      new Map([
        ['text', 'Kling 4.0'],
        ['video', 'clip-a'],
      ]),
    );

    expect(state.overlays).toEqual([
      {
        fontColor: '#FFFFFF',
        fontSize: 48,
        outputKey: 'out-1.mp4',
        position: 'top',
        text: 'Kling 4.0',
        videoUrl: 'https://cdn/key-clip-a.mp4',
      },
    ]);
  });

  it('cuts the opening off a video, with the start time from an input', async () => {
    const { engine, state } = registerEffects();

    const output = await run(
      engine,
      'process-trim',
      { startTime: 1 },
      new Map([
        ['startTime', '5'],
        ['video', 'clip-a'],
      ]),
    );

    expect(state.trims).toEqual([
      {
        outputKey: 'out-1.mp4',
        startTime: 5,
        videoUrl: 'https://cdn/key-clip-a.mp4',
      },
    ]);
    expect(output).toMatchObject({ videoUrl: 'https://api/videos/out-1' });
  });

  it.each([{ startTime: -1 }, { endTime: 3, startTime: 5 }])(
    'refuses the empty or impossible range %j before it renders',
    async (config) => {
      const { engine, state } = registerEffects();

      await expect(
        run(engine, 'process-trim', config, new Map([['video', 'clip-a']])),
      ).rejects.toThrow('process-trim needs a start time');
      expect(state.created).toEqual([]);
      expect(state.trims).toEqual([]);
    },
  );

  it('refuses a label without text or a position outside the frame', async () => {
    const { engine, state } = registerEffects();

    await expect(
      run(engine, 'effect-text-overlay', {}, new Map([['video', 'clip-a']])),
    ).rejects.toThrow('needs the text to set');
    await expect(
      run(
        engine,
        'effect-text-overlay',
        { position: 'left', text: 'Kling' },
        new Map([['video', 'clip-a']]),
      ),
    ).rejects.toThrow('Action contract input validation');
    expect(state.overlays).toEqual([]);
  });

  const labelInputs = (overrides: Record<string, unknown> = {}) =>
    new Map<string, unknown>(
      Object.entries({
        label: 'label-art',
        marker: 'marker-art',
        video: 'clip-a',
        ...overrides,
      }),
    );

  it('paints the label artwork over the marker on the clip', async () => {
    const { engine, state } = registerEffects();

    const result = await run(
      engine,
      'effect-label-composite',
      { shape: 'box' },
      labelInputs(),
    );

    expect(state.labels).toEqual([
      {
        labelUrl: 'https://cdn/key-label-art.mp4',
        markerUrl: 'https://cdn/key-marker-art.mp4',
        outputKey: 'out-1.mp4',
        shape: 'box',
        videoUrl: 'https://cdn/key-clip-a.mp4',
      },
    ]);
    expect(state.required).toEqual([
      ['clip-a', ['VIDEO']],
      ['label-art', ['IMAGE']],
      ['marker-art', ['IMAGE']],
    ]);
    expect(state.created).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        parentIngredientId: 'clip-a',
        references: ['clip-a', 'label-art', 'marker-art'],
      }),
    ]);
    expect(result).toEqual({
      id: 'out-1',
      status: 'GENERATED',
      videoUrl: 'https://api/videos/out-1',
    });
  });

  it('takes the shape from an input over the node setting', async () => {
    const { engine, state } = registerEffects();

    await run(
      engine,
      'effect-label-composite',
      { shape: 'box' },
      labelInputs({ shape: 'can' }),
    );

    expect(state.labels).toEqual([expect.objectContaining({ shape: 'can' })]);
  });

  it('refuses a composite without its artwork, marker or a known shape', async () => {
    const { engine, state } = registerEffects();

    await expect(
      run(
        engine,
        'effect-label-composite',
        { shape: 'can' },
        labelInputs({ marker: undefined }),
      ),
    ).rejects.toThrow('needs the label artwork and its marker');
    await expect(
      run(engine, 'effect-label-composite', {}, labelInputs()),
    ).rejects.toThrow('needs the product shape');
    await expect(
      run(engine, 'effect-label-composite', { shape: 'bottle' }, labelInputs()),
    ).rejects.toThrow('Action contract input validation');
    expect(state.labels).toEqual([]);
  });

  it('refuses label artwork from another brand', async () => {
    const { engine, state } = registerEffects();

    await expect(
      run(
        engine,
        'effect-label-composite',
        { shape: 'can' },
        labelInputs({ label: 'other-brand-label' }),
      ),
    ).rejects.toThrow('Every source must belong to the brand');
    expect(state.labels).toEqual([]);
    expect(state.created).toEqual([]);
  });

  it('draws a blockout for the brand from the chosen cast size and move', async () => {
    const { engine, state } = registerEffects();

    const result = await run(
      engine,
      'orbitBlockout',
      { brandId: 'brand-1', duration: 8, height: 1280, width: 720 },
      new Map<string, unknown>([
        ['characters', '2'],
        ['move', 'cuts'],
      ]),
    );

    expect(state.blockouts).toEqual([
      {
        characters: 2,
        durationSeconds: 8,
        height: 1280,
        move: 'cuts',
        outputKey: 'out-1.mp4',
        width: 720,
      },
    ]);
    expect(state.created).toEqual([
      expect.objectContaining({ brandId: 'brand-1', category: 'VIDEO' }),
    ]);
    expect(result).toEqual({
      id: 'out-1',
      status: 'GENERATED',
      videoUrl: 'https://api/videos/out-1',
    });
  });

  it('refuses a blockout with a bad cast size, a bad move or no brand', async () => {
    const { engine, state } = registerEffects();
    const blockout = (
      config: Record<string, unknown>,
      inputs: [string, unknown][],
    ) => run(engine, 'orbitBlockout', config, new Map(inputs));

    await expect(
      blockout({ brandId: 'brand-1' }, [['characters', '4']]),
    ).rejects.toThrow('1 to 3 main characters');
    await expect(
      blockout({ brandId: 'brand-1' }, [['characters', 'many']]),
    ).rejects.toThrow('1 to 3 main characters');
    await expect(
      blockout({ brandId: 'brand-1' }, [['move', 'spin']]),
    ).rejects.toThrow('Action contract input validation');
    await expect(blockout({}, [])).rejects.toThrow('require a brandId');
    expect(state.blockouts).toEqual([]);
    expect(state.created).toEqual([]);
  });

  it('marks the blockout failed when it cannot be drawn', async () => {
    const { engine, state } = registerEffects({ isFilesBroken: true });

    await expect(
      run(engine, 'orbitBlockout', { brandId: 'brand-1' }, new Map()),
    ).rejects.toThrow('encoder failed');
    expect(state.failed).toEqual([['out-1', 'org-1']]);
    expect(state.completed).toEqual([]);
  });
});
