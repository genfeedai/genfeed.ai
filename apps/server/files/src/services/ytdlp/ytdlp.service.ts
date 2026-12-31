import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { YT_DLP_PROCESS_TIMEOUT_MS } from '@genfeedai/contracts/constants';
import { YOUTUBE_DOWNLOAD_REFUSAL } from '@genfeedai/contracts/interfaces';
import { isYouTubeSourceUrl } from '@genfeedai/helpers/utm/youtube-url.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveContainedPath } from '@libs/security';
import { createBadRequest } from '@libs/utils/error/create-bad-request.util';
import { Injectable } from '@nestjs/common';

const YTDLP_ERROR_PREFIX_PATTERN = /^ERROR:/i;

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

/** The only sites Genfeed fetches a video from: the trend player's clips. */
const SOURCE_DOMAINS = ['tiktok.com', 'instagram.com'];

/** yt-dlp may only use these extractors, so a redirect cannot leave the sites. */
const SOURCE_EXTRACTORS = 'tiktok.*,vm\\.tiktok,instagram.*';

/**
 * The single gate in front of yt-dlp: an https page on TikTok or Instagram.
 * A YouTube link is refused with the sentence a person reads.
 * Never allow it here: see docs/youtube-api-compliance.md.
 */
export function assertYtDlpSource(value: string): URL {
  if (isYouTubeSourceUrl(value)) {
    throw createBadRequest(YOUTUBE_DOWNLOAD_REFUSAL);
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw createBadRequest('sourceUrl must be a valid URL');
  }
  const host = url.hostname.toLowerCase();
  if (
    url.protocol !== 'https:' ||
    !SOURCE_DOMAINS.some(
      (domain) => host === domain || host.endsWith(`.${domain}`),
    )
  ) {
    throw createBadRequest('sourceUrl must be a TikTok or Instagram page');
  }
  return url;
}

@Injectable()
export class YtDlpService {
  constructor(private readonly logger: LoggerService) {}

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
    const source = assertYtDlpSource(url);
    const containedOutputPath = resolveContainedPath(
      FILES_TMP_ROOT,
      outputPath,
      createBadRequest,
    );
    this.ensureOutputDir(path.dirname(containedOutputPath));

    const args = [
      '--use-extractors',
      SOURCE_EXTRACTORS,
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
      source.toString(),
    ];

    return this.runYtDlp(args, containedOutputPath);
  }

  private ensureOutputDir(outputDir: string): void {
    if (!fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }
  }

  private runYtDlp(args: string[], outputPath: string): Promise<string> {
    this.logger.log('yt-dlp media acquisition started');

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
          settle(() =>
            reject(
              new Error(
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
