import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import { FifoSemaphore } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import { LABEL_LOCK_PROCESS_TIMEOUT_MS } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

/** Installed by the server images: a wrapper around apps/server/files/label-lock/label_lock.py. */
const LABEL_LOCK_BINARY = 'label-lock';
/** The compositor exits 2 when the clip itself cannot be labelled. */
const CLIP_ERROR_EXIT_CODE = 2;
const STDERR_TAIL_CHARS = 4000;
/** One run holds every frame of the clip in memory and keeps all cores busy. */
const MAX_CONCURRENT_RUNS = 1;

export const LABEL_LOCK_SHAPES = ['box', 'can'] as const;
export type LabelLockShape = (typeof LABEL_LOCK_SHAPES)[number];

export type LabelLockRequest = {
  labelPath: string;
  markerPath: string;
  outputPath: string;
  shape: LabelLockShape;
  videoPath: string;
};

/**
 * Runs the label-lock compositor: it finds the marker printed on the product in
 * a generated clip, tracks it, and paints the real label artwork over it frame
 * by frame so the label stays sharp while the product moves.
 */
@Injectable()
export class LabelLockService {
  private readonly runs = new FifoSemaphore(MAX_CONCURRENT_RUNS);

  constructor(
    private readonly binaryValidationService: BinaryValidationService,
    private readonly logger: LoggerService,
  ) {}

  async composite(request: LabelLockRequest): Promise<void> {
    await this.runs.acquire();
    try {
      await this.spawnCompositor(request);
    } finally {
      this.runs.release();
    }
  }

  private spawnCompositor(request: LabelLockRequest): Promise<void> {
    const args = [
      '--video',
      request.videoPath,
      '--label',
      request.labelPath,
      '--marker',
      request.markerPath,
      '--shape',
      request.shape,
      '--out',
      request.outputPath,
      '--ffmpeg',
      this.binaryValidationService.getBinaryPaths().ffmpegPath,
    ];
    return new Promise((resolve, reject) => {
      const proc = spawn(LABEL_LOCK_BINARY, args, {
        detached: process.platform !== 'win32',
      });
      let isSettled = false;
      let hasTimedOut = false;
      let stderr = '';
      let stdout = '';
      const stderrDecoder = new StringDecoder('utf8');
      const appendStderr = (text: string): void => {
        stderr = (stderr + text).slice(-STDERR_TAIL_CHARS);
      };
      proc.stderr?.on('data', (data: Buffer) => {
        appendStderr(stderrDecoder.write(data));
      });
      proc.stdout?.on('data', (data: Buffer) => {
        stdout = (stdout + data.toString('utf8')).slice(-STDERR_TAIL_CHARS);
      });
      const settle = (callback: () => void): void => {
        if (isSettled) return;
        isSettled = true;
        callback();
      };
      const timeout = setTimeout(() => {
        hasTimedOut = true;
        this.terminateProcessTree(proc);
      }, LABEL_LOCK_PROCESS_TIMEOUT_MS);

      proc.on('close', (code: number | null) => {
        clearTimeout(timeout);
        appendStderr(stderrDecoder.end());
        const reason =
          stderr
            .split('\n')
            .map((line) => line.trim())
            .filter(Boolean)
            .at(-1)
            ?.slice(0, 300) ?? '';
        if (hasTimedOut) {
          settle(() =>
            reject(
              new Error(
                `label-lock timed out after ${LABEL_LOCK_PROCESS_TIMEOUT_MS}ms`,
              ),
            ),
          );
        } else if (code === CLIP_ERROR_EXIT_CODE) {
          settle(() =>
            reject(
              new HttpException(
                `The label could not be placed on this clip: ${reason}`,
                HttpStatus.BAD_REQUEST,
              ),
            ),
          );
        } else if (code !== 0) {
          settle(() =>
            reject(
              new Error(
                reason
                  ? `label-lock exited with code ${code}: ${reason}`
                  : `label-lock exited with code ${code}`,
              ),
            ),
          );
        } else if (!fs.existsSync(request.outputPath)) {
          settle(() =>
            reject(new Error('label-lock exited without writing a video')),
          );
        } else {
          this.logger.log('label-lock finished', { stats: stdout.trim() });
          settle(() => resolve());
        }
      });
      proc.on('error', (error) => {
        clearTimeout(timeout);
        settle(() => reject(error));
      });
    });
  }

  private terminateProcessTree(proc: ChildProcess): void {
    if (process.platform !== 'win32' && proc.pid) {
      try {
        process.kill(-proc.pid, 'SIGKILL');
        return;
      } catch (error: unknown) {
        this.logger.warn('Failed to terminate label-lock process group', {
          error,
          pid: proc.pid,
        });
      }
    }
    proc.kill('SIGKILL');
  }
}
