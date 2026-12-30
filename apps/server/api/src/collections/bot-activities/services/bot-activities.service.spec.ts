import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { BotActivitiesService } from '@api/collections/bot-activities/services/bot-activities.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('BotActivitiesService', () => {
  let create: ReturnType<typeof vi.fn>;
  let count: ReturnType<typeof vi.fn>;
  let findMany: ReturnType<typeof vi.fn>;
  let findFirst: ReturnType<typeof vi.fn>;
  let service: BotActivitiesService;

  beforeEach(() => {
    create = vi.fn(({ data }: { data: Record<string, unknown> }) =>
      Promise.resolve({ id: 'activity-1', ...data }),
    );
    findMany = vi.fn().mockResolvedValue([]);
    findFirst = vi.fn().mockResolvedValue(null);
    count = vi.fn().mockResolvedValue(0);
    service = new BotActivitiesService(
      asPrismaService({
        botActivity: {
          count,
          create,
          findFirst,
          findMany,
        },
      }),
      createMockLogger(),
    );
  });

  it('keeps canonical identity in scalar columns and provider fields in JSON', async () => {
    await service.create({
      brandId: 'brand-1',
      data: {
        brand: 'stale-brand-alias',
        brandId: 'stale-brand-id',
        externalConversationId: 'conversation-1',
        organization: 'stale-org-alias',
        organizationId: 'stale-org-id',
        user: 'stale-user-alias',
        userId: 'stale-user-id',
      },
      organizationId: 'org-1',
      providerActivityId: 'provider-activity-1',
      userId: 'user-1',
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        brandId: 'brand-1',
        data: {
          externalConversationId: 'conversation-1',
          providerActivityId: 'provider-activity-1',
        },
        organizationId: 'org-1',
        userId: 'user-1',
      },
    });
  });

  it('normalizes stale JSON identity from canonical scalar columns', async () => {
    findMany.mockResolvedValue([
      {
        brandId: 'brand-1',
        data: {
          botType: 'reply',
          brand: 'stale-brand-alias',
          brandId: 'stale-brand-id',
          monitoredAccount: 'stale-account-alias',
          monitoredAccountId: 'stale-account-id',
          organization: 'stale-org-alias',
          organizationId: 'stale-org-id',
          replyBotConfig: 'stale-config-alias',
          replyBotConfigId: 'stale-config-id',
          user: 'stale-user-alias',
          userId: 'stale-user-id',
        },
        id: 'activity-1',
        isDeleted: false,
        monitoredAccountId: 'account-1',
        organizationId: 'org-1',
        replyBotConfigId: 'config-1',
        userId: 'user-1',
      },
    ]);

    count.mockResolvedValue(1);

    const result = await service.findWithFilters('org-1', undefined, {});

    expect(result.docs[0]).toMatchObject({
      botType: 'reply',
      brandId: 'brand-1',
      monitoredAccountId: 'account-1',
      organizationId: 'org-1',
      replyBotConfigId: 'config-1',
      userId: 'user-1',
    });
    expect(result.docs[0]).not.toHaveProperty('brand');
    expect(result.docs[0]).not.toHaveProperty('monitoredAccount');
    expect(result.docs[0]).not.toHaveProperty('organization');
    expect(result.docs[0]).not.toHaveProperty('replyBotConfig');
    expect(result.docs[0]).not.toHaveProperty('user');
  });

  it('links a posted reply to its stored comment', async () => {
    const update = vi.fn().mockResolvedValue({ data: {}, id: 'activity-1' });
    Object.assign(service.prisma, {
      botActivity: {
        findFirst: vi.fn().mockResolvedValue({
          data: { status: 'processing' },
          id: 'activity-1',
          organizationId: 'org-1',
        }),
        update,
      },
    });

    await service.updateStatus('activity-1', 'org-1', {
      replyTweetId: 'reply-1',
      socialMessageId: 'message-1',
    });

    expect(update).toHaveBeenCalledWith({
      data: {
        data: { replyTweetId: 'reply-1', status: 'processing' },
        socialMessageId: 'message-1',
      },
      where: { id: 'activity-1', isDeleted: false, organizationId: 'org-1' },
    });
  });

  describe('findWithFilters pagination', () => {
    it('pages in SQL with skip/take, a scoped where and a count', async () => {
      findMany.mockResolvedValue([{ data: {}, id: 'a-3' }]);
      count.mockResolvedValue(45);

      const result = await service.findWithFilters('org-1', 'brand-1', {
        limit: 20,
        page: 3,
      });

      const args = findMany.mock.calls[0][0];
      expect(args).toMatchObject({
        orderBy: { createdAt: 'desc' },
        skip: 40,
        take: 20,
        where: {
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
      expect(count).toHaveBeenCalledWith({ where: args.where });
      expect(result).toMatchObject({
        hasNextPage: false,
        hasPrevPage: true,
        limit: 20,
        page: 3,
        totalDocs: 45,
        totalPages: 3,
      });
    });

    it('defaults to page 1 of 20 rows', async () => {
      await service.findWithFilters('org-1', undefined, {});

      expect(findMany.mock.calls[0][0]).toMatchObject({ skip: 0, take: 20 });
    });

    it('pushes status, botType and the date range into the where', async () => {
      await service.findWithFilters('org-1', undefined, {
        botType: 'reply' as never,
        fromDate: '2026-01-01T00:00:00.000Z',
        status: 'completed' as never,
        toDate: '2026-02-01T00:00:00.000Z',
      });

      const { where } = findMany.mock.calls[0][0];
      expect(where).toMatchObject({ botType: 'reply', status: 'completed' });
      expect(where.createdAt).toEqual({
        gte: new Date('2026-01-01T00:00:00.000Z'),
        lte: new Date('2026-02-01T00:00:00.000Z'),
      });
    });
  });

  describe('getStats', () => {
    it('counts in the database instead of loading rows', async () => {
      count.mockImplementation(
        ({ where }: { where: Record<string, unknown> }) => {
          if ('status' in where) return Promise.resolve(2);
          if ('replyTweetId' in where) return Promise.resolve(5);
          if ('dmSent' in where) return Promise.resolve(3);
          return Promise.resolve(10);
        },
      );

      const stats = await service.getStats('org-1', 'brand-1', 'config-1');

      expect(findMany).not.toHaveBeenCalled();
      expect(stats).toEqual({
        completed: 2,
        failed: 2,
        pending: 2,
        skipped: 2,
        total: 10,
        totalDms: 3,
        totalReplies: 5,
      });
      expect(count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          brandId: 'brand-1',
          isDeleted: false,
          organizationId: 'org-1',
          replyBotConfigId: 'config-1',
        }),
      });
      expect(count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          organizationId: 'org-1',
          status: 'completed',
        }),
      });
    });
  });

  describe('YouTube stays inside the Genfeed app', () => {
    const youtubeSideOfWhere = (where: Record<string, unknown>) =>
      JSON.stringify(where.OR ?? null);

    describe.each(OUTSIDE_CALLERS)('for %s', (_name, context) => {
      it('leaves the activity of YouTube reply bots out of the list', async () => {
        await runWithActionOrigin(context, () =>
          service.findWithFilters('org-1', undefined, {}),
        );

        const where = findMany.mock.calls[0]?.[0]?.where as Record<
          string,
          unknown
        >;
        expect(where.organizationId).toBe('org-1');
        // keeps activity with no reply bot, and bots with no stored platform
        expect(youtubeSideOfWhere(where)).toContain('"replyBotConfigId":null');
        expect(youtubeSideOfWhere(where)).toContain('"youtube"');
      });

      it('leaves the activity of YouTube reply bots out of the stats', async () => {
        await runWithActionOrigin(context, () =>
          service.getStats('org-1', undefined, undefined),
        );

        for (const [args] of count.mock.calls) {
          const where = (args as { where: Record<string, unknown> }).where;
          expect(youtubeSideOfWhere(where)).toContain('"youtube"');
        }
        expect(count).toHaveBeenCalled();
      });

      it('refuses an activity of a YouTube reply bot named by id', async () => {
        findFirst.mockResolvedValue({
          id: 'activity-yt',
          organizationId: 'org-1',
          replyBotConfigId: 'config-yt',
        });
        count.mockResolvedValue(1);

        await expect(
          runWithActionOrigin(context, () =>
            service.findOne({ id: 'activity-yt', organizationId: 'org-1' }),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      });

      it('still returns an activity of another reply bot by id', async () => {
        findFirst.mockResolvedValue({
          id: 'activity-x',
          organizationId: 'org-1',
          replyBotConfigId: 'config-x',
        });
        count.mockResolvedValue(0);

        const activity = await runWithActionOrigin(context, () =>
          service.findOne({ id: 'activity-x', organizationId: 'org-1' }),
        );

        expect(activity?.id).toBe('activity-x');
      });
    });

    describe.each(IN_APP_CALLERS)('for %s', (_name, context) => {
      it('lists every activity, YouTube included', async () => {
        await runWithActionOrigin(context, () =>
          service.findWithFilters('org-1', undefined, {}),
        );

        const where = findMany.mock.calls[0]?.[0]?.where as Record<
          string,
          unknown
        >;
        expect(where).not.toHaveProperty('OR');
      });

      it('returns an activity of a YouTube reply bot by id', async () => {
        findFirst.mockResolvedValue({
          id: 'activity-yt',
          organizationId: 'org-1',
          replyBotConfigId: 'config-yt',
        });
        count.mockResolvedValue(1);

        const activity = await runWithActionOrigin(context, () =>
          service.findOne({ id: 'activity-yt', organizationId: 'org-1' }),
        );

        expect(activity?.id).toBe('activity-yt');
      });
    });
  });
});

describe('BotActivitiesService.patchPending', () => {
  function setup(row: { organizationId: string; status: string }) {
    const activity = {
      data: { errorMessage: 'Cooldown', triggerTweetText: 'link' },
      id: 'activity-1',
      isDeleted: false,
      replyBotConfigId: 'rule-1',
      triggerTweetId: 'c1',
      ...row,
    };
    const isMatch = (where: Record<string, unknown>) =>
      Object.entries(where).every(
        ([key, value]) => activity[key as keyof typeof activity] === value,
      );
    const service = new BotActivitiesService(
      asPrismaService({
        botActivity: {
          findFirst: async ({ where }: { where: Record<string, unknown> }) =>
            isMatch(where) ? activity : null,
          updateMany: async ({
            data,
            where,
          }: {
            data: Record<string, never>;
            where: Record<string, unknown>;
          }) => {
            if (!isMatch(where)) return { count: 0 };
            Object.assign(activity, data);
            return { count: 1 };
          },
        },
      }),
      createMockLogger(),
    );
    const patch = () =>
      service.patchPending(
        'org-1',
        { replyBotConfigId: 'rule-1', triggerTweetId: 'c1' },
        { errorMessage: undefined, status: 'completed' },
      );
    return { activity, patch };
  }

  it('finishes the waiting activity and removes what no longer applies', async () => {
    const { activity, patch } = setup({
      organizationId: 'org-1',
      status: 'pending',
    });

    await expect(patch()).resolves.toBe(true);
    expect(activity.data).toEqual({
      status: 'completed',
      triggerTweetText: 'link',
    });
  });

  it.each([
    ['a finished activity', { organizationId: 'org-1', status: 'skipped' }],
    [
      'another organization’s activity',
      { organizationId: 'org-2', status: 'pending' },
    ],
  ])('leaves %s alone', async (_label, row) => {
    const { activity, patch } = setup(row);

    await expect(patch()).resolves.toBe(false);
    expect(activity.data).toMatchObject({ errorMessage: 'Cooldown' });
  });
});
