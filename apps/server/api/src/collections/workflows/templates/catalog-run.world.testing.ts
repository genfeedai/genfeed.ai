import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import type { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { findModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { findModelProviderOfferQuote } from '@api/collections/models/utils/model-provider-offer-quote.util';
import type { TemplatesService } from '@api/collections/templates/services/templates.service';
import type { DispatchVideoGenerationParams } from '@api/collections/videos/services/video-generation.types';
import type { VideoGenerationProviderDispatchService } from '@api/collections/videos/services/video-generation-provider-dispatch.service';
import { runWithWorkflowGenerationDispatch } from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import {
  buildFinalOutput,
  validateActionOutput,
} from '@api/collections/workflows/services/workflow-continuation-output.util';
import {
  prepareWorkflowRunGraph,
  WorkflowEngineConverterService,
} from '@api/collections/workflows/services/workflow-engine-converter.service';
import { WorkflowEngineExecutorHelperService } from '@api/collections/workflows/services/workflow-engine-executor-helper.service';
import { WorkflowGenerationAdmissionPlanService } from '@api/collections/workflows/services/workflow-generation-admission-plan.service';
import type { WorkflowLipSyncFundingService } from '@api/collections/workflows/services/workflow-lip-sync-funding.service';
import { WorkflowMediaBillingPlanService } from '@api/collections/workflows/services/workflow-media-billing-plan.service';
import { WorkflowMediaCredentialRouteService } from '@api/collections/workflows/services/workflow-media-credential-route.service';
import { WorkflowMediaDispatchAdmissionService } from '@api/collections/workflows/services/workflow-media-dispatch-admission.service';
import { WorkflowMediaGenerationExecutorRegistrarService } from '@api/collections/workflows/services/workflow-media-generation-executor-registrar.service';
import { WorkflowMediaProviderPlanService } from '@api/collections/workflows/services/workflow-media-provider-plan.service';
import type { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { WorkflowVideoDispatchService } from '@api/collections/workflows/services/workflow-video-dispatch.service';
import type { SystemWorkflowGraphDefinition } from '@api/collections/workflows/system-workflow-definition';
import {
  parseForEachOptions,
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
} from '@api/collections/workflows/system-workflow-for-each.util';
import { WORKFLOW_TEMPLATES } from '@api/collections/workflows/templates/workflow-templates';
import { findTenantActionViolation } from '@api/collections/workflows/utils/tenant-action-policy.util';
import { isMissingInputValue } from '@api/collections/workflows/utils/workflow-brand-input.util';
import { captureWorkflowGenerationAdmissionSource } from '@api/collections/workflows/utils/workflow-generation-admission-capture.util';
import { describeWorkflowStepError } from '@api/collections/workflows/utils/workflow-step-error.util';
import {
  buildWorkflowVersionDefinition,
  type WorkflowDefinitionInput,
} from '@api/collections/workflows/workflow-version-definition';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowGenerationOperationId } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { scopedWhere } from '@api/index';
import type { VideoGenerationPollSchedulerService } from '@api/queues/video-provider-poll/video-generation-poll-scheduler.service';
import { ModelCatalogSeedService } from '@api/seeds/model-catalog-seed.service';
import {
  seedProviderOfferAssociations,
  seedProviderOfferRegistrations,
} from '@api/seeds/model-provider-offers.seed';
import { seedReviewedProviderRates } from '@api/seeds/reviewed-provider-rates-seed';
import type { ByokService } from '@api/services/byok/byok.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ReplicateService } from '@api/services/integrations/replicate/services/replicate.service';
import type { AuthorizedMediaUrlService } from '@api/services/media-urls/authorized-media-url.service';
import type { CrunPromptBuilder } from '@api/services/prompt-builder/builders/crun-prompt.builder';
import { ReplicatePromptBuilder } from '@api/services/prompt-builder/builders/replicate-prompt.builder';
import { PromptBuilderService } from '@api/services/prompt-builder/prompt-builder.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { generationKindsWithOff } from '@api/shared/services/generation-kind-access/generation-kind-access.testing';
import type { SharedService } from '@api/shared/services/shared/shared.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { personasServiceStub } from '@api/shared/testing/personas-service.stub';
import { getActionDefinition } from '@genfeedai/actions';
import { IngredientCategory, IngredientStatus } from '@genfeedai/contracts';
import { UNIFIED_MODEL_CATALOG } from '@genfeedai/contracts/constants';
import type { WorkflowGenerationManifest } from '@genfeedai/contracts/interfaces/billing';
import { REVIEWED_RATE_SHEET_ENTRIES } from '@genfeedai/pricing';
import { WorkflowNodeContinuationStatus } from '@genfeedai/prisma';
import { readRecord } from '@genfeedai/utils/data/extract.util';
import {
  buildActionExecutionInput,
  type ExecutableNode,
  type ExecutableWorkflow,
  type NodeExecutor,
  PromptConstructorExecutor,
  WorkflowEngine,
} from '@genfeedai/workflows/engine';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { traced } from '@libs/tracing/traced';

const RUN_ORG = 'org-1';
const RUN_BRAND = 'brand-1';
const RUN_USER = 'user-1';
const RUN_WORKFLOW = 'workflow-1';
const RUN_VERSION = 'version-1';
const RUN_EXECUTION = 'execution-1';
const CDN = 'https://cdn.test/ingredients';
const AUDIO_FIELD = /audio|music|song/i;
const IMAGE_FIELD = /image|frame|poster/i;
const VIDEO_FIELD = /video/i;

/** Fields of a JSON input that are not a text or a picture. */
const JSON_FIELDS: Row = { brandId: RUN_BRAND, settings: {}, speed: 1 };

const FAL_VIDEO_OUTPUT = {
  properties: {
    video: {
      properties: { url: { format: 'uri', type: 'string' } },
      required: ['url'],
      type: 'object',
    },
  },
  required: ['video'],
  type: 'object',
};

const array = { items: { format: 'uri', type: 'string' }, type: 'array' };
/** The fields the Fal video adapter maps for a model whose schema is not shipped. */
const FAL_VIDEO_INPUT = {
  properties: {
    aspect_ratio: { type: 'string' },
    duration: { type: 'string' },
    generate_audio: { type: 'boolean' },
    image_url: { format: 'uri', type: 'string' },
    image_urls: array,
    prompt: { type: 'string' },
    resolution: { type: 'string' },
    video_urls: array,
  },
  required: ['prompt'],
  type: 'object',
};

/** Columns the database answers with null where the seed names no value. */
const EMPTY_MODEL_COLUMNS = [
  'pinnedProvider',
  'organizationId',
  'trainingId',
  'parentModelId',
  'description',
  'externalId',
  'costPerUnit',
  'minCost',
  'providerCostUsd',
  'inputCostPerMillionTokens',
  'outputCostPerMillionTokens',
  'margin',
  'pricingType',
  'costTier',
  'qualityTier',
  'speedTier',
  'defaultResolution',
  'defaultAspectRatio',
  'defaultDuration',
  'maxDimensions',
  'minDimensions',
  'maxOutputs',
  'maxReferences',
  'maxVideoReferences',
  'hasAudioToggle',
  'hasDurationEditing',
  'hasEndFrame',
  'hasInterpolation',
  'hasNativeExtend',
  'hasResolutionOptions',
  'hasSpeech',
  'hasVideoReferences',
  'isBatchSupported',
  'isImagenModel',
  'isReferencesMandatory',
  'usesOrientation',
  'categoryConfidence',
  'discoveredAt',
  'lastSyncedAt',
  'reviewedAt',
  'reviewedBy',
  'reviewStatus',
  'rejectionReason',
  'trigger',
  'triggerWord',
  'reviewedProviderContractVersion',
  'pendingProviderContractVersion',
  'providerSchemaFamily',
  'providerInputSchema',
  'providerSyncStatus',
  'providerSchemaSyncedAt',
  'providerPricingSyncedAt',
  'providerSyncFailedAt',
  'providerSyncFailureCode',
];

/** The model registry of a cloud installation after its own seeds ran. */
async function seedModelRegistry(
  prisma: PrismaService,
  insert: (table: string, row: Row) => Row,
  rows: (table: string) => readonly Row[],
): Promise<void> {
  const logger = createMockLogger();
  await seedProviderOfferRegistrations(prisma);
  await new ModelCatalogSeedService(
    prisma,
    logger,
    asConfigService({ get: () => 'production' }),
  ).reconcileCatalog(UNIFIED_MODEL_CATALOG);
  // Production has observed every provider it sells. The sheet takes a shipped
  // schema over these, so they only stand in where the code ships none.
  for (const { endpoint, provider } of REVIEWED_RATE_SHEET_ENTRIES) {
    const model = rows('model').find(
      (row) => row.endpoint === endpoint && row.provider === provider,
    );
    if (!model) continue;
    const isFal = provider === 'fal';
    insert('modelProviderContract', {
      endpoint,
      inputSchema: isFal ? FAL_VIDEO_INPUT : {},
      lastSeenAt: new Date('2026-01-01'),
      mappingStatus: 'supported',
      modelId: model.id,
      openapi: {},
      outputSchema: isFal
        ? FAL_VIDEO_OUTPUT
        : { format: 'uri', type: 'string' },
      pricing: {},
      provider,
      reviewStatus: 'pending',
      schemaFamily: isFal
        ? endpoint.includes('reference-to-video')
          ? 'video-reference-v1'
          : 'video-text-v1'
        : 'replicate-v1',
      version: `observed:${provider}:${endpoint}`,
    });
  }
  await seedReviewedProviderRates(prisma);
  await seedProviderOfferAssociations(prisma);
}

/** Whom a step answers for: always the run it belongs to. */
const RUN_OWNER: Row = {
  brandId: RUN_BRAND,
  organizationId: RUN_ORG,
  userId: RUN_USER,
};

/** The smallest value an output contract accepts, media fields filled in. */
function sampleOutput(
  schema: unknown,
  media: { audio: string; id: string; image: string; video: string },
  field = '',
): unknown {
  const node = readRecord(schema);
  if ('const' in node) return node.const;
  if (Array.isArray(node.enum)) return node.enum[0];
  if (Array.isArray(node.anyOf))
    return sampleOutput(node.anyOf[0], media, field);
  if (Array.isArray(node.oneOf))
    return sampleOutput(node.oneOf[0], media, field);
  if (node.$ref) return `<${media.id}>`;
  switch (node.type) {
    case 'object': {
      const properties = readRecord(node.properties);
      return Object.fromEntries(
        Object.entries(properties).map(([key, value]) => [
          key,
          sampleOutput(value, media, key),
        ]),
      );
    }
    case 'array':
      return [sampleOutput(node.items, media, field)];
    case 'boolean':
      return true;
    case 'integer':
    case 'number':
      return typeof node.minimum === 'number' ? node.minimum : 1;
    case 'null':
      return null;
    default:
      if (field in RUN_OWNER) return RUN_OWNER[field];
      if (VIDEO_FIELD.test(field)) return media.video;
      if (IMAGE_FIELD.test(field)) return media.image;
      if (AUDIO_FIELD.test(field)) return media.audio;
      return field === 'id' ? media.id : `<${media.id}>`;
  }
}

/** Actions the media registrar runs for real; everything else is a stand-in. */
const REAL_ACTIONS: ReadonlySet<string> = new Set([
  'imageGen',
  'motionControl',
  'promptConstructor',
  'videoGen',
]);

/** Actions that start another workflow. */
const STARTS_WORKFLOWS: ReadonlySet<string> = new Set([
  WORKFLOW_FOR_EACH_ACTION_ID,
  WORKFLOW_RUN_CHILD_ACTION_ID,
]);

/**
 * What the customer hands in. `library` and `uploaded` fill every input, with
 * an asset id or the link of an uploaded file. `form` is the web form: an empty
 * optional field arrives as an empty text. `key` is a run by key over the API:
 * only the required inputs without a default are named, and never the brand.
 */
type CatalogStart = 'form' | 'key' | 'library' | 'uploaded';

interface CatalogProviderJob {
  input: Row;
  model: string;
  nodeId: string;
  provider: string;
}

/**
 * A ready-made workflow started the way a customer starts it: the shipped graph
 * is stored as a version, captured, priced against the seeded model registry
 * and rate sheet, checked against its action contracts and dispatched. Real
 * services all the way; the Library is in memory and the providers keep the
 * jobs they are sent.
 */
async function buildCatalogRunWorld() {
  const tables = createInMemoryTables({
    defaults: {
      ingredient: { isDeleted: false },
      model: {
        ...Object.fromEntries(
          EMPTY_MODEL_COLUMNS.map((column) => [column, null]),
        ),
        aspectRatios: [],
        capabilities: [],
        config: {},
        cost: 0,
        draftModelKeys: [],
        durations: [],
        isActive: true,
        isDefault: false,
        isDeleted: false,
        isDiscovered: false,
        isFree: false,
        isHighlighted: false,
        isLegacy: false,
        isProviderVariant: false,
        isPublic: true,
        lifecycle: 'AVAILABLE',
        operatorOverriddenFields: [],
        recommendedFor: [],
        resolutions: [],
        supportsFeatures: [],
      },
      modelProviderContract: { conditionalDimensions: {} },
      modelProviderOffer: { isActive: true, priority: 0 },
    },
    relations: {
      model: {
        providerContracts: {
          from: 'id',
          isMany: true,
          table: 'modelProviderContract',
          to: 'modelId',
        },
        providerOffers: {
          from: 'id',
          isMany: true,
          table: 'modelProviderOffer',
          to: 'modelId',
        },
      },
      modelProviderOffer: {
        executionModel: { from: 'executionModelId', table: 'model', to: 'id' },
        model: { from: 'modelId', table: 'model', to: 'id' },
      },
      workflowVersion: {
        workflow: { from: 'workflowId', table: 'workflow', to: 'id' },
      },
    },
    unique: {
      model: ['key'],
      modelProviderContract: ['provider', 'endpoint', 'version'],
      modelProviderOffer: ['modelId', 'executionModelId'],
    },
  });
  const prisma = asPrismaService(
    // The seeder's one raw statement edits organizations that hid a model.
    createInMemoryPrisma(tables, {
      methods: { $executeRaw: async () => 0 },
    }) as object,
  );
  await seedModelRegistry(prisma, tables.insert, tables.table);

  /** Starts one workflow and follows it until every step ran or one refused. */
  async function start(
    key: string,
    options: {
      brandId?: string | null;
      from?: CatalogStart;
      /** The built-in workflows this installation registered, to follow a step into. */
      inner?: ReadonlyMap<string, SystemWorkflowGraphDefinition>;
      inputs?: Row;
    } = {},
  ) {
    const { brandId = RUN_BRAND, from = 'library' } = options;
    const template = WORKFLOW_TEMPLATES[key];
    if (!template) throw new Error(`${key} is not a ready-made workflow`);
    for (const name of [
      'ingredient',
      'workflow',
      'workflowExecution',
      'workflowNodeContinuation',
      'workflowVersion',
    ])
      tables.table(name).length = 0;

    let stored = 0;
    /** A finished Library file. An upload's file is not named after its asset. */
    const store = (
      category: IngredientCategory,
      isUpload = false,
      id = `asset-${++stored}`,
    ): { file: string; id: string; url: string } => {
      const folder =
        {
          [IngredientCategory.IMAGE]: 'images',
          [IngredientCategory.VIDEO]: 'videos',
        }[category as string] ?? 'musics';
      const file = isUpload
        ? `0b7f6c1e-5d1c-4c57-9a53-${String(stored).padStart(12, '0')}`
        : id;
      tables.insert('ingredient', {
        brandId: RUN_BRAND,
        category,
        id,
        organizationId: RUN_ORG,
        s3Key: `ingredients/${folder}/${file}`,
        status: isUpload
          ? IngredientStatus.UPLOADED
          : IngredientStatus.GENERATED,
      });
      return { file, id, url: `${CDN}/${folder}/${file}` };
    };
    /** The Library asset behind each media input, by asset id and by file name. */
    const assets: Record<string, string[]> = {};
    const inputValue = (name: string, type: string, label: string): unknown => {
      const category = {
        audio: IngredientCategory.MUSIC,
        image: IngredientCategory.IMAGE,
        video: IngredientCategory.VIDEO,
      }[type];
      if (category) {
        const isUpload = from === 'uploaded' || from === 'form';
        const asset = store(category, isUpload);
        assets[name] = [asset.id, asset.file];
        return isUpload ? asset.url : asset.id;
      }
      if (type === 'number') return 5;
      if (type === 'json') {
        const { url } = store(IngredientCategory.IMAGE);
        const inputNode = template.nodes?.find(
          ({ data }) => data?.config?.inputName === name,
        );
        const each = (template.edges ?? []).find(
          ({ source, targetHandle }) =>
            source === inputNode?.id && targetHandle === 'items',
        );
        const { itemInputKey } = readRecord(
          template.nodes?.find(({ id }) => id === each?.target)?.data?.config
            ?.parameters,
        );
        if (itemInputKey === 'item') return ['Line 1', 'Line 2'];
        if (each)
          return [1, 2].map((scene) => ({
            imagePrompt: `Picture ${scene}`,
            imageUrl: url,
            motionPrompt: `Motion ${scene}`,
            narration: `Line ${scene}`,
          }));
        // Every field a step reads out of the object, plus a picture.
        return {
          imageUrl: url,
          referenceImage: url,
          ...Object.fromEntries(
            (template.edges ?? []).flatMap(({ source, sourceHandle }) =>
              source === inputNode?.id && sourceHandle
                ? [
                    [
                      sourceHandle,
                      JSON_FIELDS[sourceHandle] ??
                        (IMAGE_FIELD.test(sourceHandle) &&
                        !sourceHandle.endsWith('Prompt')
                          ? url
                          : `Sample ${sourceHandle}`),
                    ],
                  ]
                : [],
            ),
          ),
        };
      }
      return `Sample ${label}`;
    };
    const data: Row = {};
    for (const variable of template.inputVariables ?? []) {
      const { defaultValue, key: name, label, required, type } = variable;
      const isEmpty = isMissingInputValue(defaultValue);
      if (from === 'key' && (!isEmpty || !required || name === 'brandId'))
        continue;
      if (from === 'form' && isEmpty && !required) {
        data[name] = type === 'number' ? undefined : '';
        continue;
      }
      const { options: choices } = readRecord(variable.validation);
      data[name] =
        name === 'brandId'
          ? RUN_BRAND
          : isEmpty
            ? Array.isArray(choices)
              ? choices[0]
              : inputValue(name, type, label)
            : defaultValue;
    }
    Object.assign(data, options.inputs);

    const definition = buildWorkflowVersionDefinition({
      edges: template.edges,
      inputVariables: template.inputVariables,
      nodes: template.nodes,
    } as WorkflowDefinitionInput);
    tables.insert('workflow', {
      brandId,
      id: RUN_WORKFLOW,
      isDeleted: false,
      label: template.name ?? key,
      metadata: {},
      organizationId: RUN_ORG,
      userId: RUN_USER,
    });
    tables.insert('workflowVersion', {
      ...definition,
      id: RUN_VERSION,
      organizationId: RUN_ORG,
      userId: RUN_USER,
      version: 1,
      workflowId: RUN_WORKFLOW,
    });
    const source = await captureWorkflowGenerationAdmissionSource(prisma, {
      actorUserId: RUN_USER,
      organizationId: RUN_ORG,
      selection: { mode: 'full', respectLocks: false },
      trigger: { data, platform: 'manual', type: 'manual' },
      workflowId: RUN_WORKFLOW,
      workflowVersionId: RUN_VERSION,
    });
    if (source?.state !== 'available') throw new Error('Nothing was captured');
    const execution = tables.insert('workflowExecution', {
      generationAdmissionSource: source,
      generationBilling: null,
      id: RUN_EXECUTION,
      isDeleted: false,
      organizationId: RUN_ORG,
    });

    const find = (where: Row) =>
      (
        prisma.ingredient as unknown as {
          findFirst(args: Row): Promise<Row | null>;
        }
      ).findFirst({ where: scopedWhere(RUN_ORG, where) });
    const jobs: CatalogProviderJob[] = [];
    let running = '';
    const config = asConfigService({
      apiUrl: 'https://api.test',
      cdnUrl: 'https://cdn.test',
      ingredientsEndpoint: CDN,
      isAuthorizedMediaDeliveryEnabled: true,
    });
    const helper = new WorkflowEngineExecutorHelperService(
      config,
      {
        createMediaDocumentsInternal: async (document: Row) => {
          // The runner waits for the callback, so the next step finds it done.
          const { id } = store(document.category as IngredientCategory);
          return { ingredientData: { id }, metadataData: { id: `meta-${id}` } };
        },
      } as unknown as SharedService,
      { patch: async () => undefined } as unknown as MetadataService,
      {
        find: async (where: Row) =>
          tables.model('ingredient').findMany({ where }),
        findOne: find,
        findOneSelect: find,
        patch: async () => undefined,
        patchAll: async () => ({ modifiedCount: 1 }),
      } as unknown as IngredientsService,
      {
        createBeforeProviderSubmission: async ({
          provider,
        }: {
          provider: string;
        }) => {
          const { id } = tables.insert('workflowNodeContinuation', {
            organizationId: RUN_ORG,
            provider,
            status: WorkflowNodeContinuationStatus.PENDING_SUBMISSION,
          });
          return { continuationId: id };
        },
        failProviderSubmission: async () => undefined,
        markProviderSubmitted: async () => undefined,
      } as unknown as WorkflowNodeContinuationService,
    );
    const grants = async (_scope: unknown, ids: readonly string[]) =>
      new Map(ids.map((id) => [id, `https://cdn.test/signed/${id}`]));
    const fingerprint = { assetHash: 'a'.repeat(64), sizeBytes: 4_000_000 };
    const plan = new WorkflowMediaProviderPlanService(
      helper,
      createMockLogger(),
      personasServiceStub(),
      new PromptBuilderService(
        createMockLogger(),
        // No organization has written its own prompt template.
        { getPromptByKey: async () => null } as unknown as TemplatesService,
        new ReplicatePromptBuilder(
          asConfigService({ get: () => undefined, isDevelopment: false }),
        ),
        {} as CrunPromptBuilder,
      ),
      {
        copyInS3: async (_source: string, target: string) =>
          `https://storage.test/${target}`,
        fingerprintMedia: async () => fingerprint,
        getPresignedDownloadUrl: async (id: string) =>
          `https://storage.test/${id}?sig=1`,
        getPresignedDownloadUrlForObjectKey: async (name: string) =>
          `https://storage.test/${name}?sig=1`,
        probeMediaFromUrl: async () => ({
          container: 'mp4',
          durationSeconds: 10,
          frameRate: 24,
          height: 1280,
          sizeBytes: fingerprint.sizeBytes,
          width: 720,
        }),
      } as unknown as FilesClientService,
      config,
      {
        issueExecutionUrls: grants,
        issueServerPublish: grants,
      } as unknown as AuthorizedMediaUrlService,
      prisma,
    );
    const byok = {
      lookupApiKeyWithIdentity: async () => undefined,
      resolveApiKey: async () => undefined,
    } as unknown as ByokService;
    const billing = new WorkflowMediaBillingPlanService(
      plan,
      new WorkflowMediaCredentialRouteService(byok),
      prisma,
      new ModelCreditQuoteService({
        findBillablePricingProfile: async (
          modelKey: string,
          organizationId?: string,
          input?: never,
        ) =>
          (input &&
            (await findModelProviderOfferQuote(
              prisma,
              modelKey,
              organizationId,
              input,
            ))) ||
          findModelBillablePricingProfile(prisma, modelKey, organizationId),
        prisma,
      } as unknown as ModelsService),
    );
    const brandAccess = {
      assert: async (_actor: unknown, id: string) => {
        if (id !== RUN_BRAND) throw new Error('Brand access denied');
      },
    } as unknown as BrandAccessService;
    const kinds = generationKindsWithOff();
    let credits = 0;
    await new WorkflowGenerationAdmissionPlanService(
      kinds,
      prisma,
      billing,
      {
        assertRunAffordable: async () => undefined,
        prepareFunding: async (manifest: WorkflowGenerationManifest) => {
          credits = manifest.allocations.reduce(
            (sum, { quote }) => sum + (quote?.credits ?? 0),
            0,
          );
          execution.generationBilling = {
            dispatchClosed: false,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            holdAmount: String(credits),
            manifest,
            manifestHash: quoteSnapshotHash(manifest),
            operations: manifest.allocations.map(({ operationId }) => ({
              operationId,
              phase: 'unclaimed',
            })),
            reservationId: 'reservation-1',
            state: 'funded',
            version: 1,
          };
        },
      } as unknown as WorkflowGenerationBillingService,
      brandAccess,
      {
        estimateCredits: async () => 1,
      } as unknown as WorkflowLipSyncFundingService,
    ).fundExecution(RUN_EXECUTION, RUN_ORG);

    const engine = new WorkflowEngine({
      describeError: describeWorkflowStepError,
      maxConcurrency: 1,
    });
    /** Each step runs in the dispatch scope the graph runner gives it. */
    const scoped =
      (actionId: string, executor: NodeExecutor): NodeExecutor =>
      (node, inputs, context) =>
        runWithWorkflowGenerationDispatch(
          {
            claimId: 'claim-1',
            executionId: RUN_EXECUTION,
            inputs,
            operationId: workflowGenerationOperationId(
              RUN_EXECUTION,
              node.id,
              actionId,
            ),
            organizationId: RUN_ORG,
          },
          () => {
            running = node.id;
            return executor(node, inputs, context);
          },
        );
    const ran: string[] = [];
    const outputs: Record<string, Row> = {};
    const received: Record<string, Row> = {};
    const accept = (provider: string, model: string, input: Row) => {
      jobs.push({ input, model, nodeId: running, provider });
      return `job-${jobs.length}`;
    };
    new WorkflowMediaGenerationExecutorRegistrarService(
      kinds,
      helper,
      createMockLogger(),
      plan,
      undefined,
      {
        runModel: async (model: string, input: Row) =>
          accept('replicate', model, input),
      } as unknown as ReplicateService,
      byok,
      undefined,
      new WorkflowMediaDispatchAdmissionService(billing, prisma, brandAccess),
      new WorkflowVideoDispatchService(
        helper,
        {
          dispatch: async (params: DispatchVideoGenerationParams) => {
            await params.onProviderSubmissionStarted?.();
            const provider = String(params.modelProvider);
            return {
              externalId: accept(
                provider,
                params.model,
                (params.preparedFalDispatch?.input ??
                  params.promptParams) as Row,
              ),
              provider,
            };
          },
        } as unknown as VideoGenerationProviderDispatchService,
        {
          schedule: async () => undefined,
        } as unknown as VideoGenerationPollSchedulerService,
        prisma,
        createMockLogger(),
      ),
    ).register({
      registerExecutor: (actionId: string, executor: NodeExecutor) => {
        if (REAL_ACTIONS.has(actionId))
          engine.registerExecutor(actionId, scoped(actionId, executor));
      },
    } as unknown as WorkflowEngine);
    const promptConstructor = new PromptConstructorExecutor();
    engine.registerExecutor(
      'promptConstructor',
      async (node, inputs, context) =>
        (await promptConstructor.execute({ context, inputs, node })).data,
    );
    // An approved gate passes on what it was shown.
    engine.registerExecutor('reviewGate', async (_node, inputs) => ({
      caption: inputs.get('caption') ?? null,
      media: inputs.get('media') ?? null,
    }));
    const standIns = new Set(
      source.workflow.nodes.flatMap(({ config: { actionId } }) =>
        typeof actionId === 'string' && !REAL_ACTIONS.has(actionId)
          ? [actionId]
          : [],
      ),
    );
    const innerRuns: { inputs: Row; ran: string[]; workflowId: string }[] = [];
    /** Runs a built-in workflow the way `SystemWorkflowRunnerService` does. */
    const runInner = async (
      workflowId: string,
      inputs: Row,
    ): Promise<unknown> => {
      const registered = options.inner?.get(workflowId);
      if (!registered)
        throw new Error(`Unknown system workflow: ${workflowId}`);
      const { definition, resultNodeId } = registered;
      const steps: string[] = [];
      innerRuns.push({ inputs, ran: steps, workflowId });
      for (const node of definition.nodes) {
        const actionId = String(node.data?.config?.actionId);
        if (!STARTS_WORKFLOWS.has(actionId)) registerStandIn(actionId);
      }
      const { workflow } = prepareWorkflowRunGraph(
        new WorkflowEngineConverterService(),
        {
          ...definition,
          id: workflowId,
          organizationId: RUN_ORG,
          userId: RUN_USER,
          versionId: workflowId,
        },
        inputs,
      );
      const result = await engine.execute(workflow, {
        executionId: `${RUN_EXECUTION}/${workflowId}/${innerRuns.length}`,
        maxRetries: 0,
      });
      for (const [id, { error, status: step }] of result.nodeResults) {
        if (error) throw new Error(`${workflowId}/${id}: ${error}`);
        if (step === 'completed') steps.push(id);
      }
      if (result.status !== 'completed')
        throw new Error(
          result.error ?? `Workflow ${workflowId} did not finish`,
        );
      return result.nodeResults.get(resultNodeId)?.output;
    };
    const registerInnerStart = (actionId: string) =>
      engine.registerExecutor(actionId, async (node, inputs, context) => {
        const input = buildActionExecutionInput(node.config, inputs);
        // A registered workflow may run its own steps; the customer's workflow
        // is held to the tenant rules, as `createSystemActionAdmission` does.
        const isRegisteredStep = options.inner
          ?.get(context.workflowId)
          ?.definition.nodes.some(({ id }) => id === node.id);
        const violation = isRegisteredStep
          ? undefined
          : findTenantActionViolation({
              actionId,
              config: node.config,
              input,
              organizationId: RUN_ORG,
            });
        if (violation) throw new Error(violation);
        if (actionId === WORKFLOW_RUN_CHILD_ACTION_ID) {
          const { childWorkflowId, ...values } = input;
          return runInner(String(childWorkflowId), values);
        }
        const each = parseForEachOptions(input);
        const results = [];
        for (const [index, item] of each.items.entries())
          results.push({
            index,
            provenance: {
              executionId: `${RUN_EXECUTION}/${index}`,
              workflowId: each.childWorkflowId,
              workflowLabel: each.childWorkflowId,
            },
            result: await runInner(each.childWorkflowId, {
              ...each.baseInput,
              [each.itemInputKey]: item,
            }),
          });
        return { count: results.length, results };
      });
    const registerStandIn = (actionId: string) =>
      engine.registerExecutor(
        actionId,
        async (node: ExecutableNode, inputs) => {
          ran.push(node.id);
          const input = buildActionExecutionInput(node.config, inputs);
          received[node.id] = input;
          if (actionId === 'workflow.collect-output') {
            outputs[node.id] = input;
            return input;
          }
          const { id, url: video } = store(IngredientCategory.VIDEO);
          return sampleOutput(getActionDefinition(actionId)?.outputSchema, {
            audio: store(IngredientCategory.MUSIC).url,
            id,
            image: store(IngredientCategory.IMAGE).url,
            video,
          });
        },
      );
    for (const actionId of standIns) {
      if (options.inner && STARTS_WORKFLOWS.has(actionId)) {
        for (const start of STARTS_WORKFLOWS) registerInnerStart(start);
      } else registerStandIn(actionId);
    }

    // A provider job leaves its step waiting. Its callback finishes the step and
    // the run goes on from there, with every finished step kept.
    const graph = source.workflow as unknown as ExecutableWorkflow;
    const errors: string[] = [];
    let status = 'running';
    for (let round = 0; status === 'running' && round < 50; round += 1) {
      const result = await engine.execute(graph, {
        executionId: RUN_EXECUTION,
        maxRetries: 0,
      });
      status = result.status;
      if (result.error) errors.push(result.error);
      for (const [id, { error, output, status: step }] of result.nodeResults) {
        if (error) errors.push(`${id}: ${error}`);
        const node = graph.nodes.find((candidate) => candidate.id === id);
        if (!node || (step !== 'completed' && step !== 'running')) continue;
        const { actionId } = node.config;
        node.cachedOutput =
          step === 'running'
            ? buildFinalOutput(String(actionId), output)
            : output;
        if (step === 'running')
          validateActionOutput(String(actionId), node.cachedOutput);
        graph.lockedNodeIds = [...new Set([...graph.lockedNodeIds, id])];
        node.isLocked = true;
      }
    }
    return {
      assets,
      credits,
      errors,
      innerRuns,
      jobs,
      outputs,
      ran,
      received,
      status,
    };
  }

  return { rows: tables.table, start };
}

export const createCatalogRunWorld = traced(
  'createCatalogRunWorld',
  buildCatalogRunWorld,
);
