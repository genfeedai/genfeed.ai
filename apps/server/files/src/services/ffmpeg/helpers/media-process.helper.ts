import { type ChildProcess, spawn } from 'node:child_process';
import path from 'node:path';
import type { Readable } from 'node:stream';

/** An encode whose position has not moved for this long is stuck, not slow. */
export const MEDIA_STALL_TIMEOUT_MS = 10 * 60 * 1000;
/** Ceiling for an encode that keeps moving but never finishes. */
export const MEDIA_MAX_DURATION_MS = 4 * 60 * 60 * 1000;
/** ffprobe only reads container metadata, so it gets one short deadline. */
export const FFPROBE_TIMEOUT_MS = 2 * 60 * 1000;
export const MEDIA_KILL_GRACE_MS = 5000;

const DEFAULT_STDERR_LIMIT = 64 * 1024;
const PROGRESS_BLOCK_END_PATTERN = /^progress=\w+\r?\n/m;
const PROGRESS_POSITION_PATTERN = /^(?:frame|total_size|out_time_us)=.*$/gm;

export class MediaProcessTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MediaProcessTimeoutError';
  }
}

export type MediaProcessOptions = {
  args: string[];
  command: string;
  /**
   * ffmpeg only: read its `-progress` report from a fourth pipe and kill it
   * when the position stops moving, so a long render is not cut off while a
   * hung one is.
   */
  isProgressWatched?: boolean;
  maxDurationMs?: number;
  onStderr?: (chunk: string) => void;
  onStdout?: (chunk: Buffer) => void;
  /** How much of the end of stderr to keep. */
  stderrLimit?: number;
};

export type MediaProcessResult = {
  /** Null when the process was ended by a signal this helper did not send. */
  code: number | null;
  stderr: string;
};

/**
 * Run a media binary to completion with bounded time and memory. Both output
 * pipes are always drained: an unread pipe fills and blocks the child. A
 * process that overruns gets SIGTERM, then SIGKILL, and the promise settles
 * only once it has been reaped.
 */
export function runMediaProcess({
  args,
  command,
  isProgressWatched = false,
  maxDurationMs = MEDIA_MAX_DURATION_MS,
  onStderr,
  onStdout,
  stderrLimit = DEFAULT_STDERR_LIMIT,
}: MediaProcessOptions): Promise<MediaProcessResult> {
  return new Promise((resolve, reject) => {
    const child: ChildProcess = isProgressWatched
      ? spawn(command, ['-progress', 'pipe:3', ...args], {
          stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
        })
      : spawn(command, args);

    let stderr = '';
    let timeoutReason: string | undefined;
    let killTimer: NodeJS.Timeout | undefined;
    let stallTimer: NodeJS.Timeout | undefined;

    const terminate = (reason: string): void => {
      if (timeoutReason) {
        return;
      }
      timeoutReason = reason;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        // `child.killed` only records that a signal was sent; these two say
        // whether the process is actually gone.
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      }, MEDIA_KILL_GRACE_MS);
    };

    const maxTimer = setTimeout(
      () => terminate(`still running after ${maxDurationMs / 1000}s`),
      maxDurationMs,
    );

    const restartStallTimer = (): void => {
      clearTimeout(stallTimer);
      stallTimer = setTimeout(
        () => terminate(`no progress for ${MEDIA_STALL_TIMEOUT_MS / 1000}s`),
        MEDIA_STALL_TIMEOUT_MS,
      );
    };

    const clearTimers = (): void => {
      clearTimeout(maxTimer);
      clearTimeout(stallTimer);
      clearTimeout(killTimer);
    };

    if (isProgressWatched) {
      restartStallTimer();
      let pending = '';
      let position = '';
      (child.stdio?.[3] as Readable | undefined)?.on('data', (data) => {
        const blocks = `${pending}${data}`.split(PROGRESS_BLOCK_END_PATTERN);
        pending = blocks.pop() ?? '';
        for (const block of blocks) {
          const next = block.match(PROGRESS_POSITION_PATTERN)?.join() ?? '';
          if (next !== position) {
            position = next;
            restartStallTimer();
          }
        }
      });
    }

    child.stdout?.on('data', (data: Buffer) => onStdout?.(data));
    child.stderr?.on('data', (data: Buffer) => {
      const text = data.toString();
      stderr += text;
      if (stderr.length > stderrLimit * 2) {
        stderr = stderr.slice(-stderrLimit);
      }
      onStderr?.(text);
    });

    child.on('close', (code: number | null) => {
      clearTimers();
      if (timeoutReason) {
        reject(
          new MediaProcessTimeoutError(
            `${path.basename(command)} timed out: ${timeoutReason}`,
          ),
        );
        return;
      }
      resolve({ code, stderr: stderr.slice(-stderrLimit) });
    });

    child.on('error', (error) => {
      clearTimers();
      reject(error);
    });
  });
}
