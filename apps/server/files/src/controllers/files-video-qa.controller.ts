import * as fs from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { downloadPublicMediaToFile } from '@files/services/audio-overlay/media-download';
import { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import { UploadService } from '@files/services/upload/upload.service';
import { LoggerService } from '@libs/logger/logger.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';

const IMAGE_DOWNLOAD_LIMIT_BYTES = 50 * 1024 * 1024;
const VIDEO_DOWNLOAD_LIMIT_BYTES = 500 * 1024 * 1024;

@Controller('files')
export class FilesVideoQaController {
  constructor(
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Inject(FFmpegService) private readonly ffmpegService: FFmpegService,
    private readonly logger: LoggerService,
    @Inject(UploadService) private readonly uploadService: UploadService,
  ) {}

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
      isAudio?: boolean;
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
          isAudio: body.isAudio === true,
          isStill: body.isStill === true,
        },
      );

      const shotComparison = await this.compareShots(
        videoTempPath,
        inspection.decodeOk ? body.shots : undefined,
        shotTempPaths,
        path.resolve(tmpDir, `shot_${timestamp}_${randomSuffix}`),
      );

      const contactSheetUrl = await this.uploadContactSheet(
        contactSheetPath,
        `video-qa/${timestamp}_${randomSuffix}_contact.png`,
      );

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
      await this.removeTempFiles([
        videoTempPath,
        contactSheetPath,
        endFrameTempPath,
        ...shotTempPaths.values(),
      ]);
    }
  }

  /** Fetches each planned clip once and looks for it in the joined video. */
  private async compareShots(
    videoPath: string,
    shots: { transitionSeconds: number; urls: string[] } | undefined,
    tempPaths: Map<string, string>,
    tempPrefix: string,
  ) {
    if (!shots) return undefined;
    for (const url of new Set(shots.urls)) {
      const target = `${tempPrefix}_${tempPaths.size}.mp4`;
      tempPaths.set(url, target);
      await downloadPublicMediaToFile(
        url,
        target,
        VIDEO_DOWNLOAD_LIMIT_BYTES,
        this.configService,
      );
    }
    return this.ffmpegService.compareShots(
      videoPath,
      shots.urls.flatMap((url) => tempPaths.get(url) ?? []),
      shots.transitionSeconds,
    );
  }

  private async uploadContactSheet(
    sheetPath: string | undefined,
    sheetKey: string,
  ): Promise<string | null> {
    if (!sheetPath) return null;
    const size = await fs.promises
      .stat(sheetPath)
      .then((stats) => stats.size)
      .catch(() => 0);
    if (size === 0) return null;
    const uploaded = await this.uploadService.uploadToS3(sheetKey, 'images', {
      path: sheetPath,
      type: 'file',
    });
    return uploaded.publicUrl;
  }

  private async removeTempFiles(
    files: ReadonlyArray<string | undefined>,
  ): Promise<void> {
    await Promise.all(
      files
        .filter((file) => file !== undefined)
        .map(async (file) => {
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
