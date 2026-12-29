import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { AssetsService } from '@api/collections/assets/services/assets.service';
import { ACCOUNT } from '@api/collections/credits/services/credits.world.testing';
import { createGenerationBillingWorld } from '@api/collections/credits/services/generation-billing.world.testing';
import { CrunImageInputService } from '@api/collections/images/services/crun-image-input.service';
import { ImagesService } from '@api/collections/images/services/images.service';
import { CrunImageGenerationProviderAdapter } from '@api/collections/images/services/providers/crun-image-generation-provider.adapter';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import type { PersonasService } from '@api/collections/personas/services/personas.service';
import { noCharacterAdmission } from '@api/collections/personas/utils/character-admission.util';
import { PromptsService } from '@api/collections/prompts/services/prompts.service';
import { CrunVideoGenerationService } from '@api/collections/videos/services/crun-video-generation.service';
import { CrunVideoInputService } from '@api/collections/videos/services/crun-video-input.service';
import { CrunVideoPreviewQuoteService } from '@api/collections/videos/services/crun-video-preview-quote.service';
import { VideosService } from '@api/collections/videos/services/videos.service';
import type { WebhooksService } from '@api/endpoints/webhooks/webhooks.service';
import type { ByokService } from '@api/services/byok/byok.service';
import { CacheService } from '@api/services/cache/cache.service';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import type { CacheTagsService } from '@api/services/cache/cache-tags.service';
import { buildCrunContract } from '@api/services/integrations/crun/contracts/crun-contract-import.service';
import {
  CRUN_IMAGE_MANIFEST,
  CRUN_PRICING_SNAPSHOT,
  CRUN_VIDEO_MANIFEST,
  CRUN_VIDEO_PRICING_SNAPSHOT,
} from '@api/services/integrations/crun/contracts/crun-manifest';
import { CrunClient } from '@api/services/integrations/crun/crun-client.service';
import type {
  CrunBillingRequest,
  CrunGenerationDeps,
} from '@api/services/integrations/crun/crun-generation-lifecycle';
import { CrunPreviewQuoteService } from '@api/services/integrations/crun/crun-preview-quote.service';
import { CrunQuoteService } from '@api/services/integrations/crun/crun-quote.service';
import { CrunTaskService } from '@api/services/integrations/crun/crun-task.service';
import { CrunTaskFinalizationService } from '@api/services/integrations/crun/crun-task-finalization.service';
import type { MediaGenerationReceiptsService } from '@api/services/media-generation-receipts/media-generation-receipts.service';
import { MediaVendorCostLedgerService } from '@api/services/media-vendor-cost/media-vendor-cost-ledger.service';
import { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { SharedService } from '@api/shared/services/shared/shared.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  BillingAccountOrganizationStatus,
  ModelCategory,
} from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import type { ModuleRef } from '@nestjs/core';
import { vi } from 'vitest';

/** Dispatch takes only real entity ids, so this world has its own tenant. */
export const ORG_ID = '33333333-3333-4333-8333-333333333333';
export const USER_ID = '44444444-4444-4444-8444-444444444444';
export const BRAND_ID = '11111111-1111-4111-8111-111111111111';
export const FOLDER_ID = '22222222-2222-4222-8222-222222222222';
export const IMAGE_MODEL = 'crun/google/nano-banana-pro';
export const KLING = 'crun/kling/v2-5-turbo-pro';
export const VEO = 'crun/google/veo3-1-fast-t2v';
const HOSTED_KEY = 'hosted-key';
const BYOK_KEY = 'customer-key';

/** What the database fills in for a new task row. */
const TASK_DEFAULTS = {
  billingRecordedAt: null,
  copyAttemptCount: 0,
  deadlineAt: null,
  failureCode: null,
  leaseUntil: null,
  pollCount: 0,
  providerTaskId: null,
  recoveryCode: null,
  state: 'prepared',
  terminalReceipt: null,
  version: 0,
};

/** How the provider answers the next creations, one each. */
type Outcome = 'success' | 'refused' | 'ambiguous';

const contracts = [...CRUN_IMAGE_MANIFEST, ...CRUN_VIDEO_MANIFEST].map(
  (entry) => ({
    contract: buildCrunContract(entry),
    key: entry.key,
  }),
);

/** The provider's price of one task in its own credits. */
function providerCredits(request: { model: string; input: Row }): number {
  if (request.model === 'kling/v2-5-turbo-pro')
    return request.input.duration === 10 ? 84 : 42;
  if (request.model === 'google/veo3-1-fast-t2v') return 30;
  if (request.model === 'bytedance/seedream-4-5') return 6;
  return request.input.resolution === '4K' ? 10 : 8;
}

/**
 * The billing world with the whole Crun path on it: quote, admission, outputs,
 * task rows and dispatch are the real services. Crun's HTTP side, Redis,
 * receipts, BYOK key storage and character admission are fakes. The spec that
 * uses it turns metered credits on and unmocks Prisma.
 */
export function createCrunWorld() {
  const billingWorld = createGenerationBillingWorld();
  const { billing, logger, prisma, seed, service: credits } = billingWorld;
  /** Every request that reached Crun, oldest first. */
  const calls: {
    apiKey: string;
    input: Row;
    route: string;
    /** The task rows stored when the call was made. */
    storedTasks: number;
  }[] = [];
  const outcomes: Outcome[] = [];
  /** What the database refuses to do, by statement; each entry fails once. */
  const failures: {
    error: string;
    statement: string;
    skip: number;
    matches?: (args: Row) => boolean;
  }[] = [];
  /** Cache tags that were invalidated, with the provider calls made by then. */
  const invalidations: { afterCalls: number; tags: string[] }[] = [];
  /** The receipt writes asked for, oldest first. */
  const receiptWrites: { kind: string; input: unknown }[] = [];
  const settings = {
    /** A receipt store that never answers. */
    isReceiptStoreStalled: false,
    /** The organization brought its own Crun key. */
    isByok: false,
    /** The character the request's frames belong to. */
    personaId: null as string | null,
    /** Crun charges nothing for the next estimate. */
    isFree: false,
    /** The workspace can no longer use that character. */
  };

  billingWorld.world.onQuery = (statement, args) => {
    const failure = failures.find(
      (entry) =>
        entry.statement === statement && (entry.matches?.(args) ?? true),
    );
    if (failure) {
      if (failure.skip > 0) failure.skip -= 1;
      else {
        failures.splice(failures.indexOf(failure), 1);
        throw new Error(failure.error);
      }
    }
    if (statement.endsWith('.create'))
      args.data = {
        ...(statement === 'crunGenerationTask.create' ? TASK_DEFAULTS : {}),
        id: randomUUID(),
        ...(args.data as Row),
      };
  };

  let taskCount = 0;
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const route = new URL(url).pathname.split('/').at(-1) ?? '';
    const input = JSON.parse(String(init.body ?? 'null'));
    const apiKey = new Headers(init.headers).get('X-API-KEY') ?? '';
    calls.push({
      apiKey,
      input,
      route,
      storedTasks: billingWorld.rows('crunGenerationTask').length,
    });
    const reply = (status: number, data?: unknown) =>
      new Response(JSON.stringify({ code: status, data, message: 'fixture' }), {
        status,
      });
    if (route === 'estimate-credits')
      return reply(200, {
        credits: settings.isFree ? 0 : providerCredits(input),
        estimated: false,
      });
    const outcome = outcomes.shift() ?? 'success';
    if (outcome === 'refused') return reply(422);
    if (outcome === 'ambiguous') return reply(503);
    taskCount += 1;
    return reply(200, { task_id: `provider-task-${taskCount}` });
  });

  const cached = new Map<string, string>();
  const cache = new CacheService(
    {
      instance: {
        eval: async () => [1, 0],
        get: async (key: string) => cached.get(key) ?? null,
        getdel: async (key: string) => {
          const value = cached.get(key) ?? null;
          cached.delete(key);
          return value;
        },
        setex: async (key: string, _ttl: number, value: string) => {
          cached.set(key, value);
        },
      },
      isReady: true,
    } as unknown as CacheClientService,
    {
      invalidateByTags: async (tags: string[]) => {
        invalidations.push({
          afterCalls: calls.filter((call) => call.route === 'CreateTask')
            .length,
          tags,
        });
        return tags.length;
      },
      setTags: async () => undefined,
    } as unknown as CacheTagsService,
    logger,
  );

  const config = {
    cdnUrl: 'https://cdn.test',
    get: (name: string) => (name === 'CRUN_API_KEY' ? HOSTED_KEY : undefined),
    ingredientsEndpoint: 'https://media.test',
    isAuthorizedMediaDeliveryEnabled: false,
  } as unknown as ConfigService;
  const byokKey = async () =>
    settings.isByok ? { apiKey: BYOK_KEY } : undefined;
  const byok = {
    lookupApiKey: byokKey,
    lookupRetainedCrunApiKey: byokKey,
  } as unknown as ByokService;
  const personas = {
    resolveCharacterReferences: async () => {
      return { ...noCharacterAdmission(), personaId: settings.personaId };
    },
  } as unknown as PersonasService;
  const write = (kind: string) => (input: unknown) => {
    receiptWrites.push({ input, kind });
    return settings.isReceiptStoreStalled
      ? new Promise<void>(() => undefined)
      : Promise.resolve();
  };
  const receipts = {
    open: write('open'),
    recordAccepted: write('accepted'),
    syncTerminal: (
      organizationId: string,
      ingredientId: string,
      signal: string,
    ) => write('terminal')({ ingredientId, organizationId, signal }),
  } as unknown as MediaGenerationReceiptsService;

  const moduleRef = {
    get: (token: unknown) => {
      if (token === IngredientsService) return ingredients;
      if (token === MetadataService) return metadata;
      return {};
    },
  } as unknown as ModuleRef;
  const ingredients = new IngredientsService(prisma, logger, moduleRef);
  const metadata = new MetadataService(prisma, logger);
  const shared = new SharedService(moduleRef);
  const prompts = new PromptsService(prisma, logger);
  const models = new ModelsService(prisma, logger);
  const promptBuilder = new CrunPromptBuilder();
  const builder = {
    buildPrompt: async (
      model: string,
      params: Parameters<CrunPromptBuilder['buildPrompt']>[1],
    ) => ({
      input: promptBuilder.buildPrompt(model, params, params.prompt),
    }),
  } as unknown as PromptBuilderService;
  const assets = {
    findOne: async () => null,
  } as unknown as AssetsService;

  const tasks = new CrunTaskService(
    prisma,
    byok,
    config,
    new CrunClient(cache),
  );
  const quotes = new CrunQuoteService(new CrunClient(cache));
  const imageInput = new CrunImageInputService(
    prisma,
    models,
    ingredients,
    assets,
    builder,
    tasks,
    config,
    personas,
  );
  const imagePreview = new CrunPreviewQuoteService(
    imageInput,
    quotes,
    cache,
    tasks,
    models,
    prisma,
    config,
    personas,
  );
  const images = new CrunImageGenerationProviderAdapter(
    imagePreview,
    imageInput,
    tasks,
    billing,
    credits,
    shared,
    prompts,
    new ImagesService(prisma, logger, moduleRef),
    prisma,
    receipts,
  );
  const videoInput = new CrunVideoInputService(
    prisma,
    models,
    ingredients,
    assets,
    builder,
    tasks,
    config,
    personas,
  );
  const videoPreview = new CrunVideoPreviewQuoteService(
    videoInput,
    quotes,
    cache,
    tasks,
    models,
    prisma,
    config,
    personas,
  );
  const videos = new CrunVideoGenerationService(
    videoPreview,
    videoInput,
    tasks,
    billing,
    credits,
    shared,
    prompts,
    new VideosService(prisma, logger, moduleRef),
    prisma,
    cache,
    receipts,
  );

  // Only failed tasks are finalized here, so no media is ever copied.
  const finalizer = new CrunTaskFinalizationService(
    prisma,
    {} as unknown as WebhooksService,
    billing,
    new MediaVendorCostLedgerService(prisma, logger),
    logger,
  );

  seed('organization', { billingAccountId: ACCOUNT, id: ORG_ID });
  seed('billingAccountOrganization', {
    billingAccountId: ACCOUNT,
    organizationId: ORG_ID,
    status: BillingAccountOrganizationStatus.LINKED,
  });
  seed('organizationSetting', {
    hasEverHadCredits: false,
    id: `settings-${ORG_ID}`,
    organizationId: ORG_ID,
  });
  seed('brand', {
    id: BRAND_ID,
    label: 'Fixture brand',
    organizationId: ORG_ID,
  });
  seed('folder', {
    brandId: BRAND_ID,
    id: FOLDER_ID,
    organizationId: ORG_ID,
  });
  // Enough for any quote here.
  billingWorld.wallet.balance = 1000;
  const verifiedAt = new Date().toISOString();
  for (const { contract, key } of contracts) {
    const model = seed('model', {
      category:
        contract.mediaKind === 'video'
          ? ModelCategory.VIDEO
          : ModelCategory.IMAGE,
      cost: 3,
      endpoint: contract.endpoint,
      id: randomUUID(),
      isActive: true,
      isFree: false,
      key,
      label: key,
      organizationId: null,
      pendingProviderContractVersion: null,
      provider: 'crun',
      providerInputSchema: contract,
      reviewedProviderContractVersion: contract.version,
    });
    seed('modelProviderContract', {
      endpoint: contract.endpoint,
      inputSchema: {},
      mappingStatus: 'supported',
      modelId: model.id,
      openapi: {},
      outputSchema: {},
      pricing: {
        ...(contract.mediaKind === 'video'
          ? CRUN_VIDEO_PRICING_SNAPSHOT
          : CRUN_PRICING_SNAPSHOT),
        verifiedAt,
      },
      provider: 'crun',
      reviewStatus: 'approved',
      version: contract.version,
    });
  }

  const version = (key: string) =>
    contracts.find((entry) => entry.key === key)?.contract.version ?? '';
  const user = {
    brandId: BRAND_ID,
    id: USER_ID,
    organizationId: ORG_ID,
    userId: USER_ID,
  } as unknown as AuthenticatedUser;
  const deps: CrunGenerationDeps = {
    billing,
    credits,
    prisma,
    prompts,
    receipts,
    shared,
    tasks,
  };

  /** What the request middleware hands a generation route. */
  const request = (extra: Row = {}) =>
    ({
      creditsConfig: { amount: 0, deferred: true },
      originalUrl: '/videos',
      user,
      ...extra,
    }) as unknown as CrunBillingRequest;
  const videoIntent = (extra: Row = {}) => ({
    brandId: BRAND_ID,
    crunControls: { contractVersion: version(KLING) },
    model: KLING,
    text: 'A bird',
    ...extra,
  });
  const imageIntent = (extra: Row = {}) => ({
    brandId: BRAND_ID,
    crunControls: { contractVersion: version(IMAGE_MODEL) },
    model: IMAGE_MODEL,
    text: 'A bird',
    ...extra,
  });

  const output = (index: number) =>
    billingWorld.rows('ingredient')[index] as Row;
  const hold = () => billingWorld.rows('creditReservation')[0] as Row;

  return {
    ...billingWorld,
    cached,
    calls,
    deps,
    failures,
    hold,
    imageIntent,
    images,
    imagePreview,
    invalidations,
    outcomes,
    output,
    /** Makes every model free, here and in what Crun estimates. */
    makeFree: () => {
      settings.isFree = true;
      for (const model of billingWorld.rows('model'))
        Object.assign(model, { cost: 0, isFree: true });
      for (const contract of billingWorld.rows('modelProviderContract')) {
        const pricing = contract.pricing as { rates: Row[] };
        for (const rate of pricing.rates)
          Object.assign(rate, { providerCredits: '0' });
      }
    },
    /** A quote taken and consumed: what dispatch is handed. */
    freezeVideo: async (extra: Row = {}) => {
      const raw = videoIntent(extra);
      const quoted = await videoPreview.preview(raw, user);
      if (!quoted.isAvailable) throw new Error(quoted.reasonCode ?? '');
      const consumed = await videoPreview.consume(raw, quoted.quoteId, user);
      if (consumed.kind !== 'fresh') throw new Error('Quote was used');
      return { frozen: consumed.quote, raw };
    },
    /** One turn of the poller over the tasks the provider never took. */
    finalizeRefused: async () => {
      for (const task of await tasks.claimDue())
        if (task.state === 'provider-failed') await finalizer.finalize(task);
    },
    freezeImage: async (extra: Row = {}) => {
      const raw = imageIntent(extra);
      const quoted = await imagePreview.preview(raw, user);
      if (!quoted.isAvailable) throw new Error(quoted.reasonCode ?? '');
      const consumed = await imagePreview.consume(raw, quoted.quoteId, user);
      if (consumed.kind !== 'fresh') throw new Error('Quote was used');
      return { frozen: consumed.quote, raw };
    },
    videoStrategy: videos['strategy'],
    imageStrategy: images['strategy'],
    receiptWrites,
    request,
    settings,
    user,
    videoIntent,
    videoPreview,
    videos,
    /** The reviewed contract version of a model. */
    version,
    /** Stores a finished image the workspace can use as a frame. */
    seedImage: (id: string, columns: Row = {}) =>
      seed('ingredient', {
        brandId: BRAND_ID,
        category: 'IMAGE',
        id,
        organizationId: ORG_ID,
        status: 'GENERATED',
        userId: USER_ID,
        ...columns,
      }),
    /** The requests that asked Crun to make something. */
    creations: () => calls.filter((call) => call.route === 'CreateTask'),
  };
}

export type CrunWorld = ReturnType<typeof createCrunWorld>;
