import type { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import * as imageGenerationBriefRegistry from '@api/services/generation-brief/image-generation-brief-registry';
import { ElevenLabsConnectionService } from '@api/services/integrations/elevenlabs/services/elevenlabs-connection.service';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';
import { ByokProvider } from '@genfeedai/contracts';
import { QWEN_IMAGE_MODEL_KEY } from '@genfeedai/contracts/api-types/contracts/generation-capability-profile.contract';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import {
  createExecutableActionNode,
  type INodeExecutor,
  type NodeExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflows/services/workflow-engine-executor-helper.service',
  () => ({ WorkflowEngineExecutorHelperService: class {} }),
);
vi.mock('@api/services/files-microservice/client/files-client.service', () => ({
  FilesClientService: class {},
}));
vi.mock(
  '@api/services/integrations/elevenlabs/services/elevenlabs.service',
  () => ({ ElevenLabsService: class {} }),
);
vi.mock(
  '@api/services/integrations/replicate/services/replicate.service',
  () => ({ ReplicateService: class {} }),
);
vi.mock('@api/services/prompt-builder/prompt-builder.service', () => ({
  PromptBuilderService: class {},
}));
vi.mock('@libs/logger/logger.service', () => ({ LoggerService: class {} }));
vi.mock('@api/services/media-localization/media-localization.service', () => ({
  MediaLocalizationService: class {},
}));
vi.mock('@api/services/byok/byok.service', () => ({ ByokService: class {} }));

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

function elevenLabsConnection(
  lookupApiKeyWithIdentity: () => Promise<{ apiKey: string } | undefined>,
): ElevenLabsConnectionService {
  return new ElevenLabsConnectionService({ lookupApiKeyWithIdentity } as never);
}

describe('WorkflowMediaGenerationExecutorRegistrarService', () => {
  it('refuses a Fal preparation before creating output or resolving a Replicate credential', async () => {
    const createAndLinkProcessingOutput = vi.fn();
    const runModel = vi.fn();
    const resolveApiKey = vi.fn();
    const helper = {
      createAndLinkProcessingOutput,
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const plan = {
      prepareVideo: vi
        .fn()
        .mockResolvedValue({ provider: 'fal', actionId: 'videoGen' }),
      canPrepareImage: false,
    } as unknown as WorkflowMediaProviderPlanService;
    const engine = new WorkflowEngine();
    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      plan,
      undefined,
      { runModel } as never,
      { resolveApiKey } as never,
    ).register(engine);
    const executor = getActionExecutor(engine, 'videoGen');
    expect(executor).toBeDefined();
    await expect(
      executor?.(
        {
          id: 'fal-1',
          type: 'videoGen',
          label: 'Fal video',
          config: {
            model: 'fal/bytedance/seedance-2.5/text-to-video',
            brandId: 'brand-1',
            prompt: 'Continue',
          },
          inputs: [],
        },
        new Map(),
        {
          organizationId: 'org-1',
          userId: 'user-1',
          runId: 'run-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).rejects.toThrow('funded native dispatch adapter');
    expect(createAndLinkProcessingOutput).not.toHaveBeenCalled();
    expect(runModel).not.toHaveBeenCalled();
    expect(resolveApiKey).not.toHaveBeenCalled();
  });
  it('persists native video extension lineage and dispatches the Seedance extension contract', async () => {
    const createAndLinkProcessingOutput = vi.fn(
      async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        await args.runProvider('ingredient-extended', 'continuation-extended');
        return {
          ingredientId: 'ingredient-extended',
          metadataId: 'metadata-extended',
        };
      },
    );
    const helper = {
      buildVideoIngredientUrl: (ingredientId: string) =>
        `https://api.test/videos/${ingredientId}`,
      createAndLinkProcessingOutput,
      hasOrganizationAsset: async () => true,
      extractIngredientId: (value: unknown) =>
        typeof value === 'string'
          ? value.match(/\/videos\/([^/?#]+)/i)?.[1]
          : undefined,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const replicateService = {
      runModel: vi.fn().mockResolvedValue('prediction-extended'),
    };
    const filesClientService = {
      getPresignedDownloadUrl: vi
        .fn()
        .mockResolvedValue('https://s3.example.com/source-video-1?sig=signed'),
    };
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        { buildPrompt: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[3],
        filesClientService as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[4],
      ),
      undefined,
      replicateService as never,
    ).register(engine);

    await getActionExecutor(engine, 'videoGen')?.(
      {
        config: {
          actionVerb: 'extend',
          brandId: 'brand-1',
          duration: 8,
          model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
          parentIngredientId: 'source-video-1',
          prompt: 'Continue into the next room',
        },
        id: 'video-gen-1',
        inputs: [],
        label: 'Extend video',
        type: 'videoGen',
      },
      new Map([['videoReference', 'https://api.test/videos/source-video-1']]),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );

    expect(replicateService.runModel).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
      expect.objectContaining({
        aspect_ratio: 'adaptive',
        duration: 8,
        reference_videos: ['https://s3.example.com/source-video-1?sig=signed'],
      }),
      undefined,
      'continuation-extended',
    );
    expect(filesClientService.getPresignedDownloadUrl).toHaveBeenCalledWith(
      'source-video-1',
      'videos',
    );
    expect(createAndLinkProcessingOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        output: expect.objectContaining({
          parentIngredientId: 'source-video-1',
          providerData: expect.objectContaining({
            actionVerb: 'extend',
            dispatchMode: 'native',
            referenceAssetIds: ['source-video-1'],
          }),
          references: ['source-video-1'],
        }),
      }),
    );
  });

  it('mints fresh media grants for the run scope and sends them to Replicate', async () => {
    const createAndLinkProcessingOutput = vi.fn(
      async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        await args.runProvider('ingredient-1', 'continuation-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
    );
    const helper = {
      buildImageIngredientUrl: (id: string) => `https://api.test/images/${id}`,
      createAndLinkProcessingOutput,
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const authorizeProviderInput = vi.fn(async () => ({
      image: 'https://cdn.test/signed/source-1?Signature=fresh',
    }));
    const plan = {
      authorizeProviderInput,
      canPrepareImage: true,
      prepareImage: vi.fn().mockResolvedValue({
        actionId: 'imageGen',
        input: { image: 'https://api.test/images/source-1' },
        output: { brandId: 'brand-1' },
        provider: 'replicate',
      }),
    } as unknown as WorkflowMediaProviderPlanService;
    const replicateService = { runModel: vi.fn().mockResolvedValue('p-1') };
    const engine = new WorkflowEngine();
    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      plan,
      undefined,
      replicateService as never,
    ).register(engine);

    await getActionExecutor(engine, 'imageGen')?.(
      {
        config: { brandId: 'brand-1', model: QWEN_IMAGE_MODEL_KEY },
        id: 'image-gen-1',
        inputs: [],
        label: 'Generate image',
        type: 'imageGen',
      },
      new Map(),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );

    expect(authorizeProviderInput).toHaveBeenCalledWith(
      { image: 'https://api.test/images/source-1' },
      { brandId: 'brand-1', organizationId: 'org-1', userId: 'user-1' },
      QWEN_IMAGE_MODEL_KEY,
    );
    expect(replicateService.runModel).toHaveBeenCalledWith(
      QWEN_IMAGE_MODEL_KEY,
      { image: 'https://cdn.test/signed/source-1?Signature=fresh' },
      undefined,
      'continuation-1',
    );
  });

  it.each([
    {
      mediaUrl: 'https://api.test/images/source-1',
      sent: 'https://cdn.test/signed/source-1?Signature=fresh',
    },
    {
      mediaUrl: 'https://cdn.test/images/stored-file?Signature=abc',
      sent: 'https://cdn.test/images/stored-file?Signature=abc',
    },
  ])(
    'reframes $mediaUrl from a URL Replicate can fetch',
    async ({ mediaUrl, sent }) => {
      const helper = {
        buildMediaIngredientUrl: (id: string) =>
          `https://api.test/images/${id}`,
        createAndLinkProcessingOutput: async (
          args: Parameters<
            WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
          >[0],
        ) => {
          await args.runProvider('ingredient-1', 'continuation-1');
          return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
        },
        extractIngredientId: (url: string) =>
          url.match(/\/images\/([^/?#]+)/)?.[1],
        readConfigString: () => undefined,
        resolveBrandIdFromInputOrFail: async () => 'brand-1',
        resolveMediaOutputCategory: () => 'IMAGE',
        wrapEngineExecutor,
      } as unknown as WorkflowEngineExecutorHelperService;
      const plan = {
        authorizeProviderInput: async (input: Record<string, unknown>) => ({
          ...input,
          image: 'https://cdn.test/signed/source-1?Signature=fresh',
        }),
      } as unknown as WorkflowMediaProviderPlanService;
      const replicateService = { runModel: vi.fn().mockResolvedValue('p-1') };
      const ledger = createStepChargeLedger();
      const engine = new WorkflowEngine();
      new WorkflowMediaGenerationExecutorRegistrarService(
        helper,
        { log: vi.fn() } as never,
        plan,
        undefined,
        replicateService as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        ledger.stepCharge,
      ).register(engine);

      await getActionExecutor(engine, 'reframe')?.(
        {
          config: { targetAspectRatio: '9:16' },
          id: 'reframe-1',
          inputs: [],
          label: 'Reframe',
          type: 'reframe',
        },
        new Map([['media', mediaUrl]]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      );

      expect(replicateService.runModel).toHaveBeenCalledWith(
        expect.any(String),
        { aspect_ratio: '9:16', image: sent },
        undefined,
        'continuation-1',
      );
      // The provider callback settles this hold, as it does for an upscale.
      expect(ledger.outputHolds()).toEqual({ 'ingredient-1': 3 });
      expect(ledger.heldCredits()).toBe(0);
    },
  );

  it('creates no reframe output when its media cannot be found', async () => {
    const outputs: unknown[] = [];
    const helper = {
      buildMediaIngredientUrl: (id: string) => `https://api.test/images/${id}`,
      createAndLinkProcessingOutput: async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        outputs.push(args.output);
        await args.runProvider('ingredient-1', 'continuation-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
      extractIngredientId: () => 'source-1',
      readConfigString: () => undefined,
      resolveBrandIdFromInputOrFail: async () => 'brand-1',
      resolveMediaOutputCategory: () => 'IMAGE',
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const ledger = createStepChargeLedger();
    const engine = new WorkflowEngine();
    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      {
        authorizeProviderInput: async () => {
          throw new Error('Media is unavailable');
        },
      } as unknown as WorkflowMediaProviderPlanService,
      undefined,
      { runModel: async () => 'p-1' } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ledger.stepCharge,
    ).register(engine);

    await expect(
      getActionExecutor(engine, 'reframe')?.(
        {
          config: { targetAspectRatio: '9:16' },
          id: 'reframe-1',
          inputs: [],
          label: 'Reframe',
          type: 'reframe',
        },
        new Map([['media', 'https://api.test/images/source-1']]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).rejects.toThrow('Media is unavailable');
    expect(outputs).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);
  });

  it('preserves compiled negative prompts and canonical provenance in the workflow result and persisted output', async () => {
    const createAndLinkProcessingOutput = vi.fn(
      async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        await args.runProvider('ingredient-1', 'continuation-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
    );
    const helper = {
      buildImageIngredientUrl: (ingredientId: string) =>
        `https://api.test/images/${ingredientId}`,
      createAndLinkProcessingOutput,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const promptBuilderService = { buildPrompt: vi.fn() };
    const replicateService = {
      runModel: vi.fn().mockResolvedValue('prediction-1'),
    };
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        promptBuilderService as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[3],
        undefined,
      ),
      undefined,
      replicateService as never,
    ).register(engine);

    const result = await getActionExecutor(engine, 'imageGen')?.(
      {
        config: {
          brandId: 'brand-1',
          height: 1024,
          model: QWEN_IMAGE_MODEL_KEY,
          negativePrompt: 'watermark, blurry text',
          prompt: 'A launch poster',
          width: 1024,
        },
        id: 'image-gen-1',
        inputs: [],
        label: 'Generate image',
        type: 'imageGen',
      },
      new Map(),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );

    expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
    expect(replicateService.runModel).toHaveBeenCalledWith(
      QWEN_IMAGE_MODEL_KEY,
      expect.objectContaining({ negative_prompt: 'watermark, blurry text' }),
      undefined,
      'continuation-1',
    );
    expect(createAndLinkProcessingOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        output: expect.objectContaining({
          generationPrompt: 'A launch poster',
          generationSource: expect.stringContaining('generation-brief:v1:'),
          negativePrompt: 'watermark, blurry text',
          providerData: expect.objectContaining({
            compilerId: 'qwen-image-image-compiler',
            status: 'compiled',
            surface: 'workflow',
          }),
        }),
      }),
    );
    expect(result).toMatchObject({
      generationBriefEvidence: {
        compilerId: 'qwen-image-image-compiler',
        status: 'compiled',
        surface: 'workflow',
      },
      generationSource: expect.stringContaining('generation-brief:v1:'),
    });
  });

  // #5294 imageGen/videoGen dispatched to Replicate with no key override, so
  // a BYOK credit bypass on the enclosing generation charge paid nothing
  // while Genfeed's platform key still ran the job. Resolve the org's key
  // the same way the lip-sync/TTS executors already do.
  it('forwards a resolved BYOK apiKeyOverride to the imageGen Replicate dispatch (#5294)', async () => {
    const createAndLinkProcessingOutput = vi.fn(
      async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        await args.runProvider('ingredient-1', 'continuation-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
    );
    const helper = {
      buildImageIngredientUrl: (ingredientId: string) =>
        `https://api.test/images/${ingredientId}`,
      createAndLinkProcessingOutput,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const promptBuilderService = { buildPrompt: vi.fn() };
    const replicateService = {
      runModel: vi.fn().mockResolvedValue('prediction-byok'),
    };
    const byokService = {
      resolveApiKey: vi.fn().mockResolvedValue({ apiKey: 'org-replicate-key' }),
    };
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        promptBuilderService as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[3],
        undefined,
      ),
      undefined,
      replicateService as never,
      byokService as never,
    ).register(engine);

    await getActionExecutor(engine, 'imageGen')?.(
      {
        config: {
          brandId: 'brand-1',
          height: 1024,
          model: QWEN_IMAGE_MODEL_KEY,
          prompt: 'A launch poster',
          width: 1024,
        },
        id: 'image-gen-byok',
        inputs: [],
        label: 'Generate image',
        type: 'imageGen',
      },
      new Map(),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );

    expect(byokService.resolveApiKey).toHaveBeenCalledWith(
      'org-1',
      ByokProvider.REPLICATE,
    );
    expect(replicateService.runModel).toHaveBeenCalledWith(
      QWEN_IMAGE_MODEL_KEY,
      expect.any(Object),
      'org-replicate-key',
      'continuation-1',
    );
    expect(createAndLinkProcessingOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        continuation: expect.objectContaining({ isByok: true }),
      }),
    );
  });

  it('forwards a resolved BYOK apiKeyOverride to the videoGen Replicate dispatch (#5294)', async () => {
    const createAndLinkProcessingOutput = vi.fn(
      async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        await args.runProvider('ingredient-1', 'continuation-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
    );
    const helper = {
      buildVideoIngredientUrl: (ingredientId: string) =>
        `https://api.test/videos/${ingredientId}`,
      createAndLinkProcessingOutput,
      hasOrganizationAsset: async () => true,
      extractIngredientId: () => undefined,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const replicateService = {
      runModel: vi.fn().mockResolvedValue('prediction-byok-video'),
    };
    const byokService = {
      resolveApiKey: vi.fn().mockResolvedValue({ apiKey: 'org-replicate-key' }),
    };
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        { buildPrompt: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[3],
        undefined,
      ),
      undefined,
      replicateService as never,
      byokService as never,
    ).register(engine);

    await getActionExecutor(engine, 'videoGen')?.(
      {
        config: {
          brandId: 'brand-1',
          duration: 5,
          model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
          prompt: 'A cinematic pan',
        },
        id: 'video-gen-byok',
        inputs: [],
        label: 'Generate video',
        type: 'videoGen',
      },
      new Map(),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );

    expect(byokService.resolveApiKey).toHaveBeenCalledWith(
      'org-1',
      ByokProvider.REPLICATE,
    );
    expect(replicateService.runModel).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
      expect.any(Object),
      'org-replicate-key',
      'continuation-1',
    );
    expect(createAndLinkProcessingOutput).toHaveBeenCalledWith(
      expect.objectContaining({
        continuation: expect.objectContaining({ isByok: true }),
      }),
    );
  });

  it('does not create an output or dispatch a provider request when the required compiler is unavailable', async () => {
    const registryEntry =
      imageGenerationBriefRegistry.getImageGenerationBriefRegistryEntry(
        QWEN_IMAGE_MODEL_KEY,
      );
    if (!registryEntry) {
      throw new Error('Qwen Image registry fixture is missing');
    }
    const registryLookup = vi
      .spyOn(
        imageGenerationBriefRegistry,
        'getImageGenerationBriefRegistryEntry',
      )
      .mockReturnValueOnce(registryEntry)
      .mockReturnValueOnce(undefined);
    const createAndLinkProcessingOutput = vi.fn();
    const replicateService = { runModel: vi.fn() };
    const helper = {
      buildImageIngredientUrl: vi.fn(),
      createAndLinkProcessingOutput,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        { buildPrompt: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[3],
        undefined,
      ),
      undefined,
      replicateService as never,
    ).register(engine);

    try {
      await expect(
        getActionExecutor(engine, 'imageGen')?.(
          {
            config: {
              brandId: 'brand-1',
              model: QWEN_IMAGE_MODEL_KEY,
              prompt: 'A launch poster',
            },
            id: 'image-gen-1',
            inputs: [],
            label: 'Generate image',
            type: 'imageGen',
          },
          new Map(),
          {
            organizationId: 'org-1',
            runId: 'run-1',
            userId: 'user-1',
            workflowId: 'workflow-1',
            workflowVersionId: 'version-1',
          },
        ),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    } finally {
      registryLookup.mockRestore();
    }

    expect(createAndLinkProcessingOutput).not.toHaveBeenCalled();
    expect(replicateService.runModel).not.toHaveBeenCalled();
  });

  it('registers video generation without a prompt builder and forwards the last frame', async () => {
    const createAndLinkProcessingOutput = vi.fn(
      async (
        args: Parameters<
          WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
        >[0],
      ) => {
        await args.runProvider('ingredient-1', 'continuation-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
    );
    const helper = {
      requireMediaAsset: async (id: string) => ({
        id,
        brandId: 'brand-1',
        category: 'IMAGE',
      }),
      buildMediaIngredientUrl: (id: string) => `https://api.test/images/${id}`,
      buildVideoIngredientUrl: (ingredientId: string) =>
        `https://api.test/videos/${ingredientId}`,
      createAndLinkProcessingOutput,
      hasOrganizationAsset: async () => true,
      extractIngredientId: (value: unknown) =>
        typeof value === 'string'
          ? value.match(/\/videos\/([^/?#]+)/i)?.[1]
          : undefined,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const replicateService = {
      runModel: vi.fn().mockResolvedValue('prediction-1'),
    };
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        undefined,
        undefined,
      ),
      undefined,
      replicateService as never,
    ).register(engine);

    await getActionExecutor(engine, 'videoGen')?.(
      {
        config: {
          brandId: 'brand-1',
          image: 'first-frame-1',
          lastFrame: 'last-frame-1',
          model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
          prompt: 'A product rotates toward camera',
        },
        id: 'video-gen-1',
        inputs: [],
        label: 'Generate video',
        type: 'videoGen',
      },
      new Map(),
      {
        organizationId: 'org-1',
        runId: 'run-1',
        userId: 'user-1',
        workflowId: 'workflow-1',
        workflowVersionId: 'version-1',
      },
    );

    expect(replicateService.runModel).toHaveBeenCalledWith(
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_VIDEO,
      expect.objectContaining({
        end_image: 'https://api.test/images/last-frame-1',
        start_image: 'https://api.test/images/first-frame-1',
      }),
      undefined,
      'continuation-1',
    );
  });

  describe('identity-locked clip-chain segments (#4653)', () => {
    const executionContext = {
      organizationId: 'org-1',
      runId: 'run-1',
      userId: 'user-1',
      workflowId: 'workflow-1',
      workflowVersionId: 'version-1',
    };
    const identityReferences = [
      { assetId: 'character-1', role: 'character' },
      { assetId: 'product-1', role: 'product' },
    ];

    function createIdentityHarness(options?: {
      requireMediaAsset?: ReturnType<typeof vi.fn>;
    }) {
      const createAndLinkProcessingOutput = vi.fn(
        async (
          args: Parameters<
            WorkflowEngineExecutorHelperService['createAndLinkProcessingOutput']
          >[0],
        ) => {
          await args.runProvider('ingredient-1', 'continuation-1');
          return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
        },
      );
      const requireMediaAsset =
        options?.requireMediaAsset ??
        vi.fn(async (value: unknown) => ({
          brandId: 'brand-1',
          category: 'IMAGE',
          id: String(value),
          storageKey: String(value),
          storageType: 'images',
        }));
      const helper = {
        buildMediaIngredientUrl: (ingredientId: string) =>
          `https://api.test/images/${ingredientId}`,
        buildVideoIngredientUrl: (ingredientId: string) =>
          `https://api.test/videos/${ingredientId}`,
        createAndLinkProcessingOutput,
        hasOrganizationAsset: async () => true,
        extractIngredientId: (value: unknown) =>
          typeof value === 'string'
            ? value.match(/\/(?:images|videos)\/([^/?#]+)/i)?.[1]
            : undefined,
        requireBrandId: (brandId: unknown) => String(brandId),
        requireMediaAsset,
        wrapEngineExecutor,
      } as unknown as WorkflowEngineExecutorHelperService;
      const replicateService = {
        runModel: vi.fn().mockResolvedValue('prediction-1'),
      };
      const logger = { log: vi.fn(), warn: vi.fn() };
      const engine = new WorkflowEngine();
      new WorkflowMediaGenerationExecutorRegistrarService(
        helper,
        logger as never,
        new WorkflowMediaProviderPlanService(
          helper,
          logger as unknown as ConstructorParameters<
            typeof WorkflowMediaProviderPlanService
          >[1],
          personasServiceStub(),
          undefined,
          undefined,
        ),
        undefined,
        replicateService as never,
      ).register(engine);

      return {
        createAndLinkProcessingOutput,
        engine,
        logger,
        replicateService,
        requireMediaAsset,
      };
    }

    it('sends the last-frame start image with the run identity stills as references on a model that cannot mix frames and references', async () => {
      const {
        createAndLinkProcessingOutput,
        engine,
        replicateService,
        requireMediaAsset,
      } = createIdentityHarness();

      const result = await getActionExecutor(engine, 'videoGen')?.(
        {
          config: {
            brandId: 'brand-1',
            identityReferences,
            model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
            prompt: 'Segment two beat',
          },
          id: 'video-gen-2',
          inputs: ['frame-extract-1'],
          label: 'Segment 2 Video',
          type: 'videoGen',
        },
        new Map([['image', 'https://api.test/images/last-frame-1']]),
        executionContext,
      );

      expect(requireMediaAsset).toHaveBeenCalledWith(
        'character-1',
        'org-1',
        expect.arrayContaining(['IMAGE', 'AVATAR']),
      );
      expect(replicateService.runModel).toHaveBeenCalledWith(
        MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        expect.objectContaining({
          // Seedance takes frames or references, never both, so the previous
          // segment's last frame leads the reference images …
          reference_images: [
            'https://api.test/images/last-frame-1',
            // … followed by the identity stills.
            'https://api.test/images/character-1',
            'https://api.test/images/product-1',
          ],
        }),
        undefined,
        'continuation-1',
      );
      expect(createAndLinkProcessingOutput).toHaveBeenCalledWith(
        expect.objectContaining({
          output: expect.objectContaining({
            providerData: expect.objectContaining({
              appliedFields: expect.arrayContaining([
                'references.subject',
                'references.character',
                'references.product',
              ]),
            }),
            references: ['character-1', 'product-1'],
          }),
        }),
      );
      expect(result).toMatchObject({
        identityLock: {
          omittedFrameRoles: [],
          omittedReferences: [],
          references: identityReferences,
        },
      });
    });

    it('keeps the character still and omits the last-frame handoff when the model has a single start-frame slot', async () => {
      const { engine, logger, replicateService } = createIdentityHarness();

      const result = await getActionExecutor(engine, 'videoGen')?.(
        {
          config: {
            brandId: 'brand-1',
            identityReferences,
            model: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1_FAST,
            prompt: 'Segment two beat',
          },
          id: 'video-gen-2',
          inputs: ['frame-extract-1'],
          label: 'Segment 2 Video',
          type: 'videoGen',
        },
        new Map([['image', 'https://api.test/images/last-frame-1']]),
        executionContext,
      );

      const [, input] = replicateService.runModel.mock.calls[0];
      expect(input).toMatchObject({
        image: 'https://api.test/images/character-1',
      });
      expect(input).not.toHaveProperty('last_frame');
      expect(input).not.toHaveProperty('reference_images');
      expect(result).toMatchObject({
        identityLock: {
          omittedFrameRoles: ['first_frame'],
          omittedReferences: [{ assetId: 'product-1', role: 'product' }],
          references: [{ assetId: 'character-1', role: 'character' }],
        },
      });
      expect(logger.warn).toHaveBeenCalledWith(
        expect.stringContaining('identity lock omitted'),
        expect.objectContaining({
          nodeId: 'video-gen-2',
          omittedFrameRoles: ['first_frame'],
        }),
      );
    });

    it('fails a deleted or foreign identity still before any output or provider dispatch exists', async () => {
      const requireMediaAsset = vi.fn(async () => {
        throw new Error(
          'Media asset is unavailable, unfinished, or has an incompatible type',
        );
      });
      const { createAndLinkProcessingOutput, engine, replicateService } =
        createIdentityHarness({ requireMediaAsset });

      await expect(
        getActionExecutor(engine, 'videoGen')?.(
          {
            config: {
              brandId: 'brand-1',
              identityReferences,
              model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
              prompt: 'Segment one beat',
            },
            id: 'video-gen-1',
            inputs: [],
            label: 'Segment 1 Video',
            type: 'videoGen',
          },
          new Map(),
          executionContext,
        ),
      ).rejects.toThrow(
        'Identity character reference character-1 is unavailable for this organization',
      );

      expect(createAndLinkProcessingOutput).not.toHaveBeenCalled();
      expect(replicateService.runModel).not.toHaveBeenCalled();
    });

    it('fails a malformed identity reference entry instead of silently dropping the lock', async () => {
      const { createAndLinkProcessingOutput, engine, replicateService } =
        createIdentityHarness();

      await expect(
        getActionExecutor(engine, 'videoGen')?.(
          {
            config: {
              brandId: 'brand-1',
              // Hand-edited entry without a role: the lock must not degrade
              // to a last-frame-only generate.
              identityReferences: [{ assetId: 'character-1' }],
              model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
              prompt: 'Segment one beat',
            },
            id: 'video-gen-1',
            inputs: [],
            label: 'Segment 1 Video',
            type: 'videoGen',
          },
          new Map(),
          executionContext,
        ),
      ).rejects.toThrow();

      expect(createAndLinkProcessingOutput).not.toHaveBeenCalled();
      expect(replicateService.runModel).not.toHaveBeenCalled();
    });

    it('rejects an identity still owned by another brand before dispatch', async () => {
      const requireMediaAsset = vi.fn(async (value: unknown) => ({
        brandId: 'brand-2',
        category: 'IMAGE',
        id: String(value),
        storageKey: String(value),
        storageType: 'images',
      }));
      const { createAndLinkProcessingOutput, engine, replicateService } =
        createIdentityHarness({ requireMediaAsset });

      await expect(
        getActionExecutor(engine, 'videoGen')?.(
          {
            config: {
              brandId: 'brand-1',
              identityReferences,
              model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
              prompt: 'Segment one beat',
            },
            id: 'video-gen-1',
            inputs: [],
            label: 'Segment 1 Video',
            type: 'videoGen',
          },
          new Map(),
          executionContext,
        ),
      ).rejects.toThrow('does not belong to the run brand');

      expect(createAndLinkProcessingOutput).not.toHaveBeenCalled();
      expect(replicateService.runModel).not.toHaveBeenCalled();
    });
  });

  it('stores speech storage keys on the ingredient and only media fields on metadata, and charges nothing', async () => {
    const failOutput = vi.fn();
    const createWorkflowOutputIngredient = vi.fn().mockResolvedValue({
      ingredientId: 'ingredient-1',
      metadataId: 'metadata-1',
    });
    const patchMetadata = vi.fn();
    const completeOutput = vi.fn();
    const helper = {
      patchMetadata,
      completeOutput,
      buildMusicIngredientUrl: () => 'https://cdn/audio.mp3',
      createWorkflowOutputIngredient,
      failOutput,
      readConfigString: () => undefined,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const elevenLabsService = {
      generateAndUploadAudio: vi.fn().mockResolvedValue({
        audioUrl: 'https://cdn/audio.mp3',
        duration: 5,
        uploadResult: {
          s3Key: 'ingredients/musics/clip',
          contentType: 'audio/mpeg',
          size: 81,
          publicUrl: 'https://cdn/audio.mp3',
        },
      }),
    };
    const ledger = createStepChargeLedger();
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        undefined,
        undefined,
      ),
      elevenLabsService as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ledger.stepCharge,
      elevenLabsConnection(async () => ({ apiKey: 'own-key' })),
    ).register(engine);

    await expect(
      getActionExecutor(engine, 'textToSpeech')?.(
        {
          config: { brandId: 'brand-1', voiceId: 'voice-1' },
          id: 'tts-1',
          inputs: [],
          label: 'Text to speech',
          type: 'textToSpeech',
        },
        new Map([['text', 'Hello there']]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).resolves.toBeDefined();
    expect(ledger.charges).toEqual([]);

    const metadata = patchMetadata.mock.calls[0][1];
    expect(metadata).toMatchObject({
      duration: 5,
      size: 81,
      hasAudio: true,
      result: 'https://cdn/audio.mp3',
    });
    expect(metadata).not.toHaveProperty('s3Key');
    expect(metadata).not.toHaveProperty('publicUrl');
    expect(completeOutput.mock.calls[0][2]).toEqual({
      s3Key: 'ingredients/musics/clip',
    });
  });

  it('starts and charges nothing when the key lookup fails', async () => {
    const failOutput = vi.fn();
    const createWorkflowOutputIngredient = vi.fn().mockResolvedValue({
      ingredientId: 'ingredient-1',
      metadataId: 'metadata-1',
    });
    const helper = {
      createWorkflowOutputIngredient,
      failOutput,
      readConfigString: () => undefined,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const elevenLabsService = { generateAndUploadAudio: vi.fn() };
    const ledger = createStepChargeLedger();
    const engine = new WorkflowEngine();

    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as unknown as ConstructorParameters<
          typeof WorkflowMediaProviderPlanService
        >[1],
        personasServiceStub(),
        undefined,
        undefined,
      ),
      elevenLabsService as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ledger.stepCharge,
      elevenLabsConnection(async () => {
        throw new Error('BYOK unavailable');
      }),
    ).register(engine);

    await expect(
      getActionExecutor(engine, 'textToSpeech')?.(
        {
          config: { brandId: 'brand-1', voiceId: 'voice-1' },
          id: 'tts-1',
          inputs: [],
          label: 'Text to speech',
          type: 'textToSpeech',
        },
        new Map([['text', 'Hello there']]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    ).rejects.toThrow('BYOK unavailable');

    expect(createWorkflowOutputIngredient).not.toHaveBeenCalled();
    expect(elevenLabsService.generateAndUploadAudio).not.toHaveBeenCalled();
    expect(ledger.heldCredits()).toBe(0);
  });

  it.each([
    {
      apiKey: 'own-key',
      failedOutputs: [],
      name: 'speaks on the own key',
      usedKeys: ['own-key'],
    },
    {
      apiKey: 'own-key',
      error: 'voice down',
      failedOutputs: ['ingredient-1'],
      name: 'fails the output when the provider fails',
      usedKeys: ['own-key'],
    },
    {
      apiKey: undefined,
      error: 'Connect your ElevenLabs account',
      failedOutputs: [],
      name: 'refuses speech without an own key before creating an output',
      usedKeys: [],
    },
  ])('$name', async ({ apiKey, error, failedOutputs, usedKeys }) => {
    const created: string[] = [];
    const failed: string[] = [];
    const spokenKeys: unknown[] = [];
    const ledger = createStepChargeLedger();
    const helper = {
      buildMusicIngredientUrl: () => 'https://cdn/audio.mp3',
      completeOutput: async () => undefined,
      createWorkflowOutputIngredient: async () => {
        created.push('ingredient-1');
        return { ingredientId: 'ingredient-1', metadataId: 'metadata-1' };
      },
      failOutput: async (id: string) => failed.push(id),
      patchMetadata: async () => undefined,
      readConfigString: () => undefined,
      requireBrandId: (brandId: unknown) => String(brandId),
      wrapEngineExecutor,
    } as unknown as WorkflowEngineExecutorHelperService;
    const engine = new WorkflowEngine();
    new WorkflowMediaGenerationExecutorRegistrarService(
      helper,
      { log: vi.fn() } as never,
      new WorkflowMediaProviderPlanService(
        helper,
        { log: vi.fn() } as never,
        personasServiceStub(),
        undefined,
        undefined,
      ),
      {
        generateAndUploadAudio: async (...args: unknown[]) => {
          spokenKeys.push(args[5]);
          if (error) throw new Error(error);
          return {
            audioUrl: 'https://cdn/audio.mp3',
            duration: 2,
            uploadResult: {},
          };
        },
      } as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      ledger.stepCharge,
      elevenLabsConnection(async () => (apiKey ? { apiKey } : undefined)),
    ).register(engine);

    const run = Promise.resolve(
      getActionExecutor(engine, 'textToSpeech')?.(
        {
          config: { brandId: 'brand-1', voiceId: 'voice-1' },
          id: 'tts-1',
          inputs: [],
          label: 'Text to speech',
          type: 'textToSpeech',
        },
        new Map([['text', 'Hello there']]),
        {
          organizationId: 'org-1',
          runId: 'run-1',
          userId: 'user-1',
          workflowId: 'workflow-1',
          workflowVersionId: 'version-1',
        },
      ),
    );
    if (error) await expect(run).rejects.toThrow(error);
    else await run;

    expect(spokenKeys).toEqual(usedKeys);
    expect(created).toHaveLength(usedKeys.length);
    expect(failed).toEqual(failedOutputs);
    expect(ledger.charges).toEqual([]);
    expect(ledger.heldCredits()).toBe(0);
  });
});
