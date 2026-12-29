import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ContextsService } from '@api/collections/contexts/services/contexts.service';
import { CONTEXT_EMBEDDING_DIMENSION } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/**
 * `youtube-app-only.postgres.spec.ts` proves which rows this filter keeps; this
 * pins that the similarity search carries it for the right callers.
 */
describe('similarity search outside the app', () => {
  const searchAs = async (
    origin: (typeof OUTSIDE_CALLERS)[number][1],
  ): Promise<string> => {
    const statements: string[] = [];
    const none = { findFirst: async () => null };
    const tx = {
      $executeRaw: async () => 1,
      $queryRaw: async (query: Prisma.Sql) => {
        statements.push(query.sql);
        return [];
      },
    };
    const service = new ContextsService(
      asPrismaService({
        $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
        contentPerformance: none,
        credential: none,
        post: none,
        sourcePost: none,
      }),
      createMockLogger(),
      {} as never,
      {} as never,
    );
    await runWithActionOrigin(origin, () =>
      service.findSimilarEntries(
        'org-1',
        ['base-1'],
        new Array(CONTEXT_EMBEDDING_DIMENSION).fill(0.1),
        5,
        0,
      ),
    );
    return statements.join('\n');
  };

  it.each(OUTSIDE_CALLERS)(
    'filters saved memories for %s',
    async (_c, origin) => {
      expect(await searchAs(origin)).toContain('isFromOutsideApp');
    },
  );

  it.each(IN_APP_CALLERS)('searches everything for %s', async (_c, origin) => {
    const sql = await searchAs(origin);
    expect(sql).toContain('"context_entries"');
    expect(sql).not.toContain('isFromOutsideApp');
  });
});
