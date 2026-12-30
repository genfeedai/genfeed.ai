import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { settleIngredientGeneration } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataEntity } from '@api/collections/metadata/entities/metadata.entity';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import type { WorkflowStepChargeService } from '@api/collections/workflows/services/workflow-step-charge.service';
import { escapeLikeWildcards } from '@api/helpers/utils/like-pattern/like-pattern.util';
import { scopedWhere } from '@api/index';
import { FalOutOfCreditError } from '@api/services/integrations/fal/errors/fal-out-of-credit.error';
import { HeyGenSubmissionRejectedError } from '@api/services/integrations/heygen/errors/heygen-submission-rejected.error';
import { isReplicateSubmissionRejected } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import { INGREDIENT_PATH_PATTERN } from '@api/services/media-urls/stored-ingredient-file.util';
import { SharedService } from '@api/shared/services/shared/shared.service';
import { getActionDefinition } from '@genfeedai/actions';
import {
  IngredientCategory,
  IngredientOrigin,
  IngredientStatus,
  MetadataExtension,
  TransformationCategory,
} from '@genfeedai/contracts';
import {
  type ActionContractJsonSchema,
  compileActionContract,
  type ExecutableNode,
  type ExecutionContext,
  type INodeExecutor,
  type NodeExecutor,
} from '@genfeedai/workflows/engine';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable, Optional } from '@nestjs/common';

/** A storage uuid is long; a short id is never matched against a key suffix. */
const STORAGE_KEY_ID_MIN_LENGTH = 20;

const INGREDIENT_URL_ID_PATTERN =
  /\/(?:images|videos|musics|audios|avatars|voices)\/([^/?#]+)(?:[/?#]|$)/i;
const WHITESPACE_RUNS_PATTERN = /\s+/g;
const LEADING_HASH_PATTERN = /^#/;
const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const EDGE_HYPHENS_PATTERN = /^-+|-+$/g;
const OBJECT_ID_PATTERN = /^[a-f\d]{24}$/i;
const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:\/\//i;

export interface PendingWorkflowOutput {
  ingredientId: string;
  metadataId: string;
}

@Traced()
@Injectable()
export class WorkflowEngineExecutorHelperService {
  constructor(
    private readonly configService: ConfigService,
    @Optional() private readonly sharedService?: SharedService,
    @Optional() private readonly metadataService?: MetadataService,
    @Optional() private readonly ingredientsService?: IngredientsService,
    @Optional()
    private readonly continuationService?: WorkflowNodeContinuationService,
  ) {}

  wrapEngineExecutor(executor: INodeExecutor): NodeExecutor {
    return async (node, inputs, context) => {
      const result = await executor.execute({ context, inputs, node });

      return result.data;
    };
  }

  /**
   * Charges the step's fixed price once per finished run of the executor. The
   * engine rejects a malformed output only after this returns, so it is checked
   * here too: a step that fails that way is not charged.
   */
  wrapChargedExecutor(
    executor: INodeExecutor,
    actionId: 'iterativeSeoRefine' | 'talkingHeadScript',
    stepCharge: WorkflowStepChargeService | undefined,
  ): NodeExecutor {
    const execute = this.wrapEngineExecutor(executor);
    const action = getActionDefinition(actionId);
    if (!action) throw new Error(`Unknown Genfeed action: ${actionId}`);
    const contract = compileActionContract(actionId, {
      inputSchema: action.inputSchema as ActionContractJsonSchema,
      outputSchema: action.outputSchema as ActionContractJsonSchema,
    });
    return async (node, inputs, context) => {
      if (!stepCharge) throw new Error(`Charging ${actionId} is unavailable`);
      return stepCharge.run(
        actionId,
        {
          brandId: context.brandId ?? undefined,
          executionId: context.executionId ?? context.runId,
          nodeId: node.id,
          organizationId: context.organizationId,
          userId: context.userId,
        },
        async () => {
          const output = await execute(node, inputs, context);
          contract.validateOutput(output, {
            nodeId: node.id,
            runId: context.runId,
            workflowId: context.workflowId,
            workflowVersionId: context.workflowVersionId,
          });
          return output;
        },
      );
    };
  }

  getRequiredStringInput(inputs: Map<string, unknown>, key: string): string {
    const value = inputs.get(key);
    if (typeof value === 'string' && value.trim().length > 0) {
      return value;
    }

    throw new Error(`Missing required input: ${key}`);
  }

  getOptionalStringInput(
    inputs: Map<string, unknown>,
    key: string,
  ): string | undefined {
    const value = inputs.get(key);

    return typeof value === 'string' && value.trim().length > 0
      ? value
      : undefined;
  }

  getAspectRatioConfig(value: unknown): '9:16' | '16:9' | '1:1' {
    if (value === '16:9' || value === '1:1') {
      return value;
    }

    return '9:16';
  }

  getRequiredBrandId(node: ExecutableNode): string {
    return this.requireBrandId(
      this.readConfigString(node.config, 'brandId'),
      node.type,
    );
  }

  getVideoResultInput(inputs: Map<string, unknown>, key: string): unknown {
    if (!inputs.has(key)) {
      throw new Error(`Missing required input: ${key}`);
    }

    return inputs.get(key);
  }

  getOptionalNumberConfig(
    config: Record<string, unknown>,
    key: string,
    fallback: number,
  ): number {
    const value = config[key];
    return typeof value === 'number' ? value : fallback;
  }

  async createWorkflowOutputIngredient(args: {
    brandId: string;
    category: IngredientCategory;
    extension: MetadataExtension;
    organizationId: string;
    userId: string;
    generationPrompt?: string;
    generationSource?: string;
    model?: string;
    negativePrompt?: string;
    parentIngredientId?: string;
    personaId?: string | null;
    providerData?: Record<string, unknown>;
    references?: Array<string | undefined>;
    transformations?: TransformationCategory[];
    externalId?: string | null;
  }): Promise<PendingWorkflowOutput> {
    if (
      !this.sharedService ||
      !this.metadataService ||
      !this.ingredientsService
    ) {
      throw new Error(
        'Workflow output persistence dependencies are not available',
      );
    }

    const { ingredientData, metadataData } =
      await this.sharedService.createMediaDocumentsInternal({
        origin: IngredientOrigin.GENERATED,
        brandId: args.brandId,
        category: args.category,
        extension: args.extension,
        generationPrompt: args.generationPrompt,
        generationSource: args.generationSource,
        model: args.model,
        negativePrompt: args.negativePrompt,
        organizationId: args.organizationId,
        parentId: args.parentIngredientId || undefined,
        personaId: args.personaId,
        providerData: args.providerData,
        sourceIds: (args.references ?? []).filter(
          (reference): reference is string => typeof reference === 'string',
        ),
        status: IngredientStatus.PROCESSING,
        userId: args.userId,
      });

    const ingredientId = ingredientData.id.toString();
    const metadataId = metadataData.id.toString();

    if (args.externalId) {
      await this.metadataService.patch(
        metadataId,
        new MetadataEntity({
          externalId: args.externalId,
        }),
      );
    }

    if (args.transformations && args.transformations.length > 0) {
      await this.ingredientsService.patch(ingredientId, {
        transformations: args.transformations,
      });
    }

    return { ingredientId, metadataId };
  }

  async createAndLinkProcessingOutput(args: {
    output: Parameters<
      WorkflowEngineExecutorHelperService['createWorkflowOutputIngredient']
    >[0];
    continuation: {
      actionId: string;
      context: ExecutionContext;
      isByok?: boolean;
      node: ExecutableNode;
      provider: string;
    };
    runProvider: (
      ingredientId: string,
      continuationId: string,
    ) => Promise<
      | string
      | {
          externalId: string;
          /** The supplier that took the job, when not the planned one. */
          provider?: string;
          completionQuantities?: {
            width?: number;
            height?: number;
            duration?: number;
          };
        }
    >;
    /** Whether a failed run provably left no provider job behind. */
    isRejected?: (error: unknown) => boolean;
    /** Runs only after durable provider acceptance. */
    onProviderAccepted?: (
      output: PendingWorkflowOutput,
      continuationId: string,
    ) => Promise<void>;
    resultUrl: (ingredientId: string) => string;
  }): Promise<PendingWorkflowOutput> {
    if (!this.metadataService) {
      throw new Error(
        'Workflow output persistence dependencies are not available',
      );
    }

    const pendingOutput = await this.createWorkflowOutputIngredient(
      args.output,
    );
    const continuation = await this.createProviderContinuation({
      ...args.continuation,
      model: args.output.model,
      ingredientId: pendingOutput.ingredientId,
    });
    let externalId: string;
    let externalProvider = args.continuation.provider;
    let completionQuantities:
      | { width?: number; height?: number; duration?: number }
      | undefined;
    try {
      const accepted = await args.runProvider(
        pendingOutput.ingredientId,
        continuation.continuationId,
      );
      externalId =
        typeof accepted === 'string' ? accepted : accepted.externalId;
      completionQuantities =
        typeof accepted === 'string'
          ? undefined
          : accepted.completionQuantities;
      if (typeof accepted !== 'string' && accepted.provider)
        externalProvider = accepted.provider;
    } catch (error: unknown) {
      const isRejected = args.isRejected
        ? args.isRejected(error)
        : isReplicateSubmissionRejected(error) ||
          error instanceof FalOutOfCreditError ||
          error instanceof HeyGenSubmissionRejectedError;
      if (isRejected) {
        await this.failProviderContinuationSubmission({
          continuationId: continuation.continuationId,
          error: error instanceof Error ? error.message : String(error),
          organizationId: args.continuation.context.organizationId,
        });
      }
      throw error;
    }

    // A successful provider result is acceptance evidence. Failure to persist
    // its identity must leave the original submission intent recoverable.
    await this.markProviderContinuationSubmitted({
      continuationId: continuation.continuationId,
      externalId,
      ...(completionQuantities ? { completionQuantities } : {}),
      organizationId: args.continuation.context.organizationId,
    });

    // Callback routing is continuation-owned. This denormalized provider id is
    // retained for media discovery, but it must not turn accepted provider
    // work into a failed workflow if the callback can still finalize by the
    // immutable continuation/ingredient identity. The stuck-ingredient cron
    // spares accepted video work only when it can read both id and provider.
    await this.metadataService
      .patch(
        pendingOutput.metadataId,
        new MetadataEntity({
          externalId,
          externalProvider,
          result: args.resultUrl(pendingOutput.ingredientId),
        }),
      )
      .catch(() => undefined);

    await args.onProviderAccepted?.(pendingOutput, continuation.continuationId);

    return pendingOutput;
  }

  async createProviderContinuation(input: {
    model?: string;
    actionId: string;
    context: ExecutionContext;
    ingredientId: string;
    isByok?: boolean;
    node: ExecutableNode;
    provider: string;
  }): Promise<{ continuationId: string }> {
    if (!this.continuationService || !input.context.executionId) {
      throw new Error(
        `Provider-callback action ${input.actionId} requires a durable workflow execution`,
      );
    }

    return this.continuationService.createBeforeProviderSubmission({
      model: input.model,
      actionId: input.actionId,
      executionId: input.context.executionId,
      ingredientId: input.ingredientId,
      isByok: input.isByok,
      nodeId: input.node.id,
      organizationId: input.context.organizationId,
      provider: input.provider,
      workflowVersionId: input.context.workflowVersionId,
    });
  }

  async markProviderContinuationSubmitted(input: {
    continuationId: string;
    externalId: string;
    organizationId: string;
    completionQuantities?: {
      width?: number;
      height?: number;
      duration?: number;
    };
  }): Promise<void> {
    if (!this.continuationService) {
      throw new Error('Workflow continuation service is not available');
    }
    await this.continuationService.markProviderSubmitted(input);
  }

  async recordFalOutputMeasurement(
    input: Parameters<
      WorkflowNodeContinuationService['recordFalOutputMeasurement']
    >[0],
  ): Promise<void> {
    if (!this.continuationService)
      throw new Error('Workflow continuation service is not available');
    await this.continuationService.recordFalOutputMeasurement(input);
  }

  async failProviderContinuationSubmission(input: {
    continuationId: string;
    error: string;
    organizationId: string;
  }): Promise<void> {
    if (!this.continuationService) {
      throw new Error('Workflow continuation service is not available');
    }
    await this.continuationService.failProviderSubmission(input);
  }

  async patchMetadata(
    metadataId: string,
    metadata: MetadataEntity,
  ): Promise<void> {
    if (!this.metadataService) {
      throw new Error(
        'Workflow output persistence dependencies are not available',
      );
    }

    await this.metadataService.patch(metadataId, metadata);
  }

  /**
   * Marks a workflow output generated while it is still generating (#9735).
   * An output the user cancelled meanwhile stays as it is, and the node fails
   * with a conflict instead of reporting it generated.
   */
  async completeOutput(
    ingredientId: string,
    organizationId: string,
    data: Record<string, unknown> = {},
  ): Promise<void> {
    const isSettled = await settleIngredientGeneration(
      this.requireIngredientsService(),
      {
        data,
        id: ingredientId,
        organizationId,
        to: IngredientStatus.GENERATED,
      },
    );
    if (!isSettled) {
      throw new ConflictException(
        'The generation was stopped before it finished',
      );
    }
  }

  /** Fails a workflow output that is still generating; a settled one stays. */
  async failOutput(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    await settleIngredientGeneration(this.requireIngredientsService(), {
      id: ingredientId,
      organizationId,
      to: IngredientStatus.FAILED,
    });
  }

  private requireIngredientsService(): IngredientsService {
    if (!this.ingredientsService) {
      throw new Error(
        'Workflow output persistence dependencies are not available',
      );
    }
    return this.ingredientsService;
  }

  requireBrandId(configuredBrandId: unknown, nodeType: string): string {
    if (typeof configuredBrandId === 'string' && configuredBrandId.length > 0) {
      return configuredBrandId;
    }

    throw new Error(`${nodeType} requires a brandId in node config`);
  }

  async resolveBrandIdFromInputOrFail(
    configuredBrandId: string | undefined,
    source: unknown,
    nodeType: string,
    organizationId: string,
  ): Promise<string> {
    if (configuredBrandId) {
      return configuredBrandId;
    }

    const sourceIngredientId = this.extractIngredientId(source);
    if (sourceIngredientId) {
      const sourceIngredient = await this.findMediaRecord(
        sourceIngredientId,
        organizationId,
      );

      // Read the scalar FK (`brandId`) — the Mongo-era `brand` alias is
      // undefined on Prisma rows. See docs/identity-resolution.md.
      const sourceBrandId = sourceIngredient?.brandId;
      if (typeof sourceBrandId === 'string' && sourceBrandId.length > 0) {
        return sourceBrandId;
      }
    }

    throw new Error(
      `${nodeType} requires a brandId or source ingredient brand`,
    );
  }

  /** Library asset id carried by a node input (URL, record or bare id). */
  requireMediaAssetId(value: unknown): string {
    const id =
      this.extractIngredientId(value) ??
      (typeof value === 'string' && !value.includes('/') ? value : undefined);
    if (!id) {
      throw new Error(
        'Select a saved Library media asset before running this node',
      );
    }
    return id;
  }

  /**
   * The Library asset a node input names. A media URL names the stored file
   * (`ingredients/videos/<uuid>`), and for an upload that uuid is not the asset
   * id, so a long id also matches the asset whose storage key ends with it. An
   * id match wins; a file name that two assets store is refused.
   */
  private async findMediaRecord(id: string, organizationId: string) {
    if (!this.ingredientsService) {
      return null;
    }
    const exact = await this.ingredientsService.findOneSelect(
      { id, organizationId, isDeleted: false },
      { brandId: true, category: true, id: true, s3Key: true, status: true },
    );
    if (exact || id.length < STORAGE_KEY_ID_MIN_LENGTH) {
      return exact;
    }
    const stored = await this.ingredientsService.find({
      organizationId,
      isDeleted: false,
      s3Key: { endsWith: `/${escapeLikeWildcards(id)}` },
    });
    if (stored.length > 1) {
      throw new Error(
        'Media asset is ambiguous: more than one Library asset stores this file',
      );
    }
    return stored[0] ?? null;
  }

  /**
   * The Library asset id behind a node input, found by id or stored file. A
   * name no asset answers to is returned as is, for the caller's own check.
   */
  async resolveMediaAssetId(
    value: unknown,
    organizationId: string,
  ): Promise<string> {
    const id = this.requireMediaAssetId(value);
    const asset = await this.findMediaRecord(id, organizationId);
    return asset ? String(asset.id) : id;
  }

  /**
   * The unsigned link to the file a video asset stores, for when authorized
   * delivery is off. An upload's file is not named after its asset id.
   */
  async buildStoredVideoUrl(
    assetId: string,
    organizationId: string,
  ): Promise<string> {
    const asset = await this.findMediaRecord(assetId, organizationId);
    const stored = asset?.s3Key?.match(INGREDIENT_PATH_PATTERN);
    return stored
      ? this.buildIngredientUrl(stored[2], stored[1])
      : this.buildVideoIngredientUrl(assetId);
  }

  async requireMediaAsset(
    value: unknown,
    organizationId: string,
    categories: readonly IngredientCategory[],
  ): Promise<{
    id: string;
    brandId: string;
    category: IngredientCategory;
    objectKey?: string;
    storageKey: string;
    storageType: string;
  }> {
    const id = this.requireMediaAssetId(value);
    if (!this.ingredientsService) {
      throw new Error(
        'Select a saved Library media asset before running this node',
      );
    }
    const asset = await this.findMediaRecord(id, organizationId);
    if (
      !asset ||
      !categories.includes(asset.category as IngredientCategory) ||
      !(
        [
          IngredientStatus.GENERATED,
          IngredientStatus.UPLOADED,
          IngredientStatus.VALIDATED,
        ].includes(asset.status as IngredientStatus) ||
        (asset.status === IngredientStatus.DRAFT &&
          typeof asset.s3Key === 'string' &&
          asset.s3Key.trim().length > 0)
      ) ||
      !asset.brandId
    ) {
      throw new Error(
        'Media asset is unavailable, unfinished, or has an incompatible type',
      );
    }
    const stored =
      typeof asset.s3Key === 'string'
        ? asset.s3Key.match(INGREDIENT_PATH_PATTERN)
        : null;
    if (this.configService.isAuthorizedMediaDeliveryEnabled && !stored) {
      throw new Error('Media asset has no trusted stored object key');
    }
    const storageType =
      stored?.[1] ??
      (
        {
          [IngredientCategory.VIDEO]: 'videos',
          [IngredientCategory.IMAGE]: 'images',
          [IngredientCategory.AVATAR]: 'avatars',
          [IngredientCategory.MUSIC]: 'musics',
          [IngredientCategory.VOICE]: 'voices',
          [IngredientCategory.AUDIO]: 'audios',
        } as Partial<Record<IngredientCategory, string>>
      )[asset.category as IngredientCategory];
    if (
      !storageType ||
      !['videos', 'images', 'avatars', 'musics', 'voices', 'audios'].includes(
        storageType,
      )
    ) {
      throw new Error('Media asset has an unsupported storage location');
    }
    const assetId = String(asset.id);
    return {
      id: assetId,
      brandId: asset.brandId,
      category: asset.category as IngredientCategory,
      ...(stored ? { objectKey: stored[0] } : {}),
      storageKey: stored?.[2] ?? assetId,
      storageType,
    };
  }

  /** The format a Library asset is stored in, or undefined when it is unknown. */
  async findStoredExtension(
    ingredientId: string,
    organizationId: string,
  ): Promise<string | undefined> {
    const asset = await this.ingredientsService?.findOne(
      scopedWhere(organizationId, { id: ingredientId }),
      [{ path: 'metadata', select: ['extension'] }],
    );
    return asset?.metadata?.extension ?? undefined;
  }

  resolveMediaOutputCategory(mediaValue: unknown): IngredientCategory {
    const mediaUrl =
      typeof mediaValue === 'string'
        ? mediaValue
        : (this.extractMediaUrl(mediaValue) ?? '');

    if (
      mediaUrl.includes('/videos/') ||
      mediaUrl.includes('.mp4') ||
      mediaUrl.includes('.mov') ||
      mediaUrl.includes('.webm')
    ) {
      return IngredientCategory.VIDEO;
    }

    return IngredientCategory.IMAGE;
  }

  /**
   * True when the id is a live Library asset of this organization. A Library
   * media URL names the stored file (`ingredients/images/<uuid>`), and for an
   * upload that uuid is not the asset id, so a long id also matches the
   * asset whose storage key ends with it.
   */
  async hasOrganizationAsset(
    id: string,
    organizationId: string,
  ): Promise<boolean> {
    if (!this.ingredientsService) {
      return false;
    }
    return Boolean(
      await this.ingredientsService.findOne(
        scopedWhere(organizationId, {
          OR: [
            { id },
            ...(id.length >= STORAGE_KEY_ID_MIN_LENGTH
              ? [{ s3Key: { endsWith: `/${escapeLikeWildcards(id)}` } }]
              : []),
          ],
        }),
      ),
    );
  }

  extractIngredientId(value: unknown): string | undefined {
    if (typeof value === 'string') {
      const match = value.match(INGREDIENT_URL_ID_PATTERN);
      return match?.[1];
    }

    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if (typeof record.id === 'string') {
        return record.id;
      }

      for (const key of ['video', 'music', 'audio']) {
        const nested = record[key];
        if (nested && typeof nested === 'object') {
          const nestedRecord = nested as Record<string, unknown>;
          if (typeof nestedRecord.id === 'string') {
            return nestedRecord.id;
          }
        }
      }
    }

    return undefined;
  }

  extractMusicIngredientId(value: unknown): string | undefined {
    if (value && typeof value === 'object') {
      const record = value as Record<string, unknown>;
      if (typeof record.musicIngredientId === 'string') {
        return record.musicIngredientId;
      }
    }

    return undefined;
  }

  /** The link saved in a media input node, if it has one. */
  readSavedMediaUrl(node: ExecutableNode): string | undefined {
    const linkField =
      this.readConfigString(node.config, 'source') === 'url'
        ? 'url'
        : 'selectedResolvedUrl';
    return (
      this.readConfigString(node.config, 'resolvedUrl') ??
      this.readConfigString(node.config, linkField)
    );
  }

  resolveConfiguredMediaInput(
    node: ExecutableNode,
    defaultCategory: 'image' | 'video',
  ): string {
    const source = this.readConfigString(node.config, 'source') ?? 'library';
    const savedUrl = this.readSavedMediaUrl(node);
    if (savedUrl) return savedUrl;

    const itemId = this.readConfigString(node.config, 'itemId');
    if (!itemId) {
      throw new Error(`${node.type} requires a selected media URL or itemId`);
    }

    const itemCategory =
      this.readConfigString(node.config, 'itemCategory') ?? defaultCategory;

    return this.buildMediaItemUrl(itemId, itemCategory, source);
  }

  /** The stable, unsigned URL of a Library asset. */
  buildIngredientUrl(ingredientId: string, segment: string): string {
    return `${this.configService.ingredientsEndpoint}/${segment}/${ingredientId}`;
  }

  buildMusicIngredientUrl(ingredientId: string): string {
    return this.buildIngredientUrl(ingredientId, 'musics');
  }

  buildMediaIngredientUrl(
    ingredientId: string,
    category: IngredientCategory,
  ): string {
    if (category === IngredientCategory.VIDEO) {
      return this.buildVideoIngredientUrl(ingredientId);
    }

    return this.buildImageIngredientUrl(ingredientId);
  }

  buildImageIngredientUrl(ingredientId: string): string {
    return this.buildIngredientUrl(ingredientId, 'images');
  }

  buildVideoIngredientUrl(ingredientId: string): string {
    return this.buildIngredientUrl(ingredientId, 'videos');
  }

  buildReferenceAssetUrl(assetId: string): string {
    return `${this.configService.cdnUrl}/references/${assetId}`;
  }

  buildMediaItemUrl(
    itemId: string,
    itemCategory: string,
    source: string,
  ): string {
    if (source === 'brand-references' || itemCategory === 'reference') {
      return this.buildReferenceAssetUrl(itemId);
    }

    if (itemCategory === 'video') {
      return this.buildVideoIngredientUrl(itemId);
    }

    return this.buildImageIngredientUrl(itemId);
  }

  getRequiredJobOutputPath(result: unknown): string {
    if (result && typeof result === 'object') {
      const outputPath = (result as Record<string, unknown>).outputPath;

      if (typeof outputPath === 'string' && outputPath.length > 0) {
        return outputPath;
      }
    }

    throw new Error('Caption job completed without an outputPath');
  }

  getDocumentId(document: unknown): string | undefined {
    if (!document || typeof document !== 'object') {
      return undefined;
    }

    const id = (document as { id?: { toString(): string } | string }).id;
    if (typeof id === 'string') {
      return id;
    }

    if (id && typeof id === 'object' && 'toString' in id) {
      return id.toString();
    }

    return undefined;
  }

  extractMediaUrl(value: unknown): string | undefined {
    if (typeof value === 'string') {
      return value;
    }

    if (!value || typeof value !== 'object') {
      return undefined;
    }

    const record = value as Record<string, unknown>;
    const candidates = [
      record.mediaUrl,
      record.imageUrl,
      record.videoUrl,
      record.audioUrl,
      (record.video as Record<string, unknown> | undefined)?.videoUrl,
    ];

    return candidates.find(
      (candidate): candidate is string =>
        typeof candidate === 'string' && candidate.length > 0,
    );
  }

  readConfigString(
    config: Record<string, unknown> | undefined,
    key: string,
  ): string | undefined {
    const value = config?.[key];
    return typeof value === 'string' ? value : undefined;
  }

  buildPostLabel(description: string): string {
    const normalized = description.replace(WHITESPACE_RUNS_PATTERN, ' ').trim();
    if (normalized.length <= 60) {
      return normalized;
    }

    return `${normalized.slice(0, 57).trimEnd()}...`;
  }

  buildHashtag(value: string): string {
    const normalized = value
      .trim()
      .replace(LEADING_HASH_PATTERN, '')
      .toLowerCase()
      .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
      .replace(EDGE_HYPHENS_PATTERN, '');

    return normalized ? `#${normalized}` : '#trend';
  }

  extractPublishIngredientIds(media: unknown): string[] {
    if (Array.isArray(media)) {
      return media
        .flatMap((item) => this.extractPublishIngredientIds(item))
        .filter((id, index, ids) => ids.indexOf(id) === index);
    }

    if (typeof media === 'string') {
      return this.isPublishIngredientReference(media) ? [media] : [];
    }

    if (!media || typeof media !== 'object') {
      return [];
    }

    const record = media as Record<string, unknown>;
    const candidates = [
      record.id,
      record.id,
      record.ingredientId,
      record.url,
      record.src,
      record.secureUrl,
      record.videoUrl,
      record.imageUrl,
    ];

    return candidates
      .filter((candidate): candidate is string => typeof candidate === 'string')
      .filter((candidate) => this.isPublishIngredientReference(candidate));
  }

  private isEntityId(value: string): boolean {
    return OBJECT_ID_PATTERN.test(value);
  }

  private isPublishIngredientReference(value: string): boolean {
    return this.isEntityId(value) || HTTP_PROTOCOL_PREFIX_PATTERN.test(value);
  }
}
