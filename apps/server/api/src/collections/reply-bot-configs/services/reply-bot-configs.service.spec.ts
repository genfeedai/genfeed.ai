vi.mock('@genfeedai/prisma', async () => {
  const { canonicalPrismaMock } = await import(
    '@api/shared/testing/prisma-mock'
  );
  return canonicalPrismaMock();
});

import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ReplyBotConfigsService } from '@api/collections/reply-bot-configs/services/reply-bot-configs.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  ReplyBotActionType,
  ReplyBotPlatform,
  ReplyBotType,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';

type Row = Record<string, unknown> & {
  config: Record<string, unknown>;
  id: string;
  isDeleted: boolean;
  organizationId: string;
};
type Where = Record<string, unknown>;

describe('ReplyBotConfigsService persistence', () => {
  let rows: Map<string, Row>;
  let service: ReplyBotConfigsService;

  // Every query passes the real CLOUD tenant guard, as in production.
  const guard = (operation: string, args: unknown) =>
    assertTenantScopedQuery({
      args,
      isCloud: true,
      model: 'ReplyBotConfig',
      operation,
      tenantModelNames: new Set(['ReplyBotConfig']),
    });
  const matches = (row: Row, where: Where) =>
    Object.entries(where).every(([key, value]) => row[key] === value);

  beforeEach(() => {
    rows = new Map();
    let nextId = 1;

    service = new ReplyBotConfigsService(
      asPrismaService({
        isCloudTenantGuard: true,
        replyBotConfig: {
          create: async (args: { data: Record<string, unknown> }) => {
            guard('create', args);
            const row = {
              ...args.data,
              createdAt: new Date(),
              id: `bot-${nextId++}`,
              isDeleted: false,
              updatedAt: new Date(),
            } as unknown as Row;
            rows.set(row.id, row);
            return row;
          },
          findFirst: async (args: { where: Where }) => {
            guard('findFirst', args);
            return (
              [...rows.values()].find((row) => matches(row, args.where)) ?? null
            );
          },
          update: async (args: {
            data: Record<string, unknown>;
            where: Where;
          }) => {
            guard('update', args);
            const row = [...rows.values()].find((entry) =>
              matches(entry, args.where),
            );
            if (!row) throw new Error('Record to update not found');
            Object.assign(row, args.data, { updatedAt: new Date() });
            return row;
          },
        },
      }),
      createMockLogger(),
    );
  });

  const seed = (row: Partial<Row> & { id: string }) => {
    rows.set(row.id, {
      config: {},
      isDeleted: false,
      organizationId: 'org-1',
      ...row,
    } as Row);
  };

  it('writes real scalar columns and packs domain settings into config', async () => {
    await service.create(
      {
        actionType: ReplyBotActionType.REPLY_ONLY,
        brandId: 'brand-1',
        credentialId: 'credential-1',
        isActive: true,
        name: 'Replies',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      },
      [],
    );

    expect(rows.get('bot-1')).toMatchObject({
      actionType: ReplyBotActionType.REPLY_ONLY,
      brandId: 'brand-1',
      config: expect.objectContaining({
        credentialId: 'credential-1',
        name: 'Replies',
        platform: ReplyBotPlatform.TWITTER,
        rateLimits: expect.objectContaining({
          maxRepliesPerDay: 50,
          maxRepliesPerHour: 10,
        }),
      }),
      isActive: true,
      organizationId: 'org-1',
      type: ReplyBotType.REPLY_GUY,
      userId: 'user-1',
    });
    expect(rows.get('bot-1')).not.toHaveProperty('name');
  });

  it('creates bots paused by default', async () => {
    await service.create(
      {
        name: 'Draft bot',
        organizationId: 'org-1',
        platform: ReplyBotPlatform.TWITTER,
        type: ReplyBotType.REPLY_GUY,
        userId: 'user-1',
      },
      [],
    );

    expect(rows.get('bot-1')?.isActive).toBe(false);
  });

  it('merges config-backed patches inside the request tenant and keeps scalars out of JSON', async () => {
    seed({
      config: { credentialId: 'credential-1', name: 'Old name' },
      id: 'bot-1',
      isActive: false,
    });

    await runWithTenantContext({ organizationId: 'org-1' }, () =>
      service.patch('bot-1', { isActive: true, name: 'New name' }, []),
    );

    expect(rows.get('bot-1')).toMatchObject({
      config: { credentialId: 'credential-1', name: 'New name' },
      isActive: true,
    });
  });

  it('counts replies, DMs, skips and failures on the bot of the organization', async () => {
    seed({ config: {}, id: 'bot-1' });

    await runWithTenantContext({ organizationId: 'org-1' }, async () => {
      await service.incrementReplyCounters('bot-1', 'org-1');
      await service.incrementDmCounter('bot-1', 'org-1');
      await service.incrementSkippedCounter('bot-1', 'org-1');
      await service.incrementFailedCounter('bot-1', 'org-1');
    });

    expect(rows.get('bot-1')?.config).toMatchObject({
      lastActivityAt: expect.any(String),
      rateLimits: expect.objectContaining({
        currentDayCount: 1,
        currentHourCount: 1,
      }),
      totalDmsSent: 1,
      totalFailed: 1,
      totalRepliesSent: 1,
      totalSkipped: 1,
    });
  });

  it("leaves another organization's bot untouched", async () => {
    seed({ config: {}, id: 'bot-1', organizationId: 'org-2' });

    await runWithTenantContext({ organizationId: 'org-1' }, () =>
      service.incrementReplyCounters('bot-1', 'org-1'),
    );

    expect(rows.get('bot-1')?.config).toEqual({});
  });

  describe('YouTube stays inside the Genfeed app', () => {
    const seedBots = () => {
      seed({ config: { platform: 'youtube' }, id: 'bot-yt' });
      seed({ config: { platform: 'twitter' }, id: 'bot-x' });
    };
    const createInput = (platform: ReplyBotPlatform) => ({
      name: 'Replies',
      organizationId: 'org-1',
      platform,
      type: ReplyBotType.REPLY_GUY,
      userId: 'user-1',
    });
    const inTenant = <T>(run: () => Promise<T>) =>
      runWithTenantContext({ organizationId: 'org-1' }, run);

    describe.each(OUTSIDE_CALLERS)('for %s', (_name, context) => {
      it('refuses a YouTube reply bot named by id', async () => {
        seedBots();

        await expect(
          runWithActionOrigin(context, () =>
            inTenant(() => service.findOne({ id: 'bot-yt' })),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      });

      it('still returns a reply bot on another platform', async () => {
        seedBots();

        const bot = await runWithActionOrigin(context, () =>
          inTenant(() => service.findOne({ id: 'bot-x' })),
        );

        expect(bot?.id).toBe('bot-x');
      });

      it('refuses to create a YouTube reply bot', async () => {
        await expect(
          runWithActionOrigin(context, () =>
            service.create(createInput(ReplyBotPlatform.YOUTUBE), []),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(rows.size).toBe(0);
      });

      it('refuses to update a stored YouTube reply bot', async () => {
        seedBots();

        await expect(
          runWithActionOrigin(context, () =>
            inTenant(() => service.patch('bot-yt', { name: 'Renamed' }, [])),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(rows.get('bot-yt')?.config).toEqual({ platform: 'youtube' });
      });

      it('refuses to move a reply bot onto YouTube', async () => {
        seedBots();

        await expect(
          runWithActionOrigin(context, () =>
            inTenant(() =>
              service.patch(
                'bot-x',
                { platform: ReplyBotPlatform.YOUTUBE },
                [],
              ),
            ),
          ),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
        expect(rows.get('bot-x')?.config).toEqual({ platform: 'twitter' });
      });

      it('still updates a reply bot on another platform', async () => {
        seedBots();

        await runWithActionOrigin(context, () =>
          inTenant(() => service.patch('bot-x', { name: 'Renamed' }, [])),
        );

        expect(rows.get('bot-x')?.config).toMatchObject({ name: 'Renamed' });
      });
    });

    describe.each(IN_APP_CALLERS)('for %s', (_name, context) => {
      it('still returns, creates and updates a YouTube reply bot', async () => {
        seedBots();

        const found = await runWithActionOrigin(context, () =>
          inTenant(() => service.findOne({ id: 'bot-yt' })),
        );
        await runWithActionOrigin(context, () =>
          service.create(createInput(ReplyBotPlatform.YOUTUBE), []),
        );
        await runWithActionOrigin(context, () =>
          inTenant(() => service.patch('bot-yt', { name: 'Renamed' }, [])),
        );

        expect(found?.id).toBe('bot-yt');
        expect(rows.get('bot-yt')?.config).toMatchObject({ name: 'Renamed' });
        expect([...rows.values()].some((row) => row.id === 'bot-1')).toBe(true);
      });
    });
  });

  describe('assertCredentialInOrganization', () => {
    const credentialService = (found: Record<string, unknown> | null) => {
      const findFirst = vi.fn().mockResolvedValue(found);
      return {
        findFirst,
        service: new ReplyBotConfigsService(
          asPrismaService({ credential: { findFirst } }),
          { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
        ),
      };
    };

    it('refuses a credential of another organization', async () => {
      const { findFirst, service: scoped } = credentialService(null);

      await expect(
        scoped.assertCredentialInOrganization('org-1', 'credential-of-other'),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(findFirst).toHaveBeenCalledWith({
        select: { id: true },
        where: {
          id: 'credential-of-other',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });

    it('accepts a credential of the organization', async () => {
      const { service: scoped } = credentialService({ id: 'credential-1' });

      await expect(
        scoped.assertCredentialInOrganization('org-1', 'credential-1'),
      ).resolves.toBeUndefined();
    });
  });

  describe('comment-to-dm rules', () => {
    type Candidate = {
      brandId: string;
      id: string;
      isActive: boolean;
      type: string | null;
    };
    const CANDIDATES: Candidate[] = [
      { brandId: 'brand-1', id: 'legacy', isActive: true, type: null },
      {
        brandId: 'brand-1',
        id: 'reply-guy',
        isActive: true,
        type: ReplyBotType.REPLY_GUY,
      },
      {
        brandId: 'brand-1',
        id: 'dm-rule',
        isActive: true,
        type: ReplyBotType.COMMENT_TO_DM,
      },
      {
        brandId: 'brand-1',
        id: 'inactive-dm',
        isActive: false,
        type: ReplyBotType.COMMENT_TO_DM,
      },
    ];

    // Evaluates only the clauses these queries use: equality, `not`, and OR.
    const satisfies = (row: Record<string, unknown>, where: Where): boolean =>
      Object.entries(where).every(([key, value]) => {
        if (key === 'OR') {
          return (value as Where[]).some((clause) => satisfies(row, clause));
        }
        if (key === 'organization' || key === 'organizationId') {
          return true;
        }
        if (key === 'isDeleted') {
          return row.isDeleted !== true;
        }
        if (value && typeof value === 'object' && 'not' in value) {
          return row[key] !== (value as { not: unknown }).not;
        }
        return row[key] === value;
      });

    const withCandidates = () =>
      new ReplyBotConfigsService(
        asPrismaService({
          replyBotConfig: {
            findMany: async (args: { where: Where }) =>
              CANDIDATES.filter((row) => satisfies(row, args.where)).map(
                (row) => ({
                  ...row,
                  config: {
                    credentialId: 'cred-1',
                    dmConfig: { enabled: true, template: 'Hi {username}' },
                    filters: { includeKeywords: ['link'] },
                  },
                }),
              ),
          },
        }),
        { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
      );

    it('keeps them out of polling discovery', async () => {
      const scoped = withCandidates();

      const ids = async (docs: Promise<Array<{ id: string }>>) =>
        (await docs).map((doc) => doc.id);

      expect(await ids(scoped.findActive('org-1'))).toEqual([
        'legacy',
        'reply-guy',
      ]);
      expect(await ids(scoped.findAllActive())).toEqual([
        'legacy',
        'reply-guy',
      ]);
    });

    it('returns only active comment-to-dm rules for the rule query', async () => {
      const found = await withCandidates().findActiveCommentToDmRules(
        'org-1',
        'brand-1',
      );

      expect(found.map((doc) => doc.id)).toEqual(['dm-rule']);
    });

    it('lifts the settings stored in config onto the rule', async () => {
      const [rule] = await withCandidates().findActiveCommentToDmRules(
        'org-1',
        'brand-1',
      );

      expect(rule).toMatchObject({
        brandId: 'brand-1',
        credentialId: 'cred-1',
        dmConfig: { template: 'Hi {username}' },
        filters: { includeKeywords: ['link'] },
        id: 'dm-rule',
      });
    });
  });
});
