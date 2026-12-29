import {
  type BlockedSession,
  waitForBlockedSession,
} from '@api-test/helpers/wait-for-blocked-session';
import { describe, expect, it } from 'vitest';

const FENCE = 'SELECT pg_advisory_xact_lock_shared($1::int, hashtext($2))';
const ACCOUNT = 'SELECT id FROM content_learning_accounts FOR UPDATE';

/** Serves one activity read per fresh snapshot, then repeats the last one. */
function observerOf(reads: BlockedSession[][]) {
  let snapshot = -1;
  return {
    query: async (sql: string) => {
      if (sql.includes('pg_stat_clear_snapshot')) {
        snapshot += 1;
        return { rows: [] };
      }
      return { rows: reads[Math.min(snapshot, reads.length - 1)] };
    },
  } as unknown as Parameters<typeof waitForBlockedSession>[0];
}

describe('waitForBlockedSession', () => {
  it('returns the statement the session waits on, not the one it ran before', async () => {
    const observer = observerOf([
      [],
      [{ pid: 7, query: FENCE }],
      [{ pid: 7, query: ACCOUNT }],
    ]);

    await expect(waitForBlockedSession(observer, 'app', 1)).resolves.toEqual({
      pid: 7,
      query: ACCOUNT,
    });
  });

  it('keeps waiting when the session was released before the second read', async () => {
    const observer = observerOf([
      [{ pid: 7, query: FENCE }],
      [],
      [{ pid: 8, query: ACCOUNT }],
    ]);

    await expect(waitForBlockedSession(observer, 'app', 1)).resolves.toEqual({
      pid: 8,
      query: ACCOUNT,
    });
  });

  it('returns null when no session blocks in time', async () => {
    await expect(
      waitForBlockedSession(observerOf([[]]), 'app', 1, 20),
    ).resolves.toBeNull();
  });
});
