import { existsSync, promises as fs, mkdirSync } from 'node:fs';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { UnreadableMediaException } from '@files/helpers/exceptions/unreadable-media.exception';
import { SecurityUtil } from '@files/helpers/utils/security/security.util';
import { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import {
  guardFfmpegArgs,
  guardFfprobeArgs,
} from '@files/services/ffmpeg/helpers/ffmpeg-input-guard.helper';
import {
  FFPROBE_TIMEOUT_MS,
  runMediaProcess,
} from '@files/services/ffmpeg/helpers/media-process.helper';
import {
  FFmpegProgress,
  FFprobeData,
} from '@files/shared/interfaces/ffmpeg.interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { assertSafeSegment, resolveContainedPath } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { Injectable, OnModuleInit } from '@nestjs/common';

const FFMPEG_PROGRESS_PATTERN =
  /frame=\s*(\d+)\s+fps=\s*([\d.]+).*?q=\s*([\d.-]+).*?size=\s*(\w+).*?time=\s*([\d:.]+).*?bitrate=\s*([\d.]+\w+\/s).*?speed=\s*([\d.]+x)/;

const DEFAULT_FFMPEG_MAX_CONCURRENCY = 4;
/** Detect filters write their findings to stderr, so capture keeps far more. */
const FFMPEG_CAPTURE_STDERR_LIMIT = 32 * 1024 * 1024;

const MEASURE_SAMPLE_RATE = 8000;
/** 16-bit mono. */
const MEASURE_BYTES_PER_SECOND = MEASURE_SAMPLE_RATE * 2;
const MEASURE_TIMEOUT_MS = 90 * 1000;

/**
 * Small process-wide FIFO semaphore. Bounds how many FFmpeg processes may
 * run concurrently; callers beyond the limit queue in call order and are
 * released one at a time as running processes finish.
 */
export class FifoSemaphore {
  private available: number;
  private readonly queue: Array<() => void> = [];

  constructor(limit: number) {
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new RangeError(
        'FFmpeg concurrency limit must be a positive safe integer',
      );
    }

    this.available = limit;
  }

  acquire(): Promise<void> {
    if (this.available > 0) {
      this.available -= 1;
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.queue.push(resolve);
    });
  }

  release(): void {
    const next = this.queue.shift();
    if (next) {
      next();
      return;
    }
    this.available += 1;
  }
}

/**
 * Core FFmpeg execution service.
 * Handles binary execution, probing, and temp file management.
 */
@Injectable()
export class FFmpegCoreService implements OnModuleInit {
  private readonly constructorName = String(this.constructor.name);
  private readonly ffmpegSemaphore: FifoSemaphore;

  constructor(
    private readonly loggerService: LoggerService,
    private readonly binaryValidationService: BinaryValidationService,
    private readonly configService: ConfigService,
  ) {
    const configuredMaxConcurrency = this.configService.get(
      'FFMPEG_MAX_CONCURRENCY',
    );
    const maxConcurrency =
      configuredMaxConcurrency === undefined ||
      configuredMaxConcurrency.trim() === ''
        ? DEFAULT_FFMPEG_MAX_CONCURRENCY
        : Number(configuredMaxConcurrency);
    this.ffmpegSemaphore = new FifoSemaphore(maxConcurrency);
  }

  async onModuleInit(): Promise<void> {
    await this.binaryValidationService.validateBinaries();
  }

  /** Arguments that read a `-filter_complex` graph from a file. */
  filterGraphFileArgs(filterGraphPath: string): string[] {
    return [
      this.binaryValidationService.getFilterGraphFileOption(),
      filterGraphPath,
    ];
  }

  /**
   * Execute ffmpeg command with arguments. Spawning is bounded by a
   * process-wide semaphore (FFMPEG_MAX_CONCURRENCY, default 4) so an
   * unbounded number of simultaneous encoders can never exhaust the host.
   */
  async executeFFmpeg(
    args: string[],
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    await this.ffmpegSemaphore.acquire();
    try {
      await this.spawnFFmpeg(await guardFfmpegArgs(args), onProgress);
    } finally {
      this.ffmpegSemaphore.release();
    }
  }

  private async spawnFFmpeg(
    args: string[],
    onProgress?: (progress: FFmpegProgress) => void,
  ): Promise<void> {
    const { ffmpegPath } = this.binaryValidationService.getBinaryPaths();
    const { code, stderr } = await runMediaProcess({
      args,
      command: ffmpegPath,
      isProgressWatched: true,
      onStderr: onProgress
        ? (output) => this.reportProgress(output, onProgress)
        : undefined,
    });

    if (code !== 0) {
      throw new Error(`FFmpeg exited with code ${code}: ${stderr}`);
    }
  }

  private reportProgress(
    output: string,
    onProgress: (progress: FFmpegProgress) => void,
  ): void {
    const progressMatch = output.match(FFMPEG_PROGRESS_PATTERN);

    if (progressMatch) {
      onProgress({
        bitrate: progressMatch[6],
        fps: parseFloat(progressMatch[2]),
        frames: parseInt(progressMatch[1], 10),
        q: parseFloat(progressMatch[3]),
        size: progressMatch[4],
        speed: progressMatch[7],
        time: progressMatch[5],
      });
    }
  }

  /**
   * Execute ffmpeg and return stdout/stderr even on non-zero exit.
   * Used by detect filters (blackdetect, freezedetect, ebur128) whose
   * findings are written to stderr.
   */
  async executeFFmpegCapture(
    args: string[],
  ): Promise<{ stdout: string; stderr: string; code: number | null }> {
    await this.ffmpegSemaphore.acquire();
    try {
      return await this.spawnFFmpegCapture(await guardFfmpegArgs(args));
    } finally {
      this.ffmpegSemaphore.release();
    }
  }

  private async spawnFFmpegCapture(
    args: string[],
  ): Promise<{ stdout: string; stderr: string; code: number | null }> {
    const { ffmpegPath } = this.binaryValidationService.getBinaryPaths();
    let stdout = '';
    const { code, stderr } = await runMediaProcess({
      args,
      command: ffmpegPath,
      isProgressWatched: true,
      onStdout: (data) => {
        stdout += data.toString();
      },
      stderrLimit: FFMPEG_CAPTURE_STDERR_LIMIT,
    });

    return { code, stderr, stdout };
  }

  /**
   * Execute ffprobe command to get media information
   */
  async probe(inputPath: string): Promise<FFprobeData> {
    const { ffprobePath } = this.binaryValidationService.getBinaryPaths();
    const validatedPath = SecurityUtil.validateFilePath(inputPath);

    SecurityUtil.validateFileExtension(validatedPath);
    await SecurityUtil.validateFileExists(validatedPath);
    await SecurityUtil.validateFileSize(validatedPath);

    const probeArgs = await guardFfprobeArgs(
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams'],
      inputPath,
    );

    const args = SecurityUtil.sanitizeCommandArgs(probeArgs);

    this.loggerService.debug(
      `${this.constructorName} executing ffprobe: ${ffprobePath} ${args.join(' ')}`,
    );

    let stdout = '';
    const { code, stderr } = await runMediaProcess({
      args,
      command: ffprobePath,
      maxDurationMs: FFPROBE_TIMEOUT_MS,
      onStdout: (data) => {
        stdout += data.toString();
      },
    }).catch((error: unknown) => {
      this.loggerService.error(`${this.constructorName} probe process error`, {
        error: getErrorMessage(error),
        ffprobePath,
        inputPath,
      });
      throw error;
    });

    if (code !== 0) {
      const errorMsg = `FFprobe exited with code ${code}: ${stderr}`;
      this.loggerService.error(`${this.constructorName} probe failed`, {
        code,
        inputPath,
        stderr,
      });
      // A null code means ffprobe was killed, which says nothing about the
      // file; a non-zero exit is ffprobe rejecting it.
      throw code === null
        ? new Error(errorMsg)
        : new UnreadableMediaException(errorMsg);
    }

    try {
      return JSON.parse(stdout);
    } catch (error: unknown) {
      const errorMsg = `Failed to parse ffprobe output: ${String(error)}`;
      this.loggerService.error(`${this.constructorName} probe failed`, {
        error: errorMsg,
        stderr,
        stdout,
      });
      throw new Error(errorMsg);
    }
  }

  /**
   * Seconds of sound in a file, counted from the decoded audio. A header can be
   * missing (a browser recording has none) or wrong, so it is never trusted.
   * Decoding stops once `limitSeconds` is passed.
   */
  async measureAudioSeconds(
    inputPath: string,
    limitSeconds: number,
  ): Promise<number> {
    const { ffmpegPath } = this.binaryValidationService.getBinaryPaths();
    const args = await guardFfmpegArgs([
      ...['-v', 'error', '-nostdin', '-i', inputPath],
      ...['-vn', '-sn', '-dn', '-ac', '1', '-ar', String(MEASURE_SAMPLE_RATE)],
      ...['-fs', String(Math.ceil(limitSeconds) * MEASURE_BYTES_PER_SECOND)],
      ...['-f', 's16le', 'pipe:1'],
    ]).catch((error: unknown) => {
      throw new UnreadableMediaException(getErrorMessage(error));
    });

    await this.ffmpegSemaphore.acquire();
    try {
      let decodedBytes = 0;
      const { code, stderr } = await runMediaProcess({
        args,
        command: ffmpegPath,
        maxDurationMs: MEASURE_TIMEOUT_MS,
        onStdout: (data) => {
          decodedBytes += data.length;
        },
      });
      // A null code means ffmpeg was killed, which says nothing about the file.
      if (code === null) throw new Error(`FFmpeg was killed: ${stderr}`);
      if (code !== 0 || decodedBytes === 0) {
        throw new UnreadableMediaException(`No readable audio: ${stderr}`);
      }
      return decodedBytes / MEASURE_BYTES_PER_SECOND;
    } finally {
      this.ffmpegSemaphore.release();
    }
  }

  /**
   * Check if file has audio stream
   */
  async hasAudioStream(inputPath: string): Promise<boolean> {
    try {
      const probeData = await this.probe(inputPath);
      return probeData.streams.some((stream) => stream.codec_type === 'audio');
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} hasAudioStream failed`,
        error,
      );
      return false;
    }
  }

  /**
   * Get video metadata using ffprobe
   */
  async getVideoMetadata(videoPath: string): Promise<FFprobeData> {
    return this.probe(videoPath);
  }

  /**
   * Get temporary file path
   */
  getTempPath(type: string, ingredientId?: string): string {
    const safeType = assertSafeSegment(type, 'type', createBadRequest);
    const candidate = ingredientId
      ? path.join(
          safeType,
          assertSafeSegment(ingredientId, 'ingredientId', createBadRequest),
        )
      : safeType;
    const tmpDir = resolveContainedPath(
      FILES_TMP_ROOT,
      candidate,
      createBadRequest,
    );

    if (!existsSync(tmpDir)) {
      mkdirSync(tmpDir, { recursive: true });
    }
    return tmpDir;
  }

  /**
   * Remove the working directory `getTempPath(type, ingredientId)` made for a
   * job, with everything in it. Callers pass the same two names they passed
   * there, never a path.
   */
  async removeTempDir(type: string, ingredientId: string): Promise<void> {
    try {
      const dir = resolveContainedPath(
        FILES_TMP_ROOT,
        path.join(
          assertSafeSegment(type, 'type', createBadRequest),
          assertSafeSegment(ingredientId, 'ingredientId', createBadRequest),
        ),
        createBadRequest,
      );
      await fs.rm(dir, { force: true, recursive: true });
      this.loggerService.log(`Cleaned up temp directory: ${dir}`);
    } catch (error: unknown) {
      this.loggerService.error(
        `Failed to clean up ${type}/${ingredientId}`,
        error,
      );
    }
  }

  /**
   * Clean up temporary files
   */
  async cleanupTempFiles(...filePaths: string[]): Promise<void> {
    for (const filePath of filePaths) {
      try {
        const containedPath = resolveContainedPath(
          FILES_TMP_ROOT,
          filePath,
          createBadRequest,
        );
        if (existsSync(containedPath)) {
          await fs.unlink(containedPath);
          this.loggerService.log(`Cleaned up temp file: ${containedPath}`);
        }
      } catch (error: unknown) {
        this.loggerService.error(`Failed to clean up ${filePath}`, error);
      }
    }
  }

  /**
   * Ensure directory exists for output path
   */
  async ensureOutputDir(outputPath: string): Promise<void> {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
  }
}
