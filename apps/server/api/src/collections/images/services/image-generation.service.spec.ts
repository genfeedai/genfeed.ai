import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import { ImageGenerationService } from '@api/collections/images/services/image-generation.service';
import { ImageGenerationAdmissionService } from '@api/collections/images/services/image-generation-admission.service';
import { ImageGenerationCreditsService } from '@api/collections/images/services/image-generation-credits.service';
import { imageDispatchClaimsFixture } from '@api/collections/images/services/image-generation-dispatch-claim.fixture';
import { ImageGenerationFailureEventsService } from '@api/collections/images/services/image-generation-failure-events.service';
import { resolveImageGenerationProvider } from '@api/collections/images/services/image-generation-provider.util';
import { ImageGenerationProviderDispatchService } from '@api/collections/images/services/image-generation-provider-dispatch.service';
import { ImageGenerationProviderRegistryService } from '@api/collections/images/services/image-generation-provider-registry.service';
import { FalImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fal-image-generation-provider.adapter';
import { FliqImageGenerationProviderAdapter } from '@api/collections/images/services/providers/fliq-image-generation-provider.adapter';
import { HiggsFieldImageGenerationProviderAdapter } from '@api/collections/images/services/providers/higgsfield-image-generation-provider.adapter';
import { KlingAiImageGenerationProviderAdapter } from '@api/collections/images/services/providers/klingai-image-generation-provider.adapter';
import { LeonardoImageGenerationProviderAdapter } from '@api/collections/images/services/providers/leonardo-image-generation-provider.adapter';
import { ReplicateImageGenerationProviderAdapter } from '@api/collections/images/services/providers/replicate-image-generation-provider.adapter';
import { SdxlImageGenerationProviderAdapter } from '@api/collections/images/services/providers/sdxl-image-generation-provider.adapter';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { noCharacterAdmission } from '@api/collections/personas/utils/character-admission.util';
import type { RequestWithContext as ExpressRequest } from '@api/common/middleware/request-context.middleware';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { RouterController } from '@api/services/router/router.controller';
import {
  IngredientOrigin,
  IngredientStatus,
  ModelCategory,
  ModelProvider,
  PromptStatus,
  RouterPriority,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { ModelBillablePricingProfile } from '@genfeedai/contracts/interfaces';
import {
  mapReplicateBillingTiers,
  TRAINED_MODEL_IMAGE_RATE,
} from '@genfeedai/pricing';
import { REPLICATE_VARIANT_FIXTURES } from '@genfeedai/pricing/reviewed-rates/replicate-variants.fixture';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Regression coverage for the three #859 hardening fixes carried into
 * {@link ImageGenerationService} by the #778 refactor (mirror of the videos set
 * in #853):
 *  - F1: the deferred credit authorization scales with the real number of
 *    billable provider calls (Fal + non-batch Replicate fan out; batch Replicate
 *    and single-output providers do not).
 *  - F2: a failed fan-out output is attributed to that specific output, never to
 *    the primary.
 *  - F3: non-batch Replicate requests exactly one output per call.
 */

const ORG = 'org-1';
const FOREIGN_ORG = 'org-foreign';
const RESOLVED_BRAND = 'brand-resolved';
const REFERENCE_CDN = 'https://cdn.genfeed.ai';
const REFERENCE_INGREDIENTS_ENDPOINT = `${REFERENCE_CDN}/ingredients`;

// REPLICATE_BYTEDANCE_SEEDREAM_5_LITE / _4_5 and REPLICATE_FAST_FLUX_TRAINER are
// the batch-capable IMAGE models in MODEL_OUTPUT_CAPABILITIES; everything else is
// non-batch. Use the `seedream-5-lite` key (no dot) so the provider registry's
// owner/model matcher resolves it to the Replicate adapter.
const BATCH_MODEL = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE;
// Recraft V4 now compiles through the remaining-family brief. Fan-out
// arithmetic still uses this non-batch Replicate key; exemption coverage
// uses an enumerated non-generative transform.
const NON_BATCH_REPLICATE_MODEL = MODEL_KEYS.REPLICATE_RECRAFT_AI_RECRAFT_V4;
const NON_GENERATIVE_EXEMPT_MODEL = MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE;
const FAL_MODEL = MODEL_KEYS.FAL_NANO_BANANA_2;
const SINGLE_OUTPUT_MODEL = MODEL_KEYS.LEONARDOAI;

const buildUser = (organizationId: string = ORG): User =>
  ({
    id: 'auth-user-1',
    brandId: 'brand-from-token',
    organizationId,
    userId: 'user-1',
  }) as unknown as User;

const buildRequest = (
  overrides: Record<string, unknown> = {},
): ExpressRequest =>
  ({
    originalUrl: '/api/images',
    params: {},
    query: {},
    ...overrides,
  }) as unknown as ExpressRequest;

const baseDto = (overrides: Partial<CreateImageDto> = {}): CreateImageDto =>
  ({
    height: 1080,
    model: NON_BATCH_REPLICATE_MODEL,
    text: 'a sunset over the ocean',
    width: 1920,
    ...overrides,
  }) as CreateImageDto;

const createService = (quotes?: ModelCreditQuoteService) => {
  let savedDocCount = 0;
  const sharedService = {
    createMediaDocuments: vi.fn().mockImplementation((_user, params) => {
      const n = savedDocCount++;
      return Promise.resolve({
        ingredientData: {
          id: `ing-${n}`,
          parentId: params.parentId,
          toString: () => `ing-${n}`,
        },
        metadataData: { id: `meta-${n}` },
      });
    }),
  };

  const brandsService = {
    findOne: vi.fn().mockResolvedValue({
      id: RESOLVED_BRAND,
      description: 'desc',
      label: 'Brand',
      organizationId: ORG,
      primaryColor: '#fff',
      secondaryColor: '#000',
      text: 'text',
    }),
    resolveBrandKitAssets: vi.fn().mockResolvedValue({ references: [] }),
  };
  const organizationSettingsService = {
    findOne: vi.fn().mockResolvedValue(null),
  };
  const modelRegistrationService = {
    validateModelForOrg: vi
      .fn<
        (
          model: string,
          organizationId: string,
        ) => Promise<
          | {
              endpoint: string;
              provider: ModelProvider;
              category?: ModelCategory;
              triggerWord?: string;
            }
          | undefined
        >
      >()
      .mockResolvedValue(undefined),
  };
  const modelsService = {
    findOne: vi.fn().mockImplementation(async ({ key }) => ({
      key,
      provider: resolveImageGenerationProvider(key),
      cost: 10,
      ...(key === MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5
        ? {
            rateVersion: 'edit-test-rate',
            requiredSelectorKeys: ['quality'],
            reviewedPricing: {
              version: 'edit-test-rate',
              currency: 'USD',
              reviewStatus: 'approved',
              sourceUrl: 'https://replicate.com/ideogram-ai/ideogram-4-5',
              verifiedAt: new Date().toISOString(),
              rates: [
                {
                  component: 'edited-image',
                  unit: 'output',
                  unitPriceUsd: 0.06,
                  when: { quality: 'medium' },
                },
              ],
            },
          }
        : {}),
    })),
  };
  const creditsUtilsService = {
    checkOrganizationCreditsAvailable: vi.fn().mockResolvedValue(true),
    getOrganizationCreditsBalance: vi.fn().mockResolvedValue(1000),
  };
  const promptsService = {
    create: vi.fn().mockResolvedValue({ id: 'prompt-doc', original: 'built' }),
    findOne: vi.fn().mockResolvedValue(null),
    patch: vi.fn().mockResolvedValue({ id: 'prompt-doc', original: 'built' }),
  };
  const enhancementService = {
    enhance: vi
      .fn()
      .mockImplementation(
        async (input: {
          prompt: string;
          brandId: string;
          harness?: boolean;
        }) => ({
          originalPrompt: input.prompt,
          enhancedPrompt: input.prompt,
          brandId: input.brandId,
          status: input.harness === false ? 'skipped' : 'applied',
          source: input.harness === undefined ? 'default' : 'request',
          appliedPacks: [],
        }),
      ),
  };
  const promptBuilderService = {
    buildPrompt: vi.fn().mockResolvedValue({
      input: { prompt: 'built-prompt' },
      templateUsed: 'template',
      templateVersion: '1.0.0',
    }),
  };
  const klingAIService = { queueGenerateImage: vi.fn() };
  const leonardoaiService = {
    generateImage: vi.fn().mockResolvedValue('leo-gen'),
  };
  const falService = {
    generateImage: vi.fn().mockResolvedValue({ url: 'https://fal/0.png' }),
  };
  const higgsFieldService = {
    generateTextToImage: vi.fn(),
    waitForImageCompletion: vi.fn(),
  };
  const replicateService = {
    cancelPrediction: vi.fn().mockResolvedValue(undefined),
    generateTextToImage: vi.fn().mockResolvedValue('rep-gen'),
    getPrediction: vi.fn().mockResolvedValue({
      output: ['https://replicate/generated.png'],
      status: 'succeeded',
    }),
  };
  const metadataService = { patch: vi.fn().mockResolvedValue(undefined) };
  const imagesService = {
    findAll: vi.fn().mockResolvedValue({ docs: [] }),
    findByIds: vi.fn().mockResolvedValue([]),
    findOne: vi.fn().mockResolvedValue({
      id: 'ing-0',
      status: IngredientStatus.PROCESSING,
    }),
    patch: vi.fn().mockResolvedValue(undefined),
    patchAll: vi.fn().mockResolvedValue({ modifiedCount: 1 }),
  };
  const personasService = {
    resolveCharacterReferences: vi
      .fn()
      .mockResolvedValue(noCharacterAdmission()),
  };
  const activitiesService = {
    record: vi.fn().mockResolvedValue({ id: { toString: () => 'act' } }),
  };
  const websocketService = {
    publishBackgroundTaskUpdate: vi.fn().mockResolvedValue(undefined),
    publishVideoComplete: vi.fn().mockResolvedValue(undefined),
  };
  const failedGenerationService = {
    notifyFailedImageGeneration: vi.fn().mockResolvedValue(undefined),
  };
  const routerService = {
    getDefaultModel: vi.fn().mockResolvedValue(NON_BATCH_REPLICATE_MODEL),
    // Stands in for the registry policy: the first candidate the registry
    // carries wins, otherwise the category default (#2422 Phase C).
    resolveModelKey: vi
      .fn()
      .mockImplementation(
        ({ candidates }: { candidates?: Array<string | null | undefined> }) => {
          const key = candidates?.find((candidate): candidate is string =>
            Boolean(candidate),
          );

          return Promise.resolve(
            key
              ? { key, source: 'candidate' }
              : { key: NON_BATCH_REPLICATE_MODEL, source: 'registry-default' },
          );
        },
      ),
    selectModel: vi.fn(),
  };
  const pollingService = {
    waitForMultipleIngredientsCompletion: vi
      .fn()
      .mockResolvedValue([{ id: 'ing-0', status: 'completed' }]),
    waitForIngredientCompletion: vi
      .fn()
      .mockResolvedValue({ id: 'ing-0', status: 'completed' }),
  };
  const filesClientService = {
    uploadToS3: vi.fn().mockResolvedValue({
      height: 1080,
      publicUrl: 'https://cdn/generated.png',
      s3Key: 'images/generated.png',
      size: 1024,
      width: 1920,
    }),
  };
  const assetsService = {
    findOne: vi.fn().mockResolvedValue(null),
  };
  const ingredientsService = {
    findOne: vi.fn().mockResolvedValue(null),
  };
  const configService = {
    cdnUrl: REFERENCE_CDN,
    ingredientsEndpoint: REFERENCE_INGREDIENTS_ENDPOINT,
  };
  const loggerService = createMockLogger();
  const providerRegistry = new ImageGenerationProviderRegistryService(
    new KlingAiImageGenerationProviderAdapter(klingAIService as never),
    new FalImageGenerationProviderAdapter(falService as never),
    new FliqImageGenerationProviderAdapter({} as never),
    new LeonardoImageGenerationProviderAdapter(leonardoaiService as never),
    new ReplicateImageGenerationProviderAdapter(replicateService as never),
    new SdxlImageGenerationProviderAdapter(),
    new HiggsFieldImageGenerationProviderAdapter(higgsFieldService as never),
  );
  const generationEventWebhookService = {
    emitGenerationCompleted: vi.fn().mockResolvedValue(undefined),
    emitGenerationFailed: vi.fn().mockResolvedValue(undefined),
  };
  const mediaGenerationCostService = {
    recordGenerationCost: vi.fn().mockResolvedValue(undefined),
  };
  const dispatchClaims = imageDispatchClaimsFixture();
  const generationBilling = {
    bindOutput: vi.fn().mockResolvedValue(undefined),
    deferPoolRelease: vi.fn(),
    hasPool: vi.fn().mockReturnValue(false),
    releaseOutput: vi.fn().mockResolvedValue('no-hold'),
    releasePool: vi.fn().mockResolvedValue(undefined),
    settleOutput: vi.fn().mockResolvedValue('no-hold'),
  };
  const providerDispatchService = new ImageGenerationProviderDispatchService(
    activitiesService as never,
    new ImageGenerationFailureEventsService(
      failedGenerationService as never,
      generationEventWebhookService as never,
    ),
    filesClientService as never,
    generationBilling as never,
    mediaGenerationCostService as never,
    imagesService as never,
    loggerService,
    metadataService as never,
    providerRegistry,
    sharedService as never,
    websocketService as never,
    { open: vi.fn(), accepted: vi.fn() } as never,
    dispatchClaims as never,
  );
  const creditsService = new ImageGenerationCreditsService(
    creditsUtilsService as never,
    modelsService as never,
    providerRegistry,
    {
      isByokActiveForProvider: vi.fn().mockResolvedValue(false),
      resolveApiKey: vi.fn().mockResolvedValue(undefined),
    } as never,
    quotes ?? testModelCreditQuote(modelsService as never, 'replicate'),
    promptBuilderService as never,
  );
  const admissionService = new ImageGenerationAdmissionService(
    assetsService as never,
    configService as never,
    creditsService,
    imagesService as never,
    ingredientsService as never,
    loggerService,
    personasService as never,
    dispatchClaims as never,
  );

  const service = new ImageGenerationService(
    brandsService as never,
    admissionService,
    pollingService as never,
    providerDispatchService,
    imagesService as never,
    organizationSettingsService as never,
    loggerService,
    modelRegistrationService as never,
    promptBuilderService as never,
    promptsService as never,
    routerService as never,
    sharedService as never,
    {
      bindCancelOnAbort: vi.fn(),
      cancelProcessingIngredient: vi.fn(),
    } as never,
    enhancementService as never,
    testMediaTaskModel(),
  );

  return {
    brandsService,
    dispatchClaims,
    creditsUtilsService,
    failedGenerationService,
    falService,
    generationBilling,
    ingredientsService,
    imagesService,
    loggerService,
    metadataService,
    modelRegistrationService,
    modelsService,
    personasService,
    promptBuilderService,
    promptsService,
    replicateService,
    routerService,
    service,
    sharedService,
    enhancementService,
  };
};

function sharedKleinQuote(
  pricingProfile: ModelBillablePricingProfile,
  foreignId: string,
  grant: { revokedAt: Date | null } = { revokedAt: null },
) {
  return new ModelCreditQuoteService(
    {
      findBillablePricingProfile: async () => pricingProfile,
      prisma: {
        ingredient: { findFirst: async () => null },
        asset: { findFirst: async () => null },
        personaGrant: {
          findFirst: vi.fn(async ({ where, select }) => {
            const image = select.ownerOrganization.select.ingredients.where;
            if (
              where.recipientOrganizationId !== ORG ||
              where.ownerOrganizationId !== FOREIGN_ORG ||
              where.revokedAt !== grant.revokedAt ||
              image.id !== foreignId ||
              image.organizationId !== FOREIGN_ORG ||
              image.isDeleted !== false
            )
              return null;
            return {
              ownerOrganization: {
                ingredients: [
                  { mediaProbe: { kind: 'image', width: 6000, height: 4000 } },
                ],
              },
            };
          }),
        },
      },
    } as never,
    {} as never,
    { cdnUrl: REFERENCE_CDN } as never,
  );
}

function mockTenantIngredients(
  ingredientsService: { findOne: ReturnType<typeof vi.fn> },
  rows: Array<{ id: string; isDeleted?: boolean; organizationId: string }>,
) {
  ingredientsService.findOne.mockImplementation(
    (query: { id?: string; isDeleted?: boolean; organizationId?: string }) => {
      const row = rows.find((candidate) => candidate.id === query.id);
      if (!row) {
        return Promise.resolve(null);
      }
      if (
        query.organizationId !== undefined &&
        row.organizationId !== query.organizationId
      ) {
        return Promise.resolve(null);
      }
      if (query.isDeleted === false && row.isDeleted === true) {
        return Promise.resolve(null);
      }
      return Promise.resolve({ id: row.id });
    },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('ImageGenerationService', () => {
  it('enhances once and persists the exact compiled provider prompt for every output', async () => {
    const { service, enhancementService, replicateService, sharedService } =
      createService();
    enhancementService.enhance.mockResolvedValue({
      originalPrompt: 'A bicycle',
      enhancedPrompt: 'A red bicycle at dusk',
      brandId: RESOLVED_BRAND,
      status: 'applied',
      source: 'brand',
      appliedPacks: [{ id: 'test-pack', version: '1' }],
    });
    await service.generateImage(
      buildUser(),
      baseDto({ text: 'A bicycle', outputs: 2 }),
      buildRequest(),
    );
    expect(enhancementService.enhance).toHaveBeenCalledTimes(1);
    expect(enhancementService.enhance).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        brandId: RESOLVED_BRAND,
        prompt: 'A bicycle',
        contentType: 'image',
      }),
    );
    const providerPrompt =
      replicateService.generateTextToImage.mock.calls[0][1].prompt;
    expect(providerPrompt).toContain('A red bicycle at dusk');
    await vi.waitFor(() =>
      expect(sharedService.createMediaDocuments.mock.calls).toHaveLength(2),
    );
    for (const [, document] of sharedService.createMediaDocuments.mock.calls) {
      expect(document).toMatchObject({
        origin: IngredientOrigin.GENERATED,
        generationPrompt: providerPrompt,
        generationHarness: {
          originalPrompt: 'A bicycle',
          enhancedPrompt: providerPrompt,
          status: 'applied',
          appliedPacks: [{ id: 'test-pack', version: '1' }],
        },
      });
    }
  });

  it('preserves caller bytes through compilation and provider dispatch when off', async () => {
    const { service, replicateService, sharedService } = createService();
    const prompt = '  Keep THIS sentence.\n';
    await service.generateImage(
      buildUser(),
      baseDto({
        text: prompt,
        harness: false,
        style: 'cinematic',
        isBrandingEnabled: true,
      }),
      buildRequest(),
    );
    expect(replicateService.generateTextToImage.mock.calls[0][1].prompt).toBe(
      prompt,
    );
    expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        generationHarness: expect.objectContaining({
          originalPrompt: prompt,
          enhancedPrompt: prompt,
          status: 'skipped',
          appliedPacks: [],
        }),
        generationSource: 'generation-brief-exemption:raw_prompt_requested',
        providerData: expect.objectContaining({
          status: 'exempted',
          reason: 'raw_prompt_requested',
        }),
      }),
    );
  });

  it('forwards the explicit raw opt-out and the caller scope to enhancement', async () => {
    const { service, enhancementService, replicateService } = createService();
    await service.generateImage(
      buildUser(),
      baseDto({ text: 'A bicycle', brandMode: 'raw' }),
      buildRequest(),
    );
    expect(enhancementService.enhance).toHaveBeenCalledWith(
      expect.objectContaining({ brandMode: 'raw', prompt: 'A bicycle' }),
    );
    expect(replicateService.generateTextToImage).toHaveBeenCalled();
  });

  it('forwards an agent-authored prompt to the enhancement receipt', async () => {
    const { service, enhancementService } = createService();
    await service.generateImage(
      buildUser(),
      baseDto({ text: 'A bicycle', promptAuthor: 'agent_edited' }),
      buildRequest(),
    );
    expect(enhancementService.enhance).toHaveBeenCalledWith(
      expect.objectContaining({ promptAuthor: 'agent_edited' }),
    );
  });

  it('rejects selected context in raw mode instead of silently changing the prompt', async () => {
    const { service, replicateService } = createService();
    await expect(
      service.generateImage(
        buildUser(),
        baseDto({ harness: false, text: 'Raw prompt plus context' }),
        buildRequest({ generationOriginalPrompt: 'Raw prompt' }),
      ),
    ).rejects.toThrow('Remove selected context');
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('returns the accepted source-action asset without dispatching the provider again', async () => {
    const {
      dispatchClaims,
      imagesService,
      replicateService,
      service,
      sharedService,
      enhancementService,
    } = createService();
    dispatchClaims.findReplay.mockResolvedValue({
      ingredientIds: ['ing-accepted'],
    });
    imagesService.findOne.mockResolvedValue({
      id: 'ing-accepted',
      metadata: { externalId: 'provider-job-1' },
      organizationId: 'org-1',
      status: IngredientStatus.PROCESSING,
    });

    const response = await service.generateImage(
      buildUser(),
      baseDto({
        sourceActionId: 'generation-card-1',
        waitForCompletion: false,
      }),
      buildRequest(),
    );

    expect(response).toMatchObject({ data: { id: 'ing-accepted' } });
    expect(enhancementService.enhance).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('refuses a retried source action whose claim has no usable output', async () => {
    const {
      dispatchClaims,
      imagesService,
      replicateService,
      service,
      sharedService,
    } = createService();
    dispatchClaims.findReplay.mockResolvedValue({
      ingredientIds: ['ing-orphaned'],
    });
    imagesService.findOne.mockResolvedValue(null);
    const request = buildRequest({
      creditsConfig: { reservationId: 'hold-1' },
    });

    await expect(
      service.generateImage(
        buildUser(),
        baseDto({
          sourceActionId: 'generation-card-orphaned',
          waitForCompletion: false,
        }),
        request,
      ),
    ).rejects.toMatchObject({
      response: { code: 'IMAGE_SUBMISSION_UNRESOLVED' },
    });

    expect(request).toMatchObject({
      creditsConfig: { reservationId: 'hold-1', isPoolReleaseDeferred: true },
    });
    expect(imagesService.patch).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('dispatches a released source action and takes the claim first', async () => {
    const { dispatchClaims, replicateService, service } = createService();
    dispatchClaims.findReplay.mockResolvedValue(null);

    await service.generateImage(
      buildUser(),
      baseDto({ sourceActionId: 'generation-card-released' }),
      buildRequest(),
    );

    expect(dispatchClaims.claim).toHaveBeenCalledTimes(1);
    expect(replicateService.generateTextToImage).toHaveBeenCalled();
  });

  it("keeps the winner's hold when a concurrent request loses the claim", async () => {
    const { dispatchClaims, replicateService, service } = createService();
    dispatchClaims.claim.mockResolvedValue(false);
    const request = buildRequest({
      creditsConfig: { reservationId: 'winning-hold' },
    });

    await expect(
      service.generateImage(
        buildUser(),
        baseDto({
          sourceActionId: 'generation-card-race',
          waitForCompletion: false,
        }),
        request,
      ),
    ).rejects.toMatchObject({
      response: { code: 'IMAGE_SUBMISSION_UNRESOLVED' },
    });

    expect(request).toMatchObject({
      creditsConfig: {
        reservationId: 'winning-hold',
        isPoolReleaseDeferred: true,
      },
    });
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('reuses a fresh source-action placeholder while provider dispatch may still be in flight', async () => {
    const {
      dispatchClaims,
      imagesService,
      replicateService,
      service,
      sharedService,
    } = createService();
    dispatchClaims.findReplay.mockResolvedValue({
      ingredientIds: ['ing-in-flight'],
    });
    imagesService.findOne.mockResolvedValue({
      createdAt: new Date(),
      id: 'ing-in-flight',
      metadata: { externalId: null },
      organizationId: 'org-1',
      status: IngredientStatus.PROCESSING,
    });

    const response = await service.generateImage(
      buildUser(),
      baseDto({
        sourceActionId: 'generation-card-in-flight',
        waitForCompletion: false,
      }),
      buildRequest(),
    );

    expect(response).toMatchObject({ data: { id: 'ing-in-flight' } });
    expect(imagesService.patch).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('awaits durable placeholder linkage before provider dispatch', async () => {
    const { replicateService, service, sharedService } = createService();
    const order: string[] = [];
    sharedService.createMediaDocuments.mockImplementation(async () => {
      order.push('placeholder');
      return {
        ingredientData: { id: 'ing-linked' },
        metadataData: { id: 'meta-linked' },
      };
    });
    replicateService.generateTextToImage.mockImplementation(async () => {
      order.push('provider');
      return 'rep-gen';
    });

    await service.generateImage(
      buildUser(),
      baseDto({ waitForCompletion: true }),
      buildRequest(),
      async (ingredientId) => {
        order.push(`linked:${ingredientId}`);
      },
    );

    expect(order.slice(0, 3)).toEqual([
      'placeholder',
      'linked:ing-linked',
      'provider',
    ]);
  });

  it('fails the placeholder and skips provider dispatch when linkage rejects', async () => {
    const { failedGenerationService, replicateService, service } =
      createService();

    await expect(
      service.generateImage(
        buildUser(),
        baseDto(),
        buildRequest(),
        async () => {
          throw new Error('run linkage failed');
        },
      ),
    ).rejects.toThrow('run linkage failed');

    expect(
      failedGenerationService.notifyFailedImageGeneration,
    ).toHaveBeenCalledWith(
      'ing-0',
      '/images/ing-0',
      expect.objectContaining({ organizationId: ORG }),
      expect.any(String),
      'run linkage failed',
    );
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  describe('prompt persistence', () => {
    it('keeps a reviewed enhancement reusable without changing its status', async () => {
      const promptId = testId('prompt');
      const { service, promptsService, enhancementService } = createService();
      promptsService.findOne.mockResolvedValue({
        id: promptId,
        original: 'Raw idea',
        enhanced: 'Reviewed text',
        status: PromptStatus.GENERATED,
        isSkipEnhancement: false,
      });
      await service.generateImage(
        buildUser(),
        baseDto({
          promptId,
          text: 'Reviewed text',
          requestedSkillSlugs: ['cinema'],
        }),
        buildRequest(),
      );
      expect(promptsService.patch).toHaveBeenCalledTimes(1);
      expect(promptsService.patch).toHaveBeenCalledWith(promptId, {
        renderTarget: 'prose',
        renderedPrompt: expect.any(String),
      });
      expect(promptsService.create).not.toHaveBeenCalled();
      expect(enhancementService.enhance).toHaveBeenCalledWith(
        expect.objectContaining({
          promptId,
          prompt: 'Reviewed text',
          requestedSkillSlugs: ['cinema'],
        }),
      );
    });

    it('stores the structured slots and the text the model was sent', async () => {
      const { service, promptsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({
          camera: 'wide angle',
          lighting: 'golden hour',
          subject: 'a fox',
        }),
        buildRequest(),
      );

      expect(promptsService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          camera: 'wide angle',
          lighting: 'golden hour',
          subject: 'a fox',
        }),
      );
      expect(promptsService.patch).toHaveBeenCalledWith('prompt-doc', {
        renderTarget: 'prose',
        renderedPrompt: expect.any(String),
      });
    });

    it('reuses a submitted prompt document instead of creating a duplicate', async () => {
      const promptId = testId('prompt');
      const { service, promptsService } = createService();
      promptsService.findOne.mockResolvedValue({
        id: promptId,
        original: 'a sunset over the ocean',
      });
      promptsService.patch.mockResolvedValue({
        id: promptId,
        original: 'a sunset over the ocean',
      });

      await service.generateImage(
        buildUser(),
        baseDto({
          promptId,
          text: 'a sunset over the ocean',
        }),
        buildRequest(),
      );

      expect(promptsService.create).not.toHaveBeenCalled();
      expect(promptsService.patch).toHaveBeenCalledWith(
        promptId,
        expect.objectContaining({ status: PromptStatus.PROCESSING }),
      );
    });
  });

  describe('registry-backed model resolution (#2422 Phase C)', () => {
    it('asks the router policy for the model, candidates in precedence order', async () => {
      const { service, routerService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL }),
        buildRequest(),
      );

      expect(routerService.resolveModelKey).toHaveBeenCalledWith({
        candidates: [FAL_MODEL, undefined, undefined],
        category: ModelCategory.IMAGE,
        hasImageInput: false,
        organizationId: ORG,
      });
    });

    it('generates with the registry answer when the requested key is not routable', async () => {
      const { service, routerService, modelRegistrationService, falService } =
        createService();

      routerService.resolveModelKey.mockResolvedValue({
        key: FAL_MODEL,
        source: 'registry-default',
      });

      await service.generateImage(
        buildUser(),
        baseDto({ model: 'retired/model' }),
        buildRequest(),
      );

      expect(modelRegistrationService.validateModelForOrg).toHaveBeenCalledWith(
        FAL_MODEL,
        ORG,
      );
      expect(falService.generateImage).toHaveBeenCalled();
    });

    it('skips the organization model list only when the caller says the platform chose the model', async () => {
      const { service, modelRegistrationService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL }),
        buildRequest(),
        undefined,
        { groupId: 'group-1', groupIndex: 0, isAllowlistSkipped: true },
      );

      expect(modelRegistrationService.validateModelForOrg).toHaveBeenCalledWith(
        FAL_MODEL,
        ORG,
        { isAllowlistSkipped: true },
      );
    });

    it('dispatches a Fal partner selection key to its exact registered endpoint', async () => {
      const {
        service,
        modelRegistrationService,
        falService,
        replicateService,
      } = createService();
      const selectionKey = 'fal/google/nano-banana-2-lite';
      const endpoint = 'google/nano-banana-2-lite';
      modelRegistrationService.validateModelForOrg.mockResolvedValue({
        category: ModelCategory.IMAGE,
        endpoint,
        provider: ModelProvider.FAL,
      });

      await service.generateImage(
        buildUser(),
        baseDto({ model: selectionKey }),
        buildRequest(),
      );

      expect(falService.generateImage).toHaveBeenCalledWith(
        endpoint,
        expect.any(Object),
        undefined,
        expect.any(Function),
        expect.any(Function),
      );
      expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
    });

    it('logs an error when the registry had nothing and the constant was used', async () => {
      const { service, routerService, loggerService } = createService();

      routerService.resolveModelKey.mockResolvedValue({
        key: NON_BATCH_REPLICATE_MODEL,
        source: 'fallback-constant',
      });

      await service.generateImage(buildUser(), baseDto(), buildRequest());

      expect(loggerService.error).toHaveBeenCalledWith(
        'Image model resolved from constant fallback',
        expect.objectContaining({ model: NON_BATCH_REPLICATE_MODEL }),
      );
    });

    it('stores why Auto chose the model, and nothing when the request named it', async () => {
      const { routerService, service, sharedService } = createService();
      const autoModel = { prioritize: 'balanced', reasons: ['past_results'] };
      routerService.selectModel.mockResolvedValue({
        autoModel,
        reason: 'better recent results',
        selectedModel: FAL_MODEL,
      });

      await service.generateImage(
        buildUser(),
        baseDto({ autoSelectModel: true, model: undefined }),
        buildRequest(),
      );
      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL }),
        buildRequest(),
      );

      const receipts = sharedService.createMediaDocuments.mock.calls.map(
        ([, input]) => input.generationHarness,
      );
      expect(receipts.map((receipt) => receipt.autoModel)).toEqual([
        autoModel,
        undefined,
      ]);
    });

    it('leaves auto-select on the scoring path', async () => {
      const { service, routerService } = createService();

      routerService.selectModel.mockResolvedValue({
        reason: 'best match',
        selectedModel: FAL_MODEL,
      });

      await service.generateImage(
        buildUser(),
        baseDto({ autoSelectModel: true }),
        buildRequest(),
      );

      expect(routerService.selectModel).toHaveBeenCalledWith(
        expect.objectContaining({
          category: ModelCategory.IMAGE,
          organizationId: ORG,
        }),
      );
      expect(routerService.resolveModelKey).not.toHaveBeenCalled();
    });

    it('lets Auto pick a model that takes the attached picture', async () => {
      const { ingredientsService, routerService, service, sharedService } =
        createService();
      const pictureId = testId('picture');
      mockTenantIngredients(ingredientsService, [
        { id: pictureId, organizationId: ORG },
      ]);
      routerService.selectModel.mockImplementation(
        async ({ hasImageInput }: { hasImageInput?: boolean }) => ({
          reason: 'best match',
          selectedModel: hasImageInput ? FAL_MODEL : NON_BATCH_REPLICATE_MODEL,
        }),
      );

      for (const references of [[pictureId], undefined]) {
        await service.generateImage(
          buildUser(),
          baseDto({ autoSelectModel: true, references }),
          buildRequest(),
        );
      }

      expect(
        sharedService.createMediaDocuments.mock.calls.map(
          ([, input]) => input.model,
        ),
      ).toEqual([FAL_MODEL, NON_BATCH_REPLICATE_MODEL]);
    });
  });

  describe("an organization's trained model (#14049)", () => {
    const TRAINED_KEY = 'genfeedai/acme/flower-style';
    const TRAINED_VERSION = `genfeedai/flower-style:${'0f'.repeat(32)}`;
    const TRIGGER_WORD = 'FLWRSTYL';

    const trainedService = () => {
      const setup = createService();
      setup.modelRegistrationService.validateModelForOrg.mockResolvedValue({
        category: ModelCategory.IMAGE,
        endpoint: TRAINED_VERSION,
        provider: ModelProvider.REPLICATE,
        triggerWord: TRIGGER_WORD,
      });
      setup.modelsService.findOne.mockImplementation(async ({ key }) => ({
        cost: 0,
        key,
        pricingType: 'flat',
        provider: ModelProvider.REPLICATE,
        providerCostUsd: TRAINED_MODEL_IMAGE_RATE.unitPriceUsd,
      }));
      return setup;
    };

    const sentPrompt = (replicateService: {
      generateTextToImage: ReturnType<typeof vi.fn>;
    }) =>
      (
        replicateService.generateTextToImage.mock.calls[0]?.[1] as {
          prompt?: string;
        }
      )?.prompt;

    it('runs the trained version on Replicate with its trigger word', async () => {
      const { service, replicateService } = trainedService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: TRAINED_KEY, text: 'a vase on a table' }),
        buildRequest(),
      );

      expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
        TRAINED_VERSION,
        expect.any(Object),
        undefined,
        expect.any(Function),
      );
      expect(sentPrompt(replicateService)).toMatch(
        new RegExp(`^${TRIGGER_WORD}\\b`),
      );
    });

    it('saves the prompt it sends, trigger word included, on the media document', async () => {
      const { service, replicateService, sharedService } = trainedService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: TRAINED_KEY, text: 'a vase on a table' }),
        buildRequest(),
      );

      const [, document] =
        sharedService.createMediaDocuments.mock.calls[0] ?? [];
      expect(document?.generationPrompt).toMatch(
        new RegExp(`^${TRIGGER_WORD}\\b`),
      );
      expect(sentPrompt(replicateService)).toBe(document?.generationPrompt);
    });

    it('keeps a trigger word the prompt already names', async () => {
      const { service, replicateService } = trainedService();

      await service.generateImage(
        buildUser(),
        baseDto({
          model: TRAINED_KEY,
          text: `a vase of ${TRIGGER_WORD} flowers`,
        }),
        buildRequest(),
      );

      const prompt = sentPrompt(replicateService) ?? '';
      expect(prompt.split(TRIGGER_WORD)).toHaveLength(2);
    });

    it("refuses another organization's trained model before any provider call", async () => {
      const { service, modelRegistrationService, replicateService } =
        trainedService();
      modelRegistrationService.validateModelForOrg.mockRejectedValue(
        new ForbiddenException('Model not available for this organization'),
      );

      await expect(
        service.generateImage(
          buildUser(FOREIGN_ORG),
          baseDto({ model: TRAINED_KEY }),
          buildRequest(),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
    });

    it('charges nothing when the provider call fails', async () => {
      const { service, generationBilling, replicateService } = trainedService();
      replicateService.generateTextToImage.mockRejectedValue(
        new Error('replicate down'),
      );

      await service
        .generateImage(
          buildUser(),
          baseDto({ model: TRAINED_KEY, waitForCompletion: true }),
          buildRequest(),
        )
        .catch(() => undefined);

      await vi.waitFor(() => {
        expect(generationBilling.releaseOutput).toHaveBeenCalledWith(
          'ing-0',
          ORG,
        );
      });
      expect(generationBilling.settleOutput).not.toHaveBeenCalled();
    });
  });

  describe('deferred credit authorization (multi-output, F1)', () => {
    it('multiplies the authorized amount by outputs for Fal (always fans out)', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL, outputs: 2 }),
        buildRequest({ creditsConfig: { deferred: true } }),
      );

      // base 10 x 2 fan-out outputs = 20
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(ORG, 20);
    });

    it('multiplies the authorized amount by outputs for non-batch Replicate', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: NON_BATCH_REPLICATE_MODEL, outputs: 3 }),
        buildRequest({ creditsConfig: { deferred: true } }),
      );

      // base 10 x 3 separate provider calls = 30
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(ORG, 30);
    });

    it('does not multiply for batch-capable Replicate models', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: BATCH_MODEL, outputs: 3 }),
        buildRequest({ creditsConfig: { deferred: true } }),
      );

      // The configured flat tariff is per output, independently of batch request count.
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(ORG, 30);
    });

    it('does not multiply for single-output providers (e.g. Leonardo)', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: SINGLE_OUTPUT_MODEL, outputs: 4 }),
        buildRequest({ creditsConfig: { deferred: true } }),
      );

      // single-output providers ignore `outputs` -> never over-charge by N
      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(ORG, 10);
    });
  });

  describe('non-batch Replicate outputs (F3)', () => {
    it('requests exactly one output per call for non-batch models', async () => {
      const { service, replicateService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({
          model: NON_BATCH_REPLICATE_MODEL,
          outputs: 3,
          waitForCompletion: true,
        }),
        buildRequest(),
      );

      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(3);
    });

    it('requests all outputs in a single call for batch-capable models', async () => {
      const {
        service,
        promptBuilderService,
        replicateService,
        metadataService,
      } = createService();
      replicateService.generateTextToImage.mockResolvedValue('rep');
      replicateService.getPrediction.mockResolvedValue({
        output: [
          'https://replicate/generated-0.png',
          'https://replicate/generated-1.png',
          'https://replicate/generated-2.png',
        ],
        status: 'succeeded',
      });

      await service.generateImage(
        buildUser(),
        baseDto({ model: BATCH_MODEL, outputs: 3, waitForCompletion: true }),
        buildRequest(),
      );

      // SeeDream 5 Lite compiles a brief, so the legacy prompt-builder path is
      // skipped. Batch size still has to ride on the provider payload.
      expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
      expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
        BATCH_MODEL,
        expect.objectContaining({
          max_images: 3,
          sequential_image_generation: 'auto',
        }),
        undefined,
        expect.any(Function),
      );
      // Batch model -> one provider call, indexed external ids on each placeholder.
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1);
      const externalIds = metadataService.patch.mock.calls.map(
        ([, entity]) => (entity as { externalId?: string }).externalId,
      );
      expect(externalIds).toContain('rep_0');
      expect(externalIds).toContain('rep_1');
      expect(externalIds).toContain('rep_2');
    });
  });

  describe('fan-out failure attribution (F2)', () => {
    it('marks the specific failed additional output, not the primary', async () => {
      const { service, replicateService, failedGenerationService } =
        createService();
      // Primary call succeeds (ing-0); the additional output's call fails (ing-1).
      replicateService.generateTextToImage
        .mockResolvedValueOnce('rep-gen-0')
        .mockRejectedValueOnce(new Error('boom'));

      const error = await service
        .generateImage(
          buildUser(),
          baseDto({
            model: NON_BATCH_REPLICATE_MODEL,
            outputs: 2,
            waitForCompletion: true,
          }),
          buildRequest(),
        )
        .catch((e: unknown) => e);

      expect(error).toBeInstanceOf(Error);

      const markedIds =
        failedGenerationService.notifyFailedImageGeneration.mock.calls.map(
          (call) => call[0],
        );
      // The failed additional output (ing-1) is marked; the primary (ing-0) is not.
      expect(markedIds).toContain('ing-1');
      expect(markedIds).not.toContain('ing-0');

      // The websocket path targets the failed output, not the primary.
      const markedWsPaths =
        failedGenerationService.notifyFailedImageGeneration.mock.calls.map(
          (call) => call[1],
        );
      expect(markedWsPaths).toContain('/images/ing-1');
    });

    it('marks the specific failed Fal additional output, not the primary', async () => {
      const { service, falService, failedGenerationService } = createService();
      // Primary output succeeds (ing-0); the additional output fails (ing-1).
      falService.generateImage
        .mockResolvedValueOnce({ url: 'https://fal/0.png' })
        .mockRejectedValueOnce(new Error('boom'));

      // Fal is background-only: generateImage returns the placeholder
      // immediately, so the fan-out failure is attributed asynchronously.
      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL, outputs: 2 }),
        buildRequest(),
      );

      await vi.waitFor(() => {
        expect(
          failedGenerationService.notifyFailedImageGeneration,
        ).toHaveBeenCalled();
      });

      const markedIds =
        failedGenerationService.notifyFailedImageGeneration.mock.calls.map(
          (call) => call[0],
        );
      // The failed additional output (ing-1) is marked; the already-succeeded
      // primary (ing-0) is not.
      expect(markedIds).toContain('ing-1');
      expect(markedIds).not.toContain('ing-0');
    });
  });

  describe('generation brief compilation', () => {
    const fluxSchnell = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL;
    // #3467 onboarded Imagen (and 15 other families) onto model-aware brief
    // compilation; these assert a second, independently-registered compiler
    // behaves the same as FLUX Schnell (evidence persistence, redaction,
    // unchanged credit fan-out) so the coverage isn't FLUX-Schnell-only.
    const imagen4 = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;

    it('compiles FLUX Schnell from the versioned brief and persists redacted evidence', async () => {
      const { service, promptBuilderService, replicateService, sharedService } =
        createService();

      await service.generateImage(
        buildUser(),
        baseDto({
          height: 1080,
          model: fluxSchnell,
          text: 'a sunset over the ocean',
          width: 1920,
        }),
        buildRequest(),
      );

      expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
      expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
        fluxSchnell,
        {
          aspect_ratio: '16:9',
          disable_safety_checker: false,
          go_fast: true,
          num_inference_steps: 4,
          num_outputs: 1,
          output_format: 'jpg',
          output_quality: 80,
          prompt: 'a sunset over the ocean',
        },
        undefined,
        expect.any(Function),
      );

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          generationSource:
            'generation-brief:v1:flux-schnell-capability@1:flux-schnell-image-compiler@1',
          providerData: expect.objectContaining({
            compilerId: 'flux-schnell-image-compiler',
            modelKey: fluxSchnell,
            profileId: 'flux-schnell-capability',
            status: 'compiled',
          }),
        }),
      );
      const providerData =
        sharedService.createMediaDocuments.mock.calls[0]?.[1]?.providerData;
      expect(providerData).not.toHaveProperty('prompt');
      expect(JSON.stringify(providerData)).not.toContain(
        'a sunset over the ocean',
      );
    });

    it('keeps non-batch FLUX Schnell credit fan-out unchanged', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: fluxSchnell, outputs: 2 }),
        buildRequest({ creditsConfig: { deferred: true } }),
      );

      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(ORG, 20);
    });

    it('compiles Recraft V4 from the remaining-family brief', async () => {
      const { service, promptBuilderService, sharedService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: NON_BATCH_REPLICATE_MODEL }),
        buildRequest(),
      );

      expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          generationSource: expect.stringMatching(/^generation-brief:/),
          providerData: expect.objectContaining({
            modelKey: NON_BATCH_REPLICATE_MODEL,
            status: 'compiled',
            surface: 'studio',
          }),
        }),
      );
    });

    it('exempts enumerated non-generative image transforms', async () => {
      const { service, promptBuilderService, sharedService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: NON_GENERATIVE_EXEMPT_MODEL }),
        buildRequest(),
      );

      expect(promptBuilderService.buildPrompt).toHaveBeenCalled();
      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          generationSource:
            'generation-brief-exemption:non_generative_transform',
          providerData: expect.objectContaining({
            compilerId: null,
            modelKey: NON_GENERATIVE_EXEMPT_MODEL,
            reason: 'non_generative_transform',
            status: 'exempted',
            surface: 'studio',
          }),
        }),
      );
    });

    it('hands the subject and action to the prompt builder', async () => {
      const { service, promptBuilderService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({
          action: 'walking',
          model: NON_GENERATIVE_EXEMPT_MODEL,
          subject: 'a courier',
        }),
        buildRequest(),
      );

      expect(promptBuilderService.buildPrompt).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ action: 'walking', subject: 'a courier' }),
        expect.anything(),
      );
    });

    it('compiles Imagen 4 from the versioned brief and persists redacted evidence', async () => {
      const { service, promptBuilderService, replicateService, sharedService } =
        createService();

      await service.generateImage(
        buildUser(),
        baseDto({
          height: 1080,
          model: imagen4,
          text: 'a sunset over the ocean',
          width: 1920,
        }),
        buildRequest(),
      );

      expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
      expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
        imagen4,
        {
          aspect_ratio: '16:9',
          output_format: 'jpg',
          prompt: 'a sunset over the ocean',
          safety_filter_level: 'block_only_high',
        },
        undefined,
        expect.any(Function),
      );

      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          generationSource:
            'generation-brief:v1:imagen-4-capability@1:imagen-image-compiler@1',
          providerData: expect.objectContaining({
            compilerId: 'imagen-image-compiler',
            modelKey: imagen4,
            profileId: 'imagen-4-capability',
            status: 'compiled',
            surface: 'studio',
          }),
        }),
      );
      const providerData =
        sharedService.createMediaDocuments.mock.calls[0]?.[1]?.providerData;
      expect(providerData).not.toHaveProperty('prompt');
      expect(JSON.stringify(providerData)).not.toContain(
        'a sunset over the ocean',
      );
    });

    it('keeps non-batch Imagen 4 credit fan-out unchanged', async () => {
      const { service, creditsUtilsService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({ model: imagen4, outputs: 2 }),
        buildRequest({ creditsConfig: { deferred: true } }),
      );

      expect(
        creditsUtilsService.checkOrganizationCreditsAvailable,
      ).toHaveBeenCalledWith(ORG, 20);
    });

    // #11030: tone, audience and values are copy concepts; an image model
    // draws or ignores them, so nothing about writing voice reaches the prompt.
    it('adds no brand voice text to a compiled image prompt', async () => {
      const { service, replicateService } = createService();

      await service.generateImage(
        buildUser(),
        baseDto({
          brandingMode: 'brand',
          model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL,
          text: 'a sunset over the ocean',
        }),
        buildRequest(),
      );

      const dispatch = replicateService.generateTextToImage.mock
        .calls[0]?.[1] as { prompt: string };
      expect(dispatch.prompt).toContain('a sunset over the ocean');
      expect(dispatch.prompt).not.toContain('Brand voice');
    });
  });

  describe('brand reference defaults (#11031)', () => {
    const styleId = testId('reference', 11);
    const productId = testId('reference', 12);
    const faceId = testId('reference', 13);
    const logoId = testId('reference', 14);
    const ownId = testId('reference', 15);
    const brandKit = {
      references: [
        { id: faceId, referenceCategory: 'FACE', role: 'reference', url: 'u' },
        {
          id: productId,
          referenceCategory: 'PRODUCT',
          role: 'reference',
          url: 'u',
        },
        { id: logoId, referenceCategory: 'LOGO', role: 'reference', url: 'u' },
        {
          id: styleId,
          referenceCategory: 'STYLE',
          role: 'reference',
          url: 'u',
        },
      ],
    };
    const urlOf = (id: string) =>
      `${REFERENCE_INGREDIENTS_ENDPOINT}/images/${id}`;
    const rows = [styleId, productId, faceId, logoId, ownId].map((id) => ({
      id,
      organizationId: ORG,
    }));

    async function generate(dto: Record<string, unknown>, kit = brandKit) {
      const harness = createService();
      harness.brandsService.resolveBrandKitAssets.mockResolvedValue(kit);
      mockTenantIngredients(harness.ingredientsService, rows);
      await harness.service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL, ...dto }),
        buildRequest(),
      );
      const dispatched = JSON.stringify(
        harness.falService.generateImage.mock.calls,
      );
      return { dispatched, harness };
    }

    it('attaches the style reference first', async () => {
      const { dispatched } = await generate({});

      expect(dispatched).toContain(`"image_url":"${urlOf(styleId)}"`);
    });

    it('never attaches a face or a logo by default', async () => {
      const { dispatched } = await generate(
        {},
        {
          references: brandKit.references.filter((reference) =>
            [faceId, logoId].includes(reference.id),
          ),
        },
      );

      expect(dispatched).not.toContain('image_url');
    });

    it('uses the product reference when the brand has no style reference', async () => {
      const { dispatched } = await generate(
        {},
        {
          references: brandKit.references.filter((reference) =>
            [faceId, productId].includes(reference.id),
          ),
        },
      );

      expect(dispatched).toContain(`"image_url":"${urlOf(productId)}"`);
    });

    it('records the attached brand reference ids on the saved receipt', async () => {
      const { harness } = await generate({});

      await vi.waitFor(() =>
        expect(harness.sharedService.createMediaDocuments).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            generationHarness: expect.objectContaining({
              brandReferences: { attachedAssetIds: [styleId, productId] },
            }),
          }),
        ),
      );
    });

    it('records why a model that accepts no references got none', async () => {
      const harnessed = createService();
      harnessed.brandsService.resolveBrandKitAssets.mockResolvedValue(brandKit);
      await harnessed.service.generateImage(
        buildUser(),
        baseDto({ model: MODEL_KEYS.FAL_SEEDREAM_5_5 }),
        buildRequest(),
      );

      await vi.waitFor(() =>
        expect(
          harnessed.sharedService.createMediaDocuments,
        ).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({
            generationHarness: expect.objectContaining({
              brandReferences: {
                attachedAssetIds: [],
                skippedReason: 'model_accepts_no_references',
              },
            }),
          }),
        ),
      );
    });

    it('adds nothing when the caller attached a reference', async () => {
      const { dispatched } = await generate({ references: [ownId] });

      expect(dispatched).toContain(`"image_url":"${urlOf(ownId)}"`);
    });

    it('adds nothing when branding is off', async () => {
      const { dispatched, harness } = await generate({ brandingMode: 'off' });

      expect(dispatched).not.toContain(urlOf(styleId));
      expect(
        harness.brandsService.resolveBrandKitAssets,
      ).not.toHaveBeenCalled();
    });

    it('adds nothing when the caller removed the defaults it was shown', async () => {
      const { dispatched, harness } = await generate({
        skipBrandReferences: true,
      });

      expect(dispatched).not.toContain(urlOf(styleId));
      expect(
        harness.brandsService.resolveBrandKitAssets,
      ).not.toHaveBeenCalled();
    });

    it('adds nothing for a brand without references', async () => {
      const { dispatched } = await generate({}, { references: [] });

      expect(dispatched).not.toContain('image_url');
    });
  });

  describe('reference image tenant isolation (#3501)', () => {
    const sameTenantId = testId('reference', 1);
    const foreignId = testId('reference', 2);
    const deletedId = testId('reference', 3);
    const sameTenantUrl = `${REFERENCE_INGREDIENTS_ENDPOINT}/images/${sameTenantId}`;

    it('prices a shared Klein preview only for the admitted brand and exact picture while the grant is live', async () => {
      const model = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
      const { pricingProfile } = await new ModelCreditQuoteService(
        {} as never,
      ).quoteDispatchedModel('replicate', model, {
        providerInput: buildFlux2KleinInput('portrait'),
      });
      const {
        loggerService,
        modelRegistrationService,
        promptBuilderService,
        personasService,
        routerService,
      } = createService();
      const grant: { revokedAt: Date | null } = { revokedAt: null };
      const grants = noCharacterAdmission();
      grants.grantedAvatarOwners.set(foreignId, FOREIGN_ORG);
      personasService.resolveCharacterReferences.mockImplementation(
        async ({ brandId, organizationId, ingredientIds }) =>
          brandId === RESOLVED_BRAND &&
          organizationId === ORG &&
          ingredientIds.includes(foreignId)
            ? grants
            : noCharacterAdmission(),
      );
      const brandAccess = { assert: vi.fn().mockResolvedValue(undefined) };
      modelRegistrationService.validateModelForOrg.mockResolvedValue({
        key: model,
        isActive: true,
        isDeleted: false,
        category: ModelCategory.IMAGE,
        provider: ModelProvider.REPLICATE,
        endpoint: model,
      } as never);
      promptBuilderService.buildPrompt.mockImplementation(
        async (_model, params) => ({
          input: buildFlux2KleinInput('portrait', params.references),
        }),
      );
      const estimate = new AgentGenerationEstimateService(
        routerService as never,
        modelRegistrationService as never,
        loggerService,
        sharedKleinQuote(pricingProfile, foreignId, grant),
        promptBuilderService as never,
        testMediaTaskModel(),
      );
      const controller = new RouterController(
        routerService as never,
        loggerService,
        estimate,
        brandAccess as never,
        personasService as never,
        { cdnUrl: REFERENCE_CDN } as never,
      );
      const preview = (
        brandId: string,
        referenceUrls = [
          `${REFERENCE_INGREDIENTS_ENDPOINT}/images/${foreignId}`,
        ],
      ) =>
        controller.estimateGenerationCredits(
          {
            category: ModelCategory.IMAGE,
            modelKey: model,
            brandId,
            referenceUrls,
            grantedAvatarOwners: { [foreignId]: FOREIGN_ORG },
          } as never,
          buildUser(),
        );
      await expect(preview(RESOLVED_BRAND)).resolves.toEqual({
        isAvailable: true,
        credits: 4,
        modelKey: model,
      });
      expect(brandAccess.assert).toHaveBeenCalledWith(
        buildUser(),
        RESOLVED_BRAND,
      );
      await expect(preview('other-brand')).resolves.toMatchObject({
        credits: null,
        isAvailable: false,
      });
      await expect(
        preview(RESOLVED_BRAND, [
          `https://outside.example/images/${foreignId}`,
        ]),
      ).resolves.toMatchObject({ credits: null, isAvailable: false });
      await expect(
        preview(RESOLVED_BRAND, [
          `${REFERENCE_INGREDIENTS_ENDPOINT}/images/${foreignId}`,
          `${REFERENCE_INGREDIENTS_ENDPOINT}/images/${deletedId}`,
        ]),
      ).resolves.toMatchObject({ credits: null, isAvailable: false });
      // Admission still reports the owner, but the grant was revoked before measurement.
      grant.revokedAt = new Date();
      await expect(preview(RESOLVED_BRAND)).resolves.toMatchObject({
        credits: null,
        isAvailable: false,
      });
      brandAccess.assert.mockRejectedValue(new ForbiddenException());
      await expect(preview(RESOLVED_BRAND)).rejects.toThrow(ForbiddenException);
    });

    it.each([true, false])(
      'prices and dispatches a foreign Klein character only with an admitted grant (%s)',
      async (granted) => {
        const model = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
        const { pricingProfile } = await new ModelCreditQuoteService(
          {} as never,
        ).quoteDispatchedModel('replicate', model, {
          providerInput: buildFlux2KleinInput('portrait'),
        });
        const quotes = sharedKleinQuote(pricingProfile, foreignId);
        const {
          service,
          ingredientsService,
          replicateService,
          personasService,
          promptBuilderService,
        } = createService(quotes);
        mockTenantIngredients(ingredientsService, [
          { id: foreignId, organizationId: FOREIGN_ORG },
        ]);
        const admission = noCharacterAdmission();
        if (granted) {
          admission.availableAvatarIds.add(foreignId);
          admission.grantedAvatarOwners.set(foreignId, FOREIGN_ORG);
          admission.personaId = 'shared';
        }
        personasService.resolveCharacterReferences.mockResolvedValue(admission);
        promptBuilderService.buildPrompt.mockImplementation(
          async (_model, params) => ({
            input: buildFlux2KleinInput('portrait', params.references),
          }),
        );
        const request = buildRequest({ creditsConfig: { deferred: true } });
        const run = service.generateImage(
          buildUser(),
          baseDto({ model, references: [foreignId], maximumImageCredits: 4 }),
          request,
        );
        if (!granted) {
          await expect(run).rejects.toThrow(/picture 1/i);
          expect(request).toMatchObject({ creditsConfig: { deferred: true } });
          expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
          return;
        }
        await run;
        expect(request).toMatchObject({
          creditsConfig: { amount: 4, deferred: false },
        });
        expect(
          replicateService.generateTextToImage.mock.calls[0]?.[1],
        ).toMatchObject({
          images: [`${REFERENCE_INGREDIENTS_ENDPOINT}/images/${foreignId}`],
          output_megapixels: '1',
        });
      },
    );

    it('rejects a missing Klein picture in its original position before dispatch', async () => {
      const { service, ingredientsService, replicateService } = createService();
      mockTenantIngredients(ingredientsService, [
        { id: sameTenantId, organizationId: ORG },
        { id: deletedId, organizationId: ORG, isDeleted: true },
      ]);
      await expect(
        service.generateImage(
          buildUser(),
          baseDto({
            model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B,
            references: [sameTenantId, deletedId],
          }),
          buildRequest(),
        ),
      ).rejects.toThrow(/picture 2.*upload it again or remove it/i);
      expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
    });

    it('dispatches a same-tenant reference URL to the provider', async () => {
      const { service, falService, ingredientsService } = createService();
      mockTenantIngredients(ingredientsService, [
        { id: sameTenantId, organizationId: ORG },
        { id: foreignId, organizationId: FOREIGN_ORG },
        { id: deletedId, isDeleted: true, organizationId: ORG },
      ]);

      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL, references: [sameTenantId] }),
        buildRequest(),
      );

      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: sameTenantId,
          isDeleted: false,
          organizationId: ORG,
        }),
      );
      expect(falService.generateImage).toHaveBeenCalled();
      expect(JSON.stringify(falService.generateImage.mock.calls)).toContain(
        sameTenantUrl,
      );
    });

    it('sends resolved reference URLs, not ids, in a compiled Replicate dispatch', async () => {
      const { service, replicateService, ingredientsService } = createService();
      mockTenantIngredients(ingredientsService, [
        { id: sameTenantId, organizationId: ORG },
        { id: foreignId, organizationId: FOREIGN_ORG },
      ]);

      await service.generateImage(
        buildUser(),
        baseDto({
          model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
          references: [sameTenantId, foreignId],
        }),
        buildRequest(),
      );

      const dispatched = replicateService.generateTextToImage.mock.calls[0][1];
      expect(dispatched.image_input).toEqual([sameTenantUrl]);
      expect(JSON.stringify(dispatched)).not.toContain(foreignId);
    });

    it('links lineage only to references that are ingredients of the organization', async () => {
      const { service, imagesService, ingredientsService, sharedService } =
        createService();
      mockTenantIngredients(ingredientsService, [
        { id: sameTenantId, organizationId: ORG },
      ]);
      imagesService.findByIds.mockResolvedValue([{ id: sameTenantId }]);
      const brandAssetId = testId('reference', 9);

      await service.generateImage(
        buildUser(),
        baseDto({
          model: FAL_MODEL,
          references: [sameTenantId, brandAssetId],
        }),
        buildRequest(),
      );

      expect(imagesService.findByIds).toHaveBeenCalledWith(
        [sameTenantId, brandAssetId],
        ORG,
      );
      expect(sharedService.createMediaDocuments).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ sourceIds: [sameTenantId] }),
      );
    });

    it('does not dispatch a foreign-organization reference id to the provider', async () => {
      const { service, falService, ingredientsService } = createService();
      mockTenantIngredients(ingredientsService, [
        { id: sameTenantId, organizationId: ORG },
        { id: foreignId, organizationId: FOREIGN_ORG },
      ]);

      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL, references: [foreignId] }),
        buildRequest(),
      );

      expect(ingredientsService.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          id: foreignId,
          isDeleted: false,
          organizationId: ORG,
        }),
      );
      expect(falService.generateImage).toHaveBeenCalled();
      expect(JSON.stringify(falService.generateImage.mock.calls)).not.toContain(
        foreignId,
      );
    });

    describe('shared character references (#6009)', () => {
      const avatarId = testId('reference', 7);

      it('rejects a character reference the active brand can no longer use', async () => {
        const { service, personasService, falService } = createService();
        personasService.resolveCharacterReferences.mockRejectedValue(
          new NotFoundException('Reference image'),
        );

        await expect(
          service.generateImage(
            buildUser(),
            baseDto({ model: FAL_MODEL, references: [avatarId] }),
            buildRequest(),
          ),
        ).rejects.toBeInstanceOf(NotFoundException);
        expect(personasService.resolveCharacterReferences).toHaveBeenCalledWith(
          expect.objectContaining({
            brandId: RESOLVED_BRAND,
            ingredientIds: [avatarId],
            organizationId: ORG,
          }),
        );
        expect(falService.generateImage).not.toHaveBeenCalled();
      });

      it('links the generated image to the character whose reference was used', async () => {
        const { service, personasService, imagesService, ingredientsService } =
          createService();
        mockTenantIngredients(ingredientsService, [
          { id: avatarId, organizationId: ORG },
        ]);
        personasService.resolveCharacterReferences.mockResolvedValue({
          ...noCharacterAdmission(),
          availableAvatarIds: new Set([avatarId]),
          personaId: 'persona-1',
        });

        await service.generateImage(
          buildUser(),
          baseDto({ model: FAL_MODEL, references: [avatarId] }),
          buildRequest(),
        );

        expect(imagesService.patch).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ personaId: 'persona-1' }),
        );
      });
    });

    it('does not dispatch a soft-deleted same-tenant reference id', async () => {
      const { service, falService, ingredientsService } = createService();
      mockTenantIngredients(ingredientsService, [
        { id: deletedId, isDeleted: true, organizationId: ORG },
      ]);

      await service.generateImage(
        buildUser(),
        baseDto({ model: FAL_MODEL, references: [deletedId] }),
        buildRequest(),
      );

      expect(falService.generateImage).toHaveBeenCalled();
      expect(JSON.stringify(falService.generateImage.mock.calls)).not.toContain(
        deletedId,
      );
    });
  });
});

describe('Crun unsupported caller context admission', () => {
  it.each([0, 1, 2, 3])(
    'rejects unsupported context %s before writes or enhancement',
    async (index) => {
      const f = createService();
      const contexts: unknown[] = [undefined, undefined, undefined, undefined];
      contexts[index] = index === 1 ? {} : index === 3 ? [] : vi.fn();
      await expect(
        f.service.generateImage(
          buildUser(),
          baseDto({ model: 'crun/google/nano-banana-pro' }),
          buildRequest(),
          contexts[0] as never,
          contexts[1] as never,
          contexts[2] as never,
          contexts[3] as never,
        ),
      ).rejects.toMatchObject({ response: { code: 'CRUN_INVALID_INPUT' } });
      expect(f.sharedService.createMediaDocuments).not.toHaveBeenCalled();
      expect(f.promptBuilderService.buildPrompt).not.toHaveBeenCalled();
      expect(
        f.creditsUtilsService.checkOrganizationCreditsAvailable,
      ).not.toHaveBeenCalled();
    },
  );
});

describe('instruction-based image editing lifecycle', () => {
  const editingModel = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
  const sourceId = testId('editsource');
  it('ranks only admitted Auto editors using the requested priority and persists the selected recipe', async () => {
    const {
      service,
      imagesService,
      routerService,
      sharedService,
      replicateService,
    } = createService();
    routerService.selectModel.mockResolvedValue({
      selectedModel: editingModel,
    });
    imagesService.findOne.mockResolvedValue({
      id: sourceId,
      status: IngredientStatus.GENERATED,
      s3Key: 'source.png',
      metadata: { width: 1024, height: 768, extension: 'png' },
    });
    await service.editImage(
      buildUser(),
      sourceId,
      {
        prompt: 'Change the sign',
        brandId: RESOLVED_BRAND,
        autoSelectModel: true,
        prioritize: RouterPriority.COST,
        outputs: 2,
        seed: 0,
      },
      buildRequest({ creditsConfig: { deferred: true, amount: 0 } }),
    );
    expect(routerService.selectModel).toHaveBeenCalledWith({
      category: ModelCategory.IMAGE_EDIT,
      prompt: 'Change the sign',
      prioritize: RouterPriority.COST,
      outputs: 2,
      organizationId: ORG,
      eligibleModelKeys: [editingModel],
    });
    // Normal generation may resolve the chosen key; the edit default is never consulted.
    expect(routerService.resolveModelKey).not.toHaveBeenCalledWith({
      category: ModelCategory.IMAGE_EDIT,
      organizationId: ORG,
    });
    await vi.waitFor(() =>
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1),
    );
    expect(sharedService.createMediaDocuments.mock.calls[0][1]).toMatchObject({
      providerData: { imageEdit: { model: editingModel, outputs: 2, seed: 0 } },
    });
  });
  it('rejects a foreign Auto source before routing, creating outputs or funding', async () => {
    const { service, imagesService, routerService, sharedService } =
      createService();
    imagesService.findOne.mockResolvedValue(null);
    await expect(
      service.editImage(
        buildUser(),
        sourceId,
        { prompt: 'Edit', autoSelectModel: true },
        buildRequest(),
      ),
    ).rejects.toThrow();
    expect(routerService.selectModel).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });
  it('resolves the editing default, preserves raw instructions and funds one native batch of outputs', async () => {
    const {
      service,
      imagesService,
      routerService,
      replicateService,
      sharedService,
      enhancementService,
      promptBuilderService,
    } = createService();
    routerService.resolveModelKey.mockResolvedValue({
      key: editingModel,
      source: 'registry-default',
    });
    imagesService.findOne.mockImplementation(async (query: { id?: string }) =>
      query.id === sourceId
        ? {
            id: sourceId,
            status: IngredientStatus.GENERATED,
            s3Key: 'images/source.png',
            metadata: { width: 1024, height: 768 },
          }
        : null,
    );
    const response = await service.editImage(
      buildUser(),
      sourceId,
      {
        prompt: 'Change only the sign to OPEN',
        brandId: RESOLVED_BRAND,
        outputs: 3,
        seed: 0,
      },
      buildRequest({ creditsConfig: { deferred: true, amount: 0 } }),
    );
    expect(routerService.resolveModelKey).toHaveBeenCalledWith({
      category: ModelCategory.IMAGE_EDIT,
      organizationId: ORG,
    });
    expect(enhancementService.enhance).not.toHaveBeenCalled();
    expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
    expect(response.data?.attributes).toMatchObject({
      pendingIngredientIds: [
        expect.any(String),
        expect.any(String),
        expect.any(String),
      ],
    });
    // Background execution starts only after all native batch outputs have durable funded placeholders.
    await vi.waitFor(() =>
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1),
    );
    expect(sharedService.createMediaDocuments).toHaveBeenCalledTimes(3);
    for (const [, params] of sharedService.createMediaDocuments.mock.calls) {
      expect(params).toMatchObject({
        category: 'IMAGE',
        parentId: sourceId,
        sourceIds: [sourceId],
        providerData: {
          imageEdit: {
            operation: 'image-edit',
            model: editingModel,
            outputs: 3,
            seed: 0,
          },
        },
      });
    }
    expect(replicateService.generateTextToImage.mock.calls[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          prompt: 'Change only the sign to OPEN',
          num_images: 3,
          quality: 'medium',
          size: 'source',
          seed: 0,
        }),
      ]),
    );
  });
  it('rejects a foreign source before creating documents or checking funding', async () => {
    const {
      service,
      imagesService,
      sharedService,
      creditsUtilsService,
      replicateService,
    } = createService();
    imagesService.findOne.mockResolvedValue(null);
    await expect(
      service.editImage(
        buildUser(),
        sourceId,
        { prompt: 'Change the sign', brandId: RESOLVED_BRAND },
        buildRequest(),
      ),
    ).rejects.toThrow();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(
      creditsUtilsService.checkOrganizationCreditsAvailable,
    ).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });
  it('rejects generation-only models before admitting an edit', async () => {
    const { service, imagesService, sharedService } = createService();
    await expect(
      service.editImage(
        buildUser(),
        sourceId,
        {
          prompt: 'Change the sign',
          brandId: RESOLVED_BRAND,
          model: NON_BATCH_REPLICATE_MODEL,
        },
        buildRequest(),
      ),
    ).rejects.toThrow('does not support');
    expect(imagesService.findOne).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
  });
});

describe('editing retry output lineage', () => {
  it('returns every accepted native output without submitting the provider again', async () => {
    const {
      service,
      dispatchClaims,
      imagesService,
      modelsService,
      routerService,
      replicateService,
      sharedService,
    } = createService();
    dispatchClaims.findReplay.mockResolvedValue({
      ingredientIds: ['accepted-1', 'accepted-2'],
    });
    const model = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
    const fixture = REPLICATE_VARIANT_FIXTURES[model];
    if (!fixture) throw new Error('Missing edit fixture');
    const mapping = mapReplicateBillingTiers(
      fixture.tiers,
      fixture.inputProperties,
      model,
    );
    if (mapping.status !== 'ok') throw new Error(mapping.reason);
    modelsService.findOne.mockResolvedValue({
      key: model,
      provider: 'replicate',
      rateVersion: 'reviewed-edit',
      reviewedPricing: {
        version: 'reviewed-edit',
        currency: 'USD',
        reviewStatus: 'approved',
        sourceUrl: fixture.sourceUrl,
        verifiedAt: '2026-10-05T00:00:00Z',
        rates: mapping.rates,
        variantRules: mapping.variantRules,
      },
      requiresReviewedRates: true,
      requiredSelectorKeys: mapping.selectorKeys,
    });
    const request = buildRequest({
      body: { sourceActionId: 'edit-retry' },
      creditsConfig: { deferred: true },
    });
    const sourceId = testId('editsource');
    const prompt = 'Change the sign';
    const sourceActionId = 'edit-retry';
    routerService.resolveModelKey.mockResolvedValue({
      key: model,
      source: 'registry-default',
    });
    const recipe = {
      contractVersion: 'ideogram-4-5-edit-2026-10-01',
      operation: 'image-edit',
      model,
      sourceIds: [sourceId],
      size: 'source',
      quality: 'medium',
      outputs: 2,
    };
    const accepted = {
      id: 'accepted-1',
      brandId: RESOLVED_BRAND,
      parentId: sourceId,
      generationPrompt: prompt,
      generationSource: 'image-edit',
      status: IngredientStatus.GENERATED,
      metadata: { model, providerData: { imageEdit: recipe } },
    };
    imagesService.findOne.mockImplementation(async (query: { id?: unknown }) =>
      typeof query.id === 'object'
        ? accepted
        : {
            id: sourceId,
            status: IngredientStatus.GENERATED,
            s3Key: 'source.png',
            metadata: { width: 1024, height: 768 },
          },
    );
    imagesService.findAll.mockResolvedValue({
      docs: [accepted, { ...accepted, id: 'accepted-2' }],
    });
    const response = await service.editImage(
      buildUser(),
      sourceId,
      { prompt, brandId: RESOLVED_BRAND, sourceActionId, outputs: 2 },
      request,
    );
    expect(request).toMatchObject({ creditsConfig: { deferred: false } });
    expect(response.data?.attributes).toMatchObject({
      pendingIngredientIds: ['accepted-1', 'accepted-2'],
    });
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
    expect(imagesService.findAll).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: ORG,
        brandId: RESOLVED_BRAND,
        isDeleted: false,
        sourceActionId,
      }),
      expect.any(Object),
      false,
    );
  });
});

describe('FLUX.3 editing default and exact alias dispatch', () => {
  it('sends an edit with a seed and several outputs to the editor that accepts them', async () => {
    const {
      service,
      routerService,
      imagesService,
      sharedService,
      replicateService,
    } = createService();
    const sourceId = testId('seededsource');
    routerService.resolveModelKey.mockResolvedValue({
      key: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT,
      source: 'registry-default',
    });
    imagesService.findOne.mockImplementation(async (query: { id?: string }) =>
      query.id === sourceId
        ? {
            id: sourceId,
            status: IngredientStatus.GENERATED,
            s3Key: 'images/source.png',
            metadata: { width: 1024, height: 768 },
          }
        : null,
    );

    await service.editImage(
      buildUser(),
      sourceId,
      {
        prompt: 'Change only the sign to OPEN',
        brandId: RESOLVED_BRAND,
        outputs: 2,
        seed: 0,
      },
      buildRequest({ creditsConfig: { deferred: true, amount: 0 } }),
    );

    await vi.waitFor(() =>
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1),
    );
    expect(sharedService.createMediaDocuments.mock.calls[0][1]).toMatchObject({
      model: MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
      providerData: { imageEdit: { outputs: 2, seed: 0 } },
    });
  });
  it('resolves the editing model before admission and dispatches one URI output to the real endpoint', async () => {
    const {
      service,
      routerService,
      imagesService,
      modelRegistrationService,
      replicateService,
      sharedService,
      enhancementService,
      promptBuilderService,
    } = createService();
    const model = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT;
    const endpoint = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE;
    const sourceId = testId('fluxsource');
    routerService.resolveModelKey.mockResolvedValue({
      key: model,
      source: 'registry-default',
    });
    modelRegistrationService.validateModelForOrg.mockResolvedValue({
      endpoint,
      provider: ModelProvider.REPLICATE,
      category: ModelCategory.IMAGE_EDIT,
    });
    imagesService.findOne.mockImplementation(async (query: { id?: string }) =>
      query.id === sourceId
        ? {
            id: sourceId,
            status: IngredientStatus.GENERATED,
            s3Key: 'images/source.png',
            metadata: { width: 1024, height: 768, extension: 'png' },
          }
        : null,
    );
    replicateService.getPrediction.mockResolvedValue({
      status: 'succeeded',
      output: 'https://replicate/flux-output.jpg',
    } as never);
    await service.editImage(
      buildUser(),
      sourceId,
      {
        prompt: 'Change only the sign',
        brandId: RESOLVED_BRAND,
        resolution: '1.5k',
        aspectRatio: 'auto',
      },
      buildRequest(),
    );
    await vi.waitFor(() =>
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1),
    );
    expect(replicateService.generateTextToImage).toHaveBeenCalledWith(
      endpoint,
      {
        prompt: 'Change only the sign',
        images: [expect.stringContaining(sourceId)],
        resolution: '1.5k',
        aspect_ratio: 'auto',
        grounding: false,
        output_format: 'jpg',
        output_quality: 80,
      },
      undefined,
      expect.any(Function),
    );
    expect(sharedService.createMediaDocuments).toHaveBeenCalledTimes(1);
    expect(sharedService.createMediaDocuments.mock.calls[0][1]).toMatchObject({
      parentId: sourceId,
      sourceIds: [sourceId],
      model,
      providerData: {
        imageEdit: {
          model,
          sourceIds: [sourceId],
          resolution: '1.5k',
          aspectRatio: 'auto',
          grounding: false,
          outputs: 1,
        },
      },
    });
    expect(enhancementService.enhance).not.toHaveBeenCalled();
    expect(promptBuilderService.buildPrompt).not.toHaveBeenCalled();
  });
  it('edits with MAI-Image through the picker, sending fitted size and sources to fal, while the default stays FLUX.3 Edit', async () => {
    const {
      service,
      routerService,
      imagesService,
      modelRegistrationService,
      falService,
      replicateService,
      sharedService,
    } = createService();
    const model = MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT;
    const sourceId = testId('maisource');
    const extraId = testId('maiextra');
    modelRegistrationService.validateModelForOrg.mockResolvedValue({
      endpoint: 'microsoft/mai-image-2.7/edit',
      provider: ModelProvider.FAL,
      category: ModelCategory.IMAGE_EDIT,
    });
    imagesService.findOne.mockImplementation(async (query: { id?: string }) =>
      query.id === sourceId || query.id === extraId
        ? {
            id: query.id,
            status: IngredientStatus.GENERATED,
            s3Key: `images/${query.id}.png`,
            metadata: { width: 576, height: 1024, extension: 'png' },
          }
        : null,
    );
    await service.editImage(
      buildUser(),
      sourceId,
      {
        prompt: 'Change only the sign',
        brandId: RESOLVED_BRAND,
        model,
        references: [extraId],
      },
      buildRequest(),
    );
    await vi.waitFor(() =>
      expect(falService.generateImage).toHaveBeenCalledTimes(1),
    );
    expect(falService.generateImage).toHaveBeenCalledWith(
      'microsoft/mai-image-2.7/edit',
      {
        image_size: { height: 1360, width: 768 },
        image_urls: [
          expect.stringContaining(sourceId),
          expect.stringContaining(extraId),
        ],
        prompt: 'Change only the sign',
      },
      undefined,
      expect.any(Function),
      expect.any(Function),
    );
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
    expect(routerService.resolveModelKey).not.toHaveBeenCalled();
    expect(sharedService.createMediaDocuments.mock.calls[0][1]).toMatchObject({
      model,
      parentId: sourceId,
      providerData: {
        imageEdit: {
          contractVersion: 'mai-image-edit-2026-11-24',
          model,
          outputs: 1,
          sourceIds: [sourceId, extraId],
        },
      },
    });
  });
  it('rejects a multi-output FLUX generation before placeholders or prompt enhancement', async () => {
    const { service, sharedService, enhancementService, replicateService } =
      createService();
    await expect(
      service.generateImage(
        buildUser(),
        baseDto({
          model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE,
          outputs: 2,
        }),
        buildRequest(),
      ),
    ).rejects.toThrow('FLUX.3');
    expect(sharedService.createMediaDocuments).not.toHaveBeenCalled();
    expect(enhancementService.enhance).not.toHaveBeenCalled();
    expect(replicateService.generateTextToImage).not.toHaveBeenCalled();
  });

  it('binds image Studio picks into enhancement and persists canonical structured slots onto the Prompt row', async () => {
    const { service, enhancementService, promptsService, replicateService } =
      createService();
    enhancementService.enhance.mockResolvedValue({
      appliedPacks: [],
      brandId: RESOLVED_BRAND,
      brandMode: 'approved_brand',
      enhancedPrompt:
        'Startup founder holding an espresso cup. Close up. Golden hour.',
      originalPrompt: 'founder drinking espresso',
      slotProvenance: { camera: 'user', lighting: 'user', subject: 'enhanced' },
      status: 'applied',
      structuredPrompt: {
        assetType: 'image',
        camera: 'close up',
        intent: 'Candid founder hero',
        lighting: 'golden hour',
        subject: 'startup founder holding an espresso cup',
      },
      source: 'default',
    });

    await service.generateImage(
      buildUser(),
      baseDto({
        camera: 'close-up',
        lighting: 'golden-hour',
        model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_PRO,
        text: 'founder drinking espresso',
      }),
      buildRequest(),
    );

    expect(enhancementService.enhance).toHaveBeenCalledWith(
      expect.objectContaining({
        contentType: 'image',
        creativeDirection: {
          lines: ['Camera: close up', 'Lighting: golden hour'],
        },
        lockedSlots: {
          camera: 'close up',
          lighting: 'golden hour',
        },
      }),
    );
    expect(promptsService.patch).toHaveBeenCalledWith(
      'prompt-doc',
      expect.objectContaining({
        assetType: 'image',
        camera: 'close up',
        intent: 'Candid founder hero',
        lighting: 'golden hour',
        renderedPrompt:
          'Startup founder holding an espresso cup. Close up. Golden hour',
        subject: 'startup founder holding an espresso cup',
      }),
    );
    await vi.waitFor(() =>
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1),
    );
    const dispatchedPrompt = replicateService.generateTextToImage.mock
      .calls[0]?.[1]?.prompt as string;
    expect(dispatchedPrompt).toBe(
      'Startup founder holding an espresso cup. Close up. Golden hour',
    );
  });

  it('preserves explicit user picks when raw mode skips LLM enhancement on images', async () => {
    const { service, enhancementService, replicateService } = createService();
    enhancementService.enhance.mockResolvedValue({
      appliedPacks: [],
      brandId: RESOLVED_BRAND,
      brandMode: 'raw',
      enhancedPrompt: 'founder drinking espresso',
      originalPrompt: 'founder drinking espresso',
      slotProvenance: { camera: 'user', lighting: 'user' },
      source: 'request',
      status: 'skipped',
      structuredPrompt: {
        assetType: 'image',
        camera: 'close up',
        lighting: 'golden hour',
      },
    });

    await service.generateImage(
      buildUser(),
      baseDto({
        camera: 'close-up',
        harness: false,
        lighting: 'golden-hour',
        model: MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_PRO,
        text: 'founder drinking espresso',
      }),
      buildRequest(),
    );

    await vi.waitFor(() =>
      expect(replicateService.generateTextToImage).toHaveBeenCalledTimes(1),
    );
    const dispatchedPrompt = replicateService.generateTextToImage.mock
      .calls[0]?.[1]?.prompt as string;
    expect(dispatchedPrompt).toBe(
      'founder drinking espresso. Close up. Golden hour.',
    );
  });
});
