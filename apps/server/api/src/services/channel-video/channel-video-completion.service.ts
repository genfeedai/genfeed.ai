import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  settleIngredientGeneration,
  settleSharedIngredientGeneration,
  transitionIngredientStatus,
} from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { PostLifecycleService } from '@api/post-lifecycle/post-lifecycle.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { createPublishFailedActivity } from '@api/services/activity-recording/publish-failed-activity.util';
import {
  readChannelVideoConversion,
  readChannelVideoPlatform,
} from '@api/services/channel-video/channel-video.constants';
import type { IChannelVideoCompletion } from '@api/services/channel-video/channel-video.types';
import {
  formatMediaReadinessBlockers,
  readBlockingDiagnostics,
} from '@api/services/media-readiness/media-readiness.evaluator';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  type CredentialPlatform,
  IngredientStatus,
  Status,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { mediaProbeSchema } from '@genfeedai/contracts/api-types/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const ENCODE_FAILURE_REASON = 'The video file could not be re-encoded.';
const CONVERSION_FAILED_CODE = 'media_conversion_failed';
const PAUSE_BATCH_SIZE = 100;

/**
 * Settles a channel copy when its encode ends (#13626). A copy counts as ready
 * only after it passes the same readiness check as any other file; otherwise
 * the posts waiting for it are paused with the reason.
 */
@Traced()
@Injectable()
export class ChannelVideoCompletionService {
  constructor(
    private readonly activityRecorder: ActivityRecorderService,
    private readonly ingredientsService: IngredientsService,
    private readonly mediaReadinessService: MediaReadinessService,
    private readonly metadataService: MetadataService,
    private readonly postLifecycleService: PostLifecycleService,
    private readonly prisma: PrismaService,
    private readonly loggerService: LoggerService,
  ) {}

  /** @returns false when the ingredient is not a channel copy. */
  async handleCompletion(event: IChannelVideoCompletion): Promise<boolean> {
    const { ingredientId, organizationId } = event;
    const copy = await this.prisma.ingredient.findFirst({
      select: {
        generationSource: true,
        metadataId: true,
        parentId: true,
        sourceActionId: true,
      },
      where: scopedWhere(organizationId, { id: ingredientId }),
    });
    const platform = copy && readChannelVideoPlatform(copy);
    if (!platform) {
      return false;
    }

    if (event.status === Status.FAILED) {
      await this.fail(event);
    } else if (
      // The shared variant counts a redelivered event as settled, so a check
      // that was cut short runs again.
      await settleSharedIngredientGeneration(this.ingredientsService, {
        id: ingredientId,
        organizationId,
        to: IngredientStatus.GENERATED,
      })
    ) {
      await this.verify(event, platform, copy.metadataId);
    }
    await this.pausePostsOfFailedCopy(organizationId, ingredientId);
    return true;
  }

  private async fail(event: IChannelVideoCompletion): Promise<void> {
    const { ingredientId, organizationId } = event;
    this.loggerService.error('Channel video conversion failed', event.error, {
      copyId: ingredientId,
      organizationId,
    });
    await settleIngredientGeneration(this.ingredientsService, {
      data: { generationError: ENCODE_FAILURE_REASON },
      id: ingredientId,
      organizationId,
      to: IngredientStatus.FAILED,
    });
  }

  /**
   * Reads the stored outcome rather than this event's, so a redelivered event
   * pauses the posts an interrupted one left scheduled.
   */
  private async pausePostsOfFailedCopy(
    organizationId: string,
    copyId: string,
  ): Promise<void> {
    const copy = await this.prisma.ingredient.findFirst({
      select: { generationError: true, generationSource: true, status: true },
      where: scopedWhere(organizationId, { id: copyId }),
    });
    const conversion = copy && readChannelVideoConversion(copy);
    if (conversion?.state === 'failed') {
      await this.pausePosts(
        organizationId,
        copyId,
        conversion.reason ?? ENCODE_FAILURE_REASON,
      );
    }
  }

  private async verify(
    event: IChannelVideoCompletion,
    platform: CredentialPlatform,
    metadataId: string | null,
  ): Promise<void> {
    const { ingredientId, organizationId } = event;
    // Also measures the new file and stores the result on the copy. A file that
    // cannot be reached yet is checked again when the post is delivered.
    const report = await this.mediaReadinessService.evaluatePublishReadiness({
      assetIds: [ingredientId],
      organizationId,
      platforms: [platform],
    });
    await this.saveMeasurements(organizationId, ingredientId, metadataId);

    const blockers = readBlockingDiagnostics(report);
    if (blockers.length === 0) {
      return;
    }
    const reason = `The converted copy still does not fit the channel. ${formatMediaReadinessBlockers(blockers)}`;
    await transitionIngredientStatus(this.ingredientsService, {
      data: { generationError: reason },
      from: IngredientStatus.GENERATED,
      id: ingredientId,
      organizationId,
      to: IngredientStatus.REJECTED,
    });
  }

  private async saveMeasurements(
    organizationId: string,
    copyId: string,
    metadataId: string | null,
  ): Promise<void> {
    const copy = await this.prisma.ingredient.findFirst({
      select: { mediaProbe: true },
      where: scopedWhere(organizationId, { id: copyId }),
    });
    const probe = mediaProbeSchema.safeParse(copy?.mediaProbe);
    if (!metadataId || !probe.success) {
      return;
    }
    const { durationSeconds, height, sizeBytes, width } = probe.data;
    await this.metadataService.patch(metadataId, {
      ...(durationSeconds ? { duration: durationSeconds } : {}),
      ...(sizeBytes ? { size: sizeBytes } : {}),
      ...(height ? { height } : {}),
      ...(width ? { width } : {}),
    });
  }

  /** Posts already scheduled with the copy stop, and their owner is told why. */
  private async pausePosts(
    organizationId: string,
    copyId: string,
    reason: string,
  ): Promise<void> {
    let lastId: string | undefined;
    let batchSize: number;
    do {
      const posts = await this.prisma.post.findMany({
        orderBy: { id: 'asc' },
        select: { id: true },
        take: PAUSE_BATCH_SIZE,
        where: scopedWhere(organizationId, {
          ...(lastId ? { id: { gt: lastId } } : {}),
          ingredientLinks: { some: { ingredientId: copyId } },
          targetExecutionState: TargetExecutionState.SCHEDULED,
        }),
      });
      for (const { id } of posts) {
        await this.pausePost(organizationId, id, reason);
      }
      batchSize = posts.length;
      lastId = posts.at(-1)?.id;
    } while (batchSize === PAUSE_BATCH_SIZE);
  }

  private async pausePost(
    organizationId: string,
    postId: string,
    reason: string,
  ): Promise<void> {
    const message = `The video could not be converted for this channel. ${reason}`;
    const result = await this.postLifecycleService.transition({
      error: {
        code: CONVERSION_FAILED_CODE,
        failedAt: new Date().toISOString(),
        isRetryable: false,
        message,
      },
      guard: { priorExecutionStates: [TargetExecutionState.SCHEDULED] },
      nextState: TargetExecutionState.PAUSED,
      organizationId,
      postId,
      reason: CONVERSION_FAILED_CODE,
    });
    if (result.kind !== 'transitioned') {
      return;
    }
    try {
      await this.activityRecorder.record(
        createPublishFailedActivity(result.target, message, {
          attemptId: result.transitionId,
        }),
      );
    } catch (error: unknown) {
      // The post is already paused with the reason; the others still must be.
      this.loggerService.error('Channel video failure alert failed', error, {
        organizationId,
        postId,
      });
    }
  }
}
