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
import { LoggerService } from '@libs/logger/logger.service';
import { safeSharp } from '@libs/media/safe-sharp.util';
import { Injectable } from '@nestjs/common';
import ffmpegPath from 'ffmpeg-static';

const DIGITS_PATTERN = /\d+/;

@Injectable()
export class FilesService {
  public readonly isDeleteTempFilesEnabled: boolean = true;

  constructor(
    public readonly configService: ConfigService,
    public readonly loggerService: LoggerService,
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
