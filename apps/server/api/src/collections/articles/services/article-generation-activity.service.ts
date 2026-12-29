import { ArticleGenerationType } from '@api/collections/articles/dto/generate-articles.dto';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { ActivityRef } from '@api/services/activity-recording/activity-recording.types';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivityEntityModel,
  ActivityKey,
  ActivitySource,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { getUserRoomName } from '@libs/websockets/room-name.util';
import { Injectable } from '@nestjs/common';

interface ArticleGenerationRun {
  brandId: string;
  type: ArticleGenerationType;
  user: { id: string; organizationId: string; userId?: string };
}

/** The activity entry and the live progress of one article generation. */
@Traced()
@Injectable()
export class ArticleGenerationActivityService {
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
    private readonly websocketService: NotificationsPublisherService,
  ) {}

  async start(
    run: ArticleGenerationRun,
    request: { count?: number; prompt?: string },
  ): Promise<ActivityRef> {
    const { brandId, type, user } = run;
    const activity = await this.activityRecorder.record({
      brandId,
      key: ActivityKey.ARTICLE_PROCESSING,
      organizationId: user.organizationId,
      source: ActivitySource.ARTICLE_GENERATION,
      userId: user.userId ?? user.id,
      value: JSON.stringify({
        count: request.count || 1,
        prompt: request.prompt?.substring(0, 100),
        type,
      }),
    });
    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id,
      label: this.label(run),
      progress: 0,
      room: getUserRoomName(user.id),
      status: 'processing',
      taskId: activity.id,
      userId: user.id,
    });
    return activity;
  }

  /**
   * Closes the entry of a run whose articles are saved. The run has succeeded
   * and its charge is due, so a record or socket update that fails is logged:
   * thrown, it would drop the charge and report the articles as failed.
   */
  async complete(
    run: ArticleGenerationRun,
    activity: ActivityRef,
    articles: readonly { id: string }[],
  ): Promise<void> {
    const { brandId, user } = run;
    for (const [index, article] of articles.entries()) {
      const completion = {
        brandId,
        entityId: article.id,
        entityModel: ActivityEntityModel.ARTICLE,
        isRead: false,
        key: ActivityKey.ARTICLE_GENERATED,
        organizationId: user.organizationId,
        source: ActivitySource.ARTICLE_GENERATION,
        userId: user.userId ?? user.id,
        value: article.id,
      };
      try {
        if (index === 0) {
          await this.activityRecorder.update(activity, completion);
        } else {
          await this.activityRecorder.record(completion);
        }
        await this.websocketService.publishBackgroundTaskUpdate({
          activityId: activity.id,
          label: this.label(run),
          progress: 100,
          resultId: article.id,
          room: getUserRoomName(user.id),
          status: 'completed',
          taskId: article.id,
          userId: user.id,
        });
      } catch (error: unknown) {
        this.logger.error('Saved article could not be reported', error, {
          activityId: activity.id,
          articleId: article.id,
          organizationId: user.organizationId,
        });
      }
    }
  }

  async fail(
    run: ArticleGenerationRun,
    activity: ActivityRef,
    error: unknown,
  ): Promise<void> {
    const message =
      (error instanceof Error && error.message) || 'Article generation failed';
    await this.activityRecorder.update(activity, {
      key: ActivityKey.ARTICLE_FAILED,
      value: JSON.stringify({ error: message }),
    });
    await this.websocketService.publishBackgroundTaskUpdate({
      activityId: activity.id,
      error: message,
      label: this.label(run),
      room: getUserRoomName(run.user.id),
      status: 'failed',
      taskId: activity.id,
      userId: run.user.id,
    });
  }

  private label({ type }: ArticleGenerationRun): string {
    return type === ArticleGenerationType.X_ARTICLE
      ? 'X Article Generation'
      : 'Article Generation';
  }
}
