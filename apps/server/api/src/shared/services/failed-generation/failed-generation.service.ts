import { ActivitiesService } from '@api/collections/activities/services/activities.service';
import type { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { settleIngredientGeneration } from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { getFailedActivityKey } from '@api/helpers/utils/activity-routing/activity-routing.util';
import {
  buildFailureValue,
  parseActivityValue,
} from '@api/helpers/utils/activity-value/activity-value.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
  IngredientStatus,
} from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export interface FailedGenerationOptions {
  ingredientId: string;
  websocketUrl: string;
  userId?: string;
  room?: string;
  organizationId?: string;
  activityMetadata?: {
    brandId?: string;
    organizationId: string;
    userId: string;
    key: ActivityKey;
    source: ActivitySource;
    value: string;
  };
  websocketMessage?: string;
  /**
   * The reason stored on the ingredient and its activity, when it differs from
   * the message pushed to the client (a generic "Processing failed").
   */
  failureReason?: string;
}

@Traced()
@Injectable()
export class FailedGenerationService {
  constructor(
    private readonly activitiesService: ActivitiesService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly websocketService: NotificationsPublisherService,
  ) {}

  /**
   * Fails a generation that is still in flight and announces it (#9735). A
   * generation the user cancelled, or one that already finished, is left as
   * it is and announced no further.
   */
  async handleFailedGeneration(
    ingredients: Pick<IngredientsService, 'patchAll'>,
    options: FailedGenerationOptions,
  ): Promise<void> {
    const isSettled = await settleIngredientGeneration(ingredients, {
      data: {
        generationError:
          options.failureReason ??
          options.websocketMessage ??
          'Generation failed',
      },
      id: options.ingredientId,
      organizationId:
        options.organizationId ?? options.activityMetadata?.organizationId,
      to: IngredientStatus.FAILED,
    });
    if (!isSettled) return;
    await this.notifyFailedGeneration(options);
  }

  /** Publish failure side effects after the caller has claimed terminal status. */
  async notifyFailedGeneration(
    options: FailedGenerationOptions,
  ): Promise<void> {
    const {
      websocketUrl,
      userId,
      room,
      activityMetadata,
      websocketMessage = 'Generation failed',
      failureReason,
    } = options;

    // Update existing activity if metadata provided
    if (activityMetadata) {
      let ingredientId: string | undefined;
      try {
        const parsedValue = JSON.parse(activityMetadata.value);
        ingredientId = parsedValue.ingredientId;
      } catch {
        ingredientId = undefined;
      }

      if (ingredientId) {
        const existingActivity =
          await this.activitiesService.findFailableGeneration(
            ingredientId,
            activityMetadata.organizationId,
          );
        // The row knows whether this was an upscale or a reframe.
        const key = existingActivity?.key
          ? getFailedActivityKey(existingActivity.key as ActivityKey)
          : activityMetadata.key;
        const value = buildFailureValue({
          activityKey: key,
          errorMessage: failureReason || websocketMessage,
          existingValue: parseActivityValue(
            existingActivity?.value ?? undefined,
          ),
          ingredientId,
        });

        if (existingActivity) {
          await this.activityRecorder.update(existingActivity, { key, value });
        } else {
          await this.activityRecorder.record({
            brandId: activityMetadata.brandId,
            entityId: ingredientId,
            entityModel: ActivityEntityModel.INGREDIENT,
            key,
            organizationId: activityMetadata.organizationId,
            source: activityMetadata.source,
            userId: activityMetadata.userId,
            value,
          });
        }
      } else {
        // The details name no output, so there is no row to look for
        await this.activityRecorder.record({
          brandId: activityMetadata.brandId,
          key: activityMetadata.key,
          organizationId: activityMetadata.organizationId,
          source: activityMetadata.source,
          userId: activityMetadata.userId,
          value: activityMetadata.value,
        });
      }
    }

    // Send websocket notification
    await this.websocketService.publishMediaFailed(
      websocketUrl,
      websocketMessage,
      userId || 'unknown',
      room,
    );
  }

  /**
   * Handle failed video generation
   */
  handleFailedVideoGeneration(
    videosService: Pick<IngredientsService, 'patchAll'>,
    ingredientId: string,
    organizationId: string,
    websocketUrl: string,
    userId: string,
    room?: string,
    activityMetadata?: {
      brandId?: string;
      organizationId: string;
      userId: string;
      key: ActivityKey;
      source: ActivitySource;
      value: string;
    },
    failureReason?: string,
  ): Promise<void> {
    return this.handleFailedGeneration(videosService, {
      activityMetadata,
      failureReason,
      ingredientId,
      organizationId,
      room,
      userId,
      websocketMessage: 'Processing failed',
      websocketUrl,
    });
  }

  /**
   * Handle failed image generation
   */
  async handleFailedImageGeneration(
    imagesService: Pick<IngredientsService, 'patchAll'>,
    ingredientId: string,
    websocketUrl: string,
    metadata?: { userId: string; organizationId: string },
    room?: string,
    errorMessage?: string,
  ): Promise<void> {
    const isSettled = await settleIngredientGeneration(imagesService, {
      data: { generationError: errorMessage ?? 'Generation failed' },
      id: ingredientId,
      organizationId: metadata?.organizationId,
      to: IngredientStatus.FAILED,
    });
    if (!isSettled) return;
    await this.notifyFailedImageGeneration(
      ingredientId,
      websocketUrl,
      metadata,
      room,
      errorMessage,
    );
  }

  async notifyFailedImageGeneration(
    ingredientId: string,
    websocketUrl: string,
    metadata?: { userId: string; organizationId: string },
    room?: string,
    errorMessage?: string,
  ): Promise<void> {
    const activityMetadata = metadata
      ? {
          key: ActivityKey.IMAGE_FAILED,
          organizationId: metadata.organizationId,
          source: ActivitySource.SCRIPT,
          userId: metadata.userId,
          value: JSON.stringify({
            error: errorMessage || 'Generation failed',
            ingredientId,
          }),
        }
      : undefined;

    return this.notifyFailedGeneration({
      activityMetadata,
      ingredientId,
      organizationId: metadata?.organizationId,
      room,
      userId: metadata?.userId,
      websocketMessage: errorMessage || 'Generation failed',
      websocketUrl,
    });
  }

  /**
   * Handle failed music generation. `errorMessage` is the provider's reason,
   * stored on the ingredient and pushed to the client so the tile can show it.
   */
  handleFailedMusicGeneration(
    musicsService: Pick<IngredientsService, 'patchAll'>,
    ingredientId: string,
    websocketUrl: string,
    userId: string,
    room?: string,
    activityMetadata?: {
      brandId?: string;
      organizationId: string;
      userId: string;
      key: ActivityKey;
      source: ActivitySource;
      value: string;
    },
    errorMessage?: string,
  ): Promise<void> {
    return this.handleFailedGeneration(musicsService, {
      activityMetadata,
      ingredientId,
      room,
      userId,
      websocketMessage: errorMessage?.trim() || 'Generation failed',
      websocketUrl,
    });
  }
}
