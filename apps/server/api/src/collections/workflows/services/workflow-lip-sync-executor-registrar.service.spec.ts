import { createCreditsWorld } from '@api/collections/credits/services/credits.world.testing';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { GenerationQuoteGroupService } from '@api/collections/credits/services/generation-quote-group.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import type { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { PersonasService } from '@api/collections/personas/services/personas.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import type { AvatarVideoModelService } from '@api/collections/videos/services/avatar-video-model.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowLipSyncExecutorRegistrarService } from '@api/collections/workflows/services/workflow-lip-sync-executor-registrar.service';
import { WorkflowLipSyncFundingService } from '@api/collections/workflows/services/workflow-lip-sync-funding.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { photoAnimationSnapshot } from '@api/helpers/utils/credits/avatar-duration-quote.fixture';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import type { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import type { HeyGenService } from '@api/services/integrations/heygen/services/heygen.service';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  AgentFailureReason,
  ByokProvider,
  IngredientCategory,
  IngredientStatus,
  MetadataExtension,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { quoteModelBillablePricing } from '@genfeedai/pricing';
import type { NodeExecutor, WorkflowEngine } from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import type { ConfigService } from '@libs/config/config.service';
import type { ModuleRef } from '@nestjs/core';

vi.unmock('@genfeedai/prisma');

function syncSnapshot(seconds: number) {
  const quote = quoteModelBillablePricing(
    billableProfile({
      cost: 0,
      key: 'sync/lipsync-2',
      pricingType: 'per-second',
      provider: 'replicate',
      providerCostUsd: 0.05,
    }),
    { duration: seconds, modelKey: 'sync/lipsync-2', provider: 'replicate' },
    3.33,
    '2026-10-14T00:00:00.000Z',
  );
  if (quote.status !== 'priced') throw new Error(quote.reason);
  return quote.snapshot;
}

type Options = {
  /** What the source of the lip-sync is. */
  category?: IngredientCategory;
  kindsOff?: 'video'[];
  /** A HeyGen or Replicate key of the organization's own. */
  isByok?: boolean;
  isMediaDeliveryAuthorized?: boolean;
  personas?: Pick<PersonasService, 'resolveCharacterReferences'>;
};

/**
 * The lip-sync node with the real funding, wallet, output rows and provider
 * continuation. Storage, HeyGen, Replicate, the key vault and the price list
 * are fakes.
 */
function createWorld({
  category = IngredientCategory.IMAGE,
  isByok = false,
  isMediaDeliveryAuthorized = false,
  kindsOff = [],
  personas,
}: Options = {}) {
  const credits = createCreditsWorld({
    unique: { workflowNodeContinuation: ['executionId', 'nodeId'] },
  });
  const { logger, prisma, rows, seed, service, wallet } = credits;
  // Enough for the longest clip these specs price.
  wallet.balance = 1000;
  const config = asConfigService({
    ingredientsEndpoint: 'https://api.test',
    isAuthorizedMediaDeliveryEnabled: isMediaDeliveryAuthorized,
  });
  seed('workflowExecution', {
    generationBilling: null,
    id: 'execution-1',
    organizationId: 'org-1',
    workflowVersionId: 'version-1',
  });
  const addAsset = (id: string, columns: Row = {}, metadata: Row = {}): Row => {
    seed('metadata', { id: `metadata-${id}`, ...metadata });
    return seed('ingredient', {
      brandId: 'brand-1',
      category: IngredientCategory.IMAGE,
      id,
      metadataId: `metadata-${id}`,
      organizationId: 'org-1',
      s3Key: `ingredients/images/${id}-key`,
      status: IngredientStatus.UPLOADED,
      ...columns,
    });
  };
  const source = addAsset(
    'source',
    {
      category,
      s3Key:
        category === IngredientCategory.VIDEO
          ? 'ingredients/videos/source-key'
          : 'ingredients/images/source-key',
    },
    { duration: 9.4 },
  );
  const speech = addAsset(
    'speech',
    {
      category: IngredientCategory.AUDIO,
      s3Key: 'ingredients/audios/speech-key',
    },
    { duration: 4.2, extension: MetadataExtension.MP3 },
  );

  /** What HeyGen or Replicate were sent, with what was held at that moment. */
  const submissions: Array<{
    heldAmount: unknown;
    provider: string;
    sent: unknown[];
  }> = [];
  const provider = {
    /** Runs when a job arrives; throw to make the provider refuse it. */
    onSubmit: (): void => {},
  };
  const submit = (name: string, sent: unknown[]) => {
    submissions.push({ heldAmount: wallet.heldAmount, provider: name, sent });
    provider.onSubmit();
    return 'provider-job-1';
  };
  /** Copies made in storage, as `from -> to`. */
  const copies: string[] = [];
  const files = {
    copyInS3: async (from: string, to: string) => {
      copies.push(`${from} -> ${to}`);
    },
    getPresignedDownloadUrl: async (key: string) =>
      `https://storage.test/${key}`,
    getPresignedDownloadUrlForObjectKey: async (key: string) =>
      `https://storage.test/${key}?sig=1`,
  } as unknown as FilesClientService;
  const heygen = {
    generatePhotoAvatarVideo: async (...sent: unknown[]) =>
      submit('heygen', sent),
    resolveOrganizationConnection: async (organizationId: string) => ({
      apiKey: isByok ? 'customer-key' : 'platform-key',
      binding: { kind: isByok ? 'byok' : 'platform', organizationId },
    }),
  } as unknown as HeyGenService;
  const replicate = {
    runModel: async (...sent: unknown[]) => submit('replicate', sent),
  } as unknown as ReplicateService;
  const byok = {
    lookupApiKey: async (_organizationId: string, name: ByokProvider) =>
      isByok && name === ByokProvider.REPLICATE
        ? { apiKey: 'customer-key' }
        : null,
  } as unknown as ByokService;
  const quotes = {
    quoteSnapshotByKey: async (
      key: string,
      { duration }: { duration: number },
    ) =>
      key === MODEL_KEYS.HEYGEN_AVATAR
        ? photoAnimationSnapshot(duration)
        : syncSnapshot(duration),
  } as unknown as ModelCreditQuoteService;

  const billing = new GenerationBillingService(
    service,
    {} as unknown as CreditDeductionQueueService,
    prisma,
    logger,
    new GenerationQuoteGroupService(service, prisma, logger),
  );
  const moduleRef = { get: () => undefined } as unknown as ModuleRef;
  let outputs = 0;
  const helper = new WorkflowEngineExecutorHelperService(
    config,
    {
      createMediaDocumentsInternal: async (input: Row) => {
        outputs += 1;
        const id = `output-${outputs}`;
        addAsset(
          id,
          {
            brandId: input.brandId,
            category: input.category,
            personaId: input.personaId,
            s3Key: null,
            sources: input.sourceIds,
            status: input.status,
          },
          { model: input.model },
        );
        return {
          ingredientData: { id },
          metadataData: { id: `metadata-${id}` },
        };
      },
    } as unknown as SharedService,
    new MetadataService(prisma, logger),
    new IngredientsService(prisma, logger, moduleRef),
    new WorkflowNodeContinuationService(prisma, logger, {
      // Webhooks reach this deployment, so no poll is queued.
      get: () => 'https://hooks.genfeed.test',
    } as unknown as ConfigService),
  );
  const avatarBilling = new AvatarVideoBillingService(
    service,
    billing,
    quotes,
    logger,
    {} as unknown as AvatarVideoModelService,
    byok,
    heygen,
    prisma,
    files,
  );
  const authorized = {
    isDenied: false,
    issueServerPublish: async (_organizationId: string, ids: string[]) => {
      if (authorized.isDenied) throw new Error('Scoped media unavailable');
      return new Map(
        ids.map((id) => [id, `https://authorized.test/${id}?grant=1`]),
      );
    },
  };
  const handlers = new Map<string, NodeExecutor>();
  new WorkflowLipSyncExecutorRegistrarService(
    generationKindsWithOff(...kindsOff),
    helper,
    new WorkflowLipSyncFundingService(
      avatarBilling,
      billing,
      quotes,
      heygen,
      byok,
      prisma,
      logger,
      helper,
    ),
    heygen,
    replicate,
    files,
    config,
    authorized as unknown as AuthorizedMediaUrlService,
    personas as unknown as PersonasService | undefined,
  ).register({
    registerExecutor: (name: string, handler: NodeExecutor) =>
      handlers.set(name, handler),
  } as unknown as WorkflowEngine);

  const execute = (nodeConfig: Row = {}) => {
    const handler = handlers.get('lipSync');
    if (!handler) throw new Error('Lip-sync executor was not registered');
    return handler(
      {
        config: nodeConfig,
        id: 'lips',
        inputs: [],
        label: 'Lip sync',
        type: 'lipSync',
      },
      new Map<string, unknown>([
        [category === IngredientCategory.VIDEO ? 'video' : 'image', 'source'],
        ['audio', 'speech'],
      ]),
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

  return {
    authorized,
    copies,
    execute,
    holds: () => rows('creditReservation'),
    provider,
    onQuery: (statement: string, run: (data: Row) => void) => {
      credits.world.onQuery = (name, args) => {
        if (name === statement) run((args.data ?? {}) as Row);
      };
    },
    rows,
    source,
    speech,
    submissions,
    wallet,
    /** Nothing was held, created or sent. */
    expectUntouched: () => {
      expect(rows('creditReservation')).toEqual([]);
      expect(rows('ingredient')).toHaveLength(2);
      expect(submissions).toEqual([]);
      expect(wallet.heldAmount).toBe(0);
    },
  };
}

const photoCredits = photoAnimationSnapshot(5).credits;

describe('the lip-sync node on a photo', () => {
  it('holds the voice length before HeyGen is asked and leaves the output processing', async () => {
    const world = createWorld();

    await expect(
      world.execute({ model: MODEL_KEYS.HEYGEN_AVATAR }),
    ).resolves.toMatchObject({
      id: 'output-1',
      status: IngredientStatus.PROCESSING,
      videoUrl: 'https://api.test/videos/output-1',
    });

    expect(world.submissions).toEqual([
      {
        heldAmount: photoCredits,
        provider: 'heygen',
        sent: [
          'output-1',
          'https://storage.test/ingredients/images/source-key?sig=1',
          'https://storage.test/ingredients/audios/speech-key?sig=1',
          'org-1',
          'user-1',
          'platform-key',
        ],
      },
    ]);
    // What was held is now held for the output, not for an unclaimed pool.
    expect(
      world.holds().filter((hold) => hold.workloadId === 'output-1'),
    ).toMatchObject([{ amount: photoCredits, status: 'RESERVED' }]);
    expect(world.wallet.heldAmount).toBe(photoCredits);
    expect(world.rows('workflowNodeContinuation')).toMatchObject([
      {
        actionId: 'lipSync',
        externalId: 'provider-job-1',
        ingredientId: 'output-1',
        isByok: false,
        provider: 'heygen',
      },
    ]);
  });

  it("uses the organization's own HeyGen key and holds nothing", async () => {
    const world = createWorld({ isByok: true });

    await world.execute();

    expect(world.submissions).toMatchObject([{ heldAmount: 0 }]);
    expect(world.submissions[0].sent.at(-1)).toBe('customer-key');
    expect(world.holds()).toEqual([]);
    expect(world.rows('workflowNodeContinuation')).toMatchObject([
      { isByok: true },
    ]);
  });

  it('gives the hold back when HeyGen refuses the job', async () => {
    const world = createWorld();
    world.provider.onSubmit = () => {
      throw new HeyGenSubmissionRejectedError();
    };

    await expect(world.execute()).rejects.toBeInstanceOf(
      HeyGenSubmissionRejectedError,
    );

    expect(world.wallet.heldAmount).toBe(0);
    expect(world.wallet.balance).toBe(1000);
    expect(world.rows('workflowNodeContinuation')).toMatchObject([
      { status: 'FAILED' },
    ]);
  });

  it('keeps the hold when nobody knows whether HeyGen took the job', async () => {
    const world = createWorld();
    world.provider.onSubmit = () => {
      throw new Error('socket hang up');
    };

    await expect(world.execute()).rejects.toThrow('socket hang up');

    expect(world.wallet.heldAmount).toBe(photoCredits);
    expect(world.rows('workflowNodeContinuation')).not.toMatchObject([
      { status: 'FAILED' },
    ]);
  });

  it('sends nothing, fails the continuation and returns the credits when the output cannot be tied to its hold', async () => {
    const world = createWorld();
    world.onQuery('creditReservation.create', (args) => {
      // The pool is made first; the hold of the output is the second one.
      if (args.workloadId === 'output-1') throw new Error('bind failed');
    });

    await expect(world.execute()).rejects.toThrow('bind failed');

    expect(world.submissions).toEqual([]);
    expect(world.wallet.heldAmount).toBe(0);
    expect(world.rows('workflowNodeContinuation')).toMatchObject([
      { error: 'bind failed', status: 'FAILED' },
    ]);
  });

  it('creates no output and sends nothing when the wallet cannot cover it', async () => {
    const world = createWorld();
    world.wallet.balance = 0;

    await expect(world.execute()).rejects.toThrow(/credits/i);

    world.expectUntouched();
  });

  it('is refused while video generation is switched off', async () => {
    const world = createWorld({ kindsOff: ['video'] });

    await expect(world.execute()).rejects.toThrow(/video/i);

    world.expectUntouched();
  });

  it('records the character of the source on the output', async () => {
    const world = createWorld({
      personas: {
        resolveCharacterReferences: async () => ({ personaId: 'persona-1' }),
      } as unknown as PersonasService,
    });

    await world.execute();

    expect(world.rows('ingredient').at(-1)).toMatchObject({
      personaId: 'persona-1',
    });
  });

  it('refuses a character the brand can no longer use before holding anything', async () => {
    const world = createWorld({
      personas: {
        resolveCharacterReferences: async () => {
          throw new Error('Character access was revoked');
        },
      } as unknown as PersonasService,
    });

    await expect(world.execute()).rejects.toThrow('revoked');

    world.expectUntouched();
  });
});

describe('the lip-sync node on a video', () => {
  const video = () => createWorld({ category: IngredientCategory.VIDEO });
  const named = 'https://storage.test/provider-inputs';

  it('holds the longest possible length and sends Replicate copies named after their format', async () => {
    const world = video();

    await world.execute({ model: 'sync/lipsync-2', syncMode: 'silence' });

    // `silence` returns the whole 9.4 s clip, so ten seconds are held.
    const held = syncSnapshot(10).credits;
    expect(world.submissions).toEqual([
      {
        heldAmount: held,
        provider: 'replicate',
        sent: [
          'sync/lipsync-2',
          {
            audio: `${named}/audios/speech.mp3?sig=1`,
            sync_mode: 'silence',
            video: `${named}/videos/source.mp4?sig=1`,
          },
          undefined,
          expect.any(String),
        ],
      },
    ]);
    expect(world.copies).toEqual([
      'ingredients/videos/source-key -> provider-inputs/videos/source.mp4',
      'ingredients/audios/speech-key -> provider-inputs/audios/speech.mp3',
    ]);
    expect(world.wallet.heldAmount).toBe(held);
    expect(world.rows('ingredient').at(-1)).toMatchObject({
      category: IngredientCategory.VIDEO,
      sources: ['source', 'speech'],
    });
    expect(world.rows('workflowNodeContinuation')).toMatchObject([
      { provider: 'replicate' },
    ]);
  });

  it("holds only the length of the voice when looping and uses the organization's own key for free", async () => {
    const own = createWorld({
      category: IngredientCategory.VIDEO,
      isByok: true,
    });
    const platform = video();

    await own.execute();
    await platform.execute();

    expect(own.holds()).toEqual([]);
    expect(own.submissions[0].sent[2]).toBe('customer-key');
    expect(platform.wallet.heldAmount).toBe(syncSnapshot(5).credits);
    expect(platform.submissions[0].sent[1]).toMatchObject({
      sync_mode: 'loop',
    });
  });

  it.each([
    [MetadataExtension.WAV, `${named}/audios/speech.wav?sig=1`],
    // Never claim a format the stored file does not have.
    [
      MetadataExtension.MP4,
      'https://storage.test/ingredients/audios/speech-key?sig=1',
    ],
  ])('sends a voice stored as %s under %s', async (extension, audio) => {
    const world = video();
    const metadata = world
      .rows('metadata')
      .find((row) => row.id === 'metadata-speech');
    if (metadata) metadata.extension = extension;

    await world.execute({ mode: 'video' });

    expect(world.submissions[0].sent[1]).toMatchObject({ audio });
  });

  it('returns the hold when Replicate rejects the job', async () => {
    const world = video();
    world.provider.onSubmit = () => {
      throw new ReplicateProviderError(
        AgentFailureReason.INSUFFICIENT_CREDITS,
        'provider rejected the request',
        { isRetryable: false, statusCode: 402 },
      );
    };

    await expect(world.execute()).rejects.toThrow('rejected');

    expect(world.wallet.heldAmount).toBe(0);
  });

  it('names copies and keeps the grant check when delivery is authorized', async () => {
    const world = createWorld({
      category: IngredientCategory.VIDEO,
      isMediaDeliveryAuthorized: true,
    });

    await world.execute();

    expect(world.submissions[0].sent[1]).toMatchObject({
      audio: `${named}/audios/speech.mp3?sig=1`,
      video: `${named}/videos/source.mp4?sig=1`,
    });
  });

  it('does nothing when the grant for the media is denied', async () => {
    const world = createWorld({
      category: IngredientCategory.VIDEO,
      isMediaDeliveryAuthorized: true,
    });
    world.authorized.isDenied = true;

    await expect(world.execute()).rejects.toThrow('Scoped media unavailable');

    expect(world.copies).toEqual([]);
    world.expectUntouched();
  });

  it.each<[string, (world: ReturnType<typeof video>) => void, string]>([
    [
      'the source belongs to another organization',
      (world) => {
        world.source.organizationId = 'org-2';
      },
      'unavailable',
    ],
    [
      'the source is unfinished',
      (world) => {
        world.source.status = IngredientStatus.PROCESSING;
      },
      'unfinished',
    ],
    [
      'the voice is of another brand',
      (world) => {
        world.speech.brandId = 'brand-2';
      },
      'same brand',
    ],
  ])('does nothing when %s', async (_why, arrange, message) => {
    const world = video();
    arrange(world);

    await expect(world.execute()).rejects.toThrow(message);

    expect(world.copies).toEqual([]);
    world.expectUntouched();
  });

  it.each([
    [{ brandId: 'other-brand' }, 'brand'],
    [{ mode: 'image' }, 'mode'],
    [{ model: MODEL_KEYS.HEYGEN_AVATAR }, 'does not support'],
  ])(
    'refuses the settings %o before holding anything',
    async (settings, message) => {
      const world = video();

      await expect(world.execute(settings)).rejects.toThrow(message);

      world.expectUntouched();
    },
  );
});
