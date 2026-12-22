import * as fs from 'node:fs';
import type { LoggerService } from '@libs/logger/logger.service';

/**
 * Removes a local source after its stored copy is confirmed, when the caller
 * asked for that. The caller cannot delete it: it lives on this disk. A failed
 * delete is logged, because the upload itself succeeded.
 */
export async function discardStoredSource(
  source: { type: string; discardAfterUpload?: boolean },
  filePath: string | undefined,
  logger: LoggerService,
  context: { key: string; operation: string },
): Promise<void> {
  if (source.type !== 'file' || !source.discardAfterUpload || !filePath) {
    return;
  }

  await fs.promises
    .unlink(
      /* lgtm[js/path-injection] contained via resolveContainedPath */
      filePath,
    )
    .catch((error: unknown) => {
      logger.warn(`${context.operation} could not delete source file`, {
        error,
        key: context.key,
      });
    });
}

/** Removes the temporary copy a remote source was written to, on any outcome. */
export async function removeSpooledFile(filePath?: string): Promise<void> {
  if (!filePath) {
    return;
  }

  await fs.promises
    .unlink(
      /* lgtm[js/path-injection] contained via resolveContainedPath */
      filePath,
    )
    .catch(() => undefined);
}
