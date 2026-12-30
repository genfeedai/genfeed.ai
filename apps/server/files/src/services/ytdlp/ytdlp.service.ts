import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { YT_DLP_PROCESS_TIMEOUT_MS } from '@genfeedai/contracts/constants';
import {
  YOUTUBE_SOURCE_FAILURES,
  type YoutubeSourceFailureCode,
} from '@genfeedai/contracts/interfaces';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveContainedPath } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { Injectable } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

const YTDLP_ERROR_PREFIX_PATTERN = /^ERROR:/i;

const YOUTUBE_ERROR_PATTERN = /^ERROR: \[youtube\b/i;

const YT_DLP_STDERR_TAIL_CHARS = 4000;

/**
 * A short social clip is shown in a card about 350px wide, so a rendition up to
 * 720px wide is plenty. Landscape clips fall back to 720p by height, and a
 * source with nothing smaller takes the smallest rendition on offer. The
 * filters read the frame's width because a vertical clip is taller than 720.
 */
const SHORT_VIDEO_FORMAT = 'b[width<=720]/b[height<=720]/w';

/**
 * yt-dlp prints the actionable failure on stderr as `ERROR: ...`. Without it
 * every failure (private video, bot check, network) collapses into one
 * `exited with code 1` group that cannot be told apart.
 */
function summarizeYtDlpStderr(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const errorLine = [...lines]
    .reverse()
    .find((line) => YTDLP_ERROR_PREFIX_PATTERN.test(line));
  return (errorLine ?? lines.at(-1) ?? '').slice(0, 500);
}

/**
 * What YouTube says when no retry will help. A block on this server comes
 * first: YouTube words its rate limit as "Video unavailable" too.
 */
const YOUTUBE_FAILURE_PATTERNS: ReadonlyArray<
  [YoutubeSourceFailureCode, RegExp]
> = [
  [
    'clip_source_youtube_refused',
    /confirm you.re not a bot|rate-limited by YouTube/i,
  ],
  ['clip_source_youtube_private', /private video|video is private/i],
  [
    'clip_source_youtube_unavailable',
    /video unavailable|video has been removed|video is no longer available/i,
  ],
];

function readYoutubeFailureMessage(reason: string): string | undefined {
  if (!YOUTUBE_ERROR_PATTERN.test(reason)) {
    return undefined;
  }
  const code = YOUTUBE_FAILURE_PATTERNS.find(([, pattern]) =>
    pattern.test(reason),
  )?.[0];
  return YOUTUBE_SOURCE_FAILURES.find((failure) => failure.code === code)
    ?.message;
}

// Download audio from a YouTube video

@Injectable()
export class YtDlpService {
  constructor(private readonly logger: LoggerService) {}

  /** The sentence a person reads when a source is over a tool's length limit. */
  public static sourceTooLongMessage(maxDurationSeconds: number): string {
    const minutes = Math.floor(maxDurationSeconds / 60);
    return `This video is longer than ${minutes} minutes. Pick a shorter one.`;
  }

  public downloadAudio(url: string): Promise<string> {
    const outputDir = resolveContainedPath(
      FILES_TMP_ROOT,
      'clips',
      createBadRequest,
    );
    this.ensureOutputDir(outputDir);

    const timestamp = Date.now();
    const outputTemplate = path.join(outputDir, `${timestamp}.%(ext)s`);
    const outputFile = path.join(outputDir, `${timestamp}.mp3`);

    const args = [
      '-x',
      '--audio-format',
      'mp3',
      '-o',
      outputTemplate,
      '--',
      url,
    ];

    return this.runYtDlp(args, outputFile);
  }

  /**
   * `maxDurationSeconds` makes yt-dlp skip a video YouTube reports as longer
   * than that before it downloads a byte (a video with no reported length is
   * let through). A skipped video exits cleanly with no file, which is turned
   * into a "too long" error here.
   */
  public downloadVideo(
    url: string,
    outputPath?: string,
    options: { maxDurationSeconds?: number; maxFileSize?: string } = {},
  ): Promise<string> {
    const containedOutputPath = outputPath
      ? resolveContainedPath(FILES_TMP_ROOT, outputPath, createBadRequest)
      : undefined;
    const outputDir = containedOutputPath
      ? path.dirname(containedOutputPath)
      : resolveContainedPath(FILES_TMP_ROOT, 'clips', createBadRequest);
    this.ensureOutputDir(outputDir);

    const timestamp = Date.now();
    const outputTemplate =
      containedOutputPath || path.join(outputDir, `${timestamp}.%(ext)s`);
    const expectedOutput =
      containedOutputPath || path.join(outputDir, `${timestamp}.mp4`);

    const { maxDurationSeconds, maxFileSize = '10G' } = options;
    const args = [
      '--no-playlist',
      '--socket-timeout',
      '30',
      '--max-filesize',
      maxFileSize,
      ...(maxDurationSeconds === undefined
        ? []
        : ['--match-filters', `duration<=?${Math.floor(maxDurationSeconds)}`]),
      '-f',
      'bestvideo[height<=720]+bestaudio/best[height<=720]',
      '--merge-output-format',
      'mp4',
      '-o',
      outputTemplate,
      '--',
      url,
    ];

    return this.runYtDlp(args, expectedOutput).catch((error: unknown) => {
      if (
        maxDurationSeconds !== undefined &&
        error instanceof Error &&
        error.message.includes('without creating an output file')
      ) {
        throw new UnrecoverableError(
          YtDlpService.sourceTooLongMessage(maxDurationSeconds),
        );
      }
      throw error;
    });
  }

  /**
   * One short social clip (TikTok, Instagram) at card quality, for the trend
   * player. A clip over `maxDurationSeconds` or `maxFileSizeMb` is skipped
   * before it is stored, and the caller gets an error.
   */
  public downloadShortVideo(
    url: string,
    outputPath: string,
    options: { maxDurationSeconds: number; maxFileSizeMb: number },
  ): Promise<string> {
    const containedOutputPath = resolveContainedPath(
      FILES_TMP_ROOT,
      outputPath,
      createBadRequest,
    );
    this.ensureOutputDir(path.dirname(containedOutputPath));

    const args = [
      '--no-playlist',
      '--socket-timeout',
      '30',
      '--max-filesize',
      `${Math.floor(options.maxFileSizeMb)}M`,
      '--match-filters',
      `duration<=?${Math.floor(options.maxDurationSeconds)}`,
      '-f',
      SHORT_VIDEO_FORMAT,
      '--remux-video',
      'mp4',
      '-o',
      containedOutputPath,
      '--',
      url,
    ];

    return this.runYtDlp(args, containedOutputPath);
  }

  public downloadAudioLowestQuality(
    url: string,
    outputPath: string,
  ): Promise<string> {
    const containedOutputPath = resolveContainedPath(
      FILES_TMP_ROOT,
      outputPath,
      createBadRequest,
    );
    const outputDir = path.dirname(containedOutputPath);
    this.ensureOutputDir(outputDir);

    const args = [
      '-x',
      '--audio-format',
      'mp3',
      '--audio-quality',
      '9',
      '-o',
      containedOutputPath,
      '--',
      url,
    ];

    return this.runYtDlp(args, containedOutputPath);
  }

  private ensureOutputDir(outputDir: string): void {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
  }

  private runYtDlp(args: string[], outputPath: string): Promise<string> {
    this.logger.log('yt-dlp media acquisition started', {
      operation: args.includes('-x') ? 'audio' : 'video',
    });

    return new Promise((resolve, reject) => {
      const proc = spawn('yt-dlp', args, {
        detached: process.platform !== 'win32',
      });
      let isSettled = false;
      let hasTimedOut = false;
      let stderr = '';
      // A persistent decoder keeps a multibyte character that is split across
      // data chunks intact instead of turning each half into U+FFFD.
      const stderrDecoder = new StringDecoder('utf8');
      const appendStderr = (text: string): void => {
        stderr = (stderr + text).slice(-YT_DLP_STDERR_TAIL_CHARS);
      };
      proc.stderr?.on('data', (data: Buffer | string) => {
        appendStderr(
          typeof data === 'string' ? data : stderrDecoder.write(data),
        );
      });
      const settle = (callback: () => void): void => {
        if (isSettled) {
          return;
        }
        isSettled = true;
        callback();
      };
      const timeout = setTimeout(() => {
        hasTimedOut = true;
        this.terminateProcessTree(proc);
      }, YT_DLP_PROCESS_TIMEOUT_MS);

      proc.on('close', (code: number | null) => {
        clearTimeout(timeout);
        appendStderr(stderrDecoder.end());
        if (hasTimedOut) {
          this.cleanupPartialOutput(outputPath);
          settle(() =>
            reject(
              new Error(
                `yt-dlp timed out after ${YT_DLP_PROCESS_TIMEOUT_MS}ms`,
              ),
            ),
          );
          return;
        }

        if (code === 0) {
          if (!fs.existsSync(outputPath)) {
            this.cleanupPartialOutput(outputPath);
            settle(() =>
              reject(
                new Error(
                  'yt-dlp exited successfully without creating an output file',
                ),
              ),
            );
            return;
          }
          settle(() => resolve(outputPath));
        } else {
          this.cleanupPartialOutput(outputPath);
          const reason = summarizeYtDlpStderr(stderr);
          this.logger.warn('yt-dlp media acquisition failed', { code, reason });
          const youtubeFailure = readYoutubeFailureMessage(reason);
          settle(() =>
            reject(
              youtubeFailure
                ? new UnrecoverableError(youtubeFailure)
                : new Error(
                    reason
                      ? `yt-dlp exited with code ${code}: ${reason}`
                      : `yt-dlp exited with code ${code}`,
                  ),
            ),
          );
        }
      });
      proc.on('error', (error) => {
        clearTimeout(timeout);
        if (!hasTimedOut) {
          settle(() => reject(error));
        }
      });
    });
  }

  private terminateProcessTree(proc: ChildProcess): void {
    if (process.platform !== 'win32' && proc.pid) {
      try {
        process.kill(-proc.pid, 'SIGKILL');
        return;
      } catch (error: unknown) {
        this.logger.warn('Failed to terminate yt-dlp process group', {
          error,
          pid: proc.pid,
        });
      }
    }

    proc.kill('SIGKILL');
  }

  /**
   * Remove the expected output, its `.part` fragment, and any sibling files
   * that share the same basename stem. Downloads that use a `%(ext)s` template
   * can leave intermediate containers (e.g. `.webm` / `.m4a`) even when the
   * resolved expected path is hardcoded to `.mp3` / `.mp4`.
   */
  private cleanupPartialOutput(outputPath: string): void {
    const candidates = new Set<string>([outputPath, `${outputPath}.part`]);
    const dir = path.dirname(outputPath);
    const stem = path.basename(outputPath, path.extname(outputPath));

    try {
      if (fs.existsSync(dir)) {
        for (const name of fs.readdirSync(dir)) {
          if (name === stem || name.startsWith(`${stem}.`)) {
            candidates.add(path.join(dir, name));
          }
        }
      }
    } catch (error: unknown) {
      this.logger.warn('Failed to list yt-dlp output directory for cleanup', {
        error,
        outputDir: dir,
      });
    }

    for (const partialPath of candidates) {
      try {
        if (fs.existsSync(partialPath)) {
          fs.unlinkSync(partialPath);
        }
      } catch (error: unknown) {
        this.logger.warn('Failed to clean timed-out yt-dlp output', {
          error,
          outputPath: partialPath,
        });
      }
    }
  }
}
