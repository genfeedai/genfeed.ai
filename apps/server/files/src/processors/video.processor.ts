import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { resolveFontFile } from '@files/helpers/utils/font/font-file.util';
import { renderCaptions } from '@files/processors/video-captions.util';
import {
  isFinalAttempt,
  isRawCutJob,
  isYoutubeUrl,
  toJobProgress,
  type VideoCompletionResult,
} from '@files/processors/video-processor.util';
import { ClipperReferenceFrameExtractionService } from '@files/services/clipper-reference-frames/clipper-reference-frame-extraction.service';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { HookRemixJobData } from '@files/services/hook-remix/hook-remix.interfaces';
import { HookRemixService } from '@files/services/hook-remix/hook-remix.service';
import { S3Service } from '@files/services/s3/s3.service';
import { VideoCompletionPublisherService } from '@files/services/video-completion/video-completion-publisher.service';
import { VideoMergeJobService } from '@files/services/video-merge/video-merge-job.service';
import { WebSocketService } from '@files/services/websocket/websocket.service';
import { YtDlpService } from '@files/services/ytdlp/ytdlp.service';
import type { FFmpegProgress } from '@files/shared/interfaces/ffmpeg.interfaces';
import {
  JobResult,
  VideoJobData,
} from '@files/shared/interfaces/job.interface';
import { FontFamily } from '@genfeedai/contracts';
import { CLIPPER_SOURCE_MAX_DURATION_SECONDS } from '@genfeedai/contracts/constants';
import {
  FILE_JOB_TYPES as JOB_TYPES,
  FILE_QUEUE_NAMES as QUEUE_NAMES,
} from '@genfeedai/contracts/queue';
import { withLongJobWorkerOptions } from '@libs/jobs/bullmq-worker-lock.options';
import { LoggerService } from '@libs/logger/logger.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import { Job } from 'bullmq';

const VIDEO_WORKER = withLongJobWorkerOptions({ concurrency: 2 });
@Processor(QUEUE_NAMES.VIDEO_PROCESSING, VIDEO_WORKER)
export class VideoProcessor extends WorkerHost {
  constructor(
    @Inject(FFmpegService) private ffmpegService: FFmpegService,
    @Inject(HookRemixService) private hookRemixService: HookRemixService,
    private readonly videoMergeJobService: VideoMergeJobService,
    @Inject(S3Service) private s3Service: S3Service,
    @Inject(WebSocketService) private webSocketService: WebSocketService,
    private readonly videoCompletionPublisher: VideoCompletionPublisherService,
    private readonly logger: LoggerService,
    private readonly clipperReferenceFrameExtractionService: ClipperReferenceFrameExtractionService,
    private readonly ytDlpService: YtDlpService,
  ) {
    super();
  }

  async process(job: Job<VideoJobData>): Promise<unknown> {
    this.logger.log(`Processing video job ${job.id}: ${job.name}`);

    switch (job.name) {
      case JOB_TYPES.MERGE_VIDEOS:
        return await this.handleMerge(job);
      case JOB_TYPES.CONVERT_FOR_CHANNEL:
        return await this.handleChannelConversion(job);
      case JOB_TYPES.RESIZE_VIDEO:
        return await this.handleResize(job);
      case JOB_TYPES.ADD_CAPTIONS:
        return await this.handleAddCaptions(job);
      case JOB_TYPES.VIDEO_TO_GIF:
        return await this.handleVideoToGif(job);
      case JOB_TYPES.REVERSE_VIDEO:
        return await this.handleReverse(job);
      case JOB_TYPES.MIRROR_VIDEO:
        return await this.handleMirror(job);
      case JOB_TYPES.REPOST_VARIANT_VIDEO:
        return await this.handleRepostVariant(job);
      case JOB_TYPES.TRIM_VIDEO:
        return await this.handleTrim(job);
      case JOB_TYPES.CLIP_TRIM:
        return await this.handleClipTrim(job);
      case JOB_TYPES.ADD_TEXT_OVERLAY:
        return await this.handleTextOverlay(job);
      case JOB_TYPES.CONVERT_TO_PORTRAIT:
        return await this.handlePortraitConversion(job);
      case JOB_TYPES.VIDEO_TO_AUDIO:
        return await this.handleVideoToAudio(job);
      case JOB_TYPES.EXTRACT_FRAMES:
        return await this.handleExtractFrames(job);
      case JOB_TYPES.EXTRACT_REFERENCE_FRAMES:
        return await this.handleExtractReferenceFrames(job);
      case JOB_TYPES.GET_VIDEO_METADATA:
        return await this.handleGetVideoMetadata(job);
      case JOB_TYPES.HOOK_REMIX:
        return await this.handleHookRemix(job);
      default:
        throw new Error(`Unknown video job type: ${job.name}`);
    }
  }

  /** Reports the failure only when no retry is left; an earlier attempt may still succeed. */
  private async publishFinalFailure(
    job: Job<VideoJobData>,
    message: string,
  ): Promise<void> {
    if (!isFinalAttempt(job)) {
      return;
    }
    const { ingredientId, organizationId, userId } = job.data;
    await this.publishVideoCompletion(
      ingredientId,
      userId,
      organizationId,
      'failed',
      null,
      message,
    );
  }

  /** Queues the completed event of a job whose output is already in S3. */
  private async publishProcessed(
    { ingredientId, organizationId, userId }: VideoJobData,
    output: { outputPath: string; s3Key: string; url: string },
  ): Promise<void> {
    await this.publishVideoCompletion(
      ingredientId,
      userId,
      organizationId,
      'completed',
      { ingredientId, ...output },
    );
  }

  private async publishVideoCompletion(
    ingredientId: string,
    userId: string,
    organizationId: string,
    status: 'completed' | 'failed',
    result?: VideoCompletionResult | null,
    error?: string,
  ): Promise<void> {
    try {
      await this.videoCompletionPublisher.publish({
        error,
        ingredientId,
        organizationId,
        result,
        status,
        timestamp: new Date().toISOString(),
        userId,
      });
      this.logger.log(`Queued video completion event for ${ingredientId}`);
    } catch (publishError: unknown) {
      // A finished job whose event was not stored must fail and run again: the
      // event is the only record that it finished. A failure report is made
      // from a job already failing, so it only logs.
      if (status === 'completed') {
        throw publishError;
      }
      this.logger.error(
        `Failed to queue video completion event: ${publishError}`,
      );
    }
  }

  private async downloadInput(
    params: { s3Key?: string; inputPath?: string },
    destinationPath: string,
  ): Promise<void> {
    if (params.s3Key) {
      await this.s3Service.downloadFile(params.s3Key, destinationPath);
    } else if (params.inputPath) {
      await this.s3Service.downloadFromUrl(params.inputPath, destinationPath);
    }
  }

  private createProgressCallback(
    websocketUrl: string,
    userId?: string,
    room?: string,
  ): (progress: FFmpegProgress) => void {
    return (progress) => {
      void this.webSocketService.emitProgress(
        websocketUrl,
        toJobProgress(progress),
        userId,
        room,
      );
    };
  }

  private async uploadAndEmitSuccess(
    outputPath: string,
    ingredientId: string,
    s3Folder: string,
    contentType: string,
    websocketUrl: string,
    userId?: string,
    room?: string,
  ): Promise<{ s3Key: string; url: string }> {
    const s3Key = this.s3Service.generateS3Key(s3Folder, ingredientId);
    await this.s3Service.uploadFile(s3Key, outputPath, contentType);
    const url = this.s3Service.getPublicUrl(s3Key);

    await this.webSocketService.emitSuccess(
      websocketUrl,
      { ingredientId, s3Key, url },
      userId,
      room,
    );

    return { s3Key, url };
  }

  async handleResize(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing resize job for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath('resize', ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);

      await this.ffmpegService.resizeVideo(
        inputPath,
        outputPath,
        params.width || 1080,
        params.height || 1920,
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'videos',
        'video/mp4',
        metadata.websocketUrl,
        userId,
        room,
      );

      await this.ffmpegService.cleanupTempFiles(inputPath);

      await this.publishProcessed(job.data, { outputPath, s3Key, url });

      return { outputPath, s3Key, success: true };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Resize job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      await this.publishFinalFailure(job, message);
      throw error;
    }
  }

  async handleChannelConversion(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing channel conversion job for ${ingredientId}`);

    try {
      const target = params.channelVideoTarget;
      if (!target) {
        throw new Error('Channel conversion job has no target limits');
      }
      const tempPath = this.ffmpegService.getTempPath(
        'channel-video',
        ingredientId,
      );
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);
      await this.ffmpegService.convertForChannel(
        inputPath,
        outputPath,
        target,
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'videos',
        'video/mp4',
        metadata.websocketUrl,
        userId,
        room,
      );
      await this.publishProcessed(job.data, { outputPath, s3Key, url });

      return { outputPath, s3Key, success: true };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Channel conversion job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      await this.publishFinalFailure(job, message);
      throw error;
    } finally {
      await this.ffmpegService.removeTempDir('channel-video', ingredientId);
    }
  }

  async handleMerge(job: Job<VideoJobData>): Promise<JobResult> {
    return await this.videoMergeJobService.process(job);
  }

  async handleAddCaptions(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing captions job for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath('captions', ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);
      await renderCaptions(this.ffmpegService, {
        inputPath,
        onProgress: this.createProgressCallback(
          metadata.websocketUrl,
          userId,
          room,
        ),
        outputPath,
        params,
        tempPath,
      });

      const { size } = fs.statSync(outputPath);
      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'videos',
        'video/mp4',
        metadata.websocketUrl,
        userId,
        room,
      );

      await this.ffmpegService.cleanupTempFiles(inputPath);
      const result = {
        jobId: String(job.id),
        jobType: JOB_TYPES.ADD_CAPTIONS,
        outputPath,
        s3Key,
        // Callers record the captioned object's size, not the input's.
        size,
        success: true,
        url,
      };
      if (isRawCutJob(job)) {
        await this.publishVideoCompletion(
          ingredientId,
          job.data.userId,
          job.data.organizationId,
          'completed',
          {
            jobId: result.jobId,
            jobType: result.jobType,
            s3Key: result.s3Key,
            url: result.url,
          },
        );
      }
      return result;
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Captions job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      if (isRawCutJob(job) && isFinalAttempt(job)) {
        await this.publishVideoCompletion(
          ingredientId,
          job.data.userId,
          job.data.organizationId,
          'failed',
          {
            jobId: String(job.id),
            jobType: JOB_TYPES.ADD_CAPTIONS,
          },
          message,
        );
      }
      throw error;
    }
  }

  async handleVideoToGif(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing GIF conversion for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath('gif', ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.gif');

      await this.downloadInput(params, inputPath);

      await this.ffmpegService.convertToGif(
        inputPath,
        outputPath,
        { fps: params.fps, width: params.width },
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const { s3Key } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'gifs',
        'image/gif',
        metadata.websocketUrl,
        userId,
        room,
      );

      await this.ffmpegService.cleanupTempFiles(inputPath);
      return { outputPath, s3Key, success: true };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`GIF conversion failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      throw error;
    }
  }

  async handleReverse(job: Job<VideoJobData>): Promise<JobResult> {
    return this.runFfmpegTransform(
      job,
      'reverse',
      (input, output, onProgress) =>
        this.ffmpegService.reverseVideo(input, output, onProgress),
    );
  }

  async handleMirror(job: Job<VideoJobData>): Promise<JobResult> {
    return this.runFfmpegTransform(job, 'mirror', (input, output, onProgress) =>
      this.ffmpegService.mirrorVideo(input, output, onProgress),
    );
  }

  async handleRepostVariant(job: Job<VideoJobData>): Promise<JobResult> {
    const { isMirrored, speed, trimStartSeconds, zoom } = job.data.params;
    const options = { isMirrored, speed, trimStartSeconds, zoom };
    return this.runFfmpegTransform(job, 'repost-variant', (input, out, onP) =>
      this.ffmpegService.repostVariantVideo(input, out, options, onP),
    );
  }

  /** Downloads, transforms, uploads and queues the completion of a whole-video effect; output.mp4 stays for the API upload, which deletes it. */
  private async runFfmpegTransform(
    job: Job<VideoJobData>,
    name: 'reverse' | 'mirror' | 'repost-variant',
    transform: (
      inputPath: string,
      outputPath: string,
      onProgress: (progress: FFmpegProgress) => void,
    ) => Promise<unknown>,
  ): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing ${name} job for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath(name, ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);
      await transform(
        inputPath,
        outputPath,
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'videos',
        'video/mp4',
        metadata.websocketUrl,
        userId,
        room,
      );

      await this.ffmpegService.cleanupTempFiles(inputPath);
      await this.publishProcessed(job.data, { outputPath, s3Key, url });
      return { outputPath, s3Key, success: true };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`${name} job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      await this.publishFinalFailure(job, message);
      throw error;
    }
  }

  async handleTrim(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, organizationId, room } =
      job.data;
    this.logger.log(`Processing trim for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath('trim', ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);

      const startTime = params.startTime || 0;
      const endTime = params.endTime || params.duration || 0;
      const duration = endTime - startTime;

      if (duration < 2 || duration > 15) {
        throw new Error('Trim duration must be between 2 and 15 seconds');
      }

      await this.ffmpegService.trimVideo(
        inputPath,
        outputPath,
        startTime,
        duration,
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const s3Key = this.s3Service.generateS3Key('videos', ingredientId);
      await this.s3Service.uploadFile(s3Key, outputPath, 'video/mp4');
      await this.ffmpegService.cleanupTempFiles(inputPath);

      await this.publishVideoCompletion(
        ingredientId,
        userId,
        organizationId,
        'completed',
        {
          duration,
          endTime,
          ingredientId,
          s3Key,
          startTime,
          url: this.s3Service.getPublicUrl(s3Key),
        },
      );

      return { outputPath, s3Key, success: true };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Trim job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      throw error;
    }
  }

  /**
   * Clip-ready trim primitive: cuts an arbitrary time range from a source
   * video with no duration guard. Returns a public URL alongside the s3Key
   * so downstream clip pipelines can consume the result directly.
   */
  async handleClipTrim(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, organizationId, room } =
      job.data;
    this.logger.log(`Processing clip trim for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath(
        'clip-trim',
        ingredientId,
      );
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);

      const startTime = params.startTime || 0;
      const endTime = params.endTime || params.duration || 0;
      const duration = endTime - startTime;

      await this.ffmpegService.trimVideo(
        inputPath,
        outputPath,
        startTime,
        duration,
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const s3Key = this.s3Service.generateS3Key('videos', ingredientId);
      await this.s3Service.uploadFile(s3Key, outputPath, 'video/mp4');
      const url = this.s3Service.getPublicUrl(s3Key);
      await this.ffmpegService.removeTempDir('clip-trim', ingredientId);

      await this.publishVideoCompletion(
        ingredientId,
        userId,
        organizationId,
        'completed',
        {
          duration,
          endTime,
          ingredientId,
          jobId: String(job.id),
          jobType: JOB_TYPES.CLIP_TRIM,
          s3Key,
          startTime,
          url,
        },
      );

      return {
        jobId: String(job.id),
        jobType: JOB_TYPES.CLIP_TRIM,
        outputPath,
        s3Key,
        success: true,
        url,
      };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Clip trim job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      if (isRawCutJob(job) && isFinalAttempt(job)) {
        await this.publishVideoCompletion(
          ingredientId,
          job.data.userId,
          job.data.organizationId,
          'failed',
          {
            jobId: String(job.id),
            jobType: JOB_TYPES.CLIP_TRIM,
          },
          message,
        );
      }
      throw error;
    }
  }

  async handleTextOverlay(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing text overlay for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath('overlay', ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);

      await this.ffmpegService.addTextOverlay(
        inputPath,
        outputPath,
        params.text || '',
        {
          fontFile: resolveFontFile(
            params.fontFamily,
            FontFamily.MONTSERRAT_BOLD,
          ),
          position: params.position || 'bottom',
        },
        this.createProgressCallback(metadata.websocketUrl, userId, room),
      );

      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'videos',
        'video/mp4',
        metadata.websocketUrl,
        userId,
        room,
      );

      await this.ffmpegService.cleanupTempFiles(inputPath);

      await this.publishProcessed(job.data, { outputPath, s3Key, url });

      return { outputPath, s3Key, success: true };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Text overlay job failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      await this.publishFinalFailure(job, message);
      throw error;
    }
  }

  async handlePortraitConversion(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params, metadata, userId, room } = job.data;
    this.logger.log(`Processing portrait conversion for ${ingredientId}`);

    try {
      const tempPath = this.ffmpegService.getTempPath('portrait', ingredientId);
      const inputPath = path.join(tempPath, 'input.mp4');
      const outputPath = path.join(tempPath, 'output.mp4');

      await this.downloadInput(params, inputPath);

      await this.ffmpegService.convertToPortrait(
        inputPath,
        outputPath,
        { height: params.height || 1920, width: params.width || 1080 },
        this.createProgressCallback(metadata.websocketUrl, userId, room),
        params.framingMode,
      );

      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'videos',
        'video/mp4',
        metadata.websocketUrl,
        userId,
        room,
      );

      await this.ffmpegService.removeTempDir('portrait', ingredientId);
      const result = {
        jobId: String(job.id),
        jobType: JOB_TYPES.CONVERT_TO_PORTRAIT,
        outputPath,
        s3Key,
        success: true,
        url,
      };
      if (isRawCutJob(job)) {
        await this.publishVideoCompletion(
          ingredientId,
          job.data.userId,
          job.data.organizationId,
          'completed',
          {
            jobId: result.jobId,
            jobType: result.jobType,
            s3Key: result.s3Key,
            url: result.url,
          },
        );
      }
      return result;
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Portrait conversion failed: ${message}`);
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      if (isRawCutJob(job) && isFinalAttempt(job)) {
        await this.publishVideoCompletion(
          ingredientId,
          job.data.userId,
          job.data.organizationId,
          'failed',
          {
            jobId: String(job.id),
            jobType: JOB_TYPES.CONVERT_TO_PORTRAIT,
          },
          message,
        );
      }
      throw error;
    }
  }

  async handleVideoToAudio(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, organizationId, params, metadata, userId, room } =
      job.data;
    this.logger.log(`Processing video-to-audio conversion for ${ingredientId}`);

    const tempPath = this.ffmpegService.getTempPath('audio', ingredientId);
    const inputPath = path.join(tempPath, 'input.mp4');
    const outputPath = path.join(tempPath, 'output.mp3');
    let sourceS3Key: string | undefined;

    try {
      let sourceDurationSeconds: number | undefined;
      let sourceUrl: string | undefined;
      if (isYoutubeUrl(params.inputPath)) {
        const maxDurationSeconds = Math.min(
          params.maxDurationSeconds ?? CLIPPER_SOURCE_MAX_DURATION_SECONDS,
          CLIPPER_SOURCE_MAX_DURATION_SECONDS,
        );
        // Only a caller that set its own limit gets the refusal before the
        // download; the 6 hour limit keeps its check on the stored file.
        await (params.maxDurationSeconds === undefined
          ? this.ytDlpService.downloadVideo(params.inputPath, inputPath)
          : this.ytDlpService.downloadVideo(params.inputPath, inputPath, {
              maxDurationSeconds,
            }));
        const sourceMetadata =
          await this.ffmpegService.getVideoMetadata(inputPath);
        const parsedSourceDuration = Number(sourceMetadata.format?.duration);
        sourceDurationSeconds = Number.isFinite(parsedSourceDuration)
          ? parsedSourceDuration
          : undefined;
        if (
          sourceDurationSeconds !== undefined &&
          sourceDurationSeconds > maxDurationSeconds
        ) {
          throw new Error(
            params.maxDurationSeconds === undefined
              ? 'Clip sources may be up to 6 hours long.'
              : YtDlpService.sourceTooLongMessage(maxDurationSeconds),
          );
        }
        sourceS3Key = this.s3Service.generateS3Key('videos', ingredientId);
        await this.s3Service.uploadFile(sourceS3Key, inputPath, 'video/mp4');
        sourceUrl = this.s3Service.getPublicUrl(sourceS3Key);
      } else if (
        params.materializeSource &&
        !params.s3Key &&
        params.inputPath
      ) {
        // Guarded download (public network only), then keep a stored copy so
        // later steps read the source by key instead of its remote URL. The
        // copy gets its own run-scoped key: `ingredients/videos/<id>` may be
        // the user's own asset, and failure cleanup deletes this key.
        // Match the existing 10 GB clip upload limit, enforcing actual
        // streamed bytes even if the remote Content-Length is missing/wrong.
        await this.s3Service.downloadFromUrl(
          params.inputPath,
          inputPath,
          10 * 1024 * 1024 * 1024,
        );
        sourceS3Key = this.s3Service.generateRunScopedKey(
          'clipper-sources',
          `${organizationId}/${ingredientId}/${randomUUID()}/source.mp4`,
        );
        await this.s3Service.uploadFile(sourceS3Key, inputPath, 'video/mp4');
        sourceUrl = this.s3Service.getPublicUrl(sourceS3Key);
      } else {
        await this.downloadInput(params, inputPath);
      }

      await this.ffmpegService.convertVideoToAudio(inputPath, outputPath, {
        audioBitrate: params.audioBitrate || '128k',
        audioCodec: params.audioCodec || 'libmp3lame',
        format: params.audioFormat || 'mp3',
      });

      const { s3Key, url } = await this.uploadAndEmitSuccess(
        outputPath,
        ingredientId,
        'audio',
        'audio/mpeg',
        metadata.websocketUrl,
        userId,
        room,
      );

      return {
        outputPath,
        s3Key,
        sourceDurationSeconds,
        sourceS3Key,
        sourceUrl,
        success: true,
        url,
      };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Video-to-audio conversion failed: ${message}`);
      if (sourceS3Key) {
        try {
          await this.s3Service.deleteFile(sourceS3Key);
        } catch (cleanupError: unknown) {
          this.logger.error(
            `Failed to delete orphaned YouTube source ${sourceS3Key}: ${getErrorMessage(cleanupError)}`,
          );
        }
      }
      await this.webSocketService.emitError(
        metadata.websocketUrl,
        message,
        userId,
        room,
      );
      throw error;
    } finally {
      await this.ffmpegService.removeTempDir('audio', ingredientId);
    }
  }

  async handleExtractFrames(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params } = job.data;
    this.logger.log(
      `Processing extract frames job ${job.id} for ingredient ${ingredientId}`,
    );

    try {
      const inputPath = params.inputPath;
      if (!inputPath) {
        throw new Error('Frame extraction requires an input path');
      }
      const outputDir =
        params.outputDir ||
        this.ffmpegService.getTempPath('frames', ingredientId);

      // Ensure output directory exists
      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
      }

      const requestedFrameCount = params.frameCount || 5;

      // Get video duration to calculate evenly spaced frame timestamps
      const metadata = await this.ffmpegService.getVideoMetadata(inputPath);
      const duration = Number.parseFloat(metadata.format?.duration ?? '0');

      if (duration <= 0) {
        // Fallback: extract a single frame at t=0 if duration unknown
        const framePath = path.join(outputDir, 'frame_0.jpg');
        await this.ffmpegService.extractFrame(inputPath, framePath, 0);
        return { frameCount: 1, outputPath: outputDir, success: true };
      }

      // Calculate evenly spaced timestamps, avoiding the very start/end
      const frameCount = Math.min(requestedFrameCount, Math.floor(duration));
      const interval = duration / (frameCount + 1);

      for (let i = 0; i < frameCount; i++) {
        const timestamp = interval * (i + 1);
        const framePath = path.join(outputDir, `frame_${i}.jpg`);
        await this.ffmpegService.extractFrame(inputPath, framePath, timestamp);
      }

      return {
        frameCount,
        outputPath: outputDir,
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Extract frames failed for job ${job.id}:`, error);
      const message = getErrorMessage(error);
      await this.publishFinalFailure(job, message);
      throw error;
    }
  }

  async handleExtractReferenceFrames(
    job: Job<VideoJobData>,
  ): Promise<JobResult> {
    const { ingredientId, organizationId, params } = job.data;
    const referenceFrames =
      await this.clipperReferenceFrameExtractionService.extract({
        organizationId,
        projectId: ingredientId,
        sourceStorageKey: params.s3Key,
        sourceUrl: params.inputPath || '',
        timestamps: params.timestamps || [],
      });

    return { referenceFrames, success: true };
  }

  async handleGetVideoMetadata(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, params } = job.data;
    this.logger.log(
      `Processing get video metadata job ${job.id} for ingredient ${ingredientId}`,
    );

    try {
      const videoPath = params.videoPath;
      if (!videoPath) {
        throw new Error('Video metadata extraction requires a video path');
      }
      const metadata = await this.ffmpegService.getVideoMetadata(videoPath);

      return {
        metadata,
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Get video metadata failed for job ${job.id}:`, error);
      const message = getErrorMessage(error);
      await this.publishFinalFailure(job, message);
      throw error;
    }
  }

  async handleHookRemix(job: Job<VideoJobData>): Promise<JobResult> {
    this.logger.log(`Processing hook remix job ${job.id}`);

    try {
      const hookRemixData: HookRemixJobData = {
        brandId: job.data.params.s3Key || '',
        ctaVideoUrl: job.data.params.inputPath || '',
        hookDurationSeconds: job.data.params.duration || 5,
        jobId: job.data.ingredientId,
        organizationId: job.data.organizationId,
        userId: job.data.userId,
        youtubeUrl: job.data.params.videoPath || '',
      };

      const result =
        await this.hookRemixService.processHookRemix(hookRemixData);

      if (!result.success) {
        throw new Error(result.error || 'Hook remix processing failed');
      }

      return {
        duration: result.duration,
        height: result.height,
        outputPath: result.s3Url,
        s3Key: result.s3Key,
        size: result.size,
        success: true,
        width: result.width,
      };
    } catch (error: unknown) {
      const message = getErrorMessage(error);
      this.logger.error(`Hook remix job ${job.id} failed: ${message}`);
      await this.publishFinalFailure(job, message);
      throw error;
    }
  }
}
