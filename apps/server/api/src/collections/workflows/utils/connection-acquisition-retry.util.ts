import { sleep } from '@genfeedai/helpers/async/sleep';
import { traced } from '@libs/tracing/traced';

const MAX_ATTEMPTS = 4;
const BACKOFF_MS = 500;

/**
 * The two errors pg-pool raises while it is still waiting for a connection. The
 * statement was never sent, so nothing ran. "Connection terminated
 * unexpectedly" is different: it can follow a sent statement.
 */
const ACQUISITION_FAILURE_PATTERN =
  /timeout exceeded when trying to connect|connection terminated due to connection timeout/i;

function isConnectionAcquisitionFailure(error: unknown): boolean {
  return (
    error instanceof Error && ACQUISITION_FAILURE_PATTERN.test(error.message)
  );
}

/**
 * Repeats work that stopped because a statement never got a connection. The
 * statement that failed did not run, but earlier ones did, so `run` must be
 * safe to start again from the top.
 */
export const retryConnectionAcquisition = traced(
  'retryConnectionAcquisition',
  async <T>(run: () => Promise<T>): Promise<T> => {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await run();
      } catch (error: unknown) {
        if (!isConnectionAcquisitionFailure(error) || attempt >= MAX_ATTEMPTS) {
          throw error;
        }
        await sleep(BACKOFF_MS * attempt * (1 + Math.random()));
      }
    }
  },
);
