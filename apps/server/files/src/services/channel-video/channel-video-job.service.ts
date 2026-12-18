import path from 'node:path';
import { toJobProgress } from '@files/processors/video-processor.util';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { S3Service } from '@files/services/s3/s3.service';
import { VideoCompletionPublisherService } from '@files/services/video-completion/video-completion-publisher.service';
import { WebSocketService } from '@files/services/websocket/websocket.service';
import type {
  JobResult,
  VideoJobData,
} from '@files/shared/interfaces/job.interface';
import { LoggerService } from '@libs/logger/logger.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';

const TEMP_FOLDER = 'channel-video';

/** Encodes one video to a channel's limits and stores it as a separate copy (#13626). */
@Injectable()
export class ChannelVideoJobService {
  constructor(
    private readonly ffmpegService: FFmpegService,
    private readonly s3Service: S3Service,
    private readonly webSocketService: WebSocketService,
    private readonly videoCompletionPublisher: VideoCompletionPublisherService,
    private readonly logger: LoggerService,
  ) {}

  async process(job: Job<VideoJobData>): Promise<JobResult> {
    const { ingredientId, metadata, room, userId } = job.data;
    this.logger.log(`Processing channel conversion job for ${ingredientId}`);

    try {
      const { outputPath, s3Key, url } = await this.convert(job.data);
      await this.webSocketService.emitSuccess(
        metadata.websocketUrl,
        { ingredientId, s3Key, url },
        userId,
        room,
      );
      await this.videoCompletionPublisher.publishProcessed(job.data, {
        outputPath,
        s3Key,
        url,
      });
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
      await this.videoCompletionPublisher.publishFinalFailure(job, message);
      throw error;
    } finally {
      await this.ffmpegService.removeTempDir(TEMP_FOLDER, ingredientId);
    }
  }

  private async convert({
    ingredientId,
    metadata,
    params,
    room,
    userId,
  }: VideoJobData): Promise<{
    outputPath: string;
    s3Key: string;
    url: string;
  }> {
    const target = params.channelVideoTarget;
    if (!target) {
      throw new Error('Channel conversion job has no target limits');
    }
    const tempPath = this.ffmpegService.getTempPath(TEMP_FOLDER, ingredientId);
    const inputPath = path.join(tempPath, 'input.mp4');
    const outputPath = path.join(tempPath, 'output.mp4');

    if (params.s3Key) {
      await this.s3Service.downloadFile(params.s3Key, inputPath);
    } else if (params.inputPath) {
      await this.s3Service.downloadFromUrl(params.inputPath, inputPath);
    }
    await this.ffmpegService.convertForChannel(
      inputPath,
      outputPath,
      target,
      (progress) => {
        void this.webSocketService.emitProgress(
          metadata.websocketUrl,
          toJobProgress(progress),
          userId,
          room,
        );
      },
    );

    const s3Key = this.s3Service.generateS3Key('videos', ingredientId);
    await this.s3Service.uploadFile(s3Key, outputPath, 'video/mp4');
    return { outputPath, s3Key, url: this.s3Service.getPublicUrl(s3Key) };
  }
}
