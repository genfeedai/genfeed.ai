import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { ConfigService } from '@files/config/config.service';
import { FILES_TMP_ROOT } from '@files/constants/path.constants';
import { resolveLocalStorageBaseDir } from '@genfeedai/storage';
import { LoggerService } from '@libs/logger/logger.service';
import {
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

const HOUR_MS = 60 * 60 * 1000;

/**
 * The longest a caller waits for a job's local result is 40 minutes (a story
 * export), and the longest source a job accepts is 6 hours of media. A scratch
 * file older than a day has no job or reader left.
 */
const SCRATCH_MAX_AGE_MS = 24 * HOUR_MS;

const isSameEntry = (left: Stats, right: Stats): boolean =>
  left.dev === right.dev && left.ino === right.ino;

const ignoreMissing = (error: unknown): undefined => {
  if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
    return undefined;
  }
  throw error;
};

/** Whether `directory` is `ancestor` or sits below it. */
async function isWithin(directory: string, ancestor: Stats): Promise<boolean> {
  if (isSameEntry(await fs.stat(directory), ancestor)) {
    return true;
  }
  const parent = path.dirname(directory);
  return parent !== directory && isWithin(parent, ancestor);
}

/**
 * Removes the outputs nobody collected from this instance's scratch directory:
 * a caller that stopped waiting, or whose upload failed, leaves its file behind.
 *
 * Self-hosted media is permanent and may share the disk, so the sweep compares
 * directories by identity, never by name, and follows no links.
 */
@Injectable()
export class ScratchSweepService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private isSweeping = false;

  constructor(
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(
      () =>
        void this.sweep().catch((error: unknown) =>
          this.logger.error('Scratch sweep failed', error),
        ),
      HOUR_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  /** Returns how many files were removed. */
  async sweep(now = Date.now()): Promise<number> {
    if (this.isSweeping) {
      return 0;
    }
    this.isSweeping = true;
    try {
      const root = await fs.lstat(FILES_TMP_ROOT).catch(ignoreMissing);
      // A linked root points somewhere this service does not own.
      if (!root?.isDirectory()) {
        return 0;
      }

      const storageDir = resolveLocalStorageBaseDir(
        this.configService.get('GENFEED_STORAGE_PATH') || undefined,
      );
      const storage = await fs.stat(storageDir).catch(ignoreMissing);
      if (
        storage &&
        (await isWithin(await fs.realpath(FILES_TMP_ROOT), storage))
      ) {
        this.logger.warn(
          `Scratch sweep skipped: ${FILES_TMP_ROOT} is inside the storage directory ${storageDir}`,
        );
        return 0;
      }

      const deleted = await this.sweepDirectory(
        FILES_TMP_ROOT,
        now - SCRATCH_MAX_AGE_MS,
        storage,
      );
      if (deleted > 0) {
        this.logger.log(`Scratch sweep removed ${deleted} stale files`);
      }
      return deleted;
    } finally {
      this.isSweeping = false;
    }
  }

  private async sweepDirectory(
    directory: string,
    cutoff: number,
    storage: Stats | undefined,
  ): Promise<number> {
    let deleted = 0;

    for (const name of await fs.readdir(directory)) {
      const entryPath = path.join(directory, name);
      try {
        const entry = await fs.lstat(entryPath);
        if (storage && isSameEntry(entry, storage)) {
          continue;
        }
        if (entry.isDirectory()) {
          // Directories stay: a job may be about to write into one.
          deleted += await this.sweepDirectory(entryPath, cutoff, storage);
        } else if (
          // A download can carry its source's old modified time; the change
          // time is set by this disk when the file arrives.
          entry.isFile() &&
          Math.max(entry.mtimeMs, entry.ctimeMs) < cutoff
        ) {
          await fs.unlink(entryPath);
          deleted += 1;
        }
      } catch (error: unknown) {
        // A job removing its own files during the sweep is not a failure.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          this.logger.warn(`Scratch sweep could not process ${entryPath}`, {
            error,
          });
        }
      }
    }

    return deleted;
  }
}
