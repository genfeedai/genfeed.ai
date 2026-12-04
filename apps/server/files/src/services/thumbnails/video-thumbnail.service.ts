import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { ConfigService } from '@files/config/config.service';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import {
  REVALIDATING_CACHE_CONTROL,
  S3Service,
} from '@files/services/s3/s3.service';
import { overlayTitle } from '@files/services/thumbnails/thumbnail-title-overlay.util';
import { WatermarkExportService } from '@files/services/watermark-export/watermark-export.service';
import type { ICoverStyle } from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { assertSafeSegment, resolveContainedPath } from '@libs/security';
import {
  DestinationGuardError,
  safeFetch,
} from '@libs/security/destination-guard';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { Injectable, Optional } from '@nestjs/common';
import sharp from 'sharp';

const FAST_SEEK_PROBE_TIMEOUT_MS = 5_000;
const FAST_SEEK_RW_TIMEOUT_US = 10_000_000;
const FAST_SEEK_TIMEOUT_MS = 15_000;

@Injectable()
export class VideoThumbnailService {
  private readonly constructorName = this.constructor.name;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly ffmpegService: FFmpegService,
    private readonly s3Service: S3Service,
    private readonly watermarkExport: WatermarkExportService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  /**
   * Generate thumbnail from video and upload to S3
   * @param videoUrl - URL or S3 key of the video
   * @param ingredientId - ID of the ingredient/video
   * @param timeInSeconds - Time in seconds to extract frame (default: 1)
   * @param width - Thumbnail width (default: 720, will maintain aspect ratio)
   * @param title - Optional title laid over the frame as a cover
   * @param coverStyle - The cover title style and the brand signature laid over the frame
   * @returns Public URL of the uploaded thumbnail
   */
  async generateThumbnail(
    videoUrl: string,
    ingredientId: string,
    timeInSeconds: number = 1,
    width: number = 720,
    title?: string,
    isCover = false,
    coverStyle?: ICoverStyle,
  ): Promise<string> {
    const safeIngredientId = assertSafeSegment(
      ingredientId,
      'ingredientId',
      createBadRequest,
    );
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    const thumbnailStartTime = Date.now();

    this.loggerService.log(`${url} started`, {
      ingredientId,
      timeInSeconds,
      videoUrl,
      width,
    });

    try {
      const tempPath = this.ffmpegService.getTempPath(
        'thumbnail',
        safeIngredientId,
      );

      const videoPath = resolveContainedPath(
        tempPath,
        'input.mp4',
        createBadRequest,
      );
      const thumbnailPath = resolveContainedPath(
        tempPath,
        'thumbnail.jpg',
        createBadRequest,
      );

      // Ensure temp directory exists
      await fs.promises.mkdir(tempPath, { recursive: true });

      const isRemoteHttpUrl =
        videoUrl.startsWith('http://') || videoUrl.startsWith('https://');
      const { downloadDuration, extractDuration } =
        await this.extractVideoFrame({
          ingredientId,
          isRemoteHttpUrl,
          logPrefix: url,
          thumbnailPath,
          timeInSeconds,
          videoPath,
          videoUrl,
        });

      // Resize thumbnail using sharp (maintain aspect ratio)
      const resizeStartTime = Date.now();
      const resizedThumbnailBuffer = await this.composeThumbnail(
        thumbnailPath,
        width,
        title,
        coverStyle,
      );
      const resizeDuration = Date.now() - resizeStartTime;

      const thumbnailSizeKB = (resizedThumbnailBuffer.length / 1024).toFixed(2);

      this.loggerService.log(`${url} thumbnail resized`, {
        ingredientId,
        resizeDuration: `${resizeDuration}ms`,
        thumbnailSize: `${thumbnailSizeKB} KB`,
        width,
      });

      const { s3Key, publicUrl, uploadDuration } = await this.uploadThumbnail(
        resizedThumbnailBuffer,
        safeIngredientId,
        isCover || Boolean(title),
      );
      const totalDuration = Date.now() - thumbnailStartTime;

      await this.ffmpegService.cleanupTempFiles(videoPath, thumbnailPath);

      this.loggerService.log(`${url} succeeded`, {
        downloadDuration: `${downloadDuration}ms`,
        extractDuration: `${extractDuration}ms`,
        ingredientId,
        resizeDuration: `${resizeDuration}ms`,
        s3Key,
        thumbnailSize: `${thumbnailSizeKB} KB`,
        thumbnailUrl: publicUrl,
        totalDuration: `${totalDuration}ms`,
        uploadDuration: `${uploadDuration}ms`,
      });

      return publicUrl;
    } catch (error: unknown) {
      const totalDuration = Date.now() - thumbnailStartTime;
      this.loggerService.error(`${url} failed`, error, {
        duration: `${totalDuration}ms`,
        ingredientId,
        videoUrl,
      });
      throw error;
    }
  }

  /** Resizes the extracted frame, then lays the cover title and the brand signature over it. */
  private async composeThumbnail(
    framePath: string,
    width: number,
    title?: string,
    coverStyle?: ICoverStyle,
  ): Promise<Buffer> {
    if (!title && !coverStyle?.signature) {
      return sharp(framePath)
        .resize(width, null, { withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer();
    }
    const resizedFrame = await sharp(framePath)
      .resize(width, null, { withoutEnlargement: true })
      .toBuffer();
    const titled = title
      ? await overlayTitle(resizedFrame, title, coverStyle?.title)
      : resizedFrame;
    const signed = coverStyle?.signature
      ? await this.watermarkExport.applyToImage(titled, [coverStyle.signature])
      : titled;
    return sharp(signed).jpeg({ quality: 85 }).toBuffer();
  }

  private async extractVideoFrame(input: {
    ingredientId: string;
    isRemoteHttpUrl: boolean;
    logPrefix: string;
    thumbnailPath: string;
    timeInSeconds: number;
    videoPath: string;
    videoUrl: string;
  }): Promise<{ downloadDuration: number; extractDuration: number }> {
    const {
      ingredientId,
      isRemoteHttpUrl,
      logPrefix,
      thumbnailPath,
      timeInSeconds,
      videoPath,
      videoUrl,
    } = input;

    if (isRemoteHttpUrl) {
      const fastSeekStartTime = Date.now();
      const extractedRemotely = await this.tryFastSeekRemoteFrame(
        videoUrl,
        thumbnailPath,
        timeInSeconds,
        ingredientId,
      );
      if (extractedRemotely) {
        const extractDuration = Date.now() - fastSeekStartTime;
        this.loggerService.log(
          `${logPrefix} frame extracted via remote fast-seek`,
          {
            extractDuration: `${extractDuration}ms`,
            ingredientId,
            timeInSeconds,
          },
        );
        return { downloadDuration: 0, extractDuration };
      }
    }

    const downloadStartTime = Date.now();
    if (isRemoteHttpUrl) {
      await this.s3Service.downloadFromUrl(videoUrl, videoPath);
    } else {
      await this.s3Service.downloadFile(videoUrl, videoPath);
    }
    const downloadDuration = Date.now() - downloadStartTime;

    const videoSizeMB = await fs.promises
      .stat(videoPath)
      .then((stats) => (stats.size / (1024 * 1024)).toFixed(2))
      .catch(() => 'unknown');

    this.loggerService.log(`${logPrefix} video downloaded`, {
      downloadDuration: `${downloadDuration}ms`,
      ingredientId,
      videoSize: `${videoSizeMB} MB`,
      videoUrl,
    });

    const extractStartTime = Date.now();
    await this.ffmpegService.extractFrame(
      videoPath,
      thumbnailPath,
      timeInSeconds,
    );
    const extractDuration = Date.now() - extractStartTime;

    this.loggerService.log(`${logPrefix} frame extracted`, {
      extractDuration: `${extractDuration}ms`,
      ingredientId,
      timeInSeconds,
    });

    return { downloadDuration, extractDuration };
  }

  /**
   * Attempts HTTP range fast-seek extraction directly from a validated remote
   * URL so large videos do not need to be downloaded to disk just for 1 frame.
   * Preserves SSRF / destination-guard checks by rethrowing DestinationGuardError.
   */
  private async tryFastSeekRemoteFrame(
    videoUrl: string,
    thumbnailPath: string,
    timeInSeconds: number,
    ingredientId: string,
  ): Promise<boolean> {
    let validatedUrl: string;
    try {
      const probe = await safeFetch(videoUrl, {
        headers: { Range: 'bytes=0-0' },
        signal: AbortSignal.timeout(FAST_SEEK_PROBE_TIMEOUT_MS),
      });
      await probe.body?.cancel();
      const supportsRanges =
        probe.status === 206 ||
        probe.headers.get('accept-ranges')?.toLowerCase() === 'bytes';
      if (!probe.ok || !supportsRanges) {
        return false;
      }
      validatedUrl = probe.url || videoUrl;
    } catch (error: unknown) {
      if (error instanceof DestinationGuardError) {
        throw error;
      }
      this.loggerService.warn(
        `${this.constructorName} remote fast-seek probe failed, falling back to full download`,
        {
          error: error instanceof Error ? error.message : String(error),
          ingredientId,
        },
      );
      return false;
    }

    const safeSeekSeconds =
      Number.isFinite(timeInSeconds) && timeInSeconds >= 0 ? timeInSeconds : 0;
    const args = [
      '-protocol_whitelist',
      'file,http,https,tcp,tls,crypto',
      '-rw_timeout',
      String(FAST_SEEK_RW_TIMEOUT_US),
      '-ss',
      safeSeekSeconds.toString(),
      '-i',
      validatedUrl,
      '-frames:v',
      '1',
      '-y',
      thumbnailPath,
    ];

    try {
      const captureResult = await this.runWithTimeout(
        this.ffmpegService.executeFFmpegCapture(args),
        FAST_SEEK_TIMEOUT_MS,
      );
      if (captureResult.code === 0) {
        const stats = await fs.promises.stat(thumbnailPath).catch(() => null);
        if (stats && stats.size > 0) {
          return true;
        }
      }
    } catch (error: unknown) {
      this.loggerService.warn(
        `${this.constructorName} remote fast-seek extraction failed, falling back to full download`,
        {
          error: error instanceof Error ? error.message : String(error),
          ingredientId,
        },
      );
    }

    await fs.promises.unlink(thumbnailPath).catch(() => undefined);
    return false;
  }

  private async runWithTimeout<T>(
    promise: Promise<T>,
    timeoutMs: number,
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Remote fast-seek thumbnail extraction timed out'));
      }, timeoutMs);
    });
    // Prevent unhandled rejection if the underlying capture settles after timeout.
    void promise.catch(() => undefined);
    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private async uploadThumbnail(
    thumbnailBuffer: Buffer,
    ingredientId: string,
    isCover: boolean,
  ): Promise<{ s3Key: string; publicUrl: string; uploadDuration: number }> {
    // A cover or preview must not overwrite the plain still stored under the
    // ingredient id, whether or not it carries a title.
    const isUniqueKey =
      Boolean(this.configService?.isAuthorizedMediaDeliveryEnabled) || isCover;
    const requestedKey = this.s3Service.generateS3Key(
      'thumbnails',
      isUniqueKey ? randomUUID() : ingredientId,
    );
    const uploadStartTime = Date.now();
    // Reused plain thumbnail keys overwrite the same S3 object on regeneration,
    // so they must use a revalidating cache policy instead of immutable.
    const uploaded = isUniqueKey
      ? await this.s3Service.uploadBuffer(
          requestedKey,
          thumbnailBuffer,
          'image/jpeg',
        )
      : await this.s3Service.uploadBuffer(
          requestedKey,
          thumbnailBuffer,
          'image/jpeg',
          REVALIDATING_CACHE_CONTROL,
        );
    const uploadDuration = Date.now() - uploadStartTime;
    if (this.configService?.isAuthorizedMediaDeliveryEnabled && !uploaded?.Key)
      throw new Error('Thumbnail upload returned no stored key');
    const s3Key = uploaded?.Key ?? requestedKey;
    const publicUrl = this.configService?.isAuthorizedMediaDeliveryEnabled
      ? await this.s3Service.getPresignedDownloadUrlForStoredKey(s3Key, 300)
      : this.s3Service.getPublicUrl(s3Key);
    return { s3Key, publicUrl, uploadDuration };
  }

  /**
   * Generate thumbnail from video S3 key
   * Convenience method that extracts ingredientId from S3 key or uses provided ID
   */
  generateThumbnailFromS3Key(
    s3Key: string,
    ingredientId: string,
    timeInSeconds?: number,
  ): Promise<string> {
    const videoUrl = this.s3Service.getPublicUrl(s3Key);
    return this.generateThumbnail(videoUrl, ingredientId, timeInSeconds);
  }
}
