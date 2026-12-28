import { RawCutClipCompletionService } from '@api/collections/clipper-projects/services/raw-cut-clip-completion.service';
import { EditorProjectsService } from '@api/collections/editor-projects/editor-projects.service';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import {
  settleIngredientGeneration,
  settleSharedIngredientGeneration,
} from '@api/collections/ingredients/utils/ingredient-status-transition.util';
import { MetadataService } from '@api/collections/metadata/services/metadata.service';
import { WebSocketPaths } from '@api/helpers/utils/websocket/websocket.util';
import { CacheService } from '@api/services/cache/cache.service';
import { ChannelVideoCompletionService } from '@api/services/channel-video/channel-video-completion.service';
import { FileQueueService } from '@api/services/files-microservice/queue/file-queue.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  FINISHED_VIDEO_READY_EVENT,
  type FinishedVideoReadyEvent,
} from '@api/services/output-check/output-check.constants';
import { GenerationEventWebhookService } from '@api/services/webhook-client/generation-event-webhook.service';
import {
  IngredientStatus,
  JobState,
  Status,
  WebSocketEventStatus,
  WebSocketEventType,
} from '@genfeedai/contracts';
import {
  EDITOR_RENDER_PUBLIC_MESSAGES,
  type EditorRenderTerminalReason,
  type IEditorRenderCorrelation,
  type IEditorRenderOutputMetadata,
  type IJobStatusResponse,
  parseEditorRenderOutputMetadata,
  RAW_CUT_JOB_PREFIX,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ConflictException, Injectable, Optional } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';

export type VideoCompletionEvent = {
  ingredientId: string;
  userId?: string;
  organizationId: string;
  status: Status.COMPLETED | Status.FAILED;
  result?: {
    s3Key?: string;
    duration?: number;
    width?: number;
    height?: number;
    dimensions?: {
      width?: number;
      height?: number;
    };
    metadata?: {
      duration?: number;
      width?: number;
      height?: number;
    };
    [key: string]: unknown;
  };
  error?: string;
  editorRender?: IEditorRenderCorrelation;
  terminalAttempt?: number;
  terminalReason?: EditorRenderTerminalReason;
  timestamp: string;
};

const EDITOR_RENDER_STALE_MS = 45 * 60 * 1000;
const RAW_CUT_RECONCILIATION_LOCK = 'raw-cut-clip-reconciliation';
const RAW_CUT_RECONCILIATION_LOCK_TTL_SECONDS = 300;

@Traced()
@Injectable()
export class VideoCompletionService {
  constructor(
    private readonly editorProjectsService: EditorProjectsService,
    private readonly fileQueueService: FileQueueService,
    private readonly generationEventWebhookService: GenerationEventWebhookService,
    private readonly ingredientsService: IngredientsService,
    private readonly metadataService: MetadataService,
    private readonly notificationsPublisher: NotificationsPublisherService,
    private readonly rawCutClipCompletionService: RawCutClipCompletionService,
    private readonly channelVideoCompletionService: ChannelVideoCompletionService,
    private readonly cacheService: CacheService,
    private readonly logger: LoggerService,
    @Optional() private readonly events?: EventEmitter2,
  ) {}

  async handleVideoCompletion(data: VideoCompletionEvent) {
    try {
      const { ingredientId, organizationId, status, result, error } = data;

      if (data.editorRender) {
        if (status === Status.COMPLETED) {
          await this.completeEditorRender(
            data.editorRender,
            result,
            organizationId,
          );
        } else {
          await this.failEditorRender(
            data.editorRender,
            data.terminalReason,
            data.terminalAttempt,
          );
        }
        return;
      }

      if (this.isRawCutCompletion(data)) {
        await this.rawCutClipCompletionService.handleCompletion(data);
        return;
      }

      if (await this.channelVideoCompletionService.handleCompletion(data)) {
        return;
      }

      if (status === Status.COMPLETED) {
        const isSettled = await settleSharedIngredientGeneration(
          this.ingredientsService,
          {
            data: result?.s3Key ? { s3Key: result.s3Key } : {},
            id: ingredientId,
            organizationId,
            to: IngredientStatus.GENERATED,
          },
        );
        if (!isSettled) {
          this.logger.warn(
            `Ignored completion for ingredient ${ingredientId}: the generation was stopped`,
          );
          return;
        }

        this.logger.log(
          `Updated ingredient ${ingredientId} status to COMPLETED`,
        );

        if (result?.s3Key) {
          this.logger.log(`Video processed successfully: ${result.s3Key}`);
        }

        const metadataUpdate = this.extractMetadataUpdate(result);
        if (Object.keys(metadataUpdate).length > 0) {
          await this.patchIngredientMetadata(
            ingredientId,
            organizationId,
            metadataUpdate,
          );
        }

        await this.generationEventWebhookService.emitGenerationCompleted({
          generationId: ingredientId,
          kind: 'video',
          organizationId,
          output: {
            mimeType: null,
            storageKey: result?.s3Key ?? null,
            url: null,
          },
        });
      } else if (status === Status.FAILED) {
        const isSettled = await settleIngredientGeneration(
          this.ingredientsService,
          { id: ingredientId, organizationId, to: IngredientStatus.FAILED },
        );
        if (!isSettled) {
          this.logger.warn(
            `Ignored failure for ingredient ${ingredientId}: the generation already settled`,
          );
          return;
        }

        this.logger.error(
          `Updated ingredient ${ingredientId} status to FAILED: ${error}`,
        );

        await this.generationEventWebhookService.emitGenerationFailed({
          errorMessage: error ?? null,
          generationId: ingredientId,
          kind: 'video',
          organizationId,
        });
      }
    } catch (error: unknown) {
      this.logger.error(
        `Failed to handle video completion for ${data.ingredientId}:`,
        error,
      );
      // The queue retries it: every step is a compare-and-set or an idempotent write.
      throw error;
    }
  }

  async reconcileEditorRenders(): Promise<void> {
    const projects = await this.editorProjectsService.findRenderingProjects();

    const results = await Promise.allSettled(
      projects.map(async (project) => {
        const provenance =
          this.editorProjectsService.readRenderProvenance(project);
        const editorRender = provenance?.job;
        const queuedAt = provenance?.queuedAt
          ? Date.parse(provenance.queuedAt)
          : Number.NaN;
        const isStale =
          !Number.isFinite(queuedAt) ||
          Date.now() - queuedAt >= EDITOR_RENDER_STALE_MS;

        if (!editorRender) {
          if (isStale) {
            await this.editorProjectsService.markAsFailed(
              project.id,
              undefined,
              {
                attempt: 0,
                failedAt: new Date().toISOString(),
                reason: 'worker_lost',
              },
            );
          }
          return;
        }

        let job: IJobStatusResponse;
        try {
          job = await this.fileQueueService.getJobStatus(editorRender.jobId);
        } catch (error: unknown) {
          if (isStale) {
            await this.failEditorRender(editorRender, 'worker_lost');
            return;
          }
          throw error;
        }

        if (job.state === JobState.COMPLETED) {
          await this.handleVideoCompletion({
            editorRender,
            ingredientId: editorRender.ingredientId,
            organizationId: project.organizationId,
            result: job.result as VideoCompletionEvent['result'],
            status: Status.COMPLETED,
            timestamp: new Date().toISOString(),
          });
        } else if (job.state === JobState.FAILED) {
          await this.handleVideoCompletion({
            editorRender,
            error: job.failedReason,
            ingredientId: editorRender.ingredientId,
            organizationId: project.organizationId,
            status: Status.FAILED,
            terminalReason: 'renderer_failed',
            timestamp: new Date().toISOString(),
          });
        } else if (
          isStale &&
          (job.state === JobState.ACTIVE ||
            job.state === JobState.DELAYED ||
            job.state === JobState.PENDING)
        ) {
          try {
            await this.fileQueueService.cancelEditorRender(editorRender.jobId);
          } catch (error: unknown) {
            this.logger.warn(
              'Stale editor render cancellation was not accepted',
              {
                jobId: editorRender.jobId,
                reason: error instanceof Error ? error.name : 'unknown',
              },
            );
            return;
          }
          await this.failEditorRender(editorRender, 'timed_out');
        }
      }),
    );

    for (const result of results) {
      if (result.status === 'rejected') {
        this.logger.error('Failed to reconcile editor render', result.reason);
      }
    }
  }

  async reconcileRawCutClips(): Promise<void> {
    await this.cacheService.withLock(
      RAW_CUT_RECONCILIATION_LOCK,
      async () => {
        await this.rawCutClipCompletionService.reconcileActiveClips();
      },
      RAW_CUT_RECONCILIATION_LOCK_TTL_SECONDS,
    );
  }

  private isRawCutCompletion(data: VideoCompletionEvent): boolean {
    const jobId = data.result?.jobId;
    return typeof jobId === 'string' && jobId.startsWith(RAW_CUT_JOB_PREFIX);
  }

  private async completeEditorRender(
    editorRender: IEditorRenderCorrelation,
    result: VideoCompletionEvent['result'],
    organizationId: string,
  ): Promise<void> {
    let output: IEditorRenderOutputMetadata;
    try {
      output = parseEditorRenderOutputMetadata(result);
    } catch (error: unknown) {
      this.logger.error('Editor renderer returned invalid output', error);
      await this.failEditorRender(editorRender);
      return;
    }

    // Output records are unique to this render and these writes are idempotent.
    // Persist them before the project CAS so a transient failure remains
    // eligible for the next reconciliation pass.
    await Promise.all([
      this.ingredientsService.patch(editorRender.ingredientId, {
        s3Key: output.s3Key,
        status: IngredientStatus.GENERATED,
      }),
      this.metadataService.patch(editorRender.metadataId, {
        duration: output.durationSeconds,
        height: output.height,
        label: 'Editor Render',
        size: output.size,
        width: output.width,
      }),
    ]);
    try {
      await this.editorProjectsService.markAsCompleted(
        editorRender.projectId,
        editorRender.ingredientId,
        output,
        editorRender.jobId,
      );
    } catch (error: unknown) {
      if (!(error instanceof ConflictException)) {
        throw error;
      }
      // Cancellation can win after upload but before the project CAS.
      // Keep the generated ingredient terminal and retry-safe instead of
      // leaving it as a successful orphan detached from the project.
      await this.ingredientsService
        .patch(editorRender.ingredientId, {
          status: IngredientStatus.FAILED,
        })
        .catch((cleanupError: unknown) => {
          this.logger.error('Failed to clean up unclaimed render output', {
            jobId: editorRender.jobId,
            reason:
              cleanupError instanceof Error ? cleanupError.name : 'unknown',
          });
        });
      throw error;
    }
    this.announceReady(
      editorRender.ingredientId,
      organizationId,
      output.qualityAssessment,
    );
    await this.notificationsPublisher.publishVideoComplete(
      WebSocketPaths.video(editorRender.ingredientId),
      {
        eventType: WebSocketEventType.VIDEO_GENERATED,
        id: editorRender.ingredientId,
        status: WebSocketEventStatus.COMPLETED,
      },
      editorRender.userId,
      editorRender.room,
    );
  }

  /** Lets the export's own check be recorded; it is delivered either way. */
  private announceReady(
    ingredientId: string,
    organizationId: string,
    qualityAssessment: IEditorRenderOutputMetadata['qualityAssessment'],
  ): void {
    if (!qualityAssessment) return;
    try {
      this.events?.emit(FINISHED_VIDEO_READY_EVENT, {
        exportAssessment: qualityAssessment,
        ingredientId,
        organizationId,
      } satisfies FinishedVideoReadyEvent);
    } catch (error: unknown) {
      this.logger.warn('Failed to announce a finished export', {
        error,
        ingredientId,
      });
    }
  }

  private async failEditorRender(
    editorRender: IEditorRenderCorrelation,
    reason: EditorRenderTerminalReason = 'renderer_failed',
    attempt: number = 0,
  ): Promise<void> {
    const failure = {
      attempt,
      failedAt: new Date().toISOString(),
      reason,
    };
    if (reason === 'cancelled') {
      await this.editorProjectsService.markAsCancelled(
        editorRender.projectId,
        editorRender.jobId,
        failure,
      );
    } else {
      await this.editorProjectsService.markAsFailed(
        editorRender.projectId,
        editorRender.jobId,
        failure,
      );
    }
    await this.ingredientsService.patch(editorRender.ingredientId, {
      status: IngredientStatus.FAILED,
    });
    this.logger.error('Editor render reached a terminal failure', {
      attempt,
      jobId: editorRender.jobId,
      projectId: editorRender.projectId,
      reason,
    });
    await this.notificationsPublisher.publishMediaFailed(
      WebSocketPaths.video(editorRender.ingredientId),
      EDITOR_RENDER_PUBLIC_MESSAGES[reason],
      editorRender.userId,
      editorRender.room,
    );
  }

  private extractMetadataUpdate(
    result?: VideoCompletionEvent['result'],
  ): Record<string, number> {
    if (!result) {
      return {};
    }

    const metadata = result.metadata ?? {};
    const dimensions = result.dimensions ?? {};

    const duration = this.getNumericValue(result.duration, metadata.duration);
    const width = this.getNumericValue(
      result.width,
      dimensions.width,
      metadata.width,
    );
    const height = this.getNumericValue(
      result.height,
      dimensions.height,
      metadata.height,
    );

    return {
      ...(duration !== undefined ? { duration } : {}),
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
    };
  }

  private getNumericValue(
    ...values: Array<number | undefined>
  ): number | undefined {
    return values.find((value) => typeof value === 'number');
  }

  private async patchIngredientMetadata(
    ingredientId: string,
    organizationId: string,
    metadataUpdate: Record<string, number>,
  ): Promise<void> {
    const ingredient = await this.ingredientsService.findOneSelect(
      { id: ingredientId, organizationId },
      { metadataId: true },
    );

    const metadataId = ingredient?.metadataId ?? undefined;

    if (!metadataId) {
      this.logger.warn(
        `Metadata not found for completed ingredient ${ingredientId}`,
        metadataUpdate,
      );
      return;
    }

    await this.metadataService.patch(metadataId, metadataUpdate);
  }
}
