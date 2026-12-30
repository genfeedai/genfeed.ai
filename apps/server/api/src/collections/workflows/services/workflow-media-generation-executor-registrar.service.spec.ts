import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import type { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { createWorkflowVideoDispatch } from '@api/collections/workflows/services/workflow-video-dispatch.testing';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import * as imageGenerationBriefRegistry from '@api/services/generation-brief/image-generation-brief-registry';
import type { ElevenLabsService } from '@api/services/integrations/elevenlabs/services/elevenlabs.service';
import { ElevenLabsConnectionService } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import {
  AgentFailureReason,
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
} from '@genfeedai/contracts';
import { QWEN_IMAGE_MODEL_KEY } from '@genfeedai/contracts/api-types/contracts/generation-capability-profile.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  createExecutableActionNode,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const SEEDANCE = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5;
const KLING = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO;
const imageUrl = (id: string) => `https://api.test/images/${id}`;
const videoUrl = (id: string) => `https://api.test/videos/${id}`;

function asset(id: string, overrides: Row = {}): Row {
  return {
    brandId: 'brand-1',
    category: IngredientCategory.IMAGE,
    id,
    isDeleted: false,
    organizationId: 'org-1',
    status: IngredientStatus.GENERATED,
    ...overrides,
  };
}

/**
 * The media steps with their real planner, output helper and step charge. The
 * Library, the provider runs and the providers themselves keep what happened to
 * them; each option makes one of them misbehave.
 */
function createWorld({
  hasGrants = false,
  keys = {},
  keyLookupError,
  library = [],
  replicateError,
  speech,
}: {
  /** Authorized delivery is on, so providers get signed Library URLs. */
  hasGrants?: boolean;
  /** The organization's own provider keys. */
  keys?: Partial<Record<ByokProvider, string>>;
  keyLookupError?: Error;
  library?: Row[];
  replicateError?: Error;
  speech?: Error | Row;
} = {}) {
  const assets = new Map(library.map((row) => [String(row.id), row]));
  const world = {
    /** Provider runs a callback would finish. */
    continuations: [] as Row[],
    jobs: [] as Row[],
    metadata: new Map<string, Row>(),
    outputs: [] as Row[],
    spoken: [] as Row[],
    warnings: [] as unknown[][],
  };
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, value]) => {
      if (key === 'OR')
        return (value as Row[]).some((option) => matches(row, option));
      if (key === 's3Key')
        return String(row.s3Key ?? '').endsWith(
          (value as { endsWith: string }).endsWith,
        );
      return row[key] === value;
    });
  const find = async (where: Row) =>
    [...assets.values()].find((row) => matches(row, where)) ?? null;
  const patchContinuation = async ({
    continuationId,
    ...data
  }: {
    continuationId: string;
  }) => {
    const row = world.continuations.find(({ id }) => id === continuationId);
    if (!row) throw new Error('Unknown continuation');
    Object.assign(row, data);
  };

  const config = asConfigService({
    apiUrl: 'https://api.test',
    cdnUrl: 'https://cdn.test',
    ingredientsEndpoint: 'https://api.test',
    isAuthorizedMediaDeliveryEnabled: hasGrants,
  });
  const helper = new WorkflowEngineExecutorHelperService(
    config,
    {
      createMediaDocumentsInternal: async (data: Row) => {
        const id = `output-${world.outputs.length + 1}`;
        const row = { ...data, id, isDeleted: false };
        world.outputs.push(row);
        assets.set(id, row);
        world.metadata.set(`metadata-of-${id}`, {});
        return {
          ingredientData: { id },
          metadataData: { id: `metadata-of-${id}` },
        };
      },
    } as unknown as SharedService,
    {
      patch: async (id: string, data: Row) => {
        Object.assign(world.metadata.get(id) ?? {}, data);
      },
    } as unknown as MetadataService,
    {
      find: async (where: Row) =>
        [...assets.values()].filter((row) => matches(row, where)),
      findOne: find,
      findOneSelect: find,
      patch: async (id: string, data: Row) => {
        Object.assign(assets.get(id) ?? {}, data);
      },
      patchAll: async (where: Row, data: Row) => {
        const row = await find(where);
        if (row) Object.assign(row, data);
        return { modifiedCount: row ? 1 : 0 };
      },
    } as unknown as IngredientsService,
    {
      createBeforeProviderSubmission: async (input: Row) => {
        const id = `continuation-${world.continuations.length + 1}`;
        world.continuations.push({ ...input, id });
        return { continuationId: id };
      },
      failProviderSubmission: patchContinuation,
      markProviderSubmitted: patchContinuation,
    } as unknown as WorkflowNodeContinuationService,
  );
  const logger = createMockLogger({
    warn: (...args: unknown[]) => {
      world.warnings.push(args);
    },
  });
  const plan = new WorkflowMediaProviderPlanService(
    helper,
    logger,
    personasServiceStub(),
    {
      buildPrompt: async () => {
        throw new Error('A compiled prompt must not be built again');
      },
    } as unknown as PromptBuilderService,
    {
      getPresignedDownloadUrl: async (id: string, folder: string) =>
        `https://storage.test/${folder}/${id}?sig=signed`,
    } as unknown as FilesClientService,
    config,
    {
      issueExecutionUrls: async (scope: Row, ids: string[]) => {
        const urls = new Map<string, string>();
        for (const id of ids) {
          const row = await find({
            id,
            isDeleted: false,
            organizationId: scope.organizationId,
          });
          if (!row) throw new Error('Media is unavailable');
          urls.set(
            id,
            `https://cdn.test/signed/${id}?for=${scope.brandId}.${scope.userId}`,
          );
        }
        return urls;
      },
    } as unknown as AuthorizedMediaUrlService,
  );
  const lookUpKey = (organizationId: string, provider: ByokProvider) => {
    if (keyLookupError) throw keyLookupError;
    const apiKey = organizationId === 'org-1' ? keys[provider] : undefined;
    return apiKey ? { apiKey, credentialId: 'credential-1' } : undefined;
  };
  const byok = {
    lookupApiKeyWithIdentity: async (org: string, provider: ByokProvider) =>
      lookUpKey(org, provider),
    resolveApiKey: async (org: string, provider: ByokProvider) =>
      lookUpKey(org, provider),
  } as unknown as ByokService;
  const ledger = createStepChargeLedger();
  const engine = new WorkflowEngine();
  const runModel = async (
    model: string,
    input: Row,
    apiKey: string | undefined,
    continuationId: string,
  ) => {
    world.jobs.push({ apiKey, continuationId, input, model });
    if (replicateError) throw replicateError;
    return `prediction-${world.jobs.length}`;
  };
  new WorkflowMediaGenerationExecutorRegistrarService(
    generationKindsWithOff(),
    helper,
    logger,
    plan,
    {
      generateAndUploadAudio: async (
        voiceId: string,
        text: string,
        outputId: string,
        organizationId: string,
        userId: string,
        apiKey: string,
        options: Row,
      ) => {
        world.spoken.push({
          apiKey,
          options,
          organizationId,
          outputId,
          text,
          userId,
          voiceId,
        });
        if (speech instanceof Error) throw speech;
        return speech;
      },
    } as unknown as ElevenLabsService,
    { runModel } as unknown as ReplicateService,
    byok,
    undefined,
    undefined,
    createWorkflowVideoDispatch({ helper, runModel }),
    undefined,
    ledger.stepCharge,
    new ElevenLabsConnectionService(byok),
  ).register(engine);

  const run = async (
    actionId: string,
    parameters: Row,
    inputs: Row = {},
  ): Promise<unknown> => {
    const executor = engine.getExecutor('genfeedAction');
    if (!executor) throw new Error('No action executor is registered');
    return executor(
      createExecutableActionNode({
        actionId,
        id: 'step-1',
        label: actionId,
        parameters,
      }),
      new Map(Object.entries(inputs)),
      {
        executionId: 'execution-1',
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );
  };
  return { ledger, plan, run, world };
}

const NOTHING_STARTED = {
  continuations: [],
  jobs: [],
  outputs: [],
  spoken: [],
};

describe('workflow image and video steps', () => {
  it('refuses a Fal video without its funded dispatch', async () => {
    const { plan, run, world } = createWorld({
      keyLookupError: new Error('A key was looked up'),
    });
    // The planner's own spec prepares a reviewed Fal contract.
    vi.spyOn(plan, 'prepareVideo').mockResolvedValue({
      actionId: 'videoGen',
      provider: 'fal',
    } as never);

    await expect(
      run('videoGen', {
        brandId: 'brand-1',
        model: 'fal/bytedance/seedance-2.5/text-to-video',
        prompt: 'Continue',
      }),
    ).rejects.toThrow('funded native dispatch adapter');
    expect(world).toMatchObject(NOTHING_STARTED);
  });

  it('extends a Library video natively and keeps its parent', async () => {
    const { run, world } = createWorld({
      library: [asset('source-1', { category: IngredientCategory.VIDEO })],
    });

    await run(
      'videoGen',
      {
        actionVerb: 'extend',
        brandId: 'brand-1',
        duration: 8,
        model: SEEDANCE,
        parentIngredientId: 'source-1',
        prompt: 'Continue into the next room',
      },
      { videoReference: videoUrl('source-1') },
    );

    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({
          aspect_ratio: 'adaptive',
          duration: 8,
          reference_videos: ['https://storage.test/videos/source-1?sig=signed'],
        }),
        model: SEEDANCE,
      }),
    ]);
    expect(world.outputs).toEqual([
      expect.objectContaining({
        parentId: 'source-1',
        providerData: expect.objectContaining({
          actionVerb: 'extend',
          dispatchMode: 'native',
          referenceAssetIds: ['source-1'],
        }),
        sourceIds: ['source-1'],
      }),
    ]);
  });

  it('sends a reference as a link signed for the brand and user of the run', async () => {
    const { run, world } = createWorld({
      hasGrants: true,
      library: [asset('source-1', { s3Key: 'ingredients/images/stored-1' })],
    });

    await run('imageGen', {
      brandId: 'brand-1',
      model: QWEN_IMAGE_MODEL_KEY,
      prompt: 'A launch poster',
      references: ['source-1'],
    });

    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({
          image: 'https://cdn.test/signed/source-1?for=brand-1.user-1',
        }),
      }),
    ]);
  });

  it('keeps the negative prompt and the compiled brief on the output and the result', async () => {
    const { run, world } = createWorld();
    const evidence = {
      compilerId: 'qwen-image-image-compiler',
      status: 'compiled',
      surface: 'workflow',
    };

    const result = await run('imageGen', {
      brandId: 'brand-1',
      height: 1024,
      model: QWEN_IMAGE_MODEL_KEY,
      negativePrompt: 'watermark, blurry text',
      prompt: 'A launch poster',
      width: 1024,
    });

    expect(world.jobs).toEqual([
      {
        apiKey: undefined,
        continuationId: 'continuation-1',
        input: expect.objectContaining({
          negative_prompt: 'watermark, blurry text',
        }),
        model: QWEN_IMAGE_MODEL_KEY,
      },
    ]);
    expect(world.outputs).toEqual([
      expect.objectContaining({
        brandId: 'brand-1',
        generationPrompt: 'A launch poster',
        generationSource: expect.stringContaining('generation-brief:v1:'),
        negativePrompt: 'watermark, blurry text',
        organizationId: 'org-1',
        providerData: expect.objectContaining(evidence),
        status: IngredientStatus.PROCESSING,
        userId: 'user-1',
      }),
    ]);
    expect(world.continuations).toEqual([
      expect.objectContaining({
        actionId: 'imageGen',
        externalId: 'prediction-1',
        ingredientId: 'output-1',
        isByok: false,
        provider: 'replicate',
      }),
    ]);
    expect(result).toMatchObject({
      generationBriefEvidence: evidence,
      generationSource: world.outputs[0]?.generationSource,
      id: 'output-1',
      imageUrl: imageUrl('output-1'),
      status: IngredientStatus.PROCESSING,
    });
  });

  // #5294: a run that skips credits for an own key must also run on that key.
  it.each([
    { actionId: 'imageGen', model: QWEN_IMAGE_MODEL_KEY },
    { actionId: 'videoGen', model: KLING },
  ])(
    'runs $actionId on the own Replicate key and records that it did',
    async ({ actionId, model }) => {
      const { run, world } = createWorld({
        keys: {
          [ByokProvider.ELEVENLABS]: 'other-key',
          [ByokProvider.REPLICATE]: 'org-replicate-key',
        },
      });

      await run(actionId, { brandId: 'brand-1', model, prompt: 'A slow pan' });

      expect(world.jobs).toEqual([
        expect.objectContaining({ apiKey: 'org-replicate-key', model }),
      ]);
      expect(world.continuations).toEqual([
        expect.objectContaining({ actionId, isByok: true }),
      ]);
    },
  );

  it('starts nothing when the compiler a model needs is unavailable', async () => {
    const entry =
      imageGenerationBriefRegistry.getImageGenerationBriefRegistryEntry(
        QWEN_IMAGE_MODEL_KEY,
      );
    if (!entry) throw new Error('Qwen Image has no registry entry');
    const lookup = vi
      .spyOn(
        imageGenerationBriefRegistry,
        'getImageGenerationBriefRegistryEntry',
      )
      .mockReturnValueOnce(entry)
      .mockReturnValueOnce(undefined);
    const { run, world } = createWorld();

    try {
      await expect(
        run('imageGen', {
          brandId: 'brand-1',
          model: QWEN_IMAGE_MODEL_KEY,
          prompt: 'A launch poster',
        }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    } finally {
      lookup.mockRestore();
    }
    expect(world).toMatchObject(NOTHING_STARTED);
  });

  it('sends the first and last frame of a video', async () => {
    const { run, world } = createWorld({
      library: [asset('first-1'), asset('last-1')],
    });

    const result = await run('videoGen', {
      brandId: 'brand-1',
      image: 'first-1',
      lastFrame: 'last-1',
      model: KLING,
      prompt: 'A product rotates toward camera',
    });

    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({
          end_image: imageUrl('last-1'),
          start_image: imageUrl('first-1'),
        }),
        model: KLING,
      }),
    ]);
    expect(result).toMatchObject({
      id: 'output-1',
      videoUrl: videoUrl('output-1'),
    });
  });
});

describe('identity-locked clip-chain segments (#4653)', () => {
  const identityReferences = [
    { assetId: 'character-1', role: 'character' },
    { assetId: 'product-1', role: 'product' },
  ];
  const stills = [asset('character-1'), asset('product-1')];
  const segment = {
    brandId: 'brand-1',
    identityReferences,
    model: SEEDANCE,
    prompt: 'Segment two beat',
  };
  const lastFrame = { image: imageUrl('last-1') };

  it('leads the references with the last frame when a model takes no frames beside them', async () => {
    const { run, world } = createWorld({
      library: [...stills, asset('last-1')],
    });

    const result = await run('videoGen', segment, lastFrame);

    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: expect.objectContaining({
          reference_images: [
            imageUrl('last-1'),
            imageUrl('character-1'),
            imageUrl('product-1'),
          ],
        }),
      }),
    ]);
    expect(world.outputs).toEqual([
      expect.objectContaining({
        providerData: expect.objectContaining({
          appliedFields: expect.arrayContaining([
            'references.subject',
            'references.character',
            'references.product',
          ]),
        }),
        sourceIds: ['character-1', 'product-1'],
      }),
    ]);
    expect(result).toMatchObject({
      identityLock: {
        omittedFrameRoles: [],
        omittedReferences: [],
        references: identityReferences,
      },
    });
  });

  it('keeps the character and drops the last frame when a model has one image slot', async () => {
    const { run, world } = createWorld({
      library: [...stills, asset('last-1')],
    });

    const result = await run(
      'videoGen',
      { ...segment, model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST },
      lastFrame,
    );

    const input = world.jobs[0]?.input;
    expect(input).toMatchObject({ image: imageUrl('character-1') });
    expect(input).not.toHaveProperty('last_frame');
    expect(input).not.toHaveProperty('reference_images');
    expect(result).toMatchObject({
      identityLock: {
        omittedFrameRoles: ['first_frame'],
        omittedReferences: [{ assetId: 'product-1', role: 'product' }],
        references: [{ assetId: 'character-1', role: 'character' }],
      },
    });
    expect(world.warnings).toEqual([
      [
        expect.stringContaining('identity lock omitted'),
        expect.objectContaining({
          nodeId: 'step-1',
          omittedFrameRoles: ['first_frame'],
        }),
      ],
    ]);
  });

  const UNAVAILABLE =
    'Identity character reference character-1 is unavailable for this organization';
  it.each([
    {
      character: { isDeleted: true },
      error: UNAVAILABLE,
      name: 'a deleted still',
    },
    {
      character: { organizationId: 'org-2' },
      error: UNAVAILABLE,
      name: 'a still of another organization',
    },
    {
      character: { category: IngredientCategory.VIDEO },
      error: UNAVAILABLE,
      name: 'a video in place of a still',
    },
    {
      character: { brandId: 'brand-2' },
      error: 'does not belong to the run brand',
      name: 'a still of another brand',
    },
  ])('refuses $name and starts nothing', async ({ character, error }) => {
    const { run, world } = createWorld({
      library: [asset('character-1', character), asset('product-1')],
    });

    await expect(run('videoGen', segment)).rejects.toThrow(error);
    expect(world).toMatchObject(NOTHING_STARTED);
  });

  it('refuses a reference without a role instead of dropping the lock', async () => {
    const { run, world } = createWorld({ library: stills });

    await expect(
      run('videoGen', {
        ...segment,
        identityReferences: [{ assetId: 'character-1' }],
      }),
    ).rejects.toThrow();
    expect(world).toMatchObject(NOTHING_STARTED);
  });
});

describe('workflow reframe step', () => {
  const reframe = { targetAspectRatio: '9:16' };
  const stored = asset('source-1', { s3Key: 'ingredients/images/stored-1' });

  it('signs a Library image, makes a child of it and holds the price for the callback', async () => {
    const { ledger, run, world } = createWorld({
      hasGrants: true,
      library: [stored],
    });

    const result = await run('reframe', reframe, {
      media: imageUrl('source-1'),
    });

    expect(world.jobs).toEqual([
      {
        apiKey: undefined,
        continuationId: 'continuation-1',
        input: {
          aspect_ratio: '9:16',
          image: 'https://cdn.test/signed/source-1?for=brand-1.user-1',
        },
        model: MODEL_KEYS.REPLICATE_LUMA_REFRAME_IMAGE,
      },
    ]);
    expect(world.outputs).toEqual([
      expect.objectContaining({ brandId: 'brand-1', parentId: 'source-1' }),
    ]);
    expect(ledger.outputHolds()).toEqual({ 'output-1': 3 });
    expect(ledger.heldCredits()).toBe(0);
    expect(result).toMatchObject({
      format: 'image',
      id: 'output-1',
      mediaUrl: imageUrl('output-1'),
      targetAspectRatio: '9:16',
    });
  });

  it('parents the reframe of an uploaded video on its asset, not its file name', async () => {
    // An upload's file is stored under a uuid that is not its asset id.
    const storageId = '0f8b6c1e-2d4a-4b7e-9c31-5a6d7e8f9012';
    const signed = `https://cdn.test/videos/${storageId}?Signature=abc`;
    const { run, world } = createWorld({
      hasGrants: true,
      library: [
        asset('upload-1', {
          category: IngredientCategory.VIDEO,
          s3Key: `ingredients/videos/${storageId}`,
          status: IngredientStatus.UPLOADED,
        }),
      ],
    });

    await run('reframe', reframe, { media: signed });

    expect(world.outputs).toEqual([
      expect.objectContaining({ brandId: 'brand-1', parentId: 'upload-1' }),
    ]);
    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: { aspect_ratio: '9:16', video: signed },
      }),
    ]);
  });

  it('signs an unsigned link to an uploaded file for the asset that stores it', async () => {
    const storageId = '0f8b6c1e-2d4a-4b7e-9c31-5a6d7e8f9012';
    const { run, world } = createWorld({
      hasGrants: true,
      library: [
        asset('upload-1', {
          category: IngredientCategory.VIDEO,
          s3Key: `ingredients/videos/${storageId}`,
          status: IngredientStatus.UPLOADED,
        }),
      ],
    });

    await run('reframe', reframe, { media: videoUrl(storageId) });

    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: {
          aspect_ratio: '9:16',
          video: 'https://cdn.test/signed/upload-1?for=brand-1.user-1',
        },
      }),
    ]);
    expect(world.outputs).toEqual([
      expect.objectContaining({ parentId: 'upload-1' }),
    ]);
  });

  it.each([
    ["another organization's upload", { organizationId: 'org-2' }],
    ['a deleted upload', { isDeleted: true }],
  ])('refuses an unsigned link to %s', async (_case, overrides) => {
    const storageId = '0f8b6c1e-2d4a-4b7e-9c31-5a6d7e8f9012';
    const { run, world } = createWorld({
      hasGrants: true,
      library: [
        asset('upload-1', {
          category: IngredientCategory.VIDEO,
          s3Key: `ingredients/videos/${storageId}`,
          ...overrides,
        }),
      ],
    });

    await expect(
      run(
        'reframe',
        { ...reframe, brandId: 'brand-1' },
        { media: videoUrl(storageId) },
      ),
    ).rejects.toThrow('Media is unavailable');
    expect(world).toMatchObject(NOTHING_STARTED);
  });

  it('sends a link that is already signed as it is', async () => {
    const signed = 'https://cdn.test/images/stored-1?Signature=abc';
    const { ledger, run, world } = createWorld({
      hasGrants: true,
      library: [stored],
    });

    await run('reframe', { ...reframe, brandId: 'brand-1' }, { media: signed });

    expect(world.jobs).toEqual([
      expect.objectContaining({
        input: { aspect_ratio: '9:16', image: signed },
      }),
    ]);
    expect(ledger.outputHolds()).toEqual({ 'output-1': 3 });
  });

  it('holds nothing and makes no output when the media cannot be found', async () => {
    const { ledger, run, world } = createWorld({ hasGrants: true });

    await expect(
      run(
        'reframe',
        { ...reframe, brandId: 'brand-1' },
        { media: imageUrl('source-1') },
      ),
    ).rejects.toThrow('Media is unavailable');
    expect(world).toMatchObject(NOTHING_STARTED);
    expect(ledger.outputHolds()).toEqual({});
    expect(ledger.heldCredits()).toBe(0);
  });

  it.each([
    {
      error: new ReplicateProviderError(
        AgentFailureReason.INSUFFICIENT_CREDITS,
        'Replicate refused the job',
        { isRetryable: false, statusCode: 402 },
      ),
      holds: {},
      name: 'returns the held price when Replicate refuses the job',
    },
    {
      error: new Error('socket hang up'),
      holds: { 'output-1': 3 },
      name: 'keeps the held price when Replicate may have taken the job',
    },
  ])('$name', async ({ error, holds }) => {
    const { ledger, run } = createWorld({
      library: [stored],
      replicateError: error,
    });

    await expect(
      run('reframe', reframe, { media: imageUrl('source-1') }),
    ).rejects.toThrow(error.message);
    expect(ledger.outputHolds()).toEqual(holds);
    expect(ledger.heldCredits()).toBe(0);
    expect(ledger.charges).toEqual([]);
  });
});

describe('workflow speech step', () => {
  const speak = { brandId: 'brand-1', voiceId: 'voice-1' };
  const text = { text: 'Hello there' };
  const ownKey = { [ByokProvider.ELEVENLABS]: 'own-key' };

  it('speaks on the own key for free and saves where the audio is stored', async () => {
    const { ledger, run, world } = createWorld({
      keys: ownKey,
      speech: {
        audioUrl: 'https://cdn.test/audio.mp3',
        duration: 5,
        uploadResult: {
          contentType: 'audio/mpeg',
          publicUrl: 'https://cdn.test/audio.mp3',
          s3Key: 'ingredients/musics/clip',
          size: 81,
        },
      },
    });

    const result = await run(
      'textToSpeech',
      { ...speak, language: 'fr', speed: 1.1 },
      text,
    );

    expect(world.spoken).toEqual([
      {
        apiKey: 'own-key',
        options: { languageCode: 'fr', speed: 1.1 },
        organizationId: 'org-1',
        outputId: 'output-1',
        text: 'Hello there',
        userId: 'user-1',
        voiceId: 'voice-1',
      },
    ]);
    expect(world.outputs).toEqual([
      expect.objectContaining({
        s3Key: 'ingredients/musics/clip',
        status: IngredientStatus.GENERATED,
      }),
    ]);
    const metadata = world.metadata.get('metadata-of-output-1');
    expect(metadata).toMatchObject({
      duration: 5,
      hasAudio: true,
      result: 'https://cdn.test/audio.mp3',
      size: 81,
    });
    expect(metadata).not.toHaveProperty('s3Key');
    expect(metadata).not.toHaveProperty('publicUrl');
    expect(result).toMatchObject({
      audioUrl: 'https://api.test/musics/output-1',
      duration: 5,
      id: 'output-1',
    });
    expect(ledger.charges).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('fails the output when the voice provider fails', async () => {
    const { ledger, run, world } = createWorld({
      keys: ownKey,
      speech: new Error('voice down'),
    });

    await expect(run('textToSpeech', speak, text)).rejects.toThrow(
      'voice down',
    );
    expect(world.outputs).toEqual([
      expect.objectContaining({ status: IngredientStatus.FAILED }),
    ]);
    expect(ledger.charges).toEqual([]);
  });

  it.each([
    {
      error: 'Connect your ElevenLabs account',
      name: 'no account is connected',
      options: { keys: { [ByokProvider.REPLICATE]: 'other-key' } },
    },
    {
      error: 'BYOK unavailable',
      name: 'the key lookup fails',
      options: { keyLookupError: new Error('BYOK unavailable') },
    },
  ])('starts nothing when $name', async ({ error, options }) => {
    const { ledger, run, world } = createWorld(options);

    await expect(run('textToSpeech', speak, text)).rejects.toThrow(error);
    expect(world).toMatchObject(NOTHING_STARTED);
    expect(ledger.heldCredits()).toBe(0);
  });
});
