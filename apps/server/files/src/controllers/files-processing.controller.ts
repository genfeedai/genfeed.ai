import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import {
  downloadPublicMedia,
  downloadPublicMediaToFile,
} from '@files/services/audio-overlay/media-download';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { FilesService } from '@files/services/files/files.service';
import { ImagesSplitService } from '@files/services/images/images-split.service';
import { VideoThumbnailService } from '@files/services/thumbnails/video-thumbnail.service';
import { UploadService } from '@files/services/upload/upload.service';
import type { ICoverStyle } from '@genfeedai/contracts/interfaces';
import type { StorageProvider } from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveContainedObjectKey } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Inject,
  Optional,
  Post,
} from '@nestjs/common';

const IMAGE_DOWNLOAD_LIMIT_BYTES = 50 * 1024 * 1024;
const VIDEO_DOWNLOAD_LIMIT_BYTES = 500 * 1024 * 1024;

@Controller('files')
export class FilesProcessingController {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
    @Inject(FilesService) private readonly filesService: FilesService,
    @Inject(ImagesSplitService)
    private readonly imagesSplitService: ImagesSplitService,
    private readonly logger: LoggerService,
    @Inject(UploadService) private readonly uploadService: UploadService,
    @Inject(VideoThumbnailService)
    private readonly videoThumbnailService: VideoThumbnailService,
    @Optional()
    @Inject('STORAGE_PROVIDER')
    private readonly storage?: StorageProvider,
  ) {}

  @Post('processing/generate-thumbnail')
  async generateThumbnail(
    @Body()
    body: {
      videoUrl: string;
      ingredientId: string;
      timeInSeconds?: number;
      width?: number;
      title?: string;
      isCover?: boolean;
      coverStyle?: ICoverStyle;
    },
  ) {
    try {
      const {
        videoUrl,
        ingredientId,
        timeInSeconds,
        width,
        title,
        isCover,
        coverStyle,
      } = body;

      if (!videoUrl || !ingredientId) {
        throw new HttpException(
          'videoUrl and ingredientId are required',
          HttpStatus.BAD_REQUEST,
        );
      }

      this.logger.log(
        `Generating thumbnail for video: ${videoUrl}, ingredient: ${ingredientId}`,
      );

      const thumbnailUrl = await this.videoThumbnailService.generateThumbnail(
        videoUrl,
        ingredientId,
        timeInSeconds,
        width,
        title,
        isCover,
        coverStyle,
      );

      return {
        ingredientId,
        thumbnailUrl,
      };
    } catch (error: unknown) {
      this.logger.error('Failed to generate thumbnail:', error);
      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to generate thumbnail',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Resize an image from a URL or base64 payload.
   */
  @Post('processing/resize-image')
  async resizeImage(
    @Body()
    body: {
      imageData?: string;
      imageUrl?: string;
      width: number;
      height: number;
    },
  ) {
    try {
      const { imageData, imageUrl, width, height } = body;

      if (!Number.isFinite(width) || width <= 0) {
        throw new HttpException(
          'width must be a positive number',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (!Number.isFinite(height) || height <= 0) {
        throw new HttpException(
          'height must be a positive number',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (!imageData && !imageUrl) {
        throw new HttpException(
          'imageData or imageUrl is required',
          HttpStatus.BAD_REQUEST,
        );
      }

      let imageBuffer: Buffer;

      if (imageData) {
        imageBuffer = Buffer.from(imageData, 'base64');
      } else {
        imageBuffer = await downloadPublicMedia(
          imageUrl as string,
          IMAGE_DOWNLOAD_LIMIT_BYTES,
          this.configService,
        );
      }

      const resizedImage = await this.filesService.resizeImage(imageBuffer, {
        height,
        width,
      });

      return {
        data: resizedImage.toString('base64'),
        height,
        size: resizedImage.length,
        width,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to resize image:', error);
      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to resize image',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Split a contact sheet image into individual frames.
   * When `uploadToS3` is true, each cropped JPEG is uploaded directly to
   * storage in parallel during the single Sharp pass (no base64 bounce-back
   * or second JPEG encode).
   */
  @Post('processing/split-image')
  async splitImage(
    @Body()
    body: {
      imageUrl: string;
      gridRows: number;
      gridCols: number;
      borderInset?: number;
      uploadToS3?: boolean;
      uploadKeys?: string[];
      uploadType?: string;
    },
  ) {
    try {
      const {
        imageUrl,
        gridRows,
        gridCols,
        borderInset,
        uploadToS3 = false,
        uploadKeys,
        uploadType = 'images',
      } = body;

      if (!imageUrl || !gridRows || !gridCols) {
        throw new HttpException(
          'imageUrl, gridRows, and gridCols are required',
          HttpStatus.BAD_REQUEST,
        );
      }

      if (gridRows < 2 || gridRows > 4 || gridCols < 2 || gridCols > 4) {
        throw new HttpException(
          'gridRows and gridCols must be between 2 and 4',
          HttpStatus.BAD_REQUEST,
        );
      }

      let storagePaths: string[] | undefined;
      if (uploadToS3) {
        const expectedCount = gridRows * gridCols;
        if (uploadKeys !== undefined) {
          if (
            !Array.isArray(uploadKeys) ||
            uploadKeys.length !== expectedCount ||
            uploadKeys.some(
              (key) => typeof key !== 'string' || key.trim().length === 0,
            )
          ) {
            throw new HttpException(
              `uploadKeys must contain ${expectedCount} non-empty keys`,
              HttpStatus.BAD_REQUEST,
            );
          }
        }
        const safeFolder = resolveContainedObjectKey(
          'ingredients',
          uploadType,
          createBadRequest,
        );
        const rawKeys =
          uploadKeys ??
          Array.from({ length: expectedCount }, () => `${randomUUID()}.jpg`);
        storagePaths = rawKeys.map((key) =>
          resolveContainedObjectKey(safeFolder, key, createBadRequest),
        );
      }

      this.logger.log(
        `Splitting contact sheet: ${gridRows}x${gridCols}, inset: ${borderInset ?? 10}px`,
      );

      const imageBuffer = await downloadPublicMedia(
        imageUrl,
        IMAGE_DOWNLOAD_LIMIT_BYTES,
        this.configService,
      );

      if (uploadToS3 && storagePaths) {
        const storage = this.storage;
        if (!storage) {
          throw new HttpException(
            'Storage provider is not configured',
            HttpStatus.INTERNAL_SERVER_ERROR,
          );
        }
        const uploadedFrames =
          await this.imagesSplitService.splitImageAndUpload(
            imageBuffer,
            gridRows,
            gridCols,
            borderInset ?? 10,
            async (frame) => {
              const storedPath = await storage.upload(
                frame.buffer,
                storagePaths[frame.index],
                'image/jpeg',
              );
              return { s3Key: storedPath, url: storage.getUrl(storedPath) };
            },
            async (keys) => {
              await Promise.all(
                keys.map((key) => storage.delete(key).catch(() => undefined)),
              );
            },
          );

        return {
          count: uploadedFrames.length,
          frames: uploadedFrames,
          gridCols,
          gridRows,
        };
      }

      const splitResults = await this.imagesSplitService.splitImage(
        imageBuffer,
        gridRows,
        gridCols,
        borderInset ?? 10,
      );

      const frames = splitResults.map((result) =>
        result.buffer.toString('base64'),
      );

      return {
        count: frames.length,
        frames,
        gridCols,
        gridRows,
      };
    } catch (error: unknown) {
      if (error instanceof HttpException) {
        throw error;
      }

      this.logger.error('Failed to split image:', error);
      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to split image',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  /**
   * Deterministic video QA: ffprobe + blackdetect/freezedetect/ebur128.
   * Optional contact sheet is a review artifact, not a vision score.
   */
  @Post('processing/video-qa')
  async inspectVideoQa(
    @Body()
    body: {
      videoUrl: string;
      isContactSheetEnabled?: boolean;
      blackDurationSeconds?: number;
      freezeDurationSeconds?: number;
      endFrameUrl?: string;
      isBorderCheckEnabled?: boolean;
      isStill?: boolean;
      shots?: { transitionSeconds: number; urls: string[] };
    },
  ) {
    let videoTempPath: string | undefined;
    let contactSheetPath: string | undefined;
    let endFrameTempPath: string | undefined;
    const shotTempPaths = new Map<string, string>();

    try {
      const { videoUrl, isContactSheetEnabled = false } = body;
      const blackDurationSeconds =
        typeof body.blackDurationSeconds === 'number' &&
        body.blackDurationSeconds > 0
          ? body.blackDurationSeconds
          : 0.5;
      const freezeDurationSeconds =
        typeof body.freezeDurationSeconds === 'number' &&
        body.freezeDurationSeconds > 0
          ? body.freezeDurationSeconds
          : 2;

      if (!videoUrl) {
        throw new HttpException('videoUrl is required', HttpStatus.BAD_REQUEST);
      }

      const tmpDir = this.ffmpegService.getTempPath('video-qa');
      const timestamp = Date.now();
      const randomSuffix = Math.random().toString(36).substring(7);

      this.logger.log(`Downloading video for QA from: ${videoUrl}`);
      videoTempPath = path.resolve(
        tmpDir,
        `video_${timestamp}_${randomSuffix}.mp4`,
      );
      await downloadPublicMediaToFile(
        videoUrl,
        videoTempPath,
        VIDEO_DOWNLOAD_LIMIT_BYTES,
        this.configService,
      );

      endFrameTempPath = await this.downloadEndFrame(
        body.endFrameUrl,
        path.resolve(tmpDir, `end_${timestamp}_${randomSuffix}.frame`),
      );
      if (isContactSheetEnabled) {
        contactSheetPath = path.resolve(
          tmpDir,
          `sheet_${timestamp}_${randomSuffix}.png`,
        );
      }

      const inspection = await this.ffmpegService.inspectVideoQa(
        videoTempPath,
        {
          blackDurationSeconds,
          contactSheetPath,
          endFramePath: endFrameTempPath,
          freezeDurationSeconds,
          isBorderCheckEnabled: body.isBorderCheckEnabled === true,
          isStill: body.isStill === true,
        },
      );

      const shots = body.shots;
      if (shots) {
        for (const url of new Set(shots.urls)) {
          const target = path.resolve(
            tmpDir,
            `shot_${timestamp}_${randomSuffix}_${shotTempPaths.size}.mp4`,
          );
          shotTempPaths.set(url, target);
          await downloadPublicMediaToFile(
            url,
            target,
            VIDEO_DOWNLOAD_LIMIT_BYTES,
            this.configService,
          );
        }
      }
      const shotComparison =
        shots && inspection.decodeOk
          ? await this.ffmpegService.compareShots(
              videoTempPath,
              shots.urls.flatMap((url) => shotTempPaths.get(url) ?? []),
              shots.transitionSeconds,
            )
          : undefined;

      let contactSheetUrl: string | null = null;
      if (contactSheetPath) {
        const sheetSize = await fs.promises
          .stat(contactSheetPath)
          .then((stats) => stats.size)
          .catch(() => 0);
        if (sheetSize > 0) {
          const sheetKey = `video-qa/${timestamp}_${randomSuffix}_contact.png`;
          const uploaded = await this.uploadService.uploadToS3(
            sheetKey,
            'images',
            {
              path: contactSheetPath,
              type: 'file',
            },
          );
          contactSheetUrl = uploaded.publicUrl;
        }
      }

      return {
        contactSheetUrl,
        decodeOk: inspection.decodeOk,
        detectLog: inspection.detectLog,
        endFrameSsim: inspection.endFrameSsim,
        loudnessLog: inspection.loudnessLog,
        probeJson: inspection.probeJson,
        ...(shotComparison ? { shots: shotComparison } : {}),
      };
    } catch (error: unknown) {
      this.logger.error('Failed to inspect video QA:', error);

      if (error instanceof HttpException) {
        throw error;
      }

      throw new HttpException(
        getErrorMessage(error, {
          emptyMessage: 'fallback',
          fallback: () => 'Failed to inspect video QA',
        }),
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    } finally {
      const filesToClean = [
        videoTempPath,
        contactSheetPath,
        endFrameTempPath,
        ...shotTempPaths.values(),
      ].filter((file): file is string => Boolean(file));
      await Promise.all(
        filesToClean.map(async (file) => {
          try {
            await fs.promises.unlink(file);
          } catch (cleanupError: unknown) {
            if ((cleanupError as NodeJS.ErrnoException)?.code === 'ENOENT') {
              return;
            }
            this.logger.warn(
              `Failed to cleanup temp file: ${file}`,
              getErrorMessage(cleanupError, {
                fallback: String,
                messageSource: 'error-instance',
              }),
            );
          }
        }),
      );
    }
  }

  /** Downloads the requested end frame; no URL means no end-frame check. */
  private async downloadEndFrame(
    url: string | undefined,
    targetPath: string,
  ): Promise<string | undefined> {
    if (typeof url !== 'string' || !url) return undefined;
    await downloadPublicMediaToFile(
      url,
      targetPath,
      IMAGE_DOWNLOAD_LIMIT_BYTES,
      this.configService,
    );
    return targetPath;
  }
}
