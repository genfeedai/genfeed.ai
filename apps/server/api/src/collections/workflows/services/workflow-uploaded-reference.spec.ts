import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowMediaBillingPlanService } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WorkflowMediaCredentialRouteService } from '@api/collections/workflows/services/workflow-media-credential-route.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import { billableProfile } from '@api/helpers/utils/credits/model-billable-quote.fixture';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { WorkflowGenerationNodeAllocation } from '@genfeedai/contracts/interfaces/billing';
import { createExecutableActionNode } from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { hashProviderContract } from '@libs/utils/provider-contract.util';
import { describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;

const PRICED_MODEL = MODEL_KEYS.FAL_BYTEDANCE_SEEDANCE_2_0_MINI;
const ENDPOINT = PRICED_MODEL.slice('fal/'.length);
const CDN = 'https://cdn.test/ingredients';
const context = {
  executionId: 'execution-1',
  organizationId: 'org-1',
  runId: 'run-1',
  userId: 'user-1',
  workflowId: 'workflow-1',
  workflowVersionId: 'version-1',
};

/** Uploads: the file of each is stored under a uuid that is not its asset id. */
const VIDEO = {
  file: '0f8b6c1e-2d4a-4b7e-9c31-5a6d7e8f9012',
  id: 'ckupload000000000000video',
};
const PHOTO = {
  file: '1a9c7d2f-3e5b-4c8f-8d42-6b7e8f9a0123',
  id: 'ckupload000000000000photo',
};
const LAST_PHOTO = {
  file: '2bad8e30-4f6c-4d90-9e53-7c8f9a0b1234',
  id: 'ckupload0000000000000last',
};
const FOREIGN_VIDEO = {
  file: '3cbe9f41-5a7d-4ea1-8f64-8d9a0b1c2345',
  id: 'ckupload00000000000foreign',
};
const DELETED_VIDEO = {
  file: '4dcfa052-6b8e-4fb2-9a75-9eab1c2d3456',
  id: 'ckupload00000000000deleted',
};
/** Not finished, so no step may pick it from the Library. */
const DRAFT_PHOTO = {
  file: '6fe1c274-8da0-41d4-8c97-b0cd3e4f5678',
  id: 'ckupload0000000000000draft',
};
const UNSTORED_FILE = '5ed0b163-7c9f-40c3-8b86-afbc2d3e4567';

const link = (file: string, type = 'videos') => `${CDN}/${type}/${file}`;
const signedLink = (file: string, type = 'videos', signature = 'first') =>
  `${link(file, type)}?Signature=${signature}`;

function upload(
  asset: { file: string; id: string },
  type: 'images' | 'videos',
  overrides: Row = {},
): Row {
  return {
    brandId: 'brand-1',
    category:
      type === 'videos' ? IngredientCategory.VIDEO : IngredientCategory.IMAGE,
    id: asset.id,
    isDeleted: false,
    organizationId: 'org-1',
    s3Key: `ingredients/${type}/${asset.file}`,
    status: IngredientStatus.UPLOADED,
    ...overrides,
  };
}

const LIBRARY = [
  upload(VIDEO, 'videos'),
  upload(PHOTO, 'images'),
  upload(LAST_PHOTO, 'images'),
  upload(DRAFT_PHOTO, 'images', { status: IngredientStatus.PROCESSING }),
  upload(FOREIGN_VIDEO, 'videos', { organizationId: 'org-2' }),
  upload(DELETED_VIDEO, 'videos', { isDeleted: true }),
];

function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, value]) => {
    if (value === undefined) return true;
    if (key === 'OR')
      return (value as Row[]).some((option) => matches(row, option));
    if (key === 's3Key')
      return String(row.s3Key).endsWith(
        (value as { endsWith: string }).endsWith,
      );
    return row[key] === value;
  });
}

function reviewedModel() {
  const strings = { items: { type: 'string' }, type: 'array' };
  const raw = {
    endpoint: ENDPOINT,
    inputSchema: {
      properties: {
        aspect_ratio: { enum: ['auto', '16:9', '9:16'], type: 'string' },
        duration: { enum: ['auto', '8', '10'], type: 'string' },
        generate_audio: { default: true, type: 'boolean' },
        image_urls: strings,
        prompt: { type: 'string' },
        resolution: { enum: ['480p', '720p'], type: 'string' },
        video_urls: strings,
      },
      required: ['prompt'],
      type: 'object',
    },
    openapi: null,
    outputSchema: {
      properties: {
        video: {
          properties: { url: { format: 'uri', type: 'string' } },
          required: ['url'],
          type: 'object',
        },
      },
      required: ['video'],
      type: 'object',
    },
    pricing: null,
    schemaFamily: 'video-reference-v1',
  };
  const version = hashProviderContract(raw);
  return {
    endpoint: ENDPOINT,
    id: 'model-1',
    isActive: true,
    isDeleted: false,
    key: PRICED_MODEL,
    provider: 'fal',
    providerContracts: [
      {
        ...raw,
        mappingStatus: 'supported',
        modelId: 'model-1',
        provider: 'fal',
        reviewStatus: 'approved',
        version,
      },
    ],
    reviewedProviderContractVersion: version,
  };
}

const RATES = [false, true].flatMap((has_video_input) =>
  (
    [
      ['output', 'video-token'],
      ['reference-video', 'input-video-token'],
    ] as const
  ).map(([component, unit]) => ({
    component,
    isPerOutput: true,
    unit,
    unitPriceUsd: has_video_input ? 4.2e-6 : 7e-6,
    when: { has_video_input, resolution: '720p' },
  })),
);

/** The real lookup, planner, quote and dispatch check over an in-memory Library. */
function fixture(isDeliveryAuthorized: boolean) {
  const clip = { seconds: 7 };
  const objects = new Set(LIBRARY.map((row) => String(row.s3Key)));
  const config = asConfigService({
    apiUrl: 'https://api.test',
    cdnUrl: 'https://cdn.test',
    ingredientsEndpoint: CDN,
    isAuthorizedMediaDeliveryEnabled: isDeliveryAuthorized,
  });
  const find = async (where: Row) =>
    LIBRARY.filter((row) => matches(row, where));
  const findOne = async (where: Row) => (await find(where))[0] ?? null;
  const helper = new WorkflowEngineExecutorHelperService(
    config,
    undefined,
    undefined,
    { find, findOne, findOneSelect: findOne } as unknown as IngredientsService,
  );
  // Each link is made the way the files service makes it, so a link to a file
  // nobody stored fails here as it would for the provider.
  const presign = async (key: string) => {
    if (!objects.has(key)) throw new Error(`No stored file at ${key}`);
    return `https://storage.test/${key}?sig=1`;
  };
  const files = {
    copyInS3: async (source: string, destination: string) => {
      await presign(source);
      objects.add(destination);
    },
    fingerprintMedia: async () => ({
      assetHash: 'a'.repeat(64),
      sizeBytes: 1000,
    }),
    getPresignedDownloadUrl: (id: string, type: string) =>
      presign(`ingredients/${type}/${id}`),
    getPresignedDownloadUrlForObjectKey: presign,
    probeMediaFromUrl: async () => ({
      container: 'mov,mp4,m4a,3gp,3g2,mj2',
      durationSeconds: clip.seconds,
      frameRate: 24,
      height: 1280,
      sizeBytes: 1000,
      width: 720,
    }),
  } as unknown as FilesClientService;
  // Grants are looked up by asset id, inside the organization.
  const grant = async (organizationId: string, ids: readonly string[]) => {
    const urls = new Map<string, string>();
    for (const id of ids) {
      const row = await findOne({ id, isDeleted: false, organizationId });
      if (!row) throw new Error('Media is unavailable');
      urls.set(id, `https://cdn.test/${row.s3Key}?Signature=grant`);
    }
    return urls;
  };
  const prisma = asPrismaService({
    ingredient: { findFirst: ({ where }: { where: Row }) => findOne(where) },
    model: { findFirst: vi.fn().mockResolvedValue(reviewedModel()) },
  });
  const personas = personasServiceStub();
  const plan = new WorkflowMediaProviderPlanService(
    helper,
    createMockLogger(),
    personas,
    {} as unknown as PromptBuilderService,
    files,
    config,
    {
      issueExecutionUrls: (
        scope: { organizationId: string },
        ids: readonly string[],
      ) => grant(scope.organizationId, ids),
      issueServerPublish: grant,
    } as unknown as AuthorizedMediaUrlService,
    prisma,
  );
  const billing = new WorkflowMediaBillingPlanService(
    plan,
    new WorkflowMediaCredentialRouteService({
      lookupApiKeyWithIdentity: async () => undefined,
    } as unknown as ByokService),
    prisma,
    new ModelCreditQuoteService({
      findBillablePricingProfile: async () =>
        billableProfile({
          key: PRICED_MODEL,
          provider: 'fal',
          rateVersion: 'v1',
          requiresReviewedRates: true,
          reviewedPricing: {
            currency: 'USD',
            rates: RATES,
            reviewStatus: 'approved',
            sourceUrl: `https://fal.ai/models/${ENDPOINT}`,
            variantRules: [
              {
                criterionTitle: 'Video references',
                derive: {
                  field: 'video_urls',
                  fieldType: 'array',
                  kind: 'presence',
                  whenAbsent: false,
                  whenPresent: true,
                },
                selectorKey: 'has_video_input',
              },
            ],
            verifiedAt: '2026-12-23T00:00:00.000Z',
            version: 'v1',
          },
        }),
    } as unknown as ModelsService),
  );

  const args = (
    parameters: Row,
    inputs: Row,
    actionId: 'imageGen' | 'motionControl' | 'videoGen' = 'videoGen',
  ) => ({
    context,
    executionId: context.executionId,
    inputs: new Map(Object.entries(inputs)),
    node: createExecutableActionNode({
      actionId,
      id: 'video-1',
      parameters: { brandId: 'brand-1', prompt: 'Walk on', ...parameters },
    }),
  });
  const priced = (videoReference: string, image?: string) =>
    args(
      {
        duration: 10,
        height: 1280,
        model: PRICED_MODEL,
        resolution: '720p',
        width: 720,
      },
      { videoReference, ...(image ? { image } : {}) },
    );
  const send = (prepared: { input: Row; model: string }) =>
    plan.authorizeProviderInput(
      prepared.input,
      { ...context, brandId: 'brand-1' },
      prepared.model,
    );
  return {
    clip,
    personas,
    /** The price shown before the run. */
    quote: async (videoReference: string, image?: string) =>
      (await billing.prepareAllocation(priced(videoReference, image)))
        .allocation,
    /** The run itself, held at that price: refused when anything billed moved. */
    dispatch: async (
      allocation: WorkflowGenerationNodeAllocation,
      videoReference: string,
      image?: string,
    ) => {
      const funding = workflowFundingFixture(context.executionId);
      Object.assign(funding.manifest, {
        actorUserId: context.userId,
        allocations: [allocation],
        organizationId: context.organizationId,
        selectedNodeIds: ['video-1'],
        workflowVersionId: context.workflowVersionId,
      });
      funding.manifestHash = quoteSnapshotHash(funding.manifest);
      funding.holdAmount = String(allocation.quote?.credits ?? 0);
      funding.operations = [
        { operationId: allocation.operationId, phase: 'unclaimed' },
      ];
      const { prepared, quote } = await billing.validateDispatch({
        ...priced(videoReference, image),
        funding,
        operationId: allocation.operationId,
      });
      return { credits: quote?.credits, sent: await send(prepared) };
    },
    /** What the provider of an unpriced step receives. */
    sendStep: async (
      parameters: Row,
      inputs: Row,
      actionId?: 'imageGen' | 'motionControl',
    ) => {
      const step = args(parameters, inputs, actionId);
      const prepared = await plan.prepareNode(step.node, step.inputs, context);
      return { prepared, sent: await send(prepared) };
    },
  };
}

const VIDEO_FORMS = [
  ['its link', link(VIDEO.file)],
  ['its signed link', signedLink(VIDEO.file)],
  ['its asset id', VIDEO.id],
  ['a link that names its asset id', link(VIDEO.id)],
] as const;

describe.each([true, false])(
  'an uploaded reference in video generation (authorized delivery: %s)',
  (isDeliveryAuthorized) => {
    const storedVideo = isDeliveryAuthorized
      ? `${link(VIDEO.file)}?Signature=grant`
      : `https://storage.test/ingredients/videos/${VIDEO.file}?sig=1`;

    it.each(VIDEO_FORMS)(
      'is measured and priced the same given %s, and charged what was shown',
      async (_form, reference) => {
        const f = fixture(isDeliveryAuthorized);
        const byId = await f.quote(VIDEO.id);

        const shown = await f.quote(reference);
        const charged = await f.dispatch(shown, reference);

        expect(shown.quote?.credits).toBeGreaterThan(0);
        expect(shown.dispatch.quantities.inputDuration).toBe(7);
        // The fingerprint covers the reference, its measured length and the model.
        expect(shown.dispatch).toEqual(byId.dispatch);
        expect(shown.quote?.credits).toBe(byId.quote?.credits);
        expect(charged.credits).toBe(shown.quote?.credits);
        expect(charged.sent.video_urls).toEqual([
          `https://storage.test/ingredients/videos/${VIDEO.file}?sig=1`,
        ]);
      },
    );

    it('still matches its quote when the link was signed again before the run', async () => {
      const f = fixture(isDeliveryAuthorized);

      const shown = await f.quote(signedLink(VIDEO.file));

      await expect(
        f.dispatch(shown, signedLink(VIDEO.file, 'videos', 'second')),
      ).resolves.toMatchObject({ credits: shown.quote?.credits });
    });

    it('refuses to run when the clip now costs more than was shown', async () => {
      const f = fixture(isDeliveryAuthorized);
      const shown = await f.quote(link(VIDEO.file));
      f.clip.seconds = 9;

      await expect(f.dispatch(shown, link(VIDEO.file))).rejects.toThrow(
        'Workflow final billable quantities changed',
      );
    });

    it.each(VIDEO_FORMS)(
      'reaches a model that reads the clip itself, given %s',
      async (_form, videoReference) => {
        const { sent } = await fixture(isDeliveryAuthorized).sendStep(
          {
            duration: 8,
            model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
          },
          { videoReference },
        );

        expect(sent.reference_videos).toEqual([storedVideo]);
      },
    );

    it.each(VIDEO_FORMS)(
      'reaches Kling as the same .mp4-named copy, given %s',
      async (_form, videoReference) => {
        const { sent } = await fixture(isDeliveryAuthorized).sendStep(
          { duration: 5, model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4 },
          { videoReference },
        );

        expect(sent.reference_videos).toEqual([
          `https://storage.test/provider-inputs/videos/${VIDEO.id}.mp4?sig=1`,
        ]);
      },
    );

    it.each([
      ['link', (asset: typeof PHOTO) => link(asset.file, 'images')],
      [
        'signed link',
        (asset: typeof PHOTO) => signedLink(asset.file, 'images'),
      ],
      ['asset id', (asset: typeof PHOTO) => asset.id],
      [
        'a link that names its asset id',
        (asset: typeof PHOTO) => link(asset.id, 'images'),
      ],
    ])('sends the first and last frame given by %s', async (form, name) => {
      const { sent } = await fixture(isDeliveryAuthorized).sendStep(
        {
          duration: 3,
          model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          resolution: '720p',
        },
        { image: name(PHOTO), lastFrame: name(LAST_PHOTO) },
      );

      const signature = isDeliveryAuthorized
        ? '?Signature=grant'
        : form === 'signed link'
          ? '?Signature=first'
          : '';
      expect(sent).toMatchObject({
        first_frame_image: `${link(PHOTO.file, 'images')}${signature}`,
        last_frame_image: `${link(LAST_PHOTO.file, 'images')}${signature}`,
      });
    });

    it.each([
      ['its link', link(PHOTO.file, 'images')],
      ['its asset id', PHOTO.id],
      ['a link that names its asset id', link(PHOTO.id, 'images')],
    ])(
      'sends an uploaded photo given by %s to every step',
      async (_form, image) => {
        const f = fixture(isDeliveryAuthorized);
        const stored = isDeliveryAuthorized
          ? `${link(PHOTO.file, 'images')}?Signature=grant`
          : link(PHOTO.file, 'images');
        const motion = { image, video: VIDEO.id };

        const edit = await f.sendStep(
          { model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4, qualityMode: 'std' },
          motion,
          'motionControl',
        );
        const transfer = await f.sendStep(
          {
            model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V3_MOTION_CONTROL,
            qualityMode: 'std',
          },
          motion,
          'motionControl',
        );
        const picture = await f.sendStep(
          { model: MODEL_KEYS.REPLICATE_GOOGLE_NANO_BANANA_PRO },
          { image },
          'imageGen',
        );

        expect({
          edit: edit.sent.reference_images,
          picture: picture.sent.image_input,
          transfer: transfer.sent.image,
        }).toEqual({ edit: [stored], picture: [stored], transfer: stored });
        // The prepared input is hashed between quote and dispatch: with
        // authorized delivery on it keeps the asset's own link, unsigned.
        expect(transfer.prepared.input.image).toBe(
          isDeliveryAuthorized ? link(PHOTO.id, 'images') : stored,
        );
      },
    );

    it('charges what was shown when the photo is linked by its asset id', async () => {
      const f = fixture(isDeliveryAuthorized);
      const photo = link(PHOTO.id, 'images');
      const byFile = await f.quote(VIDEO.id, link(PHOTO.file, 'images'));

      const shown = await f.quote(VIDEO.id, photo);
      const charged = await f.dispatch(shown, VIDEO.id, photo);

      expect(shown.dispatch).toEqual(byFile.dispatch);
      expect(shown.quote?.credits).toBe(byFile.quote?.credits);
      expect(charged.credits).toBe(shown.quote?.credits);
      expect(charged.sent.image_urls).toEqual([
        isDeliveryAuthorized
          ? `${link(PHOTO.file, 'images')}?Signature=grant`
          : link(PHOTO.file, 'images'),
      ]);
    });

    it.each([
      ['another site', `https://media.example/images/${PHOTO.id}`],
      ['an unfinished asset', link(DRAFT_PHOTO.id, 'images')],
    ])('leaves a link to %s as it is', async (_case, image) => {
      const { prepared } = await fixture(isDeliveryAuthorized).sendStep(
        {
          duration: 3,
          model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          resolution: '720p',
        },
        { image },
      );

      expect(prepared.input.first_frame_image).toBe(image);
    });

    it('sends an identity still that is also the first frame', async () => {
      const { sent } = await fixture(isDeliveryAuthorized).sendStep(
        {
          duration: 8,
          identityReferences: [{ assetId: PHOTO.id, role: 'character' }],
          model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
        },
        { image: link(PHOTO.file, 'images') },
      );

      expect(JSON.stringify(sent)).toContain(
        isDeliveryAuthorized
          ? `${link(PHOTO.file, 'images')}?Signature=grant`
          : link(PHOTO.file, 'images'),
      );
      expect(JSON.stringify(sent)).not.toContain(PHOTO.id);
    });

    it('checks the character of a photo given by its link', async () => {
      const f = fixture(isDeliveryAuthorized);

      await f.sendStep(
        {
          duration: 3,
          model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          resolution: '720p',
        },
        { image: link(PHOTO.file, 'images') },
      );

      expect(f.personas.resolveCharacterReferences).toHaveBeenCalledWith(
        expect.objectContaining({ ingredientIds: [PHOTO.id] }),
      );
    });

    it.each([
      ["another organization's file", link(FOREIGN_VIDEO.file)],
      ["another organization's asset", FOREIGN_VIDEO.id],
      [
        "a link that names another organization's asset",
        link(FOREIGN_VIDEO.id),
      ],
      ['a deleted file', link(DELETED_VIDEO.file)],
      ['a file no asset stores', link(UNSTORED_FILE)],
    ])('refuses %s', async (_case, videoReference) => {
      const f = fixture(isDeliveryAuthorized);

      await expect(f.quote(videoReference)).rejects.toThrow();
      await expect(
        f.sendStep(
          {
            duration: 8,
            model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5,
          },
          { videoReference },
        ),
      ).rejects.toThrow();
    });

    it('sends an external clip and picture as they are', async () => {
      const videoReference = 'https://media.example/clip.mp4';
      const image = 'https://media.example/images/picture.jpg';
      const f = fixture(isDeliveryAuthorized);

      const clip = await f.sendStep(
        { duration: 8, model: MODEL_KEYS.REPLICATE_BYTEDANCE_SEEDANCE_2_5 },
        { videoReference },
      );
      const picture = await f.sendStep(
        {
          duration: 3,
          model: MODEL_KEYS.REPLICATE_ALIBABA_HAPPYWAN,
          resolution: '720p',
        },
        { image },
      );

      expect(clip.sent.reference_videos).toEqual([videoReference]);
      expect(picture.sent.first_frame_image).toBe(image);
    });
  },
);
