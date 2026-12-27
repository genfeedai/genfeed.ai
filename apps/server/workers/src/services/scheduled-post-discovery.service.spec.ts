import { ScheduledPostDiscoveryService } from '@workers/services/scheduled-post-discovery.service';
import { describe, expect, it } from 'vitest';

// How the keyset predicate orders and pages real rows is proven against a real
// database in `isolated-publish/sweep-burst.integration.spec.ts`.
function discoveryReturning(docs: Array<Record<string, unknown>>) {
  return new ScheduledPostDiscoveryService({
    findAll: async () => ({ docs }),
  } as never);
}

describe('ScheduledPostDiscoveryService', () => {
  it('returns a cursor on the last post when the page is full', async () => {
    const lastAttemptAt = new Date('2026-11-16T07:00:00.000Z');
    const scheduledDate = new Date('2026-11-16T06:00:00.000Z');
    const service = discoveryReturning([
      { id: 'a', lastAttemptAt: null, scheduledDate },
      { id: 'b', lastAttemptAt, scheduledDate },
    ]);

    const page = await service.findDuePostsPage({ limit: 2 });

    expect(page.nextCursor).toEqual({
      id: 'b',
      lastAttemptAt,
      scheduledDate,
    });
  });

  it('returns no cursor when the page is not full', async () => {
    const service = discoveryReturning([{ id: 'a' }]);

    const page = await service.findDuePostsPage({ limit: 2 });

    expect(page.nextCursor).toBeNull();
  });

  it('returns the posts of one page for the single-page lookup', async () => {
    const service = discoveryReturning([{ id: 'a' }, { id: 'b' }]);

    const posts = await service.findDuePosts({ limit: 2 });

    expect(posts.map((post) => String(post.id))).toEqual(['a', 'b']);
  });

  // The same rows against a real database: post-generation-placeholder.postgres.spec.ts.
  describe('a post a generation run made', () => {
    const placeholder = {
      brandedReceiptState: null,
      campaignId: null,
      description: 'Generating...',
      id: 'post',
      isDeleted: false,
      organizationId: 'org',
      parentId: null,
      source: 'account-generation',
      targetExecutionState: 'publishing',
    };
    type Row = Record<string, unknown>;
    /** The part of a Prisma `where` these filters use. */
    const matches = (row: Row, where: Row): boolean =>
      Object.entries(where).every(([key, value]) => {
        if (key === 'AND')
          return (value as Row[]).every((part) => matches(row, part));
        if (key === 'OR')
          return (value as Row[]).some((part) => matches(row, part));
        if (value === null || typeof value !== 'object')
          return row[key] === value;
        if ('in' in value) return (value.in as unknown[]).includes(row[key]);
        // As in SQL, an empty column is not "something else".
        if ('not' in value) return row[key] !== null && row[key] !== value.not;
        return false;
      });
    const findEligible = (row: Row) =>
      new ScheduledPostDiscoveryService({
        findAll: async ({ where }: { where: Row }) => ({
          docs: matches(row, where) ? [row] : [],
        }),
      } as never).findEligiblePost({ organizationId: 'org', postId: 'post' });

    it('is refused until it is written', async () => {
      expect(await findEligible(placeholder)).toBeNull();
      expect(
        await findEligible({ ...placeholder, brandedReceiptState: 'failed' }),
      ).toBeNull();
    });

    it.each([
      { name: 'its text is saved', change: { description: 'Text' } },
      {
        name: 'its receipt is ready',
        change: { brandedReceiptState: 'ready' },
      },
      { name: 'a customer wrote it', change: { source: null } },
      {
        name: 'it is scheduled',
        change: { targetExecutionState: 'scheduled' },
      },
    ])('is found when $name', async ({ change }) => {
      const row = { ...placeholder, ...change };

      expect(await findEligible(row)).toEqual(row);
    });
  });
});
