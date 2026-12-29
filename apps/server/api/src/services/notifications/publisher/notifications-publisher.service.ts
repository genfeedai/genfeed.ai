import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { Status } from '@genfeedai/contracts';
import type {
  IBackgroundTaskUpdatePayload,
  IMediaResult,
} from '@genfeedai/contracts/interfaces';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import {
  getOrganizationRoomName,
  getOrganizationUserRoomName,
  getUserRoomName,
} from '@libs/websockets/room-name.util';
import { Injectable } from '@nestjs/common';

/**
 * Who receives a generic event. Always taken from server-side records. An
 * organization's event names the brand it is about, or none: members who do
 * not see that brand are left out, except the one who started the job the
 * event reports on.
 */
export type NotificationTarget =
  | {
      brandId: string | null | undefined;
      organizationId: string;
      startedBy?: string | null;
    }
  | { userId: string };

@Traced()
@Injectable()
export class NotificationsPublisherService {
  constructor(
    private readonly redisService: RedisService,
    private readonly brandAccess: BrandAccessService,
  ) {}

  /**
   * Publish video progress event
   */
  async publishVideoProgress(
    path: string,
    progress: number,
    userId: string,
    room?: string,
  ) {
    await this.redisService.publish('video-progress', {
      path,
      progress,
      room,
      userId,
    });
  }

  /**
   * Publish media status event (complete or failed)
   */
  async publishMediaStatus(
    path: string,
    status: Status.COMPLETED | Status.FAILED,
    data: IMediaResult | string | Error,
    userId: string,
    room?: string,
  ) {
    const channel =
      status === Status.COMPLETED ? 'video-complete' : 'media-failed';
    const payload =
      status === Status.COMPLETED
        ? { path, result: data, room, userId }
        : { error: data, path, room, userId };

    await this.redisService.publish(channel, payload);
  }

  /**
   * Publish video complete event
   */
  async publishVideoComplete(
    path: string,
    result: IMediaResult,
    userId: string,
    room?: string,
  ) {
    await this.publishMediaStatus(path, Status.COMPLETED, result, userId, room);
  }

  /**
   * Publish media failed event
   * Used for all media types: images, videos, music, avatars
   */
  async publishMediaFailed(
    path: string,
    error: string | Error,
    userId: string,
    room?: string,
  ) {
    await this.publishMediaStatus(path, Status.FAILED, error, userId, room);
  }

  /**
   * Tell each recipient's open sessions that their notification inbox gained
   * an item. The payload only triggers an authenticated re-read of the bell.
   */
  async publishInboxUpdate(organizationId: string, userIds: string[]) {
    if (userIds.length === 0) return;
    await this.redisService.publish('notification-inbox', {
      organizationId,
      userIds,
    });
  }

  /**
   * Publish ingredient status event
   */
  async publishIngredientStatus(
    ingredientId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('ingredient-status', {
      ingredientId,
      metadata,
      status,
      userId,
    });
  }

  /**
   * Publish post status event
   */
  async publishPublicationStatus(
    postId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('post-status', {
      metadata,
      postId,
      status,
      userId,
    });
  }

  /**
   * Publish training status event
   */
  async publishTrainingStatus(
    trainingId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('training-status', {
      metadata,
      status,
      trainingId,
      userId,
    });
  }

  /**
   * Publish asset status event
   */
  async publishAssetStatus(
    assetId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('asset-status', {
      assetId,
      metadata,
      status,
      timestamp: new Date().toISOString(),
      userId,
    });
  }

  /**
   * Publish file processing event
   */
  async publishFileProcessing(
    jobId: string,
    type: string,
    status: string,
    userId: string,
    ingredientId: string,
    progress?: number,
  ) {
    await this.redisService.publish('file-processing', {
      ingredientId,
      jobId,
      progress,
      status,
      type,
      userId,
    });
  }

  /**
   * Publish job lifecycle event
   */
  async publishJobLifecycle(
    jobId: string,
    queueType: string,
    status: string,
    data: Record<string, unknown>,
  ) {
    await this.redisService.publish('job-lifecycle', {
      jobId,
      queueType,
      status,
      timestamp: new Date().toISOString(),
      ...data,
    });
  }

  /**
   * Publish task status event
   */
  async publishTaskStatus(
    taskId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('task-status', {
      metadata,
      status,
      taskId,
      timestamp: new Date().toISOString(),
      userId,
    });
  }

  /**
   * Publish article status event
   */
  async publishArticleStatus(
    articleId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('article-status', {
      articleId,
      metadata,
      status,
      timestamp: new Date().toISOString(),
      userId,
    });
  }

  /**
   * Publish workflow status event
   */
  async publishWorkflowStatus(
    workflowId: string,
    status: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('workflow-status', {
      metadata,
      status,
      timestamp: new Date().toISOString(),
      userId,
      workflowId,
    });
  }

  /**
   * Publish brand refresh event
   * Used to notify frontend to refresh brand data (e.g., after logo/banner update)
   */
  async publishBrandRefresh(
    brandId: string,
    userId: string,
    metadata?: Record<string, unknown>,
  ) {
    await this.redisService.publish('brand-refresh', {
      brandId,
      metadata,
      timestamp: new Date().toISOString(),
      userId,
    });
  }

  /**
   * Publish background task update event
   * Used for real-time updates to activities dropdown (merges, generations, etc.)
   */
  async publishBackgroundTaskUpdate(
    data: Omit<IBackgroundTaskUpdatePayload, 'timestamp'>,
  ) {
    await this.redisService.publish('background-task-update', {
      activityId: data.activityId,
      currentPhase: data.currentPhase,
      error: data.error,
      estimatedDurationMs: data.estimatedDurationMs,
      etaConfidence: data.etaConfidence,
      label: data.label,
      lastEtaUpdateAt: data.lastEtaUpdateAt,
      progress: data.progress,
      remainingDurationMs: data.remainingDurationMs,
      resultId: data.resultId,
      resultType: data.resultType,
      room: data.room || getUserRoomName(data.userId),
      startedAt: data.startedAt,
      status: data.status,
      taskId: data.taskId,
      timestamp: new Date().toISOString(),
      userId: data.userId,
    });
  }

  /**
   * Generic emit method. Only the target's sockets receive the event.
   */
  async emit(path: string, data: unknown, target: NotificationTarget) {
    if ('userId' in target) {
      await this.redisService.publish('scoped-events', {
        data,
        path,
        room: getUserRoomName(target.userId),
      });
      return;
    }

    const { brandId, organizationId, startedBy } = target;
    const hiddenFrom = brandId
      ? (
          await this.brandAccess.membersOutsideBrand(organizationId, brandId)
        ).filter((userId) => userId !== startedBy)
      : [];
    await this.redisService.publish('scoped-events', {
      data,
      path,
      room: getOrganizationRoomName(organizationId),
      ...(hiddenFrom.length > 0
        ? {
            exceptRooms: hiddenFrom.map((userId) =>
              getOrganizationUserRoomName(organizationId, userId),
            ),
          }
        : {}),
    });
  }
}
