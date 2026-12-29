import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import type { WorkflowUpscaleFunding } from '@api/collections/workflows/services/workflow-upscale-funding.service';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import {
  AgentFailureReason,
  IngredientCategory,
  IngredientStatus,
  TransformationCategory,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { describe, expect, it } from 'vitest';

type Row = Record<string, unknown>;

const context = {
  organizationId: 'org-1',
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};
const SOURCE_URL = 'https://api.test/images/source-1';

/**
 * The upscale step with a Library, a credit hold and a Replicate that keep what
 * happened to them. Each option makes one of them misbehave.
 */
function createWorld({
  bindError,
  category = IngredientCategory.IMAGE,
  fundError,
  isFundingWired = true,
  submitError,
}: {
  bindError?: Error;
  category?: IngredientCategory;
  fundError?: Error;
  isFundingWired?: boolean;
  submitError?: Error;
} = {}) {
  const isVideo = category === IngredientCategory.VIDEO;
  const world = {
    /** The provider run a webhook would finish, and why it failed. */
    continuations: [] as Row[],
    /** One hold for the request; an output takes its share when it is bound. */
    hold: { isPoolOpen: false, share: 'none' as string, priced: [] as Row[] },
    jobs: [] as Row[],
    outputs: [] as Row[],
  };
  const { hold } = world;
  const funding: WorkflowUpscaleFunding = {
    bind: async (ingredientId) => {
      if (bindError) throw bindError;
      hold.share = `held for ${ingredientId}`;
    },
    model: isVideo
      ? MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE
      : MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
    providerInput: isVideo
      ? { target_fps: 30, target_resolution: '1080p' }
      : { upscale_factor: '2x' },
    reject: async (ingredientId) => {
      hold.share = `returned for ${ingredientId}`;
    },
    releasePool: async () => {
      hold.isPoolOpen = false;
    },
    sourceUrl: 'https://storage.test/issued-source',
  };
  const helper = {
    buildMediaIngredientUrl: (id: string, kind: string) =>
      `https://api.test/${kind}/${id}`,
    createAndLinkProcessingOutput: async ({
      output,
      runProvider,
    }: {
      output: Row;
      runProvider: (id: string, continuationId: string) => Promise<unknown>;
    }) => {
      const id = `output-${world.outputs.push(output)}`;
      const continuation: Row = { id: 'continuation-1', outputId: id };
      world.continuations.push(continuation);
      continuation.externalId = await runProvider(id, 'continuation-1');
      return { ingredientId: id, metadataId: 'metadata-1' };
    },
    failProviderContinuationSubmission: async ({
      continuationId,
      error,
      organizationId,
    }: {
      continuationId: string;
      error: string;
      organizationId: string;
    }) => {
      Object.assign(
        world.continuations.find(({ id }) => id === continuationId) ?? {},
        { error, organizationId },
      );
    },
    readConfigString: (config: Row, key: string) => config[key],
    requireMediaAsset: async (
      url: string,
      organizationId: string,
      allowed: IngredientCategory[],
    ) => {
      if (
        !url.endsWith('/source-1') ||
        organizationId !== 'org-1' ||
        !allowed.includes(category)
      )
        throw new Error('Source not found');
      return { brandId: 'brand-1', category, id: 'source-1' };
    },
    wrapEngineExecutor:
      (executor: INodeExecutor): NodeExecutor =>
      async (node, inputs, ctx) =>
        (await executor.execute({ context: ctx, inputs, node })).data,
  };
  const engine = new WorkflowEngine();
  new WorkflowMediaGenerationExecutorRegistrarService(
    generationKindsWithOff(),
    helper as never,
    { log: () => undefined } as never,
    {} as never,
    undefined,
    {
      runModel: async (
        model: string,
        input: Row,
        apiKey: string | undefined,
        continuationId: string,
      ) => {
        world.jobs.push({
          apiKey,
          continuationId,
          input,
          model,
          shareWhenSent: hold.share,
        });
        if (submitError) throw submitError;
        return 'prediction-1';
      },
    } as never,
    undefined,
    undefined,
    undefined,
    undefined,
    isFundingWired
      ? ({
          fund: async (request: Row) => {
            if (fundError) throw fundError;
            hold.priced.push(request);
            hold.isPoolOpen = true;
            return funding;
          },
        } as never)
      : undefined,
  ).register(engine);

  const upscale = async (
    config: Row = {},
    { media = SOURCE_URL, organizationId = 'org-1' } = {},
  ) => {
    const executor = engine.getExecutor('genfeedAction');
    if (!executor) throw new Error('Upscale is not registered');
    return executor(
      createExecutableActionNode({
        actionId: 'upscale',
        id: 'upscale-1',
        label: 'Upscale',
        parameters: { model: 'topaz', scale: '2x', ...config },
      }),
      new Map<string, unknown>([['media', media]]),
      { ...context, organizationId },
    );
  };
  return { upscale, world };
}

const UNTOUCHED = { continuations: [], jobs: [], outputs: [] };

describe('workflow upscale step', () => {
  it('makes a child of the source and holds its price before Replicate sees the job', async () => {
    const { upscale, world } = createWorld();

    const result = await upscale();

    expect(world.outputs).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        category: IngredientCategory.IMAGE,
        model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
        organizationId: 'org-1',
        parentIngredientId: 'source-1',
        transformations: [TransformationCategory.UPSCALED],
        userId: 'user-1',
      }),
    ]);
    expect(world.hold).toEqual({
      isPoolOpen: false,
      priced: [
        {
          brandId: 'brand-1',
          category: IngredientCategory.IMAGE,
          organizationId: 'org-1',
          scale: '2x',
          source: expect.objectContaining({ id: 'source-1' }),
          targetFps: undefined,
          targetResolution: undefined,
          userId: 'user-1',
        },
      ],
      share: 'held for output-1',
    });
    expect(world.jobs).toEqual([
      {
        apiKey: undefined,
        continuationId: 'continuation-1',
        input: {
          image: 'https://storage.test/issued-source',
          upscale_factor: '2x',
        },
        model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
        shareWhenSent: 'held for output-1',
      },
    ]);
    expect(result).toEqual({
      id: 'output-1',
      mediaUrl: `https://api.test/${IngredientCategory.IMAGE}/output-1`,
      model: MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE,
      scale: '2x',
      status: IngredientStatus.PROCESSING,
    });
  });

  it('prices a video from the step settings and runs the priced ones', async () => {
    const { upscale, world } = createWorld({
      category: IngredientCategory.VIDEO,
    });

    await upscale({ brandId: 'brand-2', fps: 30, resolution: '1080p' });

    expect(world.hold.priced).toEqual([
      expect.objectContaining({
        brandId: 'brand-2',
        category: IngredientCategory.VIDEO,
        targetFps: 30,
        targetResolution: '1080p',
      }),
    ]);
    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: {
          target_fps: 30,
          target_resolution: '1080p',
          video: 'https://storage.test/issued-source',
        },
        model: MODEL_KEYS.REPLICATE_TOPAZ_VIDEO_UPSCALE,
      }),
    ]);
  });

  it('sends Replicate the address issued for the stored source, never the one it was given', async () => {
    const { upscale, world } = createWorld();

    await upscale({}, { media: 'https://attacker.test/images/source-1' });

    expect(world.jobs).toHaveLength(1);
    expect(JSON.stringify(world.jobs)).not.toContain('attacker.test');
  });

  it.each([
    [
      'the source has no price',
      { fundError: new Error('size unknown') },
      {},
      'size unknown',
    ],
    [
      'credits cannot be held',
      { isFundingWired: false },
      {},
      'Upscale funding is unavailable',
    ],
    [
      'the source belongs to another organization',
      {},
      { organizationId: 'org-2' },
      'Source not found',
    ],
    [
      'the source is neither an image nor a video',
      { category: IngredientCategory.MUSIC },
      {},
      'Source not found',
    ],
  ])(
    'makes and sends nothing when %s',
    async (_label, options, request, message) => {
      const { upscale, world } = createWorld(options);

      await expect(upscale({}, request)).rejects.toThrow(message);

      expect(world).toMatchObject(UNTOUCHED);
      expect(world.hold).toMatchObject({ isPoolOpen: false, share: 'none' });
    },
  );

  it('returns the held price when Replicate refuses the job', async () => {
    const { upscale, world } = createWorld({
      submitError: new ReplicateProviderError(
        AgentFailureReason.INSUFFICIENT_CREDITS,
        'rejected',
        { isRetryable: false, statusCode: 402 },
      ),
    });

    await expect(upscale()).rejects.toThrow('rejected');

    expect(world.hold).toMatchObject({
      isPoolOpen: false,
      share: 'returned for output-1',
    });
  });

  it('keeps the held price when Replicate may have taken the job', async () => {
    const { upscale, world } = createWorld({
      submitError: new Error('socket hang up'),
    });

    await expect(upscale()).rejects.toThrow('socket hang up');

    expect(world.hold).toMatchObject({
      isPoolOpen: false,
      share: 'held for output-1',
    });
  });

  it('sends nothing and marks the run failed when the price cannot be held for the output', async () => {
    const { upscale, world } = createWorld({
      bindError: new Error('bind failed'),
    });

    await expect(upscale()).rejects.toThrow('bind failed');

    expect(world.jobs).toEqual([]);
    expect(world.continuations).toEqual([
      {
        error: 'bind failed',
        id: 'continuation-1',
        organizationId: 'org-1',
        outputId: 'output-1',
      },
    ]);
    expect(world.hold).toMatchObject({
      isPoolOpen: false,
      share: 'returned for output-1',
    });
  });
});
