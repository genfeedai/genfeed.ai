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
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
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
      case 'cleanup-temp-files':
        return await this.handleCleanupFiles(job);
      case 'upload-to-s3':
        return await this.handleUploadToS3(job);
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

  async handleCleanupFiles(job: Job<FileJobData>): Promise<JobResult> {
    const { ingredientId, params } = job.data;
    this.logger.log(
      `Processing cleanup job ${job.id} for ingredient ${ingredientId}`,
    );

    try {
      const tempDirs = params.tempDirs || [
        'clips',
        'image-to-videos',
        'images',
        'musics',
        'slides',
        'voices',
      ];

      if (params.isDeleteOutputEnabled) {
        tempDirs.push('output');
      }

      for (const dir of tempDirs) {
        await this.ffmpegService.removeTempDir(dir, ingredientId);
      }

      this.logger.log(`Cleaned up temp files for ingredient ${ingredientId}`);

      return {
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Cleanup failed for job ${job.id}:`, error);
      // Don't throw on cleanup failures
      return {
        error: getErrorMessage(error) || 'Cleanup failed',
        success: false,
      };
    }
  }

  async handleUploadToS3(job: Job<FileJobData>): Promise<JobResult> {
    const { ingredientId, params } = job.data;
    this.logger.log(
      `Processing S3 upload job ${job.id} for ${params.filePath}`,
    );

    try {
      await this.updateProgress(job, 0, 'Starting upload to S3...');

      const filePath = params.filePath;
      if (!filePath) {
        throw new Error('S3 upload requires a file path');
      }
      const s3Key =
        params.s3Key || this.s3Service.generateS3Key('files', ingredientId);

      const result = await this.s3Service.uploadFile(
        s3Key,
        filePath,
        params.contentType || this.getContentType(filePath),
      );

      await this.updateProgress(job, 100, 'Upload complete');

      return {
        outputPath: result.Location,
        s3Key,
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`S3 upload failed for job ${job.id}:`, error);
      throw error;
    }
  }

  async handleAddWatermark(job: Job<FileJobData>): Promise<JobResult> {
    const { ingredientId, params } = job.data;
    this.logger.log(
      `Processing watermark job ${job.id} for ingredient ${ingredientId}`,
    );

    try {
      await this.updateProgress(job, 0, 'Adding watermark...');

      const inputPath = params.filePath;
      if (!inputPath) {
        throw new Error('Watermark processing requires a file path');
      }
      const outputPath = path.join(
        path.dirname(inputPath),
        `${path.basename(inputPath, path.extname(inputPath))}_watermark${path.extname(inputPath)}`,
      );

      const text = params.watermarkText || '@genfeedai';

      await this.ffmpegService.addTextOverlay(
        inputPath,
        outputPath,
        text,
        { position: 'bottom' },
        (progress) =>
          void this.updateProgress(
            job,
            progress.percent || 50,
            'Processing watermark...',
          ),
      );

      await this.updateProgress(job, 100, 'Watermark added');

      return {
        outputPath,
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Watermark failed for job ${job.id}:`, error);
      throw error;
    }
  }

  async handleCreateClips(job: Job<FileJobData>): Promise<JobResult> {
    const { ingredientId } = job.data;
    this.logger.log(
      `Processing clips job ${job.id} for ingredient ${ingredientId}`,
    );

    try {
      await this.updateProgress(job, 0, 'Creating clips...');

      await this.updateProgress(job, 100, 'Clips created');

      return {
        outputPath: this.ffmpegService.getTempPath('clips', ingredientId),
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Create clips failed for job ${job.id}:`, error);
      throw error;
    }
  }

  async handleAddCaptionsOverlay(job: Job<FileJobData>): Promise<JobResult> {
    const { ingredientId } = job.data;
    this.logger.log(
      `Processing captions overlay job ${job.id} for ingredient ${ingredientId}`,
    );

    try {
      await this.updateProgress(job, 0, 'Adding captions overlay...');

      await this.updateProgress(job, 100, 'Captions overlay added');

      return {
        outputPath: this.ffmpegService.getTempPath('output', ingredientId),
        success: true,
      };
    } catch (error: unknown) {
      this.logger.error(`Captions overlay failed for job ${job.id}:`, error);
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

  private getContentType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    switch (ext) {
      case '.mp4':
        return 'video/mp4';
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.png':
        return 'image/png';
      case '.gif':
        return 'image/gif';
      case '.mp3':
        return 'audio/mpeg';
      default:
        return 'application/octet-stream';
    }
  }
}
