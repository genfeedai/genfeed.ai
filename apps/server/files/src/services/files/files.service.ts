import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { ConfigService } from '@files/config/config.service';
import { escapeDrawtextValue } from '@files/helpers/utils/string/string.util';
import {
  guardFfmpegArgs,
  guardFfprobeArgs,
} from '@files/services/ffmpeg/helpers/ffmpeg-input-guard.helper';
import {
  FFPROBE_TIMEOUT_MS,
  runMediaProcess,
} from '@files/services/ffmpeg/helpers/media-process.helper';
import { FileRuntimeSettingsService } from '@files/services/runtime-settings/file-runtime-settings.service';
import type { SlideText } from '@files/shared/interfaces/caption.interface';
import type { FFprobeData } from '@files/shared/interfaces/ffmpeg.interfaces';
import type { FileFrame } from '@files/shared/interfaces/job.interface';
import { MetadataExtension } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import ffmpegPath from 'ffmpeg-static';
import { firstValueFrom, type Observable } from 'rxjs';

const DIGITS_PATTERN = /\d+/;
const PREPARE_FILES_CONCURRENCY = 5;
const DOWNLOAD_FILE_TIMEOUT_MS = 30_000;

@Injectable()
export class FilesService {
  public readonly isDeleteTempFilesEnabled: boolean = true;

  constructor(
    private readonly runtimeSettings: FileRuntimeSettingsService,
    public readonly configService: ConfigService,
    public readonly loggerService: LoggerService,
    public readonly httpService: HttpService,
  ) {}

  public getPath(type: string, ingredientId: string) {
    const assetsPath = path.resolve('public', 'tmp', type, ingredientId);

    if (!fs.existsSync(assetsPath)) {
      fs.mkdirSync(assetsPath, { recursive: true });
    }

    return assetsPath;
  }

  public async resizeImage(
    input: Buffer,
    target: { width: number; height: number },
  ): Promise<Buffer> {
    return safeSharp(input)
      .rotate() // Auto-rotate based on EXIF orientation
      .resize(target.width, target.height, { fit: 'cover' })
      .toBuffer();
  }

  public async resizeVideo(
    inputPath: string,
    target: { width: number; height: number },
  ): Promise<string> {
    const outputPath = path.resolve(
      'public',
      'tmp',
      `${path.basename(inputPath, path.extname(inputPath))}_resized.mp4`,
    );
    const args = [
      '-i',
      inputPath,
      '-vcodec',
      'libx264',
      '-preset',
      'fast',
      '-acodec',
      'aac',
      '-vf',
      `scale=${target.width}:${target.height}:force_original_aspect_ratio=decrease,pad=${target.width}:${target.height}:(ow-iw)/2:(oh-ih)/2`,
      '-y',
      outputPath,
    ];

    try {
      await this.runFfmpeg(args);
      return outputPath;
    } catch (error: unknown) {
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  public getSortedFiles(imagesPath: string, extension: string): string[] {
    return fs
      .readdirSync(imagesPath)
      .filter((file) => file.endsWith(`.${extension}`))
      .sort((a, b) => {
        const numA = parseInt(a.match(DIGITS_PATTERN)?.[0] || '0', 10);
        const numB = parseInt(b.match(DIGITS_PATTERN)?.[0] || '0', 10);
        return numA - numB;
      });
  }

  public cleanupTempFiles(ingredientId: string, isDeleteOutputEnabled = false) {
    try {
      const tempDirs = [
        'clips',
        'image-to-videos',
        'images',
        'musics',
        'slides',
        'voices',
      ];

      if (isDeleteOutputEnabled) {
        tempDirs.push('output');
      }

      for (const dir of tempDirs) {
        const dirPath = this.getPath(dir, ingredientId);
        if (fs.existsSync(dirPath)) {
          fs.rmSync(dirPath, { force: true, recursive: true });
          this.loggerService.log(
            `Cleaned up ${dir} directory for ingredient ${ingredientId}`,
          );
        }
      }
    } catch (error: unknown) {
      this.loggerService.error('Error during cleanup', error);
    }
  }

  private async runFfmpeg(args: string[]): Promise<void> {
    const { code } = await runMediaProcess({
      args: await guardFfmpegArgs(args),
      command: ffmpegPath || '',
      isProgressWatched: true,
    });
    if (code !== 0) {
      throw new Error(`ffmpeg exited with code ${code}`);
    }
  }

  public async prepareAllFiles(
    ingredientId: string,
    frames: FileFrame[],
    musicId: string,
  ) {
    const isDefined = (value: string | undefined): value is string =>
      value !== undefined;
    const images = frames.map((frame) => frame.image).filter(isDefined);
    const voices = frames.map((frame) => frame.voice).filter(isDefined);
    const imageToVideos = frames
      .map((frame) => frame.imageToVideo)
      .filter(isDefined);

    const captions: SlideText[] = frames.map((frame) => ({
      duration: frame.duration,
      overlayText: frame.overlayText || '',
      voiceText: frame.voiceText,
    }));

    const downloadTasks: Array<(signal: AbortSignal) => Promise<string>> = [];

    // 1 - Save all images OR image-to-videos clips
    if (imageToVideos.length > 0) {
      this.loggerService.log('Downloading all image to videos');
      for (let i = 0; i < imageToVideos.length; i++) {
        const clipId = imageToVideos[i];
        downloadTasks.push((signal) =>
          this.downloadFile(ingredientId, 'image-to-videos', clipId, i, signal),
        );
      }
    } else {
      // 1 - Save all frames
      this.loggerService.log('Downloading all images');
      for (let i = 0; i < images.length; i++) {
        const imageId = images[i];
        downloadTasks.push((signal) =>
          this.downloadFile(ingredientId, 'images', imageId, i, signal),
        );
      }
    }

    // 2 - Save all voices
    this.loggerService.log('Downloading all voices');
    for (let i = 0; i < voices.length; i++) {
      const voiceId = voices[i];
      downloadTasks.push((signal) =>
        this.downloadFile(ingredientId, 'voices', voiceId, i, signal),
      );
    }

    // 3 - Save background music from script variable
    if (musicId) {
      this.loggerService.log('Downloading background music');
      downloadTasks.push((signal) =>
        this.downloadFile(ingredientId, 'musics', musicId, 0, signal),
      );
    }

    await this.runWithBoundedConcurrency(
      downloadTasks,
      PREPARE_FILES_CONCURRENCY,
    );

    this.loggerService.log(`All ${ingredientId} files downloaded`);

    return {
      captions,
      images,
      imageToVideos,
      voices,
    };
  }

  private async runWithBoundedConcurrency(
    tasks: ReadonlyArray<(signal: AbortSignal) => Promise<unknown>>,
    maxConcurrency: number,
  ): Promise<void> {
    if (tasks.length === 0) {
      return;
    }
    let nextIndex = 0;
    const failures: unknown[] = [];
    const abortController = new AbortController();
    const workerCount = Math.min(maxConcurrency, tasks.length);
    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (failures.length === 0 && nextIndex < tasks.length) {
          const currentIndex = nextIndex;
          nextIndex += 1;
          try {
            await tasks[currentIndex](abortController.signal);
          } catch (error: unknown) {
            failures.push(error);
            if (!abortController.signal.aborted) {
              abortController.abort(error);
            }
          }
        }
      }),
    );
    if (failures.length > 0) {
      throw failures[0];
    }
  }

  private firstValueWithAbort<T>(
    source: Observable<T>,
    signal: AbortSignal,
  ): Promise<T> {
    if (signal.aborted) {
      return Promise.reject(
        signal.reason instanceof Error
          ? signal.reason
          : new Error('Download aborted'),
      );
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let subscription: { unsubscribe: () => void } | undefined;
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        subscription?.unsubscribe();
        reject(
          signal.reason instanceof Error
            ? signal.reason
            : new Error('Download aborted'),
        );
      };
      signal.addEventListener('abort', onAbort, { once: true });
      subscription = source.subscribe({
        complete: () => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error('Download stream completed without a response'));
        },
        error: (err: unknown) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err);
        },
        next: (value: T) => {
          if (settled) return;
          settled = true;
          cleanup();
          subscription?.unsubscribe();
          resolve(value);
        },
      });
      if (settled) {
        subscription.unsubscribe();
      }
    });
  }

  public async downloadFile(
    scriptId: string,
    type: string,
    ingredientId: string,
    index: number,
    signal?: AbortSignal,
  ): Promise<string> {
    const url = `${this.configService.ingredientsEndpoint}/${type}/${ingredientId}`;

    try {
      const tmpDir = this.getPath(type, scriptId);
      const extension = this.getExtensionForType(type);
      const filename = `frame-${index}.${extension}`;
      const filePath = path.join(tmpDir, filename);

      const timeoutSignal = AbortSignal.timeout(DOWNLOAD_FILE_TIMEOUT_MS);
      const effectiveSignal = signal
        ? AbortSignal.any([signal, timeoutSignal])
        : timeoutSignal;

      // Download the file with a finite per-request timeout and sibling abort support
      const response = await this.firstValueWithAbort(
        this.httpService.get(url, {
          responseType: 'arraybuffer',
          signal: effectiveSignal,
          timeout: DOWNLOAD_FILE_TIMEOUT_MS,
        }),
        effectiveSignal,
      );

      const buffer = Buffer.from(response.data);

      if (type === 'images' || type === 'trainings') {
        await safeSharp(buffer)
          .rotate() // Auto-rotate based on EXIF orientation
          .resize({ width: 1080, withoutEnlargement: true })
          .jpeg({
            quality: (await this.runtimeSettings.get()).imageCompressionQuality,
          })
          .toFile(filePath);
      } else {
        fs.writeFileSync(filePath, buffer);
      }

      return filePath;
    } catch (error: unknown) {
      this.loggerService.error(`Failed to download file from ${url}`, error);
      throw new Error(
        `Failed to download file: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  public async addWatermark(
    inputPath: string,
    dimensions: { width: number; height: number },
    text = '@genfeedai',
  ): Promise<string> {
    const fontfile = path.resolve(
      'public',
      'assets',
      'fonts',
      'montserrat-black.ttf',
    );

    const fontsize = Math.round((dimensions.height || 1080) * 0.02);

    const { dir, name, ext } = path.parse(inputPath);
    const outputPath = path.join(dir, `${name}_watermark${ext}`);

    const args = [
      '-i',
      inputPath,
      '-vf',
      `drawtext=fontfile='${fontfile}':text='${escapeDrawtextValue(text)}':expansion=none:fontcolor=white@0.5:fontsize=${fontsize}:x=w-tw-50:y=50`,
      '-y',
      outputPath,
    ];

    this.loggerService.log(`ffmpeg ${args.join(' ')}`);

    await this.runFfmpeg(args);

    this.loggerService.log('Finished watermark overlay');

    return outputPath;
  }

  public async addTextOverlay(
    ingredientId: string,
    url: string,
    text: string,
    position: 'top' | 'center' | 'bottom' = 'top',
    dimensions?: { width: number; height: number },
  ): Promise<string> {
    const inputDir = this.getPath('videos', ingredientId);
    const inputPath = path.join(inputDir, 'source.mp4');

    const outputDir = this.getPath('output', ingredientId);
    const outputPath = path.join(outputDir, 'text_overlay.mp4');

    const response = await firstValueFrom(
      this.httpService.get(url, { responseType: 'arraybuffer' }),
    );
    fs.writeFileSync(inputPath, Buffer.from(response.data));

    try {
      const fontfile = path.resolve(
        'public',
        'assets',
        'fonts',
        'montserrat-bold.ttf',
      );

      // Use provided dimensions or get video dimensions using ffprobe
      let videoHeight = dimensions?.height || 1080;

      if (!dimensions) {
        const execFileAsync = promisify(execFile);

        try {
          const { stdout } = await execFileAsync(
            'ffprobe',
            await guardFfprobeArgs(
              [
                '-v',
                'error',
                '-print_format',
                'json',
                '-show_streams',
                '-show_format',
              ],
              inputPath,
            ),
          );
          const probe = JSON.parse(stdout) as FFprobeData;
          const stream = probe.streams?.find((s) => s.width && s.height);
          videoHeight = stream?.height || 1080;
        } catch (error: unknown) {
          this.loggerService.error(
            'Failed to get video metadata, using defaults',
            error,
          );
        }
      }

      // Calculate font size based on video height (larger for better visibility)
      const fontsize = Math.round(videoHeight * 0.06);

      // Calculate Y position based on position parameter
      let yPosition: string;
      switch (position) {
        case 'top':
          yPosition = '50';
          break;
        case 'center':
          yPosition = '(h-text_h)/2';
          break;
        case 'bottom':
          yPosition = 'h-text_h-50';
          break;
        default:
          yPosition = '50';
      }

      // Escape special characters in text for ffmpeg
      const escapedText = escapeDrawtextValue(text);

      const args = [
        '-i',
        inputPath,
        '-vf',
        `drawtext=fontfile='${fontfile}':text='${escapedText}':expansion=none:fontcolor=white:fontsize=${fontsize}:x=(w-text_w)/2:y=${yPosition}:box=1:boxcolor=black@0.5:boxborderw=10`,
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-codec:a',
        'copy',
        '-y',
        outputPath,
      ];

      this.loggerService.log(`ffmpeg ${args.join(' ')}`);

      await this.runFfmpeg(args);

      this.loggerService.log(`Text overlay added at: ${outputPath}`);
    } catch (error: unknown) {
      this.loggerService.error('Error adding text overlay', error);
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      if (this.isDeleteTempFilesEnabled && fs.existsSync(inputPath)) {
        fs.unlinkSync(inputPath);
      }
    }

    return outputPath;
  }

  public async reverseVideo(
    ingredientId: string,
    url: string,
  ): Promise<string> {
    const inputDir = this.getPath('videos', ingredientId);
    const inputPath = path.join(inputDir, 'source.mp4');

    const outputDir = this.getPath('output', ingredientId);
    const outputPath = path.join(outputDir, 'reversed.mp4');

    const response = await firstValueFrom(
      this.httpService.get(url, { responseType: 'arraybuffer' }),
    );
    fs.writeFileSync(inputPath, Buffer.from(response.data));

    try {
      const args = [
        '-i',
        inputPath,
        '-vf',
        'reverse',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-af',
        'areverse',
        '-y',
        outputPath,
      ];

      this.loggerService.log(`ffmpeg ${args.join(' ')}`);

      await this.runFfmpeg(args);

      this.loggerService.log(`Video reversed at: ${outputPath}`);
    } catch (error: unknown) {
      this.loggerService.error('Error reversing video', error);
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      if (this.isDeleteTempFilesEnabled && fs.existsSync(inputPath)) {
        fs.unlinkSync(inputPath);
      }
    }

    return outputPath;
  }

  public async mirrorVideo(ingredientId: string, url: string): Promise<string> {
    const inputDir = this.getPath('videos', ingredientId);
    const inputPath = path.join(inputDir, 'source.mp4');

    const outputDir = this.getPath('output', ingredientId);
    const outputPath = path.join(outputDir, 'mirrored.mp4');

    const response = await firstValueFrom(
      this.httpService.get(url, { responseType: 'arraybuffer' }),
    );
    fs.writeFileSync(inputPath, Buffer.from(response.data));

    try {
      const args = [
        '-i',
        inputPath,
        '-vf',
        'hflip',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-c:a',
        'copy',
        '-y',
        outputPath,
      ];

      this.loggerService.log(`ffmpeg ${args.join(' ')}`);

      await this.runFfmpeg(args);

      this.loggerService.log(`Video mirrored at: ${outputPath}`);
    } catch (error: unknown) {
      this.loggerService.error('Error mirroring video', error);
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      if (this.isDeleteTempFilesEnabled && fs.existsSync(inputPath)) {
        fs.unlinkSync(inputPath);
      }
    }

    return outputPath;
  }

  public async convertToPortrait(
    inputType: string,
    ingredientId: string,
    videoFile: string,
    dimensions: { width: number; height: number } = {
      height: 1920,
      width: 1080,
    },
  ): Promise<string> {
    const outputDir = this.getPath('portraits', ingredientId);
    const outputPath = path.join(outputDir, 'portrait.mp4');
    const inputPath = path.join(
      this.getPath(inputType, ingredientId),
      videoFile,
    );

    const filter = [
      'crop=ih*9/16:ih:(iw-ih*9/16)/2:0',
      `scale=${dimensions.width}:${dimensions.height}`,
    ].join(',');

    const args = [
      '-i',
      inputPath,
      '-vf',
      filter,
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-c:a',
      'aac',
      '-y',
      outputPath,
    ];

    this.loggerService.log(`ffmpeg ${args.join(' ')}`);

    await this.runFfmpeg(args);

    this.loggerService.log('Finished portrait conversion');
    this.loggerService.log(`Video generated at: ${outputPath}`);

    return outputPath;
  }

  public async extractFirstAndLastFrames(
    ingredientId: string,
    videoFile: string,
  ): Promise<{ first: string; last: string }> {
    const inputPath = path.join(
      this.getPath('videos', ingredientId),
      videoFile,
    );
    const outputDir = this.getPath('output', ingredientId);
    const firstFramePath = path.join(outputDir, 'first.jpg');
    const lastFramePath = path.join(outputDir, 'last.jpg');

    await this.runFfmpeg([
      '-i',
      inputPath,
      '-vframes',
      '1',
      '-q:v',
      '2',
      firstFramePath,
    ]);
    await this.runFfmpeg([
      '-sseof',
      '-0.1',
      '-i',
      inputPath,
      '-vframes',
      '1',
      '-q:v',
      '2',
      lastFramePath,
    ]);

    return { first: firstFramePath, last: lastFramePath };
  }

  public async getVideoMetadata(videoPath: string): Promise<unknown> {
    const execFileAsync = promisify(execFile);

    try {
      const { stdout } = await execFileAsync(
        'ffprobe',
        await guardFfprobeArgs(
          [
            '-v',
            'error',
            '-print_format',
            'json',
            '-show_streams',
            '-show_format',
          ],
          videoPath,
        ),
        { killSignal: 'SIGKILL', timeout: FFPROBE_TIMEOUT_MS },
      );
      return JSON.parse(stdout);
    } catch (error: unknown) {
      this.loggerService.error('Failed to get video metadata', error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  public async extractFrames(
    videoPath: string,
    outputDir: string,
    fps: number = 1,
  ): Promise<string[]> {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const outputPattern = path.join(outputDir, 'frame-%04d.jpg');

    await this.runFfmpeg(['-i', videoPath, '-vf', `fps=${fps}`, outputPattern]);

    const frames = fs
      .readdirSync(outputDir)
      .filter((file) => file.startsWith('frame-') && file.endsWith('.jpg'))
      .sort();

    return frames.map((frame) => path.join(outputDir, frame));
  }

  private getExtensionForType(type: string): string {
    switch (type) {
      case 'images':
      case 'trainings':
        return 'jpeg';
      case 'videos':
      case 'image-to-videos':
      case 'clips':
        return MetadataExtension.MP4;
      case 'voices':
      case 'musics':
        return 'mp3';
      default:
        return 'mp3';
    }
  }

  public async mergeVideos(
    videoPaths: string[],
    outputPath: string,
  ): Promise<string> {
    const listFile = path.join(path.dirname(outputPath), 'list.txt');
    const listContent = videoPaths.map((p) => `file '${p}'`).join('\n');

    fs.writeFileSync(listFile, listContent);

    try {
      await this.runFfmpeg([
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listFile,
        '-c',
        'copy',
        outputPath,
      ]);

      if (fs.existsSync(listFile)) {
        fs.unlinkSync(listFile);
      }

      return outputPath;
    } catch (error: unknown) {
      if (fs.existsSync(listFile)) {
        fs.unlinkSync(listFile);
      }
      throw error instanceof Error ? error : new Error(String(error));
    }
  }
}
