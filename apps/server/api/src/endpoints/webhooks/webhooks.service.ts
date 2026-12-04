import { BRAND_ASSET_CACHE_TAGS } from '@api/collections/assets/constants/asset-cache-tags.constant';
import {
  ASSET_ORIGIN_GENERATED,
  ASSET_ORIGIN_GENERATION_PENDING,
} from '@api/collections/assets/constants/asset-origin.constant';
import { AssetsService } from '@api/collections/assets/services/assets.service';
import {
  brandKitSlotWhere,
  isBrandKitSlotCategory,
  resolveBrandKitSlot,
  toBrandKitSlot,
} from '@api/collections/assets/utils/brand-kit-slot.util';
import { INGREDIENT_PROCESSING_TIMEOUT_ERROR } from '@api/collections/ingredients/constants/processing-timeout.constants';
import { type IngredientDocument } from '@api/collections/ingredients/schemas/ingredient.schema';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { transitionIngredientStatus } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { ActivityUpdateService } from '@api/endpoints/webhooks/services/activity-update.service';
import { AutoMergeService } from '@api/endpoints/webhooks/services/auto-merge.service';
import { MediaUploadService } from '@api/endpoints/webhooks/services/media-upload.service';
import { MetadataLookupService } from '@api/endpoints/webhooks/services/metadata-lookup.service';
import { PostProcessingOrchestratorService } from '@api/endpoints/webhooks/services/post-processing-orchestrator.service';
import { WebhookGenerationSettlementService } from '@api/endpoints/webhooks/services/webhook-generation-settlement.service';
import { extractUserIds } from '@api/helpers/utils/user-extraction/user-extraction.util';
import { validateRoomMatch } from '@api/helpers/utils/websocket-room/websocket-room.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  AssetCategory,
  AssetParent,
  BrandKitSlot,
  categoryToMediaType,
  categoryToPlural,
  FileInputType,
  IngredientCategory,
  IngredientStatus,
  normalizeCategory,
} from '@genfeedai/contracts';
import { getBrandKitPlatformSlotSpec } from '@genfeedai/contracts/constants';
import type { IFileMetadata } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { Injectable } from '@nestjs/common';

export interface StoredMediaFinalizationObserver {
  beforeFinalize(uploadMetadata: IFileMetadata): Promise<void>;
}

@Traced()
@Injectable()
export class WebhooksService {
  private readonly constructorName: string = String(this.constructor.name);

  private async markMediaGenerated(
    ingredientId: string,
    organizationId: string | null | undefined,
    uploadMetadata: IFileMetadata,
    providerFinishedAt: Date,
  ): Promise<boolean> {
    // The object key is the stored identity; the URL is derived on read.
    const s3Key =
      typeof uploadMetadata.s3Key === 'string'
        ? uploadMetadata.s3Key
        : undefined;

    return transitionIngredientStatus(this.ingredientsService, {
      data: {
        generationProviderFinishedAt: providerFinishedAt,
        ...(s3Key ? { s3Key } : {}),
      },
      from: IngredientStatus.PROCESSING,
      id: ingredientId,
      organizationId,
      to: IngredientStatus.GENERATED,
    });
  }

  constructor(
    private readonly activityUpdateService: ActivityUpdateService,
    private readonly assetsService: AssetsService,
    private readonly autoMergeService: AutoMergeService,
    private readonly cacheService: CacheService,
    private readonly configService: ConfigService,
    private readonly filesClientService: FilesClientService,
    private readonly generationSettlement: WebhookGenerationSettlementService,
    private readonly ingredientsService: IngredientsService,
    private readonly loggerService: LoggerService,
    private readonly mediaUploadService: MediaUploadService,
    private readonly metadataLookupService: MetadataLookupService,
    private readonly metadataService: MetadataService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly postProcessingOrchestrator: PostProcessingOrchestratorService,
    private readonly websocketService: NotificationsPublisherService,
  ) {}

  async processMediaFromWebhook(
    integration: string,
    category: IngredientCategory | string,
    externalId: string,
    url: string,
  ) {
    const logContext = `${this.constructorName} processMediaFromWebhook`;
    const categoryValue = normalizeCategory(category);

    // 1. Metadata + ingredient lookup
    const { metadata, ingredient: rawIngredient } =
      await this.metadataLookupService.lookupMetadataAndIngredient(
        externalId,
        categoryValue,
        url,
        integration,
      );

    this.loggerService.log(
      `${logContext} processing ${categoryValue} from ${integration}`,
      { externalId, url },
    );

    const ingredientId = rawIngredient.id;
    const metadataId = metadata.id;

    if (!ingredientId || !metadataId) {
      throw new Error('Webhook lookup returned records without stable ids');
    }

    await this.finalizeWebhookMedia({
      categoryValue,
      externalId,
      ingredientId,
      integration,
      metadataId,
      url,
    });
  }

  async processMediaForIngredient(
    ingredientId: string,
    category: IngredientCategory | string,
    url: string,
    externalId?: string,
    observer?: StoredMediaFinalizationObserver,
    /** Clip seconds the provider billed, for per-second settlement. */
    providerDurationSeconds?: number,
  ): Promise<void> {
    const categoryValue = normalizeCategory(category);
    const ingredient = await this.ingredientsService.findOne({
      id: ingredientId,
    });

    if (!ingredient) {
      throw new Error(`Ingredient ${ingredientId} not found`);
    }

    const metadataId = ingredient.metadataId;

    if (!metadataId) {
      throw new Error(
        `Ingredient ${ingredientId} is missing metadata and cannot be finalized`,
      );
    }

    await this.finalizeWebhookMedia({
      categoryValue,
      externalId,
      ingredientId,
      initialIngredient: ingredient,
      integration: 'direct',
      metadataId,
      observer,
      providerDurationSeconds,
      url,
    });
  }

  /**
   * Puts an ingredient the stuck-ingredient cron failed back in PROCESSING so a
   * late successful provider result can finalize it. Only the cron's own
   * timeout marker qualifies; a provider-confirmed failure never reopens.
   */
  private async reopenTimedOutGeneration(
    ingredient: NonNullable<Awaited<ReturnType<IngredientsService['findOne']>>>,
  ): Promise<boolean> {
    if (
      ingredient.status !== IngredientStatus.FAILED ||
      ingredient.generationError !== INGREDIENT_PROCESSING_TIMEOUT_ERROR
    ) {
      return false;
    }

    return transitionIngredientStatus(this.ingredientsService, {
      data: { generationError: null },
      from: IngredientStatus.FAILED,
      id: ingredient.id.toString(),
      match: { generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR },
      organizationId: ingredient.organizationId,
      to: IngredientStatus.PROCESSING,
    });
  }

  private async finalizeWebhookMedia(input: {
    categoryValue: IngredientCategory;
    ingredientId: string;
    initialIngredient?: NonNullable<
      Awaited<ReturnType<IngredientsService['findOne']>>
    >;
    metadataId: string;
    url: string;
    integration: string;
    externalId?: string;
    observer?: StoredMediaFinalizationObserver;
    providerDurationSeconds?: number;
  }): Promise<void> {
    const logContext = `${this.constructorName} finalizeWebhookMedia`;
    // The provider's answer is in hand now; the upload below is our own time.
    const providerFinishedAt = new Date();

    const current =
      input.initialIngredient ??
      (await this.ingredientsService.findOne({
        id: input.ingredientId,
      }));
    if (current && (await this.reopenTimedOutGeneration(current))) {
      this.loggerService.log(
        `${logContext} provider finished after the processing timeout, recovering`,
        { ingredientId: input.ingredientId },
      );
    } else if (!current || current.status !== IngredientStatus.PROCESSING) {
      this.loggerService.log(
        `${logContext} skipping finalize — generation is no longer in progress`,
        {
          ingredientId: input.ingredientId,
          status: current?.status ?? null,
        },
      );
      return;
    }

    await this.metadataService.patch(input.metadataId, {
      ...(input.externalId ? { externalId: input.externalId } : {}),
      result: input.url,
    });

    // 2. S3 upload + dimension update
    const uploadMetadata =
      await this.mediaUploadService.uploadAndUpdateMetadata(
        input.ingredientId,
        input.categoryValue,
        input.url,
        input.metadataId,
        input.externalId,
      );

    // Server callers can verify the stored bytes before any success or billing transition.
    await input.observer?.beforeFinalize(uploadMetadata);

    // Re-populate the user after patch to preserve the canonical relation.
    const [ingredient, metadata] = await Promise.all([
      this.ingredientsService.findOne({
        id: input.ingredientId,
      }),
      this.metadataService.findOne({
        id: input.metadataId,
      }),
    ]);

    if (!ingredient) {
      this.loggerService.error(
        `${logContext} ingredient not found after patch`,
        {
          ingredientId: input.ingredientId,
        },
      );
      throw new Error('Ingredient not found after patch');
    }

    if (ingredient.status !== IngredientStatus.PROCESSING) {
      this.loggerService.log(
        `${logContext} skipping generated status — generation is no longer in progress`,
        {
          ingredientId: input.ingredientId,
          status: ingredient.status,
        },
      );
      return;
    }

    // 3. Mark ingredient as GENERATED, then settle the credits that paid for it
    const completed = await this.markMediaGenerated(
      input.ingredientId,
      ingredient.organizationId,
      uploadMetadata,
      providerFinishedAt,
    );
    if (!completed) return;
    await this.generationSettlement.settleOutput(
      input.ingredientId,
      ingredient.organizationId,
      input.providerDurationSeconds,
    );

    await this.notifyMediaGenerated(input, ingredient, metadata);
  }

  private async notifyMediaGenerated(
    input: Parameters<WebhooksService['finalizeWebhookMedia']>[0],
    ingredient: NonNullable<Awaited<ReturnType<IngredientsService['findOne']>>>,
    metadata: Awaited<ReturnType<MetadataService['findOne']>>,
  ): Promise<void> {
    const logContext = `${this.constructorName} notifyMediaGenerated`;
    // 3.5 Vendor-cost ledger row from the realized output (fire-and-forget;
    // the service swallows every failure so it can never break finalization).
    const generationMetadata = metadata as {
      duration?: number;
      height?: number;
      model?: string;
      width?: number;
    } | null;
    void this.generationSettlement.recordGenerationCost({
      brandId: ingredient.brandId ?? null,
      category: input.categoryValue,
      durationSeconds: generationMetadata?.duration ?? null,
      height: generationMetadata?.height ?? null,
      ingredientId: input.ingredientId,
      modelKey: generationMetadata?.model ?? null,
      organizationId: ingredient.organizationId ?? null,
      width: generationMetadata?.width ?? null,
    });

    // 4. Post-processing (fire-and-forget)
    this.postProcessingOrchestrator.notifyBotGatewayIfNeeded(
      String(ingredient.id),
      input.categoryValue,
      ingredient.organizationId,
    );
    this.schedulePostUploadNotifications(
      String(ingredient.id),
      input.categoryValue,
      input.integration,
    );
    this.postProcessingOrchestrator.triggerAutoEvaluationIfEnabled(
      ingredient as IngredientDocument,
    );
    this.autoMergeService.triggerAutoMergeIfReady(
      ingredient as IngredientDocument,
    );

    // 5. Resolve the canonical user identity and websocket room.
    const { dbUserId, userId, userRoom } = extractUserIds(ingredient.userId);

    // 6. Activity update
    if (dbUserId) {
      await this.activityUpdateService.updateSuccessActivity({
        brandId: ingredient.brandId ?? undefined,
        category: ingredient.category as IngredientCategory | string,
        dbUserId,
        ingredientId: ingredient.id.toString(),
        metadataExtension: metadata?.extension,
        organizationId: ingredient.organizationId ?? undefined,
        transformations: ingredient.transformations || [],
        userId,
        userRoom,
      });
    }

    // 7. WebSocket publish
    const ingredientId = ingredient.id.toString();
    const websocketUrl = `/${categoryToPlural(input.categoryValue)}/${ingredientId}`;
    const roomValidation = validateRoomMatch(userId);

    if (!roomValidation.isValid && dbUserId) {
      this.loggerService.warn(`${logContext} ${roomValidation.warning}`, {
        dbUserId,
        ingredientId: ingredient.id,
      });
    }

    if (userId) {
      this.loggerService.log(`${logContext} publishing WebSocket event`, {
        dbUserId,
        ingredientId,
        userId,
        userRoom: userRoom || `${getUserRoomName(userId)} (fallback)`,
        websocketUrl,
      });

      await this.websocketService.publishVideoComplete(
        websocketUrl,
        { id: ingredientId, ingredientId, status: 'completed' },
        userId,
        userRoom,
      );
    } else {
      this.loggerService.warn(
        `${logContext} no userId available for WebSocket notification`,
        { ingredientId, ingredientUserId: ingredient.userId },
      );
    }

    // 8. Cache invalidation
    await this.cacheService.invalidateByTags([
      categoryToPlural(input.categoryValue),
    ]);

    this.loggerService.log(
      `${logContext} generated successfully`,
      `${this.configService.ingredientsEndpoint}/${categoryToPlural(input.categoryValue)}/${String(ingredient.id)}`,
    );
  }

  async handleFailedGeneration(externalId: string, errorMessage?: string) {
    const logContext = `${this.constructorName} handleFailedGeneration`;

    try {
      const metadata = await this.metadataService.findOneSelect(
        { externalId },
        { id: true },
      );

      if (!metadata) {
        this.loggerService.warn(`${logContext} metadata not found`, {
          externalId,
        });
        return;
      }

      const ingredient = await this.ingredientsService.findOneSelect(
        { metadataId: metadata.id },
        {
          brandId: true,
          category: true,
          generationError: true,
          id: true,
          metadataId: true,
          organizationId: true,
          status: true,
          userId: true,
        },
      );
      if (!ingredient) {
        // The failure reason still belongs on the metadata record when the
        // provider gave up before any ingredient row existed for it.
        if (errorMessage) {
          await this.metadataService.patch(metadata.id, {
            error: errorMessage,
          });
        }
        this.loggerService.warn(`${logContext} ingredient not found`, {
          externalId,
        });
        return;
      }

      await this.finalizeFailedIngredient(
        ingredient.id.toString(),
        ingredient,
        errorMessage,
      );
    } catch (error: unknown) {
      this.loggerService.error(`${logContext} error`, error);
    }
  }

  async handleFailedGenerationForIngredient(
    ingredientId: string,
    errorMessage?: string,
  ): Promise<void> {
    const logContext = `${this.constructorName} handleFailedGenerationForIngredient`;

    const ingredient = await this.ingredientsService.findOneSelect(
      { id: ingredientId },
      {
        brandId: true,
        category: true,
        generationError: true,
        id: true,
        metadataId: true,
        organizationId: true,
        status: true,
        userId: true,
      },
    );
    if (!ingredient) {
      this.loggerService.warn(`${logContext} ingredient not found`, {
        ingredientId,
      });
      return;
    }

    await this.finalizeFailedIngredient(ingredientId, ingredient, errorMessage);
  }

  private async finalizeFailedIngredient(
    ingredientId: string,
    ingredient: {
      brandId?: string | null;
      category: string;
      generationError?: string | null;
      id: string;
      metadataId?: string | null;
      organizationId?: string | null;
      status: string;
      userId?: string | null;
    },
    errorMessage?: string,
  ): Promise<void> {
    const logContext = `${this.constructorName} handleFailedGenerationForIngredient`;

    const generationError =
      !errorMessage?.trim() ||
      errorMessage === INGREDIENT_PROCESSING_TIMEOUT_ERROR
        ? 'Generation failed'
        : errorMessage;
    if (ingredient.status !== IngredientStatus.PROCESSING) {
      if (ingredient.status === IngredientStatus.FAILED) {
        await this.confirmAlreadyFailedIngredient(
          ingredientId,
          ingredient.id.toString(),
          ingredient.organizationId,
          ingredient.generationError,
          generationError,
        );
      }
      return;
    }
    const claimed = await transitionIngredientStatus(this.ingredientsService, {
      data: { generationError, isGenerationFailureConfirmed: true },
      from: IngredientStatus.PROCESSING,
      id: ingredient.id.toString(),
      organizationId: ingredient.organizationId,
      to: IngredientStatus.FAILED,
    });
    if (!claimed) {
      const latest = await this.ingredientsService.findOneSelect(
        { id: ingredientId },
        { generationError: true, organizationId: true, status: true },
      );
      if (latest?.status === IngredientStatus.FAILED) {
        await this.confirmAlreadyFailedIngredient(
          ingredientId,
          ingredient.id.toString(),
          latest.organizationId,
          latest.generationError,
          generationError,
        );
      }
      return;
    }

    if (errorMessage) {
      const metadataId = ingredient.metadataId;
      if (metadataId) {
        await this.metadataService.patch(metadataId, {
          error: generationError,
        });
      }
    }

    await this.generationSettlement.releaseOutput(
      ingredient.id.toString(),
      ingredient.organizationId,
    );

    this.postProcessingOrchestrator.notifyBotGatewayFailureIfNeeded(
      ingredient.id.toString(),
      generationError,
    );

    const { dbUserId, userId, userRoom } = extractUserIds(ingredient.userId);

    // Activity update via decomposed service
    if (dbUserId) {
      await this.activityUpdateService.updateFailureActivity({
        brandId: ingredient.brandId ?? undefined,
        category: ingredient.category as IngredientCategory | string,
        dbUserId,
        errorMessage: generationError,
        ingredientId: ingredient.id.toString(),
        organizationId: ingredient.organizationId ?? undefined,
        userId,
        userRoom,
      });
    }

    // WebSocket failure notification
    const websocketUrl = `/${categoryToPlural(ingredient.category)}/${String(ingredient.id)}`;

    if (userId) {
      await this.websocketService.publishMediaFailed(
        websocketUrl,
        generationError,
        userId,
        userRoom,
      );
    }

    this.loggerService.log(`${logContext} marked as failed`, {
      error: generationError,
      ingredientId: ingredient.id,
    });

    await this.cacheService.invalidateByTags([
      categoryToPlural(ingredient.category),
    ]);
  }

  private async confirmAlreadyFailedIngredient(
    ingredientId: string,
    recordId: string,
    organizationId: string | null | undefined,
    existingGenerationError: string | null | undefined,
    generationError: string,
  ): Promise<void> {
    // Replace the cron's timeout marker BEFORE releasing the hold so a late
    // success callback arriving concurrently cannot reopen the row into
    // PROCESSING while its hold is being released.
    if (existingGenerationError === INGREDIENT_PROCESSING_TIMEOUT_ERROR) {
      const confirmed = await this.ingredientsService.patchAll(
        {
          generationError: INGREDIENT_PROCESSING_TIMEOUT_ERROR,
          id: recordId,
          ...(organizationId ? { organizationId } : {}),
          isDeleted: false,
          status: IngredientStatus.FAILED,
        },
        {
          generationError,
        },
      );
      if ((confirmed?.modifiedCount ?? 0) === 0) {
        const latest = await this.ingredientsService.findOneSelect(
          { id: ingredientId },
          { organizationId: true, status: true },
        );
        if (latest?.status !== IngredientStatus.FAILED) {
          return;
        }
      }
    }
    await this.generationSettlement.releaseOutput(ingredientId, organizationId);
  }

  /**
   * Completion settles the output's credit hold. A failure here must not undo a
   * finished generation; the reconcile sweep settles any hold this misses.
   */
  private schedulePostUploadNotifications(
    ingredientId: string,
    categoryValue: IngredientCategory | string,
    integration: string,
  ): void {
    setImmediate(() => {
      this.sendDiscordNotificationAsync(
        ingredientId,
        categoryValue,
        integration,
      ).catch((error: unknown) => {
        this.loggerService.error(
          `${this.constructorName} Discord notification failed`,
          error,
        );
      });
    });
  }

  private async sendDiscordNotificationAsync(
    ingredientId: string,
    categoryValue: IngredientCategory | string,
    integration: string,
  ): Promise<void> {
    const ingredient = await this.ingredientsService.findOne(
      { id: ingredientId },
      [
        { path: 'prompt', select: ['original'] },
        {
          path: 'metadata',
          select: [
            'width',
            'height',
            'duration',
            'model',
            'externalProvider',
            'hasAudio',
          ],
        },
        { path: 'brand', select: ['label', 'slug'] },
        { path: 'organization', select: ['label', 'slug'] },
        { path: 'user', select: ['email', 'firstName', 'lastName'] },
      ],
    );

    if (!ingredient) {
      return;
    }

    const ingredientCategory = categoryToMediaType(categoryValue);
    const [owner, storyboard, cdnUrl] = await Promise.all([
      this.postProcessingOrchestrator.findNotificationOwner(ingredient),
      this.postProcessingOrchestrator.findStoryboardContext(ingredient),
      this.postProcessingOrchestrator.authorizeProcessingUrl(
        ingredient.organizationId,
        ingredientId,
        `${this.configService.ingredientsEndpoint}/${ingredientCategory}s/${ingredientId}`,
      ),
    ]);
    const metadata = ingredient.metadata as
      | {
          width?: number;
          height?: number;
          duration?: number;
          model?: string;
          externalProvider?: string;
        }
      | undefined;
    const prompt = ingredient.prompt as { original?: string } | undefined;
    const brand = ingredient.brand as
      | { id?: string; label?: string; slug?: string }
      | undefined;
    let thumbnailUrl: string | undefined;

    if (ingredientCategory === 'video') {
      const thumbnailStartTime = Date.now();
      try {
        const thumbnail = await this.filesClientService.generateThumbnail(
          cdnUrl,
          ingredientId,
          1,
          720,
        );
        thumbnailUrl = thumbnail.thumbnailUrl;
        this.loggerService.log(
          `${this.constructorName} generated thumbnail for video`,
          {
            ingredientId,
            thumbnailDuration: `${Date.now() - thumbnailStartTime}ms`,
            thumbnailUrl,
          },
        );
      } catch (error: unknown) {
        this.loggerService.warn(
          `${this.constructorName} thumbnail generation failed (non-fatal)`,
          {
            duration: `${Date.now() - thumbnailStartTime}ms`,
            error: getErrorMessage(error),
            ingredientId,
          },
        );
      }
    }

    await this.activityRecorder.dispatch({
      deduplicationKey: `message.ingredient/${ingredient.id}`,
      messages: [
        {
          destination: null,
          message: {
            action: 'ingredient_notification',
            payload: {
              category: String(categoryValue),
              cdnUrl,
              ingredient: {
                brand: brand
                  ? {
                      id: brand.id ?? ingredient.brandId ?? undefined,
                      label: brand.label,
                      slug: brand.slug,
                    }
                  : undefined,
                id: ingredient.id,
                metadata: {
                  ...metadata,
                  model: metadata?.model || integration,
                },
                owner,
                prompt,
                thumbnailUrl,
              },
              ...(storyboard ? { storyboard } : {}),
            },
            type: 'discord',
          },
        },
      ],
      organizationId: ingredient.organizationId,
      source: { id: ingredient.id, type: 'ingredient' },
      topic: 'operator.alerts',
    });
  }

  async processAssetFromWebhook(
    integration: string,
    assetId: string,
    url: string,
  ) {
    const logContext = `${this.constructorName} processAssetFromWebhook`;

    try {
      const asset = await this.assetsService.findOne({ id: assetId });

      if (!asset) {
        this.loggerService.error(`${logContext} asset not found`, { assetId });
        throw new Error('Asset not found');
      }

      this.loggerService.log(
        `${logContext} processing asset from ${integration}`,
        { assetId, category: asset.category, url },
      );

      // Image models stop near one megapixel, below what platforms such as
      // YouTube accept, so a platform image is stored at its slot's size.
      const platformSlot =
        asset.parentType === AssetParent.BRAND &&
        asset.category === AssetCategory.BANNER
          ? toBrandKitSlot(asset.kitSlot)
          : undefined;
      const platformSpec =
        platformSlot && platformSlot !== BrandKitSlot.BANNER_MASTER
          ? getBrandKitPlatformSlotSpec(platformSlot)
          : undefined;
      if (platformSpec) {
        const resized = await this.filesClientService.resizeImageFromUrl(url, {
          height: platformSpec.height,
          width: platformSpec.width,
        });
        await this.filesClientService.uploadToS3(
          assetId,
          categoryToPlural(asset.category),
          {
            contentType: asset.mimeType ?? 'image/png',
            data: resized,
            type: FileInputType.BUFFER,
          },
        );
      } else {
        await this.filesClientService.uploadToS3(
          assetId,
          categoryToPlural(asset.category),
          { type: FileInputType.URL, url },
        );
      }

      await this.finalizeGeneratedAsset(asset);

      const userId = asset.userId ?? undefined;

      if (userId) {
        const parentId =
          asset.parentBrandId ??
          asset.parentOrgId ??
          asset.parentIngredientId ??
          asset.parentArticleId ??
          undefined;

        await this.websocketService.publishAssetStatus(
          assetId.toString(),
          'completed',
          userId,
          {
            assetId: assetId.toString(),
            category: asset.category,
            parentId,
            parentType: asset.parentType,
          },
        );

        this.loggerService.log(`${logContext} published websocket event`, {
          assetId,
          category: asset.category,
          userId,
        });
      }

      this.loggerService.log(`${logContext} completed`, {
        assetId,
        category: asset.category,
      });
    } catch (error: unknown) {
      this.loggerService.error(`${logContext} failed`, error);
      throw error;
    }
  }

  /**
   * A generated asset becomes visible only once its output is uploaded: clear
   * the pending marker, then retire the previous logo or banner it replaces
   * and refresh the caches so refetches see the new one.
   */
  private async finalizeGeneratedAsset(asset: {
    category: string;
    id: string;
    kitSlot?: string | null;
    origin?: string | null;
    parentBrandId?: string | null;
    parentOrgId?: string | null;
    parentType: string;
  }): Promise<void> {
    if (asset.origin !== ASSET_ORIGIN_GENERATION_PENDING) {
      return;
    }

    await this.assetsService.patch(asset.id, {
      origin: ASSET_ORIGIN_GENERATED,
    });

    if (
      asset.parentType === AssetParent.ORGANIZATION &&
      asset.category === AssetCategory.LOGO &&
      asset.parentOrgId
    ) {
      await this.assetsService.patchAll(
        {
          category: AssetCategory.LOGO,
          id: { not: asset.id },
          parentOrgId: asset.parentOrgId,
          parentType: AssetParent.ORGANIZATION,
        },
        { isDeleted: true },
      );
      await this.cacheService.invalidateByTags(['organizations']);
    }

    if (
      asset.parentType === AssetParent.BRAND &&
      isBrandKitSlotCategory(asset.category) &&
      asset.parentBrandId
    ) {
      // Replaces only the logo variant or platform slot it was generated for.
      const kitSlot = resolveBrandKitSlot(
        asset.category,
        toBrandKitSlot(asset.kitSlot),
      );
      await this.assetsService.patchAll(
        {
          category: asset.category,
          id: { not: asset.id },
          parentBrandId: asset.parentBrandId,
          parentType: AssetParent.BRAND,
          ...(kitSlot ? brandKitSlotWhere(asset.category, kitSlot) : {}),
        },
        { isDeleted: true },
      );
      await this.cacheService.invalidateByTags(BRAND_ASSET_CACHE_TAGS);
      await this.cacheService.del(`brand:${asset.parentBrandId}`);
    }
  }
}
