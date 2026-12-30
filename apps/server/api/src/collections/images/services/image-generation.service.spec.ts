import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CreateImageDto } from '@api/collections/images/dto/create-image.dto';
import type { EditImageDto } from '@api/collections/images/dto/edit-image.dto';
import { ImageGenerationService } from '@api/collections/images/services/image-generation.service';
import type { ImageGenerationContext } from '@api/collections/images/services/image-generation.types';
import { ImageGenerationAdmissionService } from '@api/collections/images/services/image-generation-admission.service';
import { ImageGenerationCreditsService } from '@api/collections/images/services/image-generation-credits.service';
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
import type { GenerationPlaceholderScope } from '@api/common/interfaces/generation-placeholder-lifecycle.interface';
import type { RequestWithContext as ExpressRequest } from '@api/common/middleware/request-context.middleware';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { testModelCreditQuote } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { ReplicatePredictionFailedError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { findMediaWithoutKey } from '@api/services/media-urls/stored-media.testing';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { testMediaTaskModel } from '@api/services/router/media-task-model.fixture';
import { RouterController } from '@api/services/router/router.controller';
import type {
  GenerationKind,
  GenerationKindAccessService,
} from '@api/shared/services/generation-kind-access/generation-kind-access.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import { createApprovedRates } from '@api/shared/testing/approved-rates.fixture';
import {
  AssetCategory,
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  ModelCategory,
  ModelProvider,
  PromptStatus,
  RouterPriority,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { TRAINED_MODEL_IMAGE_RATE } from '@genfeedai/pricing';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const ORG = 'org-1';
const FOREIGN_ORG = 'org-foreign';
const BRAND = 'brand-1';
const CDN = 'https://cdn.genfeed.ai';

/** Takes every output in one provider call. */
const BATCH_MODEL = MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDREAM_5_LITE;
/** Takes one output per provider call. */
const RECRAFT = MODEL_KEYS.REPLICATE_RECRAFT_AI_RECRAFT_V4;
const UPSCALE = MODEL_KEYS.REPLICATE_TOPAZ_IMAGE_UPSCALE;
const FAL_MODEL = MODEL_KEYS.FAL_NANO_BANANA_2;
const LEONARDO = MODEL_KEYS.LEONARDOAI;
const FLUX_SCHNELL = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_SCHNELL;
const FLUX_3 = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE;
const FLUX_3_EDIT = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_3_IMAGE_EDIT;
const FLUX_2_PRO = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_PRO;
const IMAGEN = MODEL_KEYS.REPLICATE_GOOGLE_IMAGEN_4;
const KLEIN = MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B;
const IDEOGRAM_EDIT = MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5;
const MAI_EDIT = MODEL_KEYS.FAL_MAI_IMAGE_2_7_EDIT;

type Row = Record<string, unknown> & { id: string };
type Image = Row & {
  generationHarness: Record<string, unknown>;
  metadata: Record<string, unknown> & { id: string };
  providerData: Record<string, unknown>;
};
type Job = {
  /** Source actions that were claimed when the provider got the job. */
  claimed: string[];
  input: Record<string, unknown>;
  model: string;
  provider: 'fal' | 'leonardo' | 'replicate';
  /** The images as they were stored when the provider got the job. */
  stored: Image[];
};
type Asked = {
  category: ModelCategory;
  eligibleModelKeys?: string[];
  hasImageInput?: boolean;
  prioritize?: string;
};

const userOf = (organizationId = ORG): User =>
  ({
    brandId: BRAND,
    id: 'auth-user-1',
    organizationId,
    userId: 'user-1',
  }) as unknown as User;

const requestWith = (overrides: Record<string, unknown> = {}): ExpressRequest =>
  ({
    originalUrl: '/api/images',
    params: {},
    query: {},
    ...overrides,
  }) as unknown as ExpressRequest;

/** A request whose price is worked out, and held, once the model is known. */
const pricedRequest = (overrides: Record<string, unknown> = {}) =>
  requestWith({ creditsConfig: { deferred: true }, ...overrides });

const imageUrl = (id: string) => `${CDN}/ingredients/images/${id}`;

/**
 * The generation stages on in-memory storage. Admission, pricing, dispatch and
 * the provider adapters are the real services; providers, tables, the wallet
 * and notices only keep what they are given.
 */
function createWorld(quotes?: ModelCreditQuoteService) {
  const images: Image[] = [];
  const library: Row[] = [];
  const assets: Row[] = [];
  const brands: Row[] = [];
  const prompts: Row[] = [];
  const jobs: Job[] = [];
  const builds: Array<Record<string, unknown>> = [];
  const enhancements: Array<Record<string, unknown>> = [];
  const routed: Asked[] = [];
  const failures: Array<Record<string, unknown>> = [];
  const errors: unknown[][] = [];
  const claims = new Map<string, string[]>();
  const holds = new Map<string, { credits: number; state: string }>();
  const registry = new Map<string, Record<string, unknown>>();
  const prices = new Map<string, Record<string, unknown>>();
  /** What the provider answers next; after that, a new job id. */
  const answers: Array<string | Error> = [];
  const brand: Row = {
    description: 'desc',
    id: BRAND,
    label: 'Brand',
    organizationId: ORG,
    primaryColor: '#fff',
    secondaryColor: '#000',
    text: 'text',
  };
  brands.push(brand);
  const world = {
    balance: 1_000,
    brandKit: { references: [] as Row[] },
    buildInput: (params: Record<string, unknown>): Record<string, unknown> => ({
      prompt: params.prompt,
    }),
    /** Characters another brand or organization shared with a brand. */
    characters: [] as Array<{
      brandId: string;
      id: string;
      owner?: string;
      personaId: string;
    }>,
    /** The model the registry falls back to. */
    defaultFor: (asked: Asked): string =>
      asked.category === ModelCategory.IMAGE_EDIT ? IDEOGRAM_EDIT : RECRAFT,
    disabledModels: new Set<string>(),
    enhance: (_prompt: string): Record<string, unknown> => ({}),
    isClaimLost: false,
    kindsOff: [] as GenerationKind[],
    isRegistryEmpty: false,
    lockedBrands: new Set<string>(),
    lostCharacters: new Set<string>(),
    organization: {} as Record<string, unknown>,
    /** What a finished prediction returns; by default one picture per output. */
    output: ({ input }: Job, id: string): unknown =>
      Array.from(
        { length: Number(input.max_images ?? input.num_images ?? 1) },
        (_, index) => `https://replicate/${id}-${index}.png`,
      ),
    privateModels: new Map<string, string>(),
    retiredModels: new Set<string>(),
    select: (_asked: Asked): Record<string, unknown> => ({
      selectedModel: FAL_MODEL,
    }),
  };

  const fits = (value: unknown, wanted: unknown) =>
    wanted === undefined ||
    ((wanted as { in?: unknown[] } | null)?.in?.includes(value) ??
      value === wanted);
  const matches = (row: Row, query: Record<string, unknown>) =>
    Object.entries(query).every(([field, wanted]) =>
      fits(field === 'isDeleted' ? Boolean(row.isDeleted) : row[field], wanted),
    );
  const findIn =
    (...tables: Row[][]) =>
    async (query: Record<string, unknown>) =>
      tables.flat().find((row) => matches(row, query)) ?? null;

  const predictions = new Map<string, Job>();
  const submit = async (
    provider: Job['provider'],
    model: string,
    input: Job['input'],
    onStarted?: () => Promise<void>,
  ) => {
    await onStarted?.();
    const job: Job = {
      claimed: [...claims.keys()],
      input,
      model,
      provider,
      stored: structuredClone(images),
    };
    jobs.push(job);
    const answer = answers.shift() ?? `job-${jobs.length}`;
    if (answer instanceof Error) throw answer;
    predictions.set(answer, job);
    return answer;
  };

  const unused = {} as never;
  const logger = Object.assign(createMockLogger(), {
    error: (...entry: unknown[]) => {
      errors.push(entry);
    },
  });
  const sharedService = {
    createMediaDocuments: async (user: User, data: Record<string, unknown>) => {
      const position = images.length + 1;
      const id = `image-${position}`;
      const metadata = {
        height: data.height,
        id: `metadata-${position}`,
        model: data.model,
        providerData: data.providerData,
        width: data.width,
      };
      images.push({
        ...structuredClone({
          ...data,
          organizationId: user.organizationId,
          status: IngredientStatus.PROCESSING,
        }),
        id,
        metadata,
      } as unknown as Image);
      return {
        ingredientData: { id, parentId: data.parentId },
        metadataData: { id: metadata.id },
      };
    },
  };
  const metadataService = {
    patch: async (id: string, change: object) => {
      const image = images.find(({ metadata }) => metadata.id === id);
      for (const [key, value] of Object.entries(change))
        if (image && value !== undefined) image.metadata[key] = value;
    },
  };
  const imagesService = {
    findAll: async (query: Record<string, unknown>) => ({
      docs: images.filter((image) => matches(image, query)),
    }),
    findByIds: async (ids: string[], organizationId: string) =>
      [...library, ...images].filter((row) =>
        matches(row, { id: { in: ids }, isDeleted: false, organizationId }),
      ),
    findOne: findIn(library, images),
    patch: async (id: string, change: object) => {
      Object.assign(images.find((image) => image.id === id) ?? {}, change);
    },
    patchAll: async (query: Record<string, unknown>, change: object) => {
      const found = images.filter((image) => matches(image, query));
      for (const image of found) Object.assign(image, change);
      return { modifiedCount: found.length };
    },
  };
  const configService = {
    cdnUrl: CDN,
    ingredientsEndpoint: `${CDN}/ingredients`,
  };
  const modelsService = {
    findOne: async ({ key }: { key: string }) => ({
      cost: 10,
      key,
      provider: resolveImageGenerationProvider(key),
      ...prices.get(key),
    }),
  };
  prices.set(IDEOGRAM_EDIT, {
    rateVersion: 'edit-test-rate',
    requiredSelectorKeys: ['quality'],
    reviewedPricing: {
      currency: 'USD',
      rates: [
        {
          component: 'edited-image',
          unit: 'output',
          unitPriceUsd: 0.06,
          when: { quality: 'medium' },
        },
      ],
      reviewStatus: 'approved',
      sourceUrl: 'https://replicate.com/ideogram-ai/ideogram-4-5',
      verifiedAt: new Date().toISOString(),
      version: 'edit-test-rate',
    },
  });
  const personasService = {
    resolveCharacterReferences: async (asked: {
      brandId: string;
      ingredientIds: string[];
      organizationId: string;
    }) => {
      const admission = noCharacterAdmission();
      for (const id of asked.ingredientIds) {
        if (asked.brandId === BRAND && world.lostCharacters.has(id))
          throw new NotFoundException('Reference image');
        const character = world.characters.find(
          (shared) =>
            shared.id === id &&
            shared.brandId === asked.brandId &&
            asked.organizationId === ORG,
        );
        if (!character) continue;
        admission.availableAvatarIds.add(id);
        admission.personaId = character.personaId;
        if (character.owner)
          admission.grantedAvatarOwners.set(id, character.owner);
      }
      return admission;
    },
  };
  const modelRegistrationService = {
    validateModelForOrg: async (
      model: string,
      organizationId: string,
      options?: { isAllowlistSkipped?: boolean },
    ) => {
      const owner = world.privateModels.get(model);
      if (
        (owner && owner !== organizationId) ||
        (world.disabledModels.has(model) && !options?.isAllowlistSkipped)
      )
        throw new ForbiddenException('Model not available');
      return registry.get(model);
    },
  };
  const promptBuilderService = {
    buildPrompt: async (_model: string, params: Record<string, unknown>) => {
      builds.push(params);
      return {
        input: world.buildInput(params),
        templateUsed: 'template',
        templateVersion: '1.0.0',
      };
    },
  };
  const routerService = {
    resolveModelKey: async (
      asked: Asked & { candidates?: Array<string | null | undefined> },
    ) => {
      if (world.isRegistryEmpty)
        return { key: RECRAFT, source: 'fallback-constant' };
      const key = asked.candidates?.find(
        (candidate) => candidate && !world.retiredModels.has(candidate),
      );
      return key
        ? { key, source: 'candidate' }
        : { key: world.defaultFor(asked), source: 'registry-default' };
    },
    selectModel: async (asked: Asked) => {
      routed.push(asked);
      return { reason: 'best match', ...world.select(asked) };
    },
  };
  const dispatchClaims = {
    bindOutput: async (context: ImageGenerationContext, id: string) => {
      claims.get(context.createImageDto.sourceActionId ?? '')?.push(id);
    },
    claim: async ({ createImageDto }: ImageGenerationContext) => {
      const { sourceActionId } = createImageDto;
      if (world.isClaimLost) return false;
      if (sourceActionId) claims.set(sourceActionId, []);
      return true;
    },
    findReplay: async (_organizationId: string, sourceActionId: string) => {
      const ingredientIds = claims.get(sourceActionId);
      return ingredientIds ? { ingredientIds } : null;
    },
    markSubmissionStarted: async () => undefined,
    markUncertain: () => undefined,
    releaseIfUnfenced: async (
      { createImageDto }: ImageGenerationContext,
      accepted?: ReadonlySet<string>,
    ) => {
      if (!accepted?.size) claims.delete(createImageDto.sourceActionId ?? '');
    },
  };
  const closeHold = (state: string) => async (id: string) => {
    const hold = holds.get(id);
    if (hold) hold.state = state;
    return hold ? state : 'no-hold';
  };

  const providerRegistry = new ImageGenerationProviderRegistryService(
    new KlingAiImageGenerationProviderAdapter(unused),
    new FalImageGenerationProviderAdapter({
      generateImage: async (
        endpoint: string,
        input: Job['input'],
        _key?: string,
        onStarted?: () => Promise<void>,
      ) => ({
        url: `https://fal/${await submit('fal', endpoint, input, onStarted)}.png`,
      }),
    } as never),
    new FliqImageGenerationProviderAdapter(unused),
    new LeonardoImageGenerationProviderAdapter({
      generateImage: (prompt: string, options: object) =>
        submit('leonardo', LEONARDO, { ...options, prompt }),
    } as never),
    new ReplicateImageGenerationProviderAdapter({
      cancelPrediction: async () => undefined,
      generateTextToImage: (
        model: string,
        input: Job['input'],
        _key?: string,
        onStarted?: () => Promise<void>,
      ) => submit('replicate', model, input, onStarted),
      getPrediction: async (id: string) => {
        const job = predictions.get(id);
        return job
          ? { output: world.output(job, id), status: 'succeeded' }
          : { status: 'failed' };
      },
    } as never),
    new SdxlImageGenerationProviderAdapter(),
    new HiggsFieldImageGenerationProviderAdapter(unused),
  );
  const service = new ImageGenerationService(
    {
      findOne: findIn(brands),
      resolveBrandKitAssets: async () => world.brandKit,
    } as never,
    new ImageGenerationAdmissionService(
      {
        assertGenerationKindAllowed: (organizationId, ...kinds) =>
          generationKindsWithOff(...world.kindsOff).assertGenerationKindAllowed(
            organizationId,
            ...kinds,
          ),
      } as GenerationKindAccessService,
      { findOne: findIn(assets) } as never,
      configService as never,
      new ImageGenerationCreditsService(
        {
          checkOrganizationCreditsAvailable: async (
            _organizationId: string,
            credits: number,
          ) => credits <= world.balance,
          getOrganizationCreditsBalance: async () => world.balance,
        } as never,
        modelsService as never,
        providerRegistry,
        {
          isByokActiveForProvider: async () => false,
          resolveApiKey: async () => undefined,
        } as never,
        quotes ?? testModelCreditQuote(modelsService as never, 'replicate'),
        promptBuilderService as never,
      ),
      imagesService as never,
      { findOne: findIn(library, images) } as never,
      logger,
      personasService as never,
      dispatchClaims as never,
      { findStoredMedia: findMediaWithoutKey } as never,
    ),
    {
      waitForIngredientCompletion: async (id: string) =>
        images.find((image) => image.id === id),
      waitForMultipleIngredientsCompletion: async (ids: string[]) =>
        images.filter(({ id }) => ids.includes(id)),
    } as never,
    new ImageGenerationProviderDispatchService(
      { record: async () => ({ id: 'activity' }) } as never,
      new ImageGenerationFailureEventsService(
        {
          notifyFailedImageGeneration: async (
            id: string,
            path: string,
            user: User,
            _room: string,
            message: string,
          ) => {
            failures.push({
              id,
              message,
              organizationId: user.organizationId,
              path,
            });
          },
        } as never,
        {
          emitGenerationCompleted: async () => undefined,
          emitGenerationFailed: async () => undefined,
        } as never,
      ),
      {
        uploadToS3: async (id: string, folder: string) => ({
          height: 1080,
          publicUrl: `${CDN}/${folder}/${id}`,
          s3Key: `${folder}/${id}.png`,
          size: 1024,
          width: 1920,
        }),
      } as never,
      {
        bindOutput: async (
          _request: unknown,
          { credits, ingredientId }: { credits: number; ingredientId: string },
        ) => {
          holds.set(ingredientId, { credits, state: 'held' });
        },
        deferPoolRelease: () => undefined,
        releaseOutput: closeHold('released'),
        releasePool: async () => undefined,
        settleOutput: closeHold('charged'),
      } as never,
      { recordGenerationCost: async () => undefined } as never,
      imagesService as never,
      logger,
      metadataService as never,
      providerRegistry,
      sharedService as never,
      {
        publishBackgroundTaskUpdate: async () => undefined,
        publishVideoComplete: async () => undefined,
      } as never,
      { accepted: () => undefined, open: () => undefined } as never,
      dispatchClaims as never,
    ),
    imagesService as never,
    { findOne: async () => world.organization } as never,
    logger,
    modelRegistrationService as never,
    promptBuilderService as never,
    {
      create: async (data: Record<string, unknown>) => {
        const prompt = { ...data, id: `prompt-${prompts.length + 1}` };
        prompts.push(prompt);
        return prompt;
      },
      findOne: findIn(prompts),
      patch: async (id: string, change: object) =>
        Object.assign(prompts.find((prompt) => prompt.id === id) ?? {}, change),
    } as never,
    routerService as never,
    sharedService as never,
    { bindCancelOnAbort: () => undefined } as never,
    {
      enhance: async (input: {
        brandId: string;
        brandMode?: string;
        harness?: boolean;
        prompt: string;
      }) => {
        enhancements.push(input);
        const isOff = input.harness === false || input.brandMode === 'raw';
        return {
          appliedPacks: [],
          brandId: input.brandId,
          ...(input.brandMode ? { brandMode: input.brandMode } : {}),
          enhancedPrompt: input.prompt,
          originalPrompt: input.prompt,
          source: input.harness === undefined ? 'default' : 'request',
          status: isOff ? 'skipped' : 'applied',
          ...world.enhance(input.prompt),
        };
      },
    } as never,
    testMediaTaskModel(),
  );

  /** Lets work the request left in the background finish before the test looks. */
  const settled = async <T>(work: Promise<T>): Promise<T> => {
    try {
      return await work;
    } finally {
      await new Promise((resolve) => setImmediate(resolve));
    }
  };

  return Object.assign(world, {
    answers,
    assets,
    brand,
    brands,
    builds,
    claims,
    /** Edits a picture as a person of the test organization would. */
    edit: (id: string, dto: Partial<EditImageDto>, request = requestWith()) =>
      settled(
        service.editImage(
          userOf(),
          id,
          { brandId: BRAND, prompt: 'Change only the sign to OPEN', ...dto },
          request,
        ),
      ),
    enhancements,
    errors,
    /** What a person is told a generation costs before they start it. */
    estimate: (body: Record<string, unknown>) =>
      new RouterController(
        routerService as never,
        logger,
        new AgentGenerationEstimateService(
          routerService as never,
          modelRegistrationService as never,
          logger,
          quotes ?? unused,
          promptBuilderService as never,
          testMediaTaskModel(),
        ),
        {
          assert: async (_user: User, brandId: string) => {
            if (world.lockedBrands.has(brandId)) throw new ForbiddenException();
          },
        } as never,
        personasService as never,
        configService as never,
      ).estimateGenerationCredits(body as never, userOf()),
    failures,
    /** Asks for an image as a person of the test organization would. */
    generate: (
      dto: Partial<CreateImageDto> = {},
      {
        onLinked,
        onPriced,
        request = requestWith(),
        runReferences,
        scope,
        user = userOf(),
      }: {
        onLinked?: (id: string) => Promise<void>;
        onPriced?: () => Promise<void>;
        request?: ExpressRequest;
        runReferences?: [];
        scope?: GenerationPlaceholderScope;
        user?: User;
      } = {},
    ) =>
      settled(
        service.generateImage(
          user,
          {
            height: 1080,
            model: RECRAFT,
            text: 'a sunset over the ocean',
            width: 1920,
            ...dto,
          } as CreateImageDto,
          request,
          onLinked,
          scope,
          onPriced,
          runReferences,
        ),
      ),
    holds,
    images,
    jobs,
    /** Stores a finished library picture the request may refer to. */
    own: (id: string, row: Record<string, unknown> = {}) => {
      library.push({
        brandId: BRAND,
        category: IngredientCategory.IMAGE,
        id,
        metadata: { extension: 'png', height: 768, width: 1024 },
        organizationId: ORG,
        s3Key: `images/${id}.png`,
        status: IngredientStatus.GENERATED,
        ...row,
      });
    },
    prices,
    prompts,
    registry,
    routed,
  });
}
type World = ReturnType<typeof createWorld>;

/** Nothing was saved, held, rewritten or sent for the request. */
const expectNothingStarted = (world: World) =>
  expect({
    enhancements: world.enhancements,
    holds: [...world.holds],
    images: world.images,
    jobs: world.jobs,
    prompts: world.prompts,
  }).toEqual({
    enhancements: [],
    holds: [],
    images: [],
    jobs: [],
    prompts: [],
  });

const statusesOf = ({ images }: World) => images.map(({ status }) => status);
const modelsOf = ({ images }: World) => images.map(({ model }) => model);
const holdsOf = ({ holds }: World) => [...holds.values()];

describe('ImageGenerationService', () => {
  it('saves the rewritten prompt it sends on every output', async () => {
    const world = createWorld();
    world.enhance = () => ({
      appliedPacks: [{ id: 'test-pack', version: '1' }],
      enhancedPrompt: 'A red bicycle at dusk',
    });

    await world.generate({ outputs: 2, text: 'A bicycle' });

    expect(world.enhancements).toMatchObject([
      {
        brandId: BRAND,
        contentType: 'image',
        organizationId: ORG,
        prompt: 'A bicycle',
      },
    ]);
    const sent = world.jobs.map(({ input }) => input.prompt);
    expect(sent).toEqual([
      expect.stringContaining('A red bicycle at dusk'),
      sent[0],
    ]);
    expect(world.images).toMatchObject(
      sent.map((prompt) => ({
        generationHarness: {
          appliedPacks: [{ id: 'test-pack', version: '1' }],
          enhancedPrompt: prompt,
          originalPrompt: 'A bicycle',
          status: 'applied',
        },
        generationPrompt: prompt,
        origin: IngredientOrigin.GENERATED,
      })),
    );
  });

  it('sends the typed text unchanged when enhancement is off', async () => {
    const world = createWorld();
    const text = '  Keep THIS sentence.\n';

    await world.generate({
      harness: false,
      isBrandingEnabled: true,
      style: 'cinematic',
      text,
    });

    expect(world.jobs).toMatchObject([{ input: { prompt: text } }]);
    expect(world.images).toMatchObject([
      {
        generationHarness: {
          appliedPacks: [],
          enhancedPrompt: text,
          originalPrompt: text,
          status: 'skipped',
        },
        generationSource: 'generation-brief-exemption:raw_prompt_requested',
        providerData: { reason: 'raw_prompt_requested', status: 'exempted' },
      },
    ]);
  });

  it('adds no brand picture to a raw request', async () => {
    const world = createWorld();
    const style = testId('reference', 21);
    world.own(style);
    world.brandKit.references = [
      { id: style, referenceCategory: 'STYLE', role: 'reference', url: 'u' },
    ];

    await world.generate({
      brandMode: 'raw',
      model: FAL_MODEL,
      text: 'A bicycle',
    });

    expect(world.enhancements).toMatchObject([{ brandMode: 'raw' }]);
    expect(world.jobs[0].input).toMatchObject({ prompt: 'A bicycle' });
    expect(world.jobs[0].input).not.toHaveProperty('image_url');
  });

  it('tells enhancement that an agent wrote the prompt', async () => {
    const world = createWorld();

    await world.generate({ promptAuthor: 'agent_edited', text: 'A bicycle' });

    expect(world.enhancements).toMatchObject([
      { promptAuthor: 'agent_edited' },
    ]);
  });

  it('refuses selected context in raw mode instead of changing the prompt', async () => {
    const world = createWorld();

    await expect(
      world.generate(
        { harness: false, text: 'Raw prompt plus context' },
        { request: requestWith({ generationOriginalPrompt: 'Raw prompt' }) },
      ),
    ).rejects.toThrow('Remove selected context');

    expect(world.jobs).toEqual([]);
    expect(world.images).toEqual([]);
  });

  it('refuses an empty prompt and a brand of another organization', async () => {
    const world = createWorld();
    world.brands.push({ id: 'brand-foreign', organizationId: FOREIGN_ORG });

    await expect(world.generate({ text: '' })).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      world.generate({ brandId: 'brand-foreign' }),
    ).rejects.toMatchObject({ status: 403 });

    expectNothingStarted(world);
  });

  describe('when image generation is off', () => {
    const refusal = { kind: 'image', status: 403 };

    it.each([
      ['a registered model', RECRAFT],
      ['a Crun model', 'crun/some-image'],
    ])('refuses %s before anything starts', async (_, model) => {
      const world = createWorld();
      world.kindsOff.push('image');

      await expect(world.generate({ model })).rejects.toMatchObject(refusal);

      expectNothingStarted(world);
    });

    it('still returns the image an earlier request made', async () => {
      const world = createWorld();
      const action = { sourceActionId: 'card-1' };
      await world.generate(action);
      world.kindsOff.push('image');

      await expect(world.generate(action)).resolves.toMatchObject({
        data: { id: 'image-1' },
      });
      expect(world.jobs).toHaveLength(1);
    });
  });

  describe('a repeated source action', () => {
    const action = { sourceActionId: 'card-1' };

    it.each([
      ['finished', RECRAFT, IngredientStatus.GENERATED],
      ['still running', LEONARDO, IngredientStatus.PROCESSING],
    ])(
      'returns the %s image without a second job',
      async (_, model, status) => {
        const world = createWorld();
        await world.generate({ ...action, model });

        const response = await world.generate({ ...action, model });

        expect(response).toMatchObject({ data: { id: 'image-1' } });
        expect(statusesOf(world)).toEqual([status]);
        expect(world.jobs).toHaveLength(1);
        expect(world.enhancements).toHaveLength(1);
      },
    );

    it('stays refused, with its hold, when the first image is gone', async () => {
      const world = createWorld();
      await world.generate(action);
      world.images[0].isDeleted = true;
      const request = requestWith({
        creditsConfig: { reservationId: 'hold-1' },
      });

      await expect(world.generate(action, { request })).rejects.toMatchObject({
        response: { code: 'IMAGE_SUBMISSION_UNRESOLVED' },
      });

      expect(request).toMatchObject({
        creditsConfig: { isPoolReleaseDeferred: true, reservationId: 'hold-1' },
      });
      expect(world.jobs).toHaveLength(1);
      expect(world.images).toHaveLength(1);
    });

    it('may run again after a confirmed failure, and is claimed before the job', async () => {
      const world = createWorld();
      world.answers.push(new Error('provider refused'));

      await world.generate(action);
      expect([...world.claims]).toEqual([]);
      await world.generate(action);

      expect(statusesOf(world)).toEqual([
        IngredientStatus.FAILED,
        IngredientStatus.GENERATED,
      ]);
      expect(world.jobs.map(({ claimed }) => claimed)).toEqual([
        ['card-1'],
        ['card-1'],
      ]);
      expect([...world.claims]).toEqual([['card-1', ['image-2']]]);
    });

    it("keeps the winner's hold when a simultaneous request loses", async () => {
      const world = createWorld();
      world.isClaimLost = true;
      const request = requestWith({
        creditsConfig: { reservationId: 'winning-hold' },
      });

      await expect(world.generate(action, { request })).rejects.toMatchObject({
        response: { code: 'IMAGE_SUBMISSION_UNRESOLVED' },
      });

      expect(request).toMatchObject({
        creditsConfig: {
          isPoolReleaseDeferred: true,
          reservationId: 'winning-hold',
        },
      });
      expect(world.jobs).toEqual([]);
      expect(statusesOf(world)).toEqual([IngredientStatus.FAILED]);
    });

    it('refuses to answer a new image with an edit made by the same action', async () => {
      const world = createWorld();
      const source = testId('editsource');
      world.own(source);
      await world.edit(source, action);

      await expect(world.generate(action)).rejects.toMatchObject({
        status: 409,
      });

      expect(world.jobs).toHaveLength(1);
    });
  });

  it('waits until the caller has linked the image before it starts the job', async () => {
    const world = createWorld();
    const linked: Array<[id: string, jobs: number]> = [];

    await world.generate(
      { waitForCompletion: true },
      {
        onLinked: async (id) => {
          await new Promise((resolve) => setImmediate(resolve));
          linked.push([id, world.jobs.length]);
        },
      },
    );

    expect(linked).toEqual([['image-1', 0]]);
    expect(world.jobs[0].stored).toMatchObject([{ id: 'image-1' }]);
  });

  it('fails the image and sends nothing when linking it fails', async () => {
    const world = createWorld();

    await expect(
      world.generate(
        {},
        {
          onLinked: async () => {
            throw new Error('run linkage failed');
          },
        },
      ),
    ).rejects.toThrow('run linkage failed');

    expect(world.images).toMatchObject([
      {
        generationError: 'run linkage failed',
        status: IngredientStatus.FAILED,
      },
    ]);
    expect(world.failures).toEqual([
      {
        id: 'image-1',
        message: 'run linkage failed',
        organizationId: ORG,
        path: '/images/image-1',
      },
    ]);
    expect(world.jobs).toEqual([]);
  });

  describe('the saved prompt', () => {
    const promptId = testId('prompt');
    const savedPrompt = (row: Record<string, unknown>) => ({
      id: promptId,
      organizationId: ORG,
      userId: 'user-1',
      ...row,
    });

    it('keeps a reviewed enhancement reusable', async () => {
      const world = createWorld();
      world.prompts.push(
        savedPrompt({
          enhanced: 'Reviewed text',
          isSkipEnhancement: false,
          original: 'Raw idea',
          status: PromptStatus.GENERATED,
        }),
      );

      await world.generate({
        promptId,
        requestedSkillSlugs: ['cinema'],
        text: 'Reviewed text',
      });

      expect(world.prompts).toEqual([
        savedPrompt({
          enhanced: 'Reviewed text',
          isSkipEnhancement: false,
          original: 'Raw idea',
          renderedPrompt: world.jobs[0].input.prompt,
          renderTarget: 'prose',
          status: PromptStatus.GENERATED,
        }),
      ]);
      expect(world.enhancements).toMatchObject([
        {
          prompt: 'Reviewed text',
          promptId,
          requestedSkillSlugs: ['cinema'],
        },
      ]);
    });

    it('holds the picked slots and the text the model was sent', async () => {
      const world = createWorld();

      await world.generate({
        camera: 'wide angle',
        lighting: 'golden hour',
        subject: 'a fox',
      });

      expect(world.prompts).toMatchObject([
        {
          camera: 'wide angle',
          lighting: 'golden hour',
          original: 'a sunset over the ocean',
          renderedPrompt: world.jobs[0].input.prompt,
          renderTarget: 'prose',
          subject: 'a fox',
        },
      ]);
      expect(world.images).toMatchObject([{ promptId: 'prompt-1' }]);
    });

    it("reuses the person's own prompt, never another person's", async () => {
      const world = createWorld();
      world.prompts.push(savedPrompt({ original: 'a sunset' }));

      await world.generate({ promptId });
      world.prompts[0].userId = 'user-2';
      await world.generate({ promptId });

      expect(world.prompts).toMatchObject([
        { id: promptId, model: RECRAFT, status: PromptStatus.PROCESSING },
        { id: 'prompt-2', userId: 'user-1' },
      ]);
      expect(world.images).toMatchObject([
        { promptId },
        { promptId: 'prompt-2' },
      ]);
    });
  });

  describe('choosing the model (#2422)', () => {
    it("tries the request, the brand's default, the organization's, then the registry", async () => {
      const world = createWorld();
      world.brand.defaultImageModel = FLUX_SCHNELL;
      world.organization.defaultImageModel = LEONARDO;

      await world.generate({ model: FAL_MODEL });
      for (const model of [FAL_MODEL, FLUX_SCHNELL, LEONARDO]) {
        world.retiredModels.add(model);
        await world.generate({ model: FAL_MODEL });
      }

      expect(modelsOf(world)).toEqual([
        FAL_MODEL,
        FLUX_SCHNELL,
        LEONARDO,
        RECRAFT,
      ]);
      expect(world.jobs.map(({ provider }) => provider)).toEqual([
        'fal',
        'replicate',
        'leonardo',
        'replicate',
      ]);
      expect(world.errors).toEqual([]);
    });

    it('asks for a default that takes the attached picture', async () => {
      const world = createWorld();
      const picture = testId('picture');
      world.own(picture);
      world.defaultFor = ({ hasImageInput }) =>
        hasImageInput ? FAL_MODEL : RECRAFT;

      await world.generate({ model: undefined, references: [picture] });
      await world.generate({ model: undefined });

      expect(modelsOf(world)).toEqual([FAL_MODEL, RECRAFT]);
    });

    it('lets the platform use a model the organization switched off', async () => {
      const world = createWorld();
      world.disabledModels.add(FAL_MODEL);

      await expect(world.generate({ model: FAL_MODEL })).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expectNothingStarted(world);
      await world.generate(
        { model: FAL_MODEL },
        {
          scope: {
            groupId: 'group-1',
            groupIndex: 0,
            isAllowlistSkipped: true,
          },
        },
      );

      expect(world.images).toMatchObject([
        { groupId: 'group-1', groupIndex: 0, model: FAL_MODEL },
      ]);
    });

    it('sends a partner model to its registered endpoint', async () => {
      const world = createWorld();
      const model = 'fal/google/nano-banana-2-lite';
      const endpoint = 'google/nano-banana-2-lite';
      world.registry.set(model, {
        category: ModelCategory.IMAGE,
        endpoint,
        provider: ModelProvider.FAL,
      });

      await world.generate({ model });

      expect(world.jobs).toMatchObject([{ model: endpoint, provider: 'fal' }]);
      expect(modelsOf(world)).toEqual([model]);
    });

    it('refuses a model made for other work, and one no provider runs', async () => {
      const world = createWorld();
      world.registry.set(FAL_MODEL, {
        category: ModelCategory.VIDEO,
        endpoint: FAL_MODEL,
        provider: ModelProvider.FAL,
      });

      await expect(world.generate({ model: FAL_MODEL })).rejects.toThrow(
        'Select a model for this image operation.',
      );
      await expect(world.generate({ model: 'nobody' })).rejects.toMatchObject({
        response: { detail: 'Invalid model for image generation' },
      });

      expectNothingStarted(world);
    });

    it('reports that the registry was empty and a constant was used', async () => {
      const world = createWorld();
      world.isRegistryEmpty = true;

      await world.generate({ model: undefined });

      expect(modelsOf(world)).toEqual([RECRAFT]);
      expect(world.errors).toEqual([
        [
          'Image model resolved from constant fallback',
          expect.objectContaining({ model: RECRAFT }),
        ],
      ]);
    });

    it('stores why Auto chose the model, and nothing when the request named it', async () => {
      const world = createWorld();
      const autoModel = { prioritize: 'balanced', reasons: ['past_results'] };
      world.select = () => ({ autoModel, selectedModel: FAL_MODEL });

      await world.generate({ autoSelectModel: true, model: RECRAFT });
      await world.generate({ model: FAL_MODEL });

      expect(world.routed).toMatchObject([
        {
          category: ModelCategory.IMAGE,
          organizationId: ORG,
          prioritize: 'balanced',
        },
      ]);
      expect(modelsOf(world)).toEqual([FAL_MODEL, FAL_MODEL]);
      expect(
        world.images.map(
          ({ generationHarness }) => generationHarness.autoModel,
        ),
      ).toEqual([autoModel, undefined]);
    });

    it('lets Auto pick a model that takes the attached picture', async () => {
      const world = createWorld();
      const picture = testId('picture');
      world.own(picture);
      world.select = ({ hasImageInput }) => ({
        selectedModel: hasImageInput ? FAL_MODEL : RECRAFT,
      });

      await world.generate({ autoSelectModel: true, references: [picture] });
      await world.generate({ autoSelectModel: true });

      expect(modelsOf(world)).toEqual([FAL_MODEL, RECRAFT]);
    });
  });

  describe("an organization's trained model (#14049)", () => {
    const TRAINED_KEY = 'genfeedai/acme/flower-style';
    const TRAINED_VERSION = `genfeedai/flower-style:${'0f'.repeat(32)}`;
    const TRIGGER_WORD = 'FLWRSTYL';
    const trainedWorld = () => {
      const world = createWorld();
      world.registry.set(TRAINED_KEY, {
        category: ModelCategory.IMAGE,
        endpoint: TRAINED_VERSION,
        provider: ModelProvider.REPLICATE,
        triggerWord: TRIGGER_WORD,
      });
      world.privateModels.set(TRAINED_KEY, ORG);
      world.prices.set(TRAINED_KEY, {
        cost: 0,
        provider: ModelProvider.REPLICATE,
        providerCostUsd: TRAINED_MODEL_IMAGE_RATE.unitPriceUsd,
      });
      return world;
    };

    it.each([
      ['a vase on a table', `${TRIGGER_WORD} a vase on a table`],
      [
        `a vase of ${TRIGGER_WORD} flowers`,
        `a vase of ${TRIGGER_WORD} flowers`,
      ],
    ])('sends and saves %j as %j', async (text, prompt) => {
      const world = trainedWorld();

      await world.generate({ model: TRAINED_KEY, text });

      expect(world.jobs).toMatchObject([
        { input: { prompt }, model: TRAINED_VERSION, provider: 'replicate' },
      ]);
      expect(world.images).toMatchObject([
        {
          generationHarness: { enhancedPrompt: prompt },
          generationPrompt: prompt,
        },
      ]);
    });

    it('is refused to another organization before anything starts', async () => {
      const world = trainedWorld();
      world.brands.push({ id: BRAND, organizationId: FOREIGN_ORG });

      await expect(
        world.generate({ model: TRAINED_KEY }, { user: userOf(FOREIGN_ORG) }),
      ).rejects.toBeInstanceOf(ForbiddenException);

      expectNothingStarted(world);
    });

    it('charges a finished image and returns the hold of a refused one', async () => {
      const world = trainedWorld();
      const dto = { model: TRAINED_KEY, waitForCompletion: true };

      await world.generate(dto, { request: pricedRequest() });
      world.answers.push(new ReplicatePredictionFailedError('job', 'failed'));
      await expect(
        world.generate(dto, { request: pricedRequest() }),
      ).rejects.toBeInstanceOf(ReplicatePredictionFailedError);

      const { credits } = holdsOf(world)[0];
      expect(credits).toBeGreaterThan(0);
      expect(holdsOf(world)).toEqual([
        { credits, state: 'charged' },
        { credits, state: 'released' },
      ]);
    });

    it('keeps the hold when nobody knows whether the provider took the job', async () => {
      const world = trainedWorld();
      world.answers.push(new Error('connection lost'));

      await expect(
        world.generate(
          { model: TRAINED_KEY, waitForCompletion: true },
          { request: pricedRequest() },
        ),
      ).rejects.toThrow('connection lost');

      expect(holdsOf(world)).toMatchObject([{ state: 'held' }]);
      expect(statusesOf(world)).toEqual([IngredientStatus.PROCESSING]);
    });
  });

  describe('the price of several outputs', () => {
    it.each([
      ['one call per output on Fal', FAL_MODEL, 2, 20],
      ['one call per output on Replicate', RECRAFT, 3, 30],
      ['one call for the whole batch', BATCH_MODEL, 3, 30],
      ['a provider that only makes one', LEONARDO, 4, 10],
      ['FLUX Schnell', FLUX_SCHNELL, 2, 20],
      ['Imagen 4', IMAGEN, 2, 20],
    ])('counts what is made with %s', async (_, model, outputs, amount) => {
      const world = createWorld();
      const request = pricedRequest();

      await world.generate({ model, outputs }, { request });

      expect(request).toMatchObject({
        creditsConfig: { amount, deferred: false },
      });
      expect(world.balance).toBeGreaterThan(amount);
    });

    it('starts no job above the price the person accepted', async () => {
      const world = createWorld();

      await expect(
        world.generate(
          { maximumImageCredits: 19, outputs: 2 },
          { request: pricedRequest() },
        ),
      ).rejects.toThrow('The image price changed');

      expect(world.jobs).toEqual([]);
      expect(holdsOf(world)).toEqual([]);
    });

    it('starts no job that the balance does not cover', async () => {
      const world = createWorld();
      world.balance = 19;

      await expect(
        world.generate({ outputs: 2 }, { request: pricedRequest() }),
      ).rejects.toMatchObject({ status: 402 });

      expect(world.jobs).toEqual([]);
      expect(holdsOf(world)).toEqual([]);
      expect(statusesOf(world)).toEqual([IngredientStatus.FAILED]);
    });
  });

  describe('several outputs', () => {
    it('makes one call per output when the model takes no batch', async () => {
      const world = createWorld();

      await world.generate(
        { outputs: 3, waitForCompletion: true },
        { request: pricedRequest() },
      );

      expect(world.jobs).toHaveLength(3);
      expect(
        world.images.map(({ metadata, s3Key }) => [
          metadata.externalId,
          metadata.result,
          s3Key,
        ]),
      ).toEqual(
        [1, 2, 3].map((n) => [
          `job-${n}`,
          `https://replicate/job-${n}-0.png`,
          `images/image-${n}.png`,
        ]),
      );
      expect(holdsOf(world)).toEqual(
        Array(3).fill({ credits: 10, state: 'charged' }),
      );
    });

    it('asks a batch model once and gives every image its own picture', async () => {
      const world = createWorld();

      await world.generate({
        model: BATCH_MODEL,
        outputs: 3,
        waitForCompletion: true,
      });

      expect(world.jobs).toMatchObject([
        {
          input: { max_images: 3, sequential_image_generation: 'auto' },
          model: BATCH_MODEL,
          stored: [{ id: 'image-1' }, { id: 'image-2' }, { id: 'image-3' }],
        },
      ]);
      expect(world.builds).toEqual([]);
      expect(
        world.images.map(({ metadata }) => [
          metadata.externalId,
          metadata.result,
        ]),
      ).toEqual(
        [0, 1, 2].map((n) => [
          `job-1_${n}`,
          `https://replicate/job-1-${n}.png`,
        ]),
      );
    });

    it('fails and refunds only the picture a batch did not return', async () => {
      const world = createWorld();
      world.output = (_job, id) => [`https://replicate/${id}.png`];

      await world.generate(
        { model: BATCH_MODEL, outputs: 2, waitForCompletion: true },
        { request: pricedRequest() },
      );

      expect(statusesOf(world)).toEqual([
        IngredientStatus.GENERATED,
        IngredientStatus.FAILED,
      ]);
      expect(holdsOf(world)).toEqual([
        { credits: 10, state: 'charged' },
        { credits: 10, state: 'released' },
      ]);
    });

    it.each([
      ['Replicate', RECRAFT, true],
      ['Fal', FAL_MODEL, false],
    ])(
      'fails the output that broke on %s, not the first',
      async (_, model, isAwaited) => {
        const world = createWorld();
        world.answers.push('first', new Error('boom'));

        const run = world.generate({
          model,
          outputs: 2,
          waitForCompletion: isAwaited,
        });
        // Fal answers with the placeholder and finishes in the background.
        if (isAwaited) await expect(run).rejects.toThrow('boom');
        else await run;

        expect(statusesOf(world)).toEqual([
          IngredientStatus.GENERATED,
          IngredientStatus.FAILED,
        ]);
        expect(world.failures).toMatchObject([
          { id: 'image-2', message: 'boom', path: '/images/image-2' },
        ]);
      },
    );
  });

  describe('generation briefs', () => {
    it.each([
      [
        FLUX_SCHNELL,
        'flux-schnell-capability',
        'flux-schnell-image-compiler',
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
      ],
      [
        IMAGEN,
        'imagen-4-capability',
        'imagen-image-compiler',
        {
          aspect_ratio: '16:9',
          output_format: 'jpg',
          prompt: 'a sunset over the ocean',
          safety_filter_level: 'block_only_high',
        },
      ],
    ])(
      'compiles %s and stores evidence without the prompt',
      async (model, profileId, compilerId, input) => {
        const world = createWorld();

        await world.generate({ brandingMode: 'brand', model });

        // Tone, audience and values are for copy (#11030): nothing is added.
        expect(world.jobs).toMatchObject([{ model }]);
        expect(world.jobs[0].input).toEqual(input);
        expect(world.builds).toEqual([]);
        expect(world.images).toMatchObject([
          {
            generationSource: `generation-brief:v1:${profileId}@1:${compilerId}@1`,
            providerData: {
              compilerId,
              modelKey: model,
              profileId,
              status: 'compiled',
              surface: 'studio',
            },
          },
        ]);
        expect(JSON.stringify(world.images[0].providerData)).not.toContain(
          'sunset',
        );
      },
    );

    it('compiles the remaining model families too', async () => {
      const world = createWorld();

      await world.generate();

      expect(world.builds).toEqual([]);
      expect(world.images).toMatchObject([
        {
          generationSource: expect.stringMatching(/^generation-brief:/),
          providerData: { modelKey: RECRAFT, status: 'compiled' },
        },
      ]);
    });

    it('builds the prompt of a transform without a brief', async () => {
      const world = createWorld();

      await world.generate({
        action: 'walking',
        model: UPSCALE,
        subject: 'a courier',
      });

      expect(world.builds).toMatchObject([
        { action: 'walking', subject: 'a courier' },
      ]);
      expect(world.images).toMatchObject([
        {
          generationSource:
            'generation-brief-exemption:non_generative_transform',
          providerData: {
            compilerId: null,
            modelKey: UPSCALE,
            reason: 'non_generative_transform',
            status: 'exempted',
          },
        },
      ]);
    });
  });

  describe("the brand's own pictures (#11031)", () => {
    const style = testId('reference', 11);
    const product = testId('reference', 12);
    const face = testId('reference', 13);
    const logo = testId('reference', 14);
    const own = testId('reference', 15);
    const kit = (
      [
        [face, 'FACE'],
        [product, 'PRODUCT'],
        [logo, 'LOGO'],
        [style, 'STYLE'],
      ] as const
    ).map(([id, referenceCategory]) => ({
      id,
      referenceCategory,
      role: 'reference',
      url: 'u',
    }));
    const generateWith = async (
      dto: Partial<CreateImageDto> = {},
      ids: readonly string[] = [face, product, logo, style],
    ) => {
      const world = createWorld();
      for (const id of [style, product, face, logo, own]) world.own(id);
      world.brandKit.references = kit.filter(({ id }) => ids.includes(id));
      await world.generate({ model: FAL_MODEL, ...dto });
      return world;
    };

    it.each([
      ['the style first', [face, product, logo, style], style],
      ['the product without a style', [face, product], product],
      ['no face and no logo', [face, logo], undefined],
      ['nothing from an empty kit', [], undefined],
    ])('attaches %s', async (_, ids, attached) => {
      const world = await generateWith({}, ids);

      expect(world.jobs[0].input.image_url).toBe(
        attached && imageUrl(attached),
      );
    });

    it.each([
      ['the caller attached a picture', { references: [own] }, own],
      ['branding is off', { brandingMode: 'off' as const }, undefined],
      ['the caller removed them', { skipBrandReferences: true }, undefined],
    ])('attaches none when %s', async (_, dto, attached) => {
      const world = await generateWith(dto);

      expect(world.jobs[0].input.image_url).toBe(
        attached && imageUrl(attached),
      );
      expect(world.images[0].generationHarness).not.toHaveProperty(
        'brandReferences',
      );
    });

    it.each([
      [FAL_MODEL, { attachedAssetIds: [style, product] }],
      [
        MODEL_KEYS.FAL_SEEDREAM_5_5,
        {
          attachedAssetIds: [],
          skippedReason: 'model_accepts_no_references',
        },
      ],
    ])('records what %s got', async (model, brandReferences) => {
      const world = await generateWith({ model });

      expect(world.images[0].generationHarness).toMatchObject({
        brandReferences,
      });
    });
  });

  describe('reference pictures stay in their organization (#3501)', () => {
    const own = testId('reference', 1);
    const foreign = testId('reference', 2);
    const deleted = testId('reference', 3);
    const withPictures = (quotes?: ModelCreditQuoteService) => {
      const world = createWorld(quotes);
      world.own(own);
      world.own(foreign, { organizationId: FOREIGN_ORG });
      world.own(deleted, { isDeleted: true });
      return world;
    };
    const buildKlein = ({ references }: Record<string, unknown>) =>
      buildFlux2KleinInput('portrait', references as string[] | undefined);
    /** Prices Klein from the stored picture size while the grant is live. */
    const kleinQuotes = async (
      grant: { revokedAt: Date | null } = { revokedAt: null },
    ) => {
      const { pricingProfile } = await new ModelCreditQuoteService({
        prisma: createApprovedRates(),
      } as never).quoteDispatchedModel('replicate', KLEIN, {
        providerInput: buildFlux2KleinInput('portrait'),
      });
      return new ModelCreditQuoteService(
        {
          findBillablePricingProfile: async () => pricingProfile,
          prisma: {
            asset: { findFirst: async () => null },
            ingredient: { findFirst: async () => null },
            personaGrant: {
              findFirst: async ({
                select,
                where,
              }: {
                select: {
                  ownerOrganization: {
                    select: { ingredients: { where: Record<string, unknown> } };
                  };
                };
                where: Record<string, unknown>;
              }) => {
                const picture =
                  select.ownerOrganization.select.ingredients.where;
                return where.recipientOrganizationId === ORG &&
                  where.ownerOrganizationId === FOREIGN_ORG &&
                  where.revokedAt === grant.revokedAt &&
                  picture.id === foreign &&
                  picture.organizationId === FOREIGN_ORG &&
                  picture.isDeleted === false
                  ? {
                      ownerOrganization: {
                        ingredients: [
                          {
                            mediaProbe: {
                              height: 4000,
                              kind: 'image',
                              width: 6000,
                            },
                          },
                        ],
                      },
                    }
                  : null;
              },
            },
          },
        } as never,
        {} as never,
        { cdnUrl: CDN } as never,
      );
    };
    const share = (world: World) =>
      world.characters.push({
        brandId: BRAND,
        id: foreign,
        owner: FOREIGN_ORG,
        personaId: 'shared',
      });

    it('sends the URL of an own picture and nothing of the others', async () => {
      const world = withPictures();

      await world.generate({
        model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
        references: [own, foreign, deleted],
      });

      const { input } = world.jobs[0];
      expect(input.image_input).toEqual([imageUrl(own)]);
      expect(JSON.stringify(input)).not.toContain(foreign);
      expect(JSON.stringify(input)).not.toContain(deleted);
    });

    it.each([
      ['own', own, imageUrl(own)],
      ['foreign', foreign, undefined],
      ['deleted', deleted, undefined],
    ])('gives Fal the right URL for an %s picture', async (_, id, url) => {
      const world = withPictures();

      await world.generate({ model: FAL_MODEL, references: [id] });

      expect(world.jobs).toHaveLength(1);
      expect(world.jobs[0].input.image_url).toBe(url);
    });

    it('links the image only to library pictures, not to brand files', async () => {
      const world = withPictures();
      const brandFile = testId('reference', 9);
      world.assets.push({
        category: AssetCategory.REFERENCE,
        id: brandFile,
        parentOrgId: ORG,
      });

      await world.generate({
        model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_2,
        references: [own, brandFile, foreign],
      });

      expect(world.jobs[0].input.image_input).toEqual([
        imageUrl(own),
        `${CDN}/references/${brandFile}`,
      ]);
      expect(world.images).toMatchObject([{ sourceIds: [own] }]);
    });

    it('names the missing Klein picture by its position', async () => {
      const world = withPictures();

      await expect(
        world.generate({ model: KLEIN, references: [own, deleted] }),
      ).rejects.toThrow(/picture 2.*upload it again or remove it/i);

      expect(world.jobs).toEqual([]);
      expect(world.images).toEqual([]);
    });

    it('prices and sends a shared Klein character while it is shared', async () => {
      const world = withPictures(await kleinQuotes());
      world.buildInput = buildKlein;
      const dto = {
        maximumImageCredits: 4,
        model: KLEIN,
        references: [foreign],
      };
      const request = pricedRequest();

      await expect(world.generate(dto, { request })).rejects.toThrow(
        /picture 1/i,
      );
      expect(request).toMatchObject({ creditsConfig: { deferred: true } });
      expect(world.jobs).toEqual([]);

      share(world);
      await world.generate(dto, { request });
      expect(request).toMatchObject({
        creditsConfig: { amount: 4, deferred: false },
      });
      expect(world.jobs).toMatchObject([
        { input: { images: [imageUrl(foreign)], output_megapixels: '1' } },
      ]);
    });

    it('previews the shared Klein price for that brand and picture only', async () => {
      const grant: { revokedAt: Date | null } = { revokedAt: null };
      const world = withPictures(await kleinQuotes(grant));
      world.buildInput = buildKlein;
      world.registry.set(KLEIN, {
        category: ModelCategory.IMAGE,
        endpoint: KLEIN,
        isActive: true,
        isDeleted: false,
        key: KLEIN,
        provider: ModelProvider.REPLICATE,
      });
      share(world);
      const preview = (brandId: string, referenceUrls = [imageUrl(foreign)]) =>
        world.estimate({
          brandId,
          category: ModelCategory.IMAGE,
          grantedAvatarOwners: { [foreign]: FOREIGN_ORG },
          modelKey: KLEIN,
          referenceUrls,
        });
      const unavailable = { credits: null, isAvailable: false };

      await expect(preview(BRAND)).resolves.toEqual({
        credits: 4,
        isAvailable: true,
        modelKey: KLEIN,
      });
      await expect(preview('other-brand')).resolves.toMatchObject(unavailable);
      await expect(
        preview(BRAND, [`https://outside.example/images/${foreign}`]),
      ).resolves.toMatchObject(unavailable);
      await expect(
        preview(BRAND, [imageUrl(foreign), imageUrl(deleted)]),
      ).resolves.toMatchObject(unavailable);

      // The character is still listed, but its grant ended before the reading.
      grant.revokedAt = new Date();
      await expect(preview(BRAND)).resolves.toMatchObject(unavailable);

      world.lockedBrands.add(BRAND);
      await expect(preview(BRAND)).rejects.toThrow(ForbiddenException);
    });

    it('refuses a character the brand can no longer use (#6009)', async () => {
      const world = withPictures();
      world.lostCharacters.add(own);

      await expect(
        world.generate({ model: FAL_MODEL, references: [own] }),
      ).rejects.toBeInstanceOf(NotFoundException);

      expectNothingStarted(world);
    });

    it('links every output to the character it shows (#6009)', async () => {
      const world = withPictures();
      world.characters.push({
        brandId: BRAND,
        id: own,
        personaId: 'persona-1',
      });

      await world.generate({
        model: FAL_MODEL,
        outputs: 2,
        references: [own],
      });

      expect(world.images).toMatchObject([
        { personaId: 'persona-1' },
        { personaId: 'persona-1' },
      ]);
    });
  });

  describe('Crun', () => {
    const crun = { model: 'crun/google/nano-banana-pro' };

    it.each([
      ['a linked run', { onLinked: async () => undefined }],
      ['a placeholder group', { scope: {} as GenerationPlaceholderScope }],
      ['a price callback', { onPriced: async () => undefined }],
      ['run references', { runReferences: [] as [] }],
    ])('refuses %s before anything starts', async (_, context) => {
      const world = createWorld();
      const request = pricedRequest();

      await expect(
        world.generate(crun, { request, ...context }),
      ).rejects.toMatchObject({ response: { code: 'CRUN_INVALID_INPUT' } });

      expectNothingStarted(world);
      expect(request).toMatchObject({ creditsConfig: { deferred: true } });
    });

    it('is never sent to another provider when it is not connected', async () => {
      const world = createWorld();

      await expect(world.generate(crun)).rejects.toMatchObject({
        response: { code: 'CRUN_MODEL_UNAVAILABLE' },
      });

      expectNothingStarted(world);
    });
  });

  describe('editing a picture', () => {
    const source = testId('editsource');
    const extra = testId('editextra');
    const withSource = () => {
      const world = createWorld();
      world.own(source);
      return world;
    };

    it('lets Auto rank only the editors that fit the request', async () => {
      const world = withSource();
      world.select = ({ eligibleModelKeys }) => ({
        selectedModel: eligibleModelKeys?.[0],
      });

      await world.edit(
        source,
        {
          autoSelectModel: true,
          outputs: 2,
          prioritize: RouterPriority.COST,
          seed: 0,
        },
        pricedRequest(),
      );

      expect(world.routed).toEqual([
        {
          category: ModelCategory.IMAGE_EDIT,
          eligibleModelKeys: [IDEOGRAM_EDIT],
          organizationId: ORG,
          outputs: 2,
          prioritize: RouterPriority.COST,
          prompt: 'Change only the sign to OPEN',
        },
      ]);
      expect(world.jobs).toHaveLength(1);
      expect(world.images[0].providerData).toMatchObject({
        imageEdit: { model: IDEOGRAM_EDIT, outputs: 2, seed: 0 },
      });
    });

    it('sends the instruction as typed and holds every output before one job', async () => {
      const world = withSource();
      const request = pricedRequest();

      const response = await world.edit(
        source,
        { outputs: 3, seed: 0 },
        request,
      );

      expect(response.data?.attributes).toMatchObject({
        pendingIngredientIds: ['image-1', 'image-2', 'image-3'],
      });
      expect(world.enhancements).toEqual([]);
      expect(world.builds).toEqual([]);
      expect(world.jobs).toMatchObject([
        {
          input: {
            num_images: 3,
            prompt: 'Change only the sign to OPEN',
            quality: 'medium',
            seed: 0,
            size: 'source',
          },
          stored: [{ id: 'image-1' }, { id: 'image-2' }, { id: 'image-3' }],
        },
      ]);
      expect(world.images).toMatchObject(
        Array(3).fill({
          category: IngredientCategory.IMAGE,
          parentId: source,
          providerData: {
            imageEdit: {
              model: IDEOGRAM_EDIT,
              operation: 'image-edit',
              outputs: 3,
              seed: 0,
            },
          },
          sourceIds: [source],
        }),
      );
      const { credits } = holdsOf(world)[0];
      expect(request).toMatchObject({ creditsConfig: { amount: credits * 3 } });
      expect(holdsOf(world)).toEqual(
        Array(3).fill({ credits, state: 'charged' }),
      );
    });

    it.each([
      ['another organization', { organizationId: FOREIGN_ORG }],
      ['another brand', { brandId: 'brand-2' }],
      ['nobody, after deletion', { isDeleted: true }],
    ])('refuses a picture of %s', async (_, row) => {
      const world = createWorld();
      world.own(source, row);

      for (const dto of [{}, { autoSelectModel: true }])
        await expect(
          world.edit(source, dto, pricedRequest()),
        ).rejects.toBeInstanceOf(NotFoundException);

      expect(world.routed).toEqual([]);
      expectNothingStarted(world);
    });

    it.each([
      ['no instruction', { prompt: ' ' }],
      ['the same picture twice', { references: [source] }],
      ['a picture id that cannot exist', { references: ['nope'] }],
      ['nine outputs', { outputs: 9 }],
      ['a negative seed', { seed: -1 }],
    ])('refuses %s', async (_, dto) => {
      const world = withSource();

      await expect(world.edit(source, dto)).rejects.toMatchObject({
        status: 400,
      });

      expectNothingStarted(world);
    });

    it('refuses a model that only generates, named or saved', async () => {
      const world = withSource();

      await expect(world.edit(source, { model: RECRAFT })).rejects.toThrow(
        'does not support',
      );
      world.defaultFor = () => RECRAFT;
      await expect(world.edit(source, {})).rejects.toMatchObject({
        status: 400,
      });

      expectNothingStarted(world);
    });

    describe('a repeated edit', () => {
      const dto = { outputs: 2, sourceActionId: 'edit-1' };
      const editRequest = () =>
        pricedRequest({ body: { sourceActionId: 'edit-1' } });

      it('returns every output of the first one without a new job', async () => {
        const world = withSource();
        await world.edit(source, dto, editRequest());
        const request = editRequest();

        const response = await world.edit(source, dto, request);

        expect(response.data?.attributes).toMatchObject({
          pendingIngredientIds: ['image-1', 'image-2'],
        });
        expect(request).toMatchObject({ creditsConfig: { deferred: false } });
        expect(world.images).toHaveLength(2);
        expect(world.jobs).toHaveLength(1);
      });

      it.each([
        ['another instruction', { prompt: 'Remove the sign' }],
        ['another number of outputs', { outputs: 3 }],
        ['another seed', { seed: 7 }],
      ])('is refused with %s', async (_, change) => {
        const world = withSource();
        await world.edit(source, dto, editRequest());

        await expect(
          world.edit(source, { ...dto, ...change }, editRequest()),
        ).rejects.toThrow('already belongs to a different image request');

        expect(world.jobs).toHaveLength(1);
      });

      it('is refused while an output is missing', async () => {
        const world = withSource();
        await world.edit(source, dto, editRequest());
        world.images[1].isDeleted = true;

        await expect(world.edit(source, dto, editRequest())).rejects.toThrow(
          'still being admitted',
        );

        expect(world.jobs).toHaveLength(1);
      });
    });

    it('moves a seeded edit of several outputs off a default that cannot do it', async () => {
      const world = withSource();
      world.defaultFor = () => FLUX_3_EDIT;

      await world.edit(source, { outputs: 2, seed: 0 }, pricedRequest());

      expect(modelsOf(world)).toEqual([IDEOGRAM_EDIT, IDEOGRAM_EDIT]);
      expect(world.images[0].providerData).toMatchObject({
        imageEdit: { outputs: 2, seed: 0 },
      });
      expect(world.jobs).toHaveLength(1);
    });

    it('edits with FLUX.3 by default through its real endpoint', async () => {
      const world = withSource();
      world.defaultFor = () => FLUX_3_EDIT;
      world.registry.set(FLUX_3_EDIT, {
        category: ModelCategory.IMAGE_EDIT,
        endpoint: FLUX_3,
        provider: ModelProvider.REPLICATE,
      });
      world.output = () => 'https://replicate/flux-output.jpg';

      await world.edit(source, { aspectRatio: 'auto', resolution: '1.5k' });

      expect(world.jobs).toHaveLength(1);
      expect(world.jobs[0]).toMatchObject({ model: FLUX_3 });
      expect(world.jobs[0].input).toEqual({
        aspect_ratio: 'auto',
        grounding: false,
        images: [imageUrl(source)],
        output_format: 'jpg',
        output_quality: 80,
        prompt: 'Change only the sign to OPEN',
        resolution: '1.5k',
      });
      expect(world.images).toMatchObject([
        {
          metadata: { result: 'https://replicate/flux-output.jpg' },
          model: FLUX_3_EDIT,
          parentId: source,
          providerData: {
            imageEdit: {
              aspectRatio: 'auto',
              grounding: false,
              model: FLUX_3_EDIT,
              outputs: 1,
              resolution: '1.5k',
              sourceIds: [source],
            },
          },
          sourceIds: [source],
          status: IngredientStatus.GENERATED,
        },
      ]);
      expect(world.enhancements).toEqual([]);
      expect(world.builds).toEqual([]);
    });

    it('edits with a picked MAI-Image at a size it accepts', async () => {
      const world = createWorld();
      const metadata = { extension: 'png', height: 1024, width: 576 };
      world.own(source, { metadata });
      world.own(extra, { metadata });
      world.registry.set(MAI_EDIT, {
        category: ModelCategory.IMAGE_EDIT,
        endpoint: 'microsoft/mai-image-2.7/edit',
        provider: ModelProvider.FAL,
      });

      await world.edit(source, { model: MAI_EDIT, references: [extra] });

      expect(world.jobs).toHaveLength(1);
      expect(world.jobs[0]).toMatchObject({
        model: 'microsoft/mai-image-2.7/edit',
        provider: 'fal',
      });
      expect(world.jobs[0].input).toEqual({
        image_size: { height: 1360, width: 768 },
        image_urls: [imageUrl(source), imageUrl(extra)],
        prompt: 'Change only the sign to OPEN',
      });
      expect(world.images).toMatchObject([
        {
          model: MAI_EDIT,
          parentId: source,
          providerData: {
            imageEdit: {
              contractVersion: 'mai-image-edit-2026-11-24',
              model: MAI_EDIT,
              outputs: 1,
              sourceIds: [source, extra],
            },
          },
        },
      ]);
    });
  });

  it('refuses several FLUX.3 outputs before anything starts', async () => {
    const world = createWorld();

    await expect(world.generate({ model: FLUX_3, outputs: 2 })).rejects.toThrow(
      'FLUX.3',
    );

    expectNothingStarted(world);
  });

  describe('Studio picks', () => {
    const picks = {
      camera: 'close-up',
      lighting: 'golden-hour',
      model: FLUX_2_PRO,
      text: 'founder drinking espresso',
    };

    it('bind the enhancement and are saved with its slots', async () => {
      const world = createWorld();
      const structuredPrompt = {
        assetType: 'image',
        camera: 'close up',
        intent: 'Candid founder hero',
        lighting: 'golden hour',
        subject: 'startup founder holding an espresso cup',
      };
      world.enhance = () => ({
        brandMode: 'approved_brand',
        enhancedPrompt:
          'Startup founder holding an espresso cup. Close up. Golden hour.',
        slotProvenance: {
          camera: 'user',
          lighting: 'user',
          subject: 'enhanced',
        },
        structuredPrompt,
      });

      await world.generate(picks);

      const prompt =
        'Startup founder holding an espresso cup. Close up. Golden hour';
      expect(world.enhancements).toMatchObject([
        {
          creativeDirection: {
            lines: ['Camera: close up', 'Lighting: golden hour'],
          },
          lockedSlots: { camera: 'close up', lighting: 'golden hour' },
        },
      ]);
      expect(world.prompts).toMatchObject([
        { ...structuredPrompt, renderedPrompt: prompt },
      ]);
      expect(world.jobs).toMatchObject([{ input: { prompt } }]);
    });

    it('still reach the model when enhancement is off', async () => {
      const world = createWorld();
      world.enhance = () => ({
        slotProvenance: { camera: 'user', lighting: 'user' },
        structuredPrompt: {
          assetType: 'image',
          camera: 'close up',
          lighting: 'golden hour',
        },
      });

      await world.generate({ ...picks, harness: false });

      expect(world.jobs).toMatchObject([
        {
          input: {
            prompt: 'founder drinking espresso. Close up. Golden hour.',
          },
        },
      ]);
    });
  });
});
