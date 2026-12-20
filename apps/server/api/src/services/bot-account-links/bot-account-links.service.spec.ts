import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CredentialPlatform } from '@genfeedai/contracts';
import type { ConfigService } from '@libs/config/config.service';
import { ForbiddenException } from '@nestjs/common';

interface LinkRow {
  id: string;
  isDeleted: boolean;
  organizationId: string;
  platform: string;
  remoteLabel?: string | null;
  remoteUserId: string;
  revokedAt: Date | null;
  userId: string;
  verifiedAt: Date;
}

const ADA = { organizationId: 'org-a', userId: 'ada' };
const BOB = { organizationId: 'org-b', userId: 'bob' };
const TELEGRAM_42 = {
  platform: CredentialPlatform.TELEGRAM,
  remoteLabel: '@ada',
  remoteUserId: '42',
};

/** Keeps rows and cache entries so each test reads the outcome, not the calls. */
function setup() {
  const links: LinkRow[] = [];
  const inactive = new Set<string>();
  const brands = [
    { id: 'brand-1', label: 'First', organizationId: 'org-a' },
    { id: 'brand-2', label: 'Second', organizationId: 'org-a' },
    { id: 'brand-b', label: 'Other', organizationId: 'org-b' },
  ];
  const reachable: { ids: string[] | null } = { ids: null };
  const settings: Record<string, string | undefined> = {
    GENFEEDAI_APP_URL: 'https://app.example.com/',
    TELEGRAM_BOT_TOKEN: 'token',
    TELEGRAM_BOT_USERNAME: '@genfeed_bot',
    TELEGRAM_WEBHOOK_SECRET: 'secret',
  };
  const cache = new Map<string, { expiresAt: number; value: unknown }>();
  const cacheState = { isDown: false };

  const matches = (row: object, where: Record<string, unknown>) =>
    Object.entries(where).every(
      ([key, value]) => (row as Record<string, unknown>)[key] === value,
    );
  const readCache = (key: string) => {
    const entry = cache.get(key);
    return entry && entry.expiresAt > Date.now() ? entry.value : null;
  };

  const tx = {
    botAccountLink: {
      create: async ({ data }: { data: Partial<LinkRow> }) => {
        const isTaken = links.some(
          (row) =>
            !row.isDeleted &&
            row.platform === data.platform &&
            row.remoteUserId === data.remoteUserId,
        );
        if (isTaken) {
          throw Object.assign(new Error('unique'), { code: 'P2002' });
        }
        links.push({
          id: `link-${links.length + 1}`,
          isDeleted: false,
          revokedAt: null,
          verifiedAt: new Date(),
          ...data,
        } as LinkRow);
      },
      findFirst: async ({ where }: { where: Record<string, unknown> }) =>
        links.find((row) => matches(row, where)) ?? null,
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        links
          .filter((row) => matches(row, where))
          .map((row) => ({
            ...row,
            organization: { label: `Label ${row.organizationId}` },
          })),
      updateMany: async ({
        data,
        where,
      }: {
        data: { isDeleted: boolean; revokedAt: Date };
        where: Record<string, unknown>;
      }) => {
        const rows = links.filter((row) => matches(row, where));
        for (const row of rows) {
          row.isDeleted = data.isDeleted;
          row.revokedAt = data.revokedAt;
        }
        return { count: rows.length };
      },
    },
    brand: {
      findFirst: async ({
        where,
      }: {
        where: { AND: [unknown, { id?: string }]; organizationId: string };
      }) =>
        brands.find(
          (brand) =>
            brand.organizationId === where.organizationId &&
            (!where.AND[1].id || brand.id === where.AND[1].id) &&
            (!reachable.ids || reachable.ids.includes(brand.id)),
        ) ?? null,
    },
    member: {
      findFirst: async ({
        where,
      }: {
        where: { organizationId: string; userId: string };
      }) =>
        inactive.has(where.userId) ||
        ![ADA, BOB].some((owner) =>
          matches(owner, {
            organizationId: where.organizationId,
            userId: where.userId,
          }),
        )
          ? null
          : { currentBrandId: 'brand-2' },
    },
    organization: {
      findFirst: async ({ where }: { where: { id: string } }) => ({
        label: `Label ${where.id}`,
      }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  };

  const service = new BotAccountLinksService(
    prisma as unknown as PrismaService,
    {
      predicate: async () => {
        if (reachable.ids?.length === 0) {
          throw new ForbiddenException();
        }
        return {};
      },
    } as unknown as BrandAccessService,
    {
      claimOnce: async (key: string, ttl: number) => {
        if (cacheState.isDown) {
          return 'unavailable';
        }
        if (readCache(key)) {
          return 'duplicate';
        }
        cache.set(key, { expiresAt: Date.now() + ttl * 1000, value: true });
        return 'claimed';
      },
      get: async (key: string) => readCache(key),
      getdel: async (key: string) => {
        const value = readCache(key);
        cache.delete(key);
        return value;
      },
      set: async (key: string, value: unknown, { ttl }: { ttl: number }) => {
        if (cacheState.isDown) {
          return false;
        }
        cache.set(key, { expiresAt: Date.now() + ttl * 1000, value });
        return true;
      },
    } as unknown as CacheService,
    { get: (key: string) => settings[key] } as unknown as ConfigService,
  );

  const connect = async (owner = ADA, identity = TELEGRAM_42) => {
    const { code } = await service.startFromChat(identity);
    await service.confirm(code, owner);
  };
  const resolveTelegram42 = () =>
    service.resolve(CredentialPlatform.TELEGRAM, '42');

  return {
    cache,
    cacheState,
    connect,
    inactive,
    links,
    reachable,
    resolveTelegram42,
    service,
    settings,
  };
}

describe('BotAccountLinksService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a link sent by the chat', () => {
    it('links the chat account to whoever confirms it, and not before', async () => {
      const { resolveTelegram42, service } = setup();
      const { code, url } = await service.startFromChat(TELEGRAM_42);

      expect(url).toBe(`https://app.example.com/oauth/chat?code=${code}`);
      expect(await service.readChallenge(code, ADA)).toMatchObject({
        organizationLabel: 'Label org-a',
        sender: { label: '@ada' },
      });
      expect(await resolveTelegram42()).toBeNull();

      await service.confirm(code, ADA);

      expect(await resolveTelegram42()).toEqual({
        ...ADA,
        brandId: 'brand-2',
        linkId: 'link-1',
      });
    });

    it('works once', async () => {
      const { service } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);
      await service.confirm(code, ADA);

      await expect(service.confirm(code, ADA)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('links one person when two confirm at the same moment', async () => {
      const { links, service } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);

      const results = await Promise.allSettled([
        service.confirm(code, ADA),
        service.confirm(code, BOB),
      ]);

      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      expect(links).toHaveLength(1);
    });

    it('stops working after ten minutes', async () => {
      vi.useFakeTimers();
      const { resolveTelegram42, service } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);
      vi.advanceTimersByTime(10 * 60 * 1000 + 1);

      await expect(service.confirm(code, ADA)).rejects.toMatchObject({
        status: 404,
      });
      expect(await resolveTelegram42()).toBeNull();
    });

    it('never keeps the code itself in the cache', async () => {
      const { cache, service } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);

      expect(JSON.stringify([...cache])).not.toContain(code);
    });

    it('fails instead of handing out a link it could not store', async () => {
      const { cacheState, service } = setup();
      cacheState.isDown = true;

      await expect(service.startFromChat(TELEGRAM_42)).rejects.toMatchObject({
        status: 503,
      });
    });

    it('cannot be answered by another chat account', async () => {
      const { service } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);

      expect(
        await service.claimFromChat(code, {
          ...TELEGRAM_42,
          remoteUserId: '99',
        }),
      ).toEqual({ status: 'expired' });
    });
  });

  describe('a link started in Genfeed', () => {
    it('links only after the chat answered and the issuer confirmed', async () => {
      const { resolveTelegram42, service } = setup();
      const { code, url } = await service.startFromWeb(
        CredentialPlatform.TELEGRAM,
        ADA,
      );
      expect(url).toBe(`https://t.me/genfeed_bot?start=${code}`);
      expect((await service.readChallenge(code, ADA)).sender).toBeNull();
      await expect(service.confirm(code, ADA)).rejects.toMatchObject({
        status: 409,
      });

      expect(await service.claimFromChat(code, TELEGRAM_42)).toEqual({
        organizationLabel: 'Label org-a',
        status: 'claimed',
      });
      expect(await resolveTelegram42()).toBeNull();
      await service.confirm(code, ADA);

      expect(await resolveTelegram42()).toMatchObject(ADA);
    });

    it('answers nobody but its issuer', async () => {
      const { resolveTelegram42, service } = setup();
      const { code } = await service.startFromWeb(
        CredentialPlatform.TELEGRAM,
        ADA,
      );
      await service.claimFromChat(code, TELEGRAM_42);

      await expect(service.readChallenge(code, BOB)).rejects.toMatchObject({
        status: 404,
      });
      await expect(service.confirm(code, BOB)).rejects.toMatchObject({
        status: 404,
      });
      expect(await resolveTelegram42()).toBeNull();
    });

    it('counts only the first chat account that answers', async () => {
      const { service } = setup();
      const { code } = await service.startFromWeb(
        CredentialPlatform.TELEGRAM,
        ADA,
      );
      const second = { ...TELEGRAM_42, remoteLabel: '@eve', remoteUserId: '9' };

      const results = await Promise.all([
        service.claimFromChat(code, TELEGRAM_42),
        service.claimFromChat(code, second),
      ]);

      expect(results.map(({ status }) => status)).toEqual([
        'claimed',
        'expired',
      ]);
      expect((await service.readChallenge(code, ADA)).sender).toEqual({
        label: '@ada',
      });
    });

    it('is refused in another chat app', async () => {
      const { service } = setup();
      const { code } = await service.startFromWeb(
        CredentialPlatform.TELEGRAM,
        ADA,
      );

      expect(
        await service.claimFromChat(code, {
          ...TELEGRAM_42,
          platform: CredentialPlatform.SLACK,
        }),
      ).toEqual({ status: 'expired' });
    });

    it('is offered only when the bot can answer', async () => {
      const { service, settings } = setup();
      expect((await service.list('ada')).startablePlatforms).toEqual([
        CredentialPlatform.TELEGRAM,
      ]);

      settings.TELEGRAM_WEBHOOK_SECRET = undefined;

      expect((await service.list('ada')).startablePlatforms).toEqual([]);
      await expect(
        service.startFromWeb(CredentialPlatform.TELEGRAM, ADA),
      ).rejects.toMatchObject({ status: 503 });
    });
  });

  describe('a chat account that is already connected', () => {
    it('is never taken over by another person', async () => {
      const { connect, resolveTelegram42, service } = setup();
      await connect(ADA);

      await expect(connect(BOB)).rejects.toMatchObject({ status: 409 });
      const { code } = await service.startFromWeb(
        CredentialPlatform.TELEGRAM,
        BOB,
      );
      expect(await service.claimFromChat(code, TELEGRAM_42)).toEqual({
        status: 'connected-elsewhere',
      });
      expect(await resolveTelegram42()).toMatchObject(ADA);
    });

    it('is free again once its person left the organization', async () => {
      const { connect, inactive, links, resolveTelegram42 } = setup();
      await connect(ADA);
      inactive.add('ada');

      await connect(BOB);

      expect(await resolveTelegram42()).toMatchObject(BOB);
      expect(links.filter((row) => !row.revokedAt)).toHaveLength(1);
    });

    it('can be connected again by the same person', async () => {
      const { connect, links } = setup();
      await connect(ADA);
      await connect(ADA);

      expect(links.filter((row) => !row.revokedAt)).toHaveLength(1);
    });

    it('cannot be confirmed by someone who left the organization', async () => {
      const { connect, inactive, links } = setup();
      inactive.add('bob');

      await expect(connect(BOB)).rejects.toMatchObject({ status: 403 });
      expect(links).toHaveLength(0);
    });
  });

  describe('resolve', () => {
    it('works for a platform Genfeed has no bot settings for', async () => {
      const { connect, service } = setup();
      await connect(ADA, {
        ...TELEGRAM_42,
        platform: CredentialPlatform.TWITTER,
      });

      expect(
        await service.resolve(CredentialPlatform.TWITTER, '42'),
      ).toMatchObject(ADA);
      expect(
        await service.resolve(CredentialPlatform.TELEGRAM, '42'),
      ).toBeNull();
    });

    it('returns nothing once the person left the organization', async () => {
      const { connect, inactive, resolveTelegram42 } = setup();
      await connect();
      inactive.add('ada');

      expect(await resolveTelegram42()).toBeNull();
    });

    it('acts in a brand the person can still reach', async () => {
      const { connect, reachable, resolveTelegram42 } = setup();
      await connect();

      reachable.ids = ['brand-1'];
      expect((await resolveTelegram42())?.brandId).toBe('brand-1');

      reachable.ids = [];
      expect(await resolveTelegram42()).toBeNull();
    });
  });

  describe('disconnecting', () => {
    it('works from the chat, once', async () => {
      const { connect, resolveTelegram42, service } = setup();
      await connect();

      expect(await service.unlinkFromChat(TELEGRAM_42)).toBe(true);
      expect(await resolveTelegram42()).toBeNull();
      expect(await service.unlinkFromChat(TELEGRAM_42)).toBe(false);
    });

    it('works in Genfeed for the owner only', async () => {
      const { connect, resolveTelegram42, service } = setup();
      await connect();
      const [link] = (await service.list('ada')).links;

      expect((await service.list('bob')).links).toEqual([]);
      await expect(service.unlink(link.id, 'bob')).rejects.toMatchObject({
        status: 404,
      });
      expect(await resolveTelegram42()).not.toBeNull();

      await service.unlink(link.id, 'ada');
      expect(await resolveTelegram42()).toBeNull();
      expect((await service.list('ada')).links).toEqual([]);
    });
  });
});
