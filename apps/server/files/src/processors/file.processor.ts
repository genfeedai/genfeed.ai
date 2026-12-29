import * as fs from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { DEFAULT_DOWNLOAD_MAX_BYTES } from '@files/constants/download.constants';
import { downloadPublicMediaToFile } from '@files/services/audio-overlay/media-download';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { S3Service } from '@files/services/s3/s3.service';
import { WebSocketService } from '@files/services/websocket/websocket.service';
import type {
  FileJobData,
  JobProgress,
  JobResult,
} from '@files/shared/interfaces/job.interface';
import { FILE_QUEUE_NAMES as QUEUE_NAMES } from '@genfeedai/contracts/queue';
import { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Inject } from '@nestjs/common';
import type { Job } from 'bullmq';

const TRAILING_SLASH_PATTERN = /\/$/;

@Processor(QUEUE_NAMES.FILE_PROCESSING, { concurrency: 4 })
export class FileProcessor extends WorkerHost {
  constructor(
    private readonly configService: ConfigService,
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
    private readonly logger: LoggerService,
    @Inject(S3Service) private readonly s3Service: S3Service,
    @Inject(WebSocketService)
    private readonly websocketService: WebSocketService,
  ) {
    super();
  }

  async process(job: Job<FileJobData>): Promise<unknown> {
    this.logger.log(`Processing file job ${job.id}: ${job.name}`);

    switch (job.name) {
      case 'download-file':
        return await this.handleDownloadFile(job);
      default:
        throw new Error(`Unknown file job type: ${job.name}`);
    }
  }

  async handleDownloadFile(job: Job<FileJobData>): Promise<JobResult> {
    const { ingredientId, params } = job.data;
    this.logger.log(`Processing download job ${job.id} for ${params.url}`);

    try {
      await this.updateProgress(job, 0, 'Starting download...');

      const tempDir = this.ffmpegService.getTempPath(
        params.type || 'downloads',
        ingredientId,
      );
      const extension = this.getExtension(params.type);
      const filename = `file-${params.index || Date.now()}.${extension}`;
      const filePath = path.join(tempDir, filename);

      let downloadUrl = params.url || '';
      if (params.sourceStorageKey) {
        downloadUrl = await this.s3Service.getPresignedDownloadUrlForStoredKey(
          params.sourceStorageKey,
          300,
        );
      } else if (
        this.configService.isAuthorizedMediaDeliveryEnabled &&
        downloadUrl.startsWith(
          `${this.configService.ingredientsEndpoint.replace(TRAILING_SLASH_PATTERN, '')}/`,
        )
      ) {
        throw new Error('The queued media source has no canonical stored key');
      }
      const isImage = params.type === 'images' || params.type === 'trainings';
      const downloadPath = isImage ? `${filePath}.source` : filePath;
      await downloadPublicMediaToFile(
        downloadUrl,
        downloadPath,
        DEFAULT_DOWNLOAD_MAX_BYTES,
        this.configService,
      );
      const { size } = await fs.promises.stat(downloadPath);

      if (isImage) {
        try {
          await safeSharp(downloadPath)
            .rotate()
            .resize({ width: 1080, withoutEnlargement: true })
            .jpeg({ quality: 80 })
            .toFile(filePath);
        } finally {
          await fs.promises.rm(downloadPath, { force: true });
        }
      }

      await this.updateProgress(job, 100, 'Download complete');

      return {
        outputPath: filePath,
        size,
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Download failed for job ${job.id}:`, error);
      throw error;
    }
  }

  private async updateProgress(
    job: Job,
    percent: number,
    status: string,
  ): Promise<void> {
    const progress: JobProgress = {
      percent,
      time: new Date().toISOString(),
    };

    await job.updateProgress(progress);

    // Send WebSocket update
    await this.websocketService.sendProgress(job.data.ingredientId, {
      jobId: job.id?.toString() || 'unknown',
      progress: percent,
      status,
      type: job.name,
    });
  }

  private getExtension(type?: string): string {
    switch (type) {
      case 'images':
      case 'trainings':
        return 'jpeg';
      case 'videos':
      case 'image-to-videos':
      case 'clips':
        return 'mp4';
      case 'voices':
      case 'musics':
        return 'mp3';
      default:
        return 'bin';
    }
  }
}
