import type { AvatarVideoGenerationContext } from '@api/collections/videos/services/avatar-video-generation.types';
import { VideosService } from '@api/collections/videos/services/videos.service';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { FailedGenerationService } from '@api/shared/services/failed-generation/failed-generation.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
} from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { Injectable } from '@nestjs/common';

interface AvatarProcessingAnnouncement {
  brandId: string;
  ingredientId: string;
  organizationId: string;
  userId: string;
}

/**
 * Owns the durable activity record and the socket signals for one avatar
 * generation. Keeping it out of the generation service leaves that service with
 * the provider work and one collaborator instead of three lifecycle clients.
 */
@Traced()
@Injectable()
export class AvatarVideoLifecycleService {
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly websocketService: NotificationsPublisherService,
    private readonly failedGenerationService: FailedGenerationService,
    private readonly videosService: VideosService,
  ) {}

  async announceProcessing(input: AvatarProcessingAnnouncement): Promise<void> {
    const activity = await this.activityRecorder.record({
      brandId: input.brandId,
      entityId: input.ingredientId,
      entityModel: ActivityEntityModel.INGREDIENT,
      organizationId: input.organizationId,
      userId: input.userId,
      key: ActivityKey.VIDEO_PROCESSING,
      source: ActivitySource.AVATAR_GENERATION,
      value: JSON.stringify({
        ingredientId: input.ingredientId,
        resultType: 'AVATAR',
      }),
    });
    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: String(activity.id),
      taskId: input.ingredientId,
      resultId: input.ingredientId,
      status: 'processing',
      label: 'Avatar generation',
      userId: input.userId,
    });
  }

  async publishInitialStatus(
    ingredientId: string,
    userId: string,
  ): Promise<void> {
    await this.websocketService.publishVideoProgress(
      WebSocketPaths.video(ingredientId),
      0,
      userId,
      getUserRoomName(userId),
    );
  }

  async recordFailure(
    ingredientId: string,
    context: AvatarVideoGenerationContext,
    error: unknown,
  ): Promise<void> {
    await this.failedGenerationService.handleFailedVideoGeneration(
      this.videosService,
      ingredientId,
      context.organizationId,
      WebSocketPaths.video(ingredientId),
      context.userId,
      getUserRoomName(context.userId),
      {
        brandId: context.brandId,
        organizationId: context.organizationId,
        userId: context.userId,
        key: ActivityKey.VIDEO_FAILED,
        source: ActivitySource.AVATAR_GENERATION,
        // The processing activity's payload shape; the handler parses it.
        value: JSON.stringify({
          error: error instanceof Error ? error.message : 'Generation failed',
          ingredientId,
        }),
      },
    );
  }
}
