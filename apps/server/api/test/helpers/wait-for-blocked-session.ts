import type { Client } from 'pg';

export type BlockedSession = { pid: number; query: string };

const BLOCKED_SESSION_SQL =
  'SELECT pid,query FROM pg_stat_activity WHERE application_name=$1 AND $2::int=ANY(pg_blocking_pids(pid))';

async function readBlockedSession(
  observer: Pick<Client, 'query'>,
  applicationName: string,
  holderPid: number,
): Promise<BlockedSession | null> {
  await observer.query('SELECT pg_stat_clear_snapshot()');
  const { rows } = await observer.query<BlockedSession>(BLOCKED_SESSION_SQL, [
    applicationName,
    holderPid,
  ]);
  return rows.length === 1 ? rows[0] : null;
}

/**
 * Waits until the application's session is blocked by `holderPid`, and returns
 * it with the statement it is blocked on; `null` when that never happens.
 *
 * One read is not enough: `pg_stat_activity.query` comes from a snapshot, while
 * `pg_blocking_pids()` reads the live lock table. A session that starts waiting
 * between the two is reported as blocked with its previous statement. A second
 * snapshot, taken once the session is known to wait, has the right one.
 */
export async function waitForBlockedSession(
  observer: Pick<Client, 'query'>,
  applicationName: string,
  holderPid: number,
  timeoutMs = 2000,
): Promise<BlockedSession | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const seen = await readBlockedSession(observer, applicationName, holderPid);
    if (seen) {
      const settled = await readBlockedSession(
        observer,
        applicationName,
        holderPid,
      );
      if (settled?.pid === seen.pid) return settled;
    }
    await new Promise<void>((accept) => setImmediate(accept));
  }
  return null;
}
