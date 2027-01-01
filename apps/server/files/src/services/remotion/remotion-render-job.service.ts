import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { normalizeVideoAudioIfRequested } from '@files/services/ffmpeg/helpers/loudnorm.helper';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { classifyEditorRenderError } from '@files/services/remotion/editor-render-error.util';
import {
  EditorRenderCancelledError,
  RemotionRendererService,
} from '@files/services/remotion/remotion-renderer.service';
import { S3Service } from '@files/services/s3/s3.service';
import { VideoCompletionPublisherService } from '@files/services/video-completion/video-completion-publisher.service';
import { WebSocketService } from '@files/services/websocket/websocket.service';
import type {
  JobResult,
  VideoJobData,
} from '@files/shared/interfaces/job.interface';
import type { EditorRenderAssessment } from '@genfeedai/contracts/api-types/contracts';
import {
  EDITOR_RENDERER_VERSION,
  type IEditorRenderCorrelation,
  type IEditorRenderJobParams,
  type IEditorRenderOutputMetadata,
} from '@genfeedai/contracts/interfaces';
import {
  buildVideoQaReport,
  DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
  DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
} from '@genfeedai/workflows/video-qa';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';

const TRAILING_SLASH_PATTERN = /\/$/;

type EditorRenderResult = JobResult & IEditorRenderOutputMetadata;
type EditorRenderParams = IEditorRenderJobParams & {
  editorRender: IEditorRenderCorrelation;
};

@Injectable()
export class RemotionRenderJobService {
  constructor(
    private readonly configService: ConfigService,
    private readonly ffmpegService: FFmpegService,
    private readonly remotionRendererService: RemotionRendererService,
    private readonly s3Service: S3Service,
    private readonly webSocketService: WebSocketService,
    private readonly videoCompletionPublisher: VideoCompletionPublisherService,
    private readonly logger: LoggerService,
  ) {}

  async process(job: Job<VideoJobData>): Promise<EditorRenderResult> {
    const { ingredientId, metadata, organizationId, room, userId } = job.data;
    const queuedParams = this.readParams(job.data);
    const { params, authorizedUrls } =
      await this.hydrateStoredAssets(queuedParams);
    const tempPath = this.ffmpegService.getTempPath(
      'editor-render',
      `${ingredientId}-${job.id}`,
    );
    const compositionPath = path.join(tempPath, 'composition.mp4');
    let lastLoggedProgress = -25;

    try {
      this.assertTrustedAssets(
        params.assetManifest,
        params.snapshot,
        authorizedUrls,
      );

      if (params.editorRender.cancelRequestedAt) {
        throw new EditorRenderCancelledError();
      }

      this.logger.log('Starting editor render', {
        attempt: job.attemptsMade + 1,
        jobId: String(job.id),
        projectId: params.editorRender.projectId,
        rendererVersion: EDITOR_RENDERER_VERSION,
      });
      await this.remotionRendererService.render(
        params,
        compositionPath,
        (progress) => {
          const percent = Math.round(progress * 100);
          if (percent - lastLoggedProgress >= 25) {
            lastLoggedProgress = percent;
            this.logger.log('Editor render progress', {
              jobId: String(job.id),
              percent,
              projectId: params.editorRender.projectId,
              rendererVersion: EDITOR_RENDERER_VERSION,
            });
          }
          void job.updateProgress(percent).catch((error: unknown) => {
            this.logger.warn('Failed to persist editor render progress', {
              jobId: String(job.id),
              reason: error instanceof Error ? error.name : 'unknown',
            });
          });
          if (job.data.params.isPersistedOutputOnly) return;
          void this.webSocketService.emitProgress(
            metadata.websocketUrl,
            { percent },
            userId,
            room,
          );
        },
        String(job.id),
      );

      const outputPath = await normalizeVideoAudioIfRequested({
        ffmpegService: this.ffmpegService,
        normalizedPath: path.join(tempPath, 'loudnorm.mp4'),
        outputPath: compositionPath,
        params: job.data.params,
      });
      const qualityAssessment = await this.assessExport(outputPath, params);
      const requestedKey = this.s3Service.generateS3Key(
        'videos',
        this.configService.isAuthorizedMediaDeliveryEnabled
          ? randomUUID()
          : ingredientId,
      );
      const uploaded = await this.s3Service.uploadFile(
        requestedKey,
        outputPath,
        'video/mp4',
      );
      if (this.configService.isAuthorizedMediaDeliveryEnabled && !uploaded?.Key)
        throw new Error('Rendered upload returned no stored key');
      const s3Key = uploaded?.Key ?? requestedKey;
      const url = this.s3Service.getPublicUrl(s3Key);
      const result: EditorRenderResult = {
        qualityAssessment,
        durationFrames: params.snapshot.totalDurationFrames,
        durationSeconds:
          params.snapshot.totalDurationFrames / params.snapshot.settings.fps,
        fps: params.snapshot.settings.fps,
        height: params.snapshot.settings.height,
        rendererVersion: EDITOR_RENDERER_VERSION,
        s3Key,
        size: statSync(outputPath).size,
        success: true,
        url,
        width: params.snapshot.settings.width,
      };

      // Anonymous event orders collect the stored result through job status.
      if (job.data.params.isPersistedOutputOnly) return result;
      await this.webSocketService.emitSuccess(
        metadata.websocketUrl,
        { ingredientId, s3Key, url },
        userId,
        room,
      );
      // Not caught: a render whose event was not stored fails and runs again.
      await this.videoCompletionPublisher.publish({
        editorRender: params.editorRender,
        ingredientId,
        organizationId,
        result,
        status: 'completed',
        timestamp: new Date().toISOString(),
        userId,
      });
      this.logger.log('Completed editor render', {
        jobId: String(job.id),
        projectId: params.editorRender.projectId,
        rendererVersion: EDITOR_RENDERER_VERSION,
      });
      return result;
    } catch (error: unknown) {
      // Awaited, so the failure is handled while `finally` still cleans up.
      return await this.handleProcessFailure(error, job, params);
    } finally {
      await rm(tempPath, { force: true, recursive: true }).catch(
        (error: unknown) => {
          this.logger.warn('Failed to remove editor render temp directory', {
            jobId: String(job.id),
            reason: error instanceof Error ? error.name : 'unknown',
          });
        },
      );
    }
  }

  private async assessExport(
    outputPath: string,
    params: EditorRenderParams,
  ): Promise<EditorRenderAssessment> {
    const checkedAt = new Date().toISOString();
    try {
      const inspection = await this.ffmpegService.inspectVideoQa(outputPath, {
        blackDurationSeconds: DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
        freezeDurationSeconds: DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
      });
      const report = buildVideoQaReport({
        inspection: { ...inspection, contactSheetUrl: null },
        contract: {
          expectedDurationSeconds:
            params.snapshot.totalDurationFrames / params.snapshot.settings.fps,
          expectedWidth: params.snapshot.settings.width,
          expectedHeight: params.snapshot.settings.height,
          expectedFrameRate: params.snapshot.settings.fps,
          loudnessTargetLufs: DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
          loudnessToleranceLufs: DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
          captionCues: params.snapshot.tracks.flatMap((track) =>
            track.clips.flatMap((clip) =>
              clip.textOverlay
                ? [
                    {
                      start: clip.startFrame / params.snapshot.settings.fps,
                      end:
                        (clip.startFrame + clip.durationFrames) /
                        params.snapshot.settings.fps,
                      text: clip.textOverlay.text,
                    },
                  ]
                : [],
            ),
          ),
          isCaptionOverlapAllowed: true,
        },
      });
      return { state: 'evaluated', checkedAt, report };
    } catch {
      this.logger.warn('Final export signal inspection unavailable', {
        projectId: params.editorRender.projectId,
      });
      return {
        state: 'unavailable',
        checkedAt,
        reason: 'signal_inspection_unavailable',
      };
    }
  }

  private async handleProcessFailure(
    error: unknown,
    job: Job<VideoJobData>,
    params: EditorRenderParams,
  ): Promise<never> {
    const { ingredientId, metadata, organizationId, room, userId } = job.data;
    const classified = classifyEditorRenderError(error);
    const configuredAttempts = job.opts.attempts ?? 1;
    // BullMQ 5 increments attemptsMade in moveToFailed, after the processor
    // rejects. Inside this catch it is therefore zero-based.
    const isFinalAttempt = job.attemptsMade + 1 >= configuredAttempts;
    const isUnrecoverable = error instanceof UnrecoverableError;
    const isTerminal =
      isUnrecoverable || classified.reason === 'cancelled' || isFinalAttempt;
    this.logger.error('Editor render attempt failed', {
      attempt: job.attemptsMade + 1,
      isTerminal,
      jobId: String(job.id),
      projectId: params.editorRender.projectId,
      reason: classified.reason,
      rendererVersion: EDITOR_RENDERER_VERSION,
    });
    if (isTerminal && !job.data.params.isPersistedOutputOnly) {
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        classified.publicMessage,
        userId,
        room,
      );
      await this.videoCompletionPublisher
        .publish({
          editorRender: params.editorRender,
          error: classified.publicMessage,
          ingredientId,
          organizationId,
          status: 'failed',
          terminalAttempt: job.attemptsMade + 1,
          terminalReason: classified.reason,
          timestamp: new Date().toISOString(),
          userId,
        })
        .catch((publishError: unknown) => {
          this.logger.warn('Failed to publish editor render failure event', {
            jobId: String(job.id),
            reason:
              publishError instanceof Error ? publishError.name : 'unknown',
          });
        });
    }
    if (isUnrecoverable) {
      throw error;
    }
    if (classified.reason === 'cancelled') {
      throw new UnrecoverableError(classified.publicMessage);
    }
    throw error;
  }

  async requestCancellation(
    job: Job<VideoJobData>,
    requestedAt: string,
  ): Promise<IEditorRenderCorrelation> {
    const params = this.readParams(job.data);
    const editorRender = {
      ...params.editorRender,
      cancelRequestedAt: requestedAt,
    };
    await job.updateData({
      ...job.data,
      params: {
        ...job.data.params,
        editorRender,
      },
    });

    return editorRender;
  }

  private readParams(data: VideoJobData): EditorRenderParams {
    const {
      assetManifest,
      editorRender,
      rendererVersion,
      snapshot,
      editorSourceStorageKeys,
    } = data.params;

    if (
      !assetManifest ||
      !editorRender ||
      !snapshot ||
      rendererVersion !== EDITOR_RENDERER_VERSION
    ) {
      throw new UnrecoverableError(
        'Editor render job is missing its validated snapshot or completion correlation.',
      );
    }

    return {
      assetManifest,
      editorRender,
      rendererVersion,
      snapshot,
      ...(editorSourceStorageKeys
        ? { sourceStorageKeys: editorSourceStorageKeys }
        : {}),
    };
  }

  private async hydrateStoredAssets(queued: EditorRenderParams): Promise<{
    params: EditorRenderParams;
    authorizedUrls?: ReadonlyMap<string, string>;
  }> {
    if (!this.configService.isAuthorizedMediaDeliveryEnabled)
      return { params: queued };
    const urls = new Map<string, string>();
    for (const asset of queued.assetManifest) {
      const key = queued.sourceStorageKeys?.[asset.clipId];
      if (!key)
        throw new UnrecoverableError(
          'Editor render asset has no canonical stored key.',
        );
      urls.set(
        asset.clipId,
        await this.s3Service.getPresignedDownloadUrlForStoredKey(key, 900),
      );
    }
    const urlFor = (clipId: string): string => {
      const url = urls.get(clipId);
      if (!url)
        throw new UnrecoverableError(
          'Editor render snapshot contains an untrusted asset.',
        );
      return url;
    };
    return {
      authorizedUrls: urls,
      params: {
        ...queued,
        assetManifest: queued.assetManifest.map((asset) => ({
          ...asset,
          ingredientUrl: urlFor(asset.clipId),
        })),
        snapshot: {
          ...queued.snapshot,
          tracks: queued.snapshot.tracks.map((track) => ({
            ...track,
            clips:
              track.type === 'text'
                ? track.clips.map((clip) => ({ ...clip }))
                : track.clips.map((clip) => ({
                    ...clip,
                    ingredientUrl: urlFor(clip.id),
                  })),
          })),
        },
      },
    };
  }

  private assertTrustedAssets(
    assetManifest: IEditorRenderJobParams['assetManifest'],
    snapshot: IEditorRenderJobParams['snapshot'],
    authorizedUrls?: ReadonlyMap<string, string>,
  ): void {
    const trustedBase = new URL(this.configService.ingredientsEndpoint);
    const trustedPath = trustedBase.pathname.replace(
      TRAILING_SLASH_PATTERN,
      '',
    );
    const trustedUrlByClipId = new Map(
      assetManifest.map((asset) => [asset.clipId, asset.ingredientUrl]),
    );

    for (const asset of assetManifest) {
      // Only URLs freshly minted here from trusted scoped queue keys may carry signatures.
      if (authorizedUrls) {
        if (asset.ingredientUrl !== authorizedUrls.get(asset.clipId))
          throw new UnrecoverableError(
            'Editor render asset URL is not approved.',
          );
        continue;
      }
      let url: URL;
      try {
        url = new URL(asset.ingredientUrl);
      } catch {
        throw new UnrecoverableError(
          'Editor render asset URL is not approved.',
        );
      }
      if (
        url.origin !== trustedBase.origin ||
        !url.pathname.startsWith(`${trustedPath}/`) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      ) {
        throw new UnrecoverableError(
          'Editor render asset origin is not approved.',
        );
      }
    }

    for (const track of snapshot.tracks) {
      if (track.type === 'text') {
        continue;
      }
      for (const clip of track.clips) {
        if (trustedUrlByClipId.get(clip.id) !== clip.ingredientUrl) {
          throw new UnrecoverableError(
            'Editor render snapshot contains an untrusted asset.',
          );
        }
      }
    }
  }
}
