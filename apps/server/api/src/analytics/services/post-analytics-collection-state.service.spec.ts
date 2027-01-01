import type { ServerPrisma } from '@api/server.dependencies';
import type { CacheService } from '@api/services/cache/cache.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  TargetAnalyticsCollectionState,
} from '@genfeedai/contracts';
import type {
  AnalyticsCollectionAttemptRef,
  AnalyticsCollectionFailure,
} from '@genfeedai/contracts/interfaces';
import { Prisma } from '@genfeedai/prisma';
import { PostAnalyticsCollectionStateService } from './post-analytics-collection-state.service';

const REQUESTED_AT = new Date('2026-08-01T00:00:00.000Z');

function makeTarget(
  overrides: Partial<AnalyticsCollectionAttemptRef> = {},
): AnalyticsCollectionAttemptRef {
  return {
    attemptKey: 'attempt-1',
    brandId: 'brand-1',
    id: 'post-1',
    organizationId: 'org-1',
    platform: CredentialPlatform.INSTAGRAM,
    ...overrides,
  };
}

const FAILURE: AnalyticsCollectionFailure = {
  code: 'PROVIDER_ERROR',
  isRetryable: true,
  message: 'provider unavailable',
};

describe('PostAnalyticsCollectionStateService', () => {
  const updateMany = vi.fn();
  const findMany = vi.fn();
  const prisma = { post: { findMany, updateMany } } as unknown as Pick<
    ServerPrisma,
    'post'
  >;
  const service = new PostAnalyticsCollectionStateService(prisma);

  beforeEach(() => {
    vi.clearAllMocks();
    updateMany.mockResolvedValue({ count: 1 });
    findMany.mockResolvedValue([]);
  });

  describe('resumeAfterReconnect', () => {
    it('makes the posts an unusable account stopped due again', async () => {
      const reconnectedAt = new Date('2026-08-02T00:00:00.000Z');
      await service.resumeAfterReconnect({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        organizationId: 'org-1',
        platform: CredentialPlatform.INSTAGRAM,
        reconnectedAt,
      });

      expect(updateMany.mock.calls).toEqual([
        [
          {
            data: { analyticsNextCollectAt: reconnectedAt },
            where: {
              AND: [
                { OR: [{ credentialId: 'cred-1' }, { credentialId: null }] },
                {
                  OR: [
                    'analytics.authentication_failed',
                    'analytics.account_missing',
                  ].map((code) => ({
                    analyticsCollectionError: { equals: code, path: ['code'] },
                  })),
                },
              ],
              analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
              brandId: 'brand-1',
              // A post whose owner turned analytics off stays off.
              isAnalyticsEnabled: true,
              isDeleted: false,
              organizationId: 'org-1',
              platform: CredentialPlatform.INSTAGRAM,
            },
          },
        ],
      ]);
    });
  });

  describe('answerLiveCheck', () => {
    const invalidateByTags = vi.fn().mockResolvedValue(undefined);
    const answering = new PostAnalyticsCollectionStateService(prisma, {
      invalidateByTags,
    } as unknown as CacheService);
    const answer = (isLive: boolean) =>
      answering.answerLiveCheck({
        isLive,
        organizationId: 'org-1',
        postId: 'post-1',
      });

    beforeEach(() => {
      vi.useFakeTimers({ now: REQUESTED_AT });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('takes a deleted post off the public pages and keeps asking weekly', async () => {
      await expect(answer(false)).resolves.toBe(true);

      expect(updateMany.mock.calls[0]?.[0].data).toEqual({
        analyticsNextCollectAt: new Date('2026-08-08T00:00:00.000Z'),
        missingFromPlatformSince: REQUESTED_AT,
        removedFromPlatformAt: REQUESTED_AT,
      });
      expect(invalidateByTags).toHaveBeenCalledWith(['public-brand-content']);
    });

    it('starts a live post over and collects it now', async () => {
      await expect(answer(true)).resolves.toBe(true);

      expect(updateMany.mock.calls[0]?.[0].data).toEqual({
        analyticsFailureCount: 0,
        analyticsNextCollectAt: REQUESTED_AT,
        missingFromPlatformSince: null,
      });
      expect(invalidateByTags).not.toHaveBeenCalled();
    });

    it('only accepts an answer for a flagged post of the workspace', async () => {
      updateMany.mockResolvedValue({ count: 0 });

      await expect(answer(false)).resolves.toBe(false);

      expect(updateMany.mock.calls[0]?.[0].where).toEqual({
        analyticsFailureCount: { gte: 10 },
        id: 'post-1',
        isDeleted: false,
        organizationId: 'org-1',
        removedFromPlatformAt: null,
        targetExecutionState: 'published',
      });
      expect(invalidateByTags).not.toHaveBeenCalled();
    });
  });

  describe('a thread reply', () => {
    const COLLECTED_AT = new Date('2026-08-01T12:00:00.000Z');

    /** One stored reply. A write reaches it only when its filter matches. */
    function createReply(fields: Record<string, unknown> = {}) {
      const row: Record<string, unknown> = {
        analyticsCollectionAttemptKey: null,
        analyticsFailureCount: 0,
        analyticsNextCollectAt: REQUESTED_AT,
        brandId: 'brand-1',
        id: 'post-1',
        isAnalyticsEnabled: true,
        isDeleted: false,
        missingFromPlatformSince: null,
        organizationId: 'org-1',
        parentId: 'first-post',
        platform: CredentialPlatform.TWITTER,
        publishedAt: new Date('2026-07-31T12:00:00.000Z'),
        removedFromPlatformAt: null,
        ...fields,
      };
      const isMatch = (where: Record<string, unknown>) =>
        Object.entries(where).every(([field, expected]) => {
          if (field === 'AND') return true;
          const ids = (expected as { in?: unknown[] } | null)?.in;
          return ids ? ids.includes(row[field]) : row[field] === expected;
        });
      const reply = new PostAnalyticsCollectionStateService({
        post: {
          findFirst: async ({ where }: { where: Record<string, unknown> }) =>
            isMatch(where) ? { ...row } : null,
          findMany: async ({ where }: { where: Record<string, unknown> }) =>
            isMatch(where) ? [{ ...row }] : [],
          updateMany: async ({
            data,
            where,
          }: {
            data: Record<string, unknown>;
            where: Record<string, unknown>;
          }) => {
            if (!isMatch(where)) return { count: 0 };
            Object.assign(row, data);
            return { count: 1 };
          },
        },
      } as unknown as Pick<ServerPrisma, 'post'>);
      return { reply, row };
    }

    const target = makeTarget({ platform: CredentialPlatform.TWITTER });
    const start = (reply: PostAnalyticsCollectionStateService) =>
      reply.markPending({
        attemptKey: 'attempt-1',
        requestedAt: REQUESTED_AT,
        targets: [target],
      });

    beforeEach(() => {
      vi.useFakeTimers({ now: COLLECTED_AT });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('is not due again right after it was collected', async () => {
      const { reply, row } = createReply();

      await start(reply);
      await reply.markReady(target, COLLECTED_AT);

      expect(row.analyticsCollectionState).toBe(
        TargetAnalyticsCollectionState.READY,
      );
      expect(Number(row.analyticsNextCollectAt)).toBeGreaterThan(
        COLLECTED_AT.getTime(),
      );
    });

    it('waits before it is tried again after a failure', async () => {
      const { reply, row } = createReply();

      await start(reply);
      await reply.markFailed(target, FAILURE);

      expect(row.analyticsFailureCount).toBe(1);
      expect(row.analyticsNextCollectAt).toEqual(
        new Date('2026-08-01T12:30:00.000Z'),
      );
    });

    it('is recorded as removed once its network misses it twice', async () => {
      const { reply, row } = createReply();

      await start(reply);
      await reply.markMissing(target, FAILURE, async () => true);
      vi.setSystemTime(new Date('2026-08-01T12:30:00.000Z'));
      await reply.markMissing(target, FAILURE, async () => true);

      expect(row.removedFromPlatformAt).toEqual(
        new Date('2026-08-01T12:30:00.000Z'),
      );
    });

    it('is collected again after its account reconnects', async () => {
      const { reply, row } = createReply({
        analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
        analyticsNextCollectAt: new Date('2026-08-08T00:00:00.000Z'),
      });

      await reply.resumeAfterReconnect({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        organizationId: 'org-1',
        platform: CredentialPlatform.TWITTER,
        reconnectedAt: COLLECTED_AT,
      });

      expect(row.analyticsNextCollectAt).toEqual(COLLECTED_AT);
    });
  });

  describe('markPending', () => {
    it('writes one tenant-scoped update per organization/brand/platform group', async () => {
      await service.markPending({
        attemptKey: 'attempt-1',
        requestedAt: REQUESTED_AT,
        targets: [
          makeTarget({ id: 'post-1' }),
          makeTarget({ id: 'post-2' }),
          makeTarget({ brandId: 'brand-2', id: 'post-3' }),
        ],
      });

      expect(updateMany).toHaveBeenCalledTimes(2);
      expect(updateMany).toHaveBeenNthCalledWith(1, {
        data: {
          analyticsCollectionAttemptKey: 'attempt-1',
          analyticsCollectionError: Prisma.DbNull,
          analyticsCollectionRequestedAt: REQUESTED_AT,
          analyticsCollectionState: TargetAnalyticsCollectionState.PENDING,
        },
        where: {
          brandId: 'brand-1',
          id: { in: ['post-1', 'post-2'] },
          isDeleted: false,
          organizationId: 'org-1',
          platform: CredentialPlatform.INSTAGRAM,
        },
      });
    });

    it('keeps different tenants in separate writes', async () => {
      await service.markPending({
        attemptKey: 'attempt-1',
        requestedAt: REQUESTED_AT,
        targets: [
          makeTarget({ id: 'post-1' }),
          makeTarget({ id: 'post-2', organizationId: 'org-2' }),
        ],
      });

      expect(updateMany).toHaveBeenCalledTimes(2);
      const organizations = updateMany.mock.calls.map((call) =>
        String(call[0].where.organizationId),
      );
      expect(organizations).toEqual(['org-1', 'org-2']);
    });

    it('writes nothing for an empty target list', async () => {
      await service.markPending({
        attemptKey: 'attempt-1',
        requestedAt: REQUESTED_AT,
        targets: [],
      });

      expect(updateMany).not.toHaveBeenCalled();
    });
  });

  describe('markReadyBatch', () => {
    it('clears the attempt key and stamps the collection time', async () => {
      const collectedAt = new Date('2026-08-02T00:00:00.000Z');
      findMany.mockResolvedValue([
        { id: 'post-1', publishedAt: new Date('2026-08-01T12:00:00.000Z') },
      ]);

      await service.markReadyBatch([makeTarget()], collectedAt);

      expect(findMany).toHaveBeenCalledWith({
        select: { id: true, publishedAt: true, removedFromPlatformAt: true },
        where: {
          id: { in: ['post-1'] },
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
      expect(updateMany).toHaveBeenCalledWith({
        data: {
          analyticsCollectedAt: collectedAt,
          analyticsCollectionAttemptKey: null,
          analyticsCollectionError: Prisma.DbNull,
          analyticsCollectionState: TargetAnalyticsCollectionState.READY,
          analyticsFailureCount: 0,
          analyticsNextCollectAt: new Date('2026-08-02T01:00:00.000Z'),
          missingFromPlatformSince: null,
          removedFromPlatformAt: null,
        },
        where: expect.objectContaining({
          analyticsCollectionAttemptKey: 'attempt-1',
          isDeleted: false,
          organizationId: 'org-1',
        }),
      });
    });

    it('guards the write with the attempt key so a stale retry cannot clobber it', async () => {
      await service.markReadyBatch([
        makeTarget({ attemptKey: 'attempt-1', id: 'post-1' }),
        makeTarget({ attemptKey: 'attempt-2', id: 'post-2' }),
      ]);

      expect(updateMany).toHaveBeenCalledTimes(2);
      const attemptKeys = updateMany.mock.calls.map((call) =>
        String(call[0].where.analyticsCollectionAttemptKey),
      );
      expect(attemptKeys).toEqual(['attempt-1', 'attempt-2']);
    });

    it('skips targets that carry no attempt key', async () => {
      await service.markReadyBatch([makeTarget({ attemptKey: '' })]);

      expect(updateMany).not.toHaveBeenCalled();
    });

    it('defaults the collection time to now', async () => {
      await service.markReadyBatch([makeTarget()]);

      const [[args]] = updateMany.mock.calls as [
        [{ data: { analyticsCollectedAt: Date } }],
      ];
      expect(args.data.analyticsCollectedAt).toBeInstanceOf(Date);
    });
  });

  it('advances groupless posts while preserving stale-attempt ownership', async () => {
    const target = makeTarget();
    const row = {
      groupId: null,
      attemptKey: '',
      state: '',
      nextCollectAt: null as Date | null,
    };
    updateMany.mockImplementation(({ where, data }) => {
      if (
        'groupId' in where ||
        (where.analyticsCollectionAttemptKey &&
          where.analyticsCollectionAttemptKey !== row.attemptKey)
      ) {
        return Promise.resolve({ count: 0 });
      }
      row.attemptKey = data.analyticsCollectionAttemptKey ?? row.attemptKey;
      row.state = data.analyticsCollectionState;
      row.nextCollectAt = data.analyticsNextCollectAt ?? row.nextCollectAt;
      return Promise.resolve({ count: 1 });
    });
    await service.markPending({
      attemptKey: 'attempt-2',
      requestedAt: REQUESTED_AT,
      targets: [target],
    });
    await service.markReady(target, REQUESTED_AT);
    await service.markFailed(target, FAILURE);
    expect(row.state).toBe(TargetAnalyticsCollectionState.PENDING);
    await service.markReady(
      { ...target, attemptKey: 'attempt-2' },
      REQUESTED_AT,
    );
    expect(row.state).toBe(TargetAnalyticsCollectionState.READY);
    expect(row.nextCollectAt).toBeInstanceOf(Date);
  });

  describe('markReady', () => {
    it('delegates to the batch write for a single target', async () => {
      await service.markReady(makeTarget());

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            analyticsCollectionState: TargetAnalyticsCollectionState.READY,
          }),
        }),
      );
    });
  });

  describe('a post its network cannot find', () => {
    const MISSING: AnalyticsCollectionFailure = {
      code: 'analytics.post_missing',
      isRetryable: true,
      message: 'Instagram could not find this post.',
    };
    const FIRST_SEEN = new Date('2026-08-01T12:00:00.000Z');
    const minutesLater = (minutes: number) =>
      new Date(FIRST_SEEN.getTime() + minutes * 60_000);

    /** One stored post, updated only by the attempt that owns it. */
    function createStoredPost() {
      const row = {
        analyticsFailureCount: 0,
        analyticsNextCollectAt: FIRST_SEEN,
        attemptKey: 'attempt-1',
        id: 'post-1',
        missingFromPlatformSince: null as Date | null,
        publishedAt: new Date('2026-07-30T12:00:00.000Z'),
        removedFromPlatformAt: null as Date | null,
      };
      const isOwner = (where: { analyticsCollectionAttemptKey?: string }) =>
        where.analyticsCollectionAttemptKey === row.attemptKey;
      const invalidateByTags = vi.fn().mockResolvedValue(undefined);
      const stored = new PostAnalyticsCollectionStateService(
        {
          post: {
            findFirst: vi.fn(async ({ where }) =>
              isOwner(where) ? { ...row } : null,
            ),
            findMany: vi.fn(async () => [{ ...row }]),
            updateMany: vi.fn(async ({ data, where }) => {
              if (!isOwner(where)) return { count: 0 };
              row.analyticsFailureCount = data.analyticsFailureCount;
              row.analyticsNextCollectAt = data.analyticsNextCollectAt;
              if ('missingFromPlatformSince' in data) {
                row.missingFromPlatformSince = data.missingFromPlatformSince;
                row.removedFromPlatformAt = data.removedFromPlatformAt;
              }
              return { count: 1 };
            }),
          },
        } as unknown as Pick<ServerPrisma, 'post'>,
        { invalidateByTags } as unknown as CacheService,
      );
      const missAt = (
        at: Date,
        isAccountReadable = async () => true,
        target = makeTarget(),
      ) => {
        vi.setSystemTime(at);
        return stored.markMissing(target, MISSING, isAccountReadable);
      };
      return { invalidateByTags, missAt, row, stored };
    }

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('is not removed on the first sighting, and is asked again in 30 minutes', async () => {
      const { invalidateByTags, missAt, row } = createStoredPost();

      await missAt(FIRST_SEEN);

      expect(row.missingFromPlatformSince).toEqual(FIRST_SEEN);
      expect(row.removedFromPlatformAt).toBeNull();
      expect(row.analyticsNextCollectAt).toEqual(minutesLater(30));
      expect(invalidateByTags).not.toHaveBeenCalled();
    });

    it('is not removed by a second sighting that follows too soon', async () => {
      const { missAt, row } = createStoredPost();

      await missAt(FIRST_SEEN);
      await missAt(minutesLater(29));

      expect(row.removedFromPlatformAt).toBeNull();
    });

    it('is removed once a later sighting comes from a login that works', async () => {
      const { invalidateByTags, missAt, row } = createStoredPost();

      await missAt(FIRST_SEEN);
      await missAt(minutesLater(30));

      expect(row.missingFromPlatformSince).toEqual(FIRST_SEEN);
      expect(row.removedFromPlatformAt).toEqual(minutesLater(30));
      // Still checked, weekly, in case it comes back.
      expect(row.analyticsNextCollectAt).toEqual(
        minutesLater(30 + 7 * 24 * 60),
      );
      expect(invalidateByTags).toHaveBeenCalledWith(['public-brand-content']);
    });

    it('is not removed while the login cannot read its own account', async () => {
      const { missAt, row } = createStoredPost();

      await missAt(FIRST_SEEN);
      await missAt(minutesLater(90), async () => false);

      expect(row.removedFromPlatformAt).toBeNull();
      // The second failure in a row, so the wait has doubled to an hour.
      expect(row.analyticsNextCollectAt).toEqual(minutesLater(150));
    });

    it('is confirmed in 30 minutes, however often it failed before', async () => {
      const { missAt, row } = createStoredPost();
      row.analyticsFailureCount = 9;

      await missAt(FIRST_SEEN);

      expect(row.analyticsFailureCount).toBe(1);
      expect(row.analyticsNextCollectAt).toEqual(minutesLater(30));
    });

    it('keeps the first removal date on later checks', async () => {
      const { invalidateByTags, missAt, row } = createStoredPost();

      await missAt(FIRST_SEEN);
      await missAt(minutesLater(30));
      await missAt(minutesLater(20_000), async () => false);

      expect(row.removedFromPlatformAt).toEqual(minutesLater(30));
      expect(invalidateByTags).toHaveBeenCalledOnce();
    });

    it('is shown again when its network answers for it', async () => {
      const { invalidateByTags, missAt, row, stored } = createStoredPost();
      await missAt(FIRST_SEEN);
      await missAt(minutesLater(30));
      invalidateByTags.mockClear();

      await stored.markReady(makeTarget(), minutesLater(20_000));

      expect(row.analyticsFailureCount).toBe(0);
      expect(row.missingFromPlatformSince).toBeNull();
      expect(row.removedFromPlatformAt).toBeNull();
      expect(invalidateByTags).toHaveBeenCalledWith(['public-brand-content']);
    });

    it('needs two new sightings after a read that worked', async () => {
      const { missAt, row, stored } = createStoredPost();
      await missAt(FIRST_SEEN);
      await stored.markReady(makeTarget(), minutesLater(30));

      await missAt(minutesLater(60));

      expect(row.removedFromPlatformAt).toBeNull();
    });

    it('ignores a collection that no longer owns the post', async () => {
      const { missAt, row } = createStoredPost();

      await missAt(
        FIRST_SEEN,
        async () => true,
        makeTarget({ attemptKey: 'attempt-0' }),
      );

      expect(row.missingFromPlatformSince).toBeNull();
    });
  });

  describe('markFailedTargets', () => {
    const DUE = new Date('2026-08-01T12:00:00.000Z');
    /** The stored posts, by id, with how often each has failed in a row. */
    const storePosts = (failureCounts: Record<string, number>) =>
      findMany.mockImplementation(async ({ where }) =>
        Object.entries(failureCounts)
          .filter(([id]) => where.id.in.includes(id))
          .map(([id, analyticsFailureCount]) => ({
            analyticsFailureCount,
            analyticsNextCollectAt: DUE,
            id,
          })),
      );

    beforeEach(() => {
      vi.useFakeTimers({ now: DUE });
      storePosts({ 'post-1': 0, 'post-2': 0 });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it('makes the post that failed more often wait longer', async () => {
      storePosts({ 'post-1': 0, 'post-2': 9 });

      await service.markFailedTargets([
        { ...makeTarget({ id: 'post-1' }), failure: FAILURE },
        { ...makeTarget({ id: 'post-2' }), failure: FAILURE },
      ]);

      expect(
        updateMany.mock.calls.map(([{ data, where }]) => [
          where.id.in,
          data.analyticsFailureCount,
          data.analyticsNextCollectAt.toISOString(),
        ]),
      ).toEqual([
        [['post-1'], 1, '2026-08-01T12:30:00.000Z'],
        [['post-2'], 10, '2026-08-08T12:00:00.000Z'],
      ]);
    });

    it.each([
      ['an expired login or revoked permission', 'authentication_failed'],
      ['a disconnected account', 'account_missing'],
    ])('still reports %s, without counting it', async (_name, reason) => {
      storePosts({ 'post-1': 5 });
      const code = `analytics.${reason}`;

      await service.markFailedTargets([
        { ...makeTarget(), failure: { ...FAILURE, code, isRetryable: false } },
      ]);

      expect(updateMany.mock.calls[0]?.[0].data).toMatchObject({
        analyticsCollectionError: { code, isRetryable: false },
        analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
        analyticsFailureCount: 5,
      });
    });

    it('leaves alone a post another collection has taken over', async () => {
      storePosts({});

      await service.markFailedTargets([{ ...makeTarget(), failure: FAILURE }]);

      expect(updateMany).not.toHaveBeenCalled();
    });

    it('collapses identically classified targets into one write', async () => {
      await service.markFailedTargets([
        { ...makeTarget({ id: 'post-1' }), failure: FAILURE },
        { ...makeTarget({ id: 'post-2' }), failure: { ...FAILURE } },
      ]);

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith({
        data: {
          analyticsCollectionError: {
            code: 'PROVIDER_ERROR',
            failedAt: expect.any(String),
            isRetryable: true,
            message: 'provider unavailable',
          },
          analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
          analyticsFailureCount: 1,
          analyticsNextCollectAt: expect.any(Date),
        },
        where: expect.objectContaining({
          analyticsCollectionAttemptKey: 'attempt-1',
          id: { in: ['post-1', 'post-2'] },
          isDeleted: false,
          organizationId: 'org-1',
        }),
      });
    });

    it('splits targets whose classification differs', async () => {
      await service.markFailedTargets([
        { ...makeTarget({ id: 'post-1' }), failure: FAILURE },
        {
          ...makeTarget({ id: 'post-2' }),
          failure: { ...FAILURE, code: 'RATE_LIMITED' },
        },
      ]);

      expect(updateMany).toHaveBeenCalledTimes(2);
    });

    it('does not merge groups when a failure message contains the separator', async () => {
      await service.markFailedTargets([
        {
          ...makeTarget({ id: 'post-1' }),
          failure: { ...FAILURE, message: 'a' },
        },
        {
          ...makeTarget({ id: 'post-2' }),
          failure: { ...FAILURE, message: 'b' },
        },
      ]);

      expect(updateMany).toHaveBeenCalledTimes(2);
    });

    it('skips targets without an attempt key', async () => {
      await service.markFailedTargets([
        { ...makeTarget({ attemptKey: '' }), failure: FAILURE },
      ]);

      expect(updateMany).not.toHaveBeenCalled();
    });
  });

  describe('markFailedBatch and markFailed', () => {
    beforeEach(() => {
      findMany.mockImplementation(async ({ where }) =>
        where.id.in.map((id: string) => ({
          analyticsFailureCount: 0,
          analyticsNextCollectAt: REQUESTED_AT,
          id,
        })),
      );
    });

    it('applies one failure classification across the batch', async () => {
      await service.markFailedBatch(
        [makeTarget({ id: 'post-1' }), makeTarget({ id: 'post-2' })],
        FAILURE,
      );

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: { in: ['post-1', 'post-2'] } }),
        }),
      );
    });

    it('delegates a single failure to the batch write', async () => {
      await service.markFailed(makeTarget(), FAILURE);

      expect(updateMany).toHaveBeenCalledTimes(1);
      expect(updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            analyticsCollectionState: TargetAnalyticsCollectionState.FAILED,
          }),
        }),
      );
    });
  });

  describe('a status check outside a collection', () => {
    const post = { organizationId: 'org-1', postId: 'post-1' };

    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    function createStatusWorld() {
      const tables = createInMemoryTables({});
      for (const [id, organizationId] of [
        ['post-1', 'org-1'],
        ['post-2', 'org-2'],
      ])
        tables.insert('post', {
          id,
          isDeleted: false,
          missingFromPlatformSince: null,
          organizationId,
          removedFromPlatformAt: null,
        });
      const state = new PostAnalyticsCollectionStateService(
        createInMemoryPrisma(tables) as never,
      );
      return { row: (index: number) => tables.table('post')[index], state };
    }

    it('marks a post as removed on the second miss, and clears it once found', async () => {
      const { row, state } = createStatusWorld();

      vi.setSystemTime(REQUESTED_AT);
      expect(await state.recordStatusMissing(post, async () => true)).toBe(
        false,
      );
      expect(row(0)).toMatchObject({
        missingFromPlatformSince: REQUESTED_AT,
        removedFromPlatformAt: null,
      });

      const nextDay = new Date(REQUESTED_AT.getTime() + 24 * 60 * 60_000);
      vi.setSystemTime(nextDay);
      expect(await state.recordStatusMissing(post, async () => true)).toBe(
        true,
      );
      expect(row(0)).toMatchObject({ removedFromPlatformAt: nextDay });

      await state.recordStatusFound(post);
      expect(row(0)).toMatchObject({
        missingFromPlatformSince: null,
        removedFromPlatformAt: null,
      });
    });

    it('does not touch a post of another organization', async () => {
      const { row, state } = createStatusWorld();

      await state.recordStatusMissing(
        { organizationId: 'org-1', postId: 'post-2' },
        async () => true,
      );

      expect(row(1)).toMatchObject({ missingFromPlatformSince: null });
    });
  });
});
