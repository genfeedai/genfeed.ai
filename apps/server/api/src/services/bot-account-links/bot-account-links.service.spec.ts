import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { BotAccountLinksService } from '@api/services/bot-account-links/bot-account-links.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { DiscordBotApiService } from '@api/services/integrations/discord/services/discord-bot-api.service';
import type { DiscordAuthorizedUser } from '@api/services/integrations/discord/services/discord-bot-api.types';
import type { SlackBotApiService } from '@api/services/integrations/slack/services/slack-bot-api.service';
import type { SlackAuthorizedUser } from '@api/services/integrations/slack/services/slack-bot-api.types';
import { CredentialPlatform } from '@genfeedai/contracts';
import { X_MENTIONS_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { assertTenantScopedQuery } from '@libs/prisma/tenant-guard';
import { ForbiddenException } from '@nestjs/common';

interface LinkRow {
  activeBrandId?: string | null;
  activeThreadId?: string | null;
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

interface CredentialRow {
  accessToken?: string | null;
  externalHandle: string | null;
  externalId: string | null;
  grantedScopes?: string[];
  id: string;
  isConnected: boolean;
  isDeleted: boolean;
  organizationId: string;
  platform: string;
  userId: string;
}

const ADA = { organizationId: 'org-a', userId: 'ada' };
const ADA_IN_B = { organizationId: 'org-b', userId: 'ada' };
const BOB = { organizationId: 'org-b', userId: 'bob' };
const TELEGRAM_42 = {
  platform: CredentialPlatform.TELEGRAM,
  remoteLabel: '@ada',
  remoteUserId: '42',
};

const DISCORD_SETTINGS = {
  DISCORD_BOT_TOKEN: 'bot-token',
  DISCORD_CLIENT_ID: '1100',
  DISCORD_CLIENT_SECRET: 'client-secret',
  DISCORD_PUBLIC_KEY: 'public-key',
};
const ADA_ON_DISCORD: DiscordAuthorizedUser = {
  globalName: 'Ada',
  id: '555',
  username: 'ada.l',
};
const SLACK_SETTINGS = {
  SLACK_CLIENT_ID: '123.456',
  SLACK_CLIENT_SECRET: 'client-secret',
  SLACK_SIGNING_SECRET: 'signing-secret',
};
const ADA_ON_SLACK: SlackAuthorizedUser = {
  name: 'Ada Lovelace',
  teamId: 'T1',
  userId: 'U555',
};

/** Ada's organization connected the Slack workspace with the chat scopes. */
const SLACK_T1_FOR_ADA: CredentialRow = {
  accessToken: 'encrypted-bot-token',
  externalHandle: 'Acme',
  externalId: 'T1',
  grantedScopes: [
    'app_mentions:read',
    'channels:read',
    'chat:write',
    'im:history',
    'im:write',
  ],
  id: 'credential-slack',
  isConnected: true,
  isDeleted: false,
  organizationId: 'org-a',
  platform: 'SLACK',
  userId: 'ada',
};

const ADA_ON_X: CredentialRow = {
  externalHandle: 'ada',
  externalId: '7001',
  id: 'credential-x',
  isConnected: true,
  isDeleted: false,
  organizationId: 'org-a',
  platform: 'TWITTER',
  userId: 'ada',
};

const TENANT_MODELS = {
  botAccountLink: 'BotAccountLink',
  credential: 'Credential',
  member: 'Member',
};

/** Sends every query through the real CLOUD guard, as the Prisma client does. */
function guarded<T extends object>(delegate: T, model: string): T {
  return new Proxy(delegate, {
    get(target, operation, receiver) {
      const run: unknown = Reflect.get(target, operation, receiver);
      return typeof run === 'function'
        ? async (args: unknown) => {
            assertTenantScopedQuery({
              args,
              isCloud: true,
              model,
              operation: String(operation),
              tenantModelNames: new Set(Object.values(TENANT_MODELS)),
            });
            return run(args);
          }
        : run;
    },
  });
}

/** Keeps rows and cache entries so each test reads the outcome, not the calls. */
function setup() {
  const links: LinkRow[] = [];
  const credentials: CredentialRow[] = [];
  const xMentions = { isOn: true };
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
  /** Who Discord says approved Genfeed, for each one-time code it handed out. */
  const discord = {
    approvals: new Map<string, DiscordAuthorizedUser>(),
    redirectUris: [] as string[],
  };
  /** Who Slack says signed in with Slack, for each one-time code it handed out. */
  const slack = {
    approvals: new Map<string, SlackAuthorizedUser>(),
    redirectUris: [] as string[],
  };

  const matches = (row: object, where: Record<string, unknown>) =>
    Object.entries(where).every(
      ([key, value]) => (row as Record<string, unknown>)[key] === value,
    );
  const readCache = (key: string) => {
    const entry = cache.get(key);
    return entry && entry.expiresAt > Date.now() ? entry.value : null;
  };

  const tables = {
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
        data: Record<string, unknown>;
        where: Record<string, unknown>;
      }) => {
        const rows = links.filter((row) => matches(row, where));
        for (const row of rows) {
          Object.assign(row, data);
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
    credential: {
      findFirst: async ({
        where: { accessToken: _hasToken, grantedScopes, ...where },
      }: {
        where: Record<string, unknown> & {
          grantedScopes?: { hasEvery: string[] };
        };
      }) =>
        credentials.find(
          (row) =>
            Boolean(row.accessToken) &&
            (grantedScopes?.hasEvery ?? []).every((scope) =>
              row.grantedScopes?.includes(scope),
            ) &&
            matches(row, where),
        ) ?? null,
      findMany: async ({
        where: { externalId: _hasExternalId, ...where },
      }: {
        where: Record<string, unknown>;
      }) =>
        credentials.filter(
          (row) => row.externalId !== null && matches(row, where),
        ),
    },
    member: {
      findFirst: async ({
        where,
      }: {
        where: { organizationId: string; userId: string };
      }) =>
        inactive.has(where.userId) ||
        ![ADA, ADA_IN_B, BOB].some((owner) =>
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
  const tx = {
    ...tables,
    botAccountLink: guarded(
      tables.botAccountLink,
      TENANT_MODELS.botAccountLink,
    ),
    credential: guarded(tables.credential, TENANT_MODELS.credential),
    member: guarded(tables.member, TENANT_MODELS.member),
  };
  const prisma = {
    ...tx,
    $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
  };

  const service = new BotAccountLinksService(
    asPrismaService(prisma),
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
    asConfigService({ get: (key: string) => settings[key] }),
    {
      readAuthorizingUser: async (code: string, redirectUri: string) => {
        discord.redirectUris.push(redirectUri);
        const user = discord.approvals.get(code);
        discord.approvals.delete(code);
        if (!user) {
          throw new Error('Discord refused the code');
        }
        return user;
      },
    } as unknown as DiscordBotApiService,
    {
      getFeatureSettingsState: async () => ({
        settings: { flags: { [X_MENTIONS_FEATURE_FLAG]: xMentions.isOn } },
      }),
    } as unknown as PlatformSettingsService,
    {
      readAuthorizingUser: async (code: string, redirectUri: string) => {
        slack.redirectUris.push(redirectUri);
        const user = slack.approvals.get(code);
        slack.approvals.delete(code);
        if (!user) {
          throw new Error('Slack refused the code');
        }
        return user;
      },
    } as unknown as SlackBotApiService,
  );

  /** Genfeed's side: a request signed in to the person's open workspace. */
  const signedIn = (owner: typeof ADA) => {
    const request = <T>(run: () => Promise<T>) =>
      runWithTenantContext(
        { organizationId: owner.organizationId },
        async () => await run(),
      );
    return {
      claimFromApproval: (code: string, authorizationCode: string) =>
        request(() =>
          service.claimFromApproval(code, authorizationCode, owner),
        ),
      confirm: (code: string) => request(() => service.confirm(code, owner)),
      connectXAccount: (credentialId: string) =>
        request(() => service.connectXAccount(credentialId, owner)),
      list: () => request(() => service.list(owner)),
      readChallenge: (code: string) =>
        request(() => service.readChallenge(code, owner)),
      startFromWeb: (platform: CredentialPlatform) =>
        request(() => service.startFromWeb(platform, owner)),
      unlink: (linkId: string) => request(() => service.unlink(linkId, owner)),
    };
  };
  const connect = async (owner = ADA, identity = TELEGRAM_42) => {
    const { code } = await service.startFromChat(identity);
    await signedIn(owner).confirm(code);
  };
  const resolveTelegram42 = () =>
    service.resolve(CredentialPlatform.TELEGRAM, '42');

  return {
    cache,
    cacheState,
    connect,
    credentials,
    discord,
    inactive,
    links,
    reachable,
    resolveTelegram42,
    service,
    settings,
    signedIn,
    slack,
    xMentions,
  };
}

/** Someone connects Ada's Discord account from Discord itself. */
async function connectDiscordTo(
  service: ReturnType<typeof setup>['service'],
  signedIn: ReturnType<typeof setup>['signedIn'],
  owner: typeof ADA,
) {
  const { code } = await service.startFromChat({
    platform: CredentialPlatform.DISCORD,
    remoteLabel: 'Ada',
    remoteUserId: ADA_ON_DISCORD.id,
  });
  await signedIn(owner).confirm(code);
}

describe('BotAccountLinksService', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('a link sent by the chat', () => {
    it('links the chat account to whoever confirms it, and not before', async () => {
      const { resolveTelegram42, service, signedIn } = setup();
      const { code, url } = await service.startFromChat(TELEGRAM_42);

      expect(url).toBe(`https://app.example.com/oauth/chat?code=${code}`);
      expect(await signedIn(ADA).readChallenge(code)).toMatchObject({
        organizationLabel: 'Label org-a',
        sender: { label: '@ada' },
      });
      expect(await resolveTelegram42()).toBeNull();

      await signedIn(ADA).confirm(code);

      expect(await resolveTelegram42()).toEqual({
        ...ADA,
        brandId: 'brand-2',
        linkId: 'link-1',
      });
    });

    it('works once', async () => {
      const { service, signedIn } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);
      await signedIn(ADA).confirm(code);

      await expect(signedIn(ADA).confirm(code)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('links one person when two confirm at the same moment', async () => {
      const { links, service, signedIn } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);

      const results = await Promise.allSettled([
        signedIn(ADA).confirm(code),
        signedIn(BOB).confirm(code),
      ]);

      expect(
        results.filter(({ status }) => status === 'fulfilled'),
      ).toHaveLength(1);
      expect(links).toHaveLength(1);
    });

    it('stops working after ten minutes', async () => {
      vi.useFakeTimers();
      const { resolveTelegram42, service, signedIn } = setup();
      const { code } = await service.startFromChat(TELEGRAM_42);
      vi.advanceTimersByTime(10 * 60 * 1000 + 1);

      await expect(signedIn(ADA).confirm(code)).rejects.toMatchObject({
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
      const { resolveTelegram42, service, signedIn } = setup();
      const { code, url } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.TELEGRAM,
      );
      expect(url).toBe(`https://t.me/genfeed_bot?start=${code}`);
      expect((await signedIn(ADA).readChallenge(code)).sender).toBeNull();
      await expect(signedIn(ADA).confirm(code)).rejects.toMatchObject({
        status: 409,
      });

      expect(await service.claimFromChat(code, TELEGRAM_42)).toEqual({
        organizationLabel: 'Label org-a',
        status: 'claimed',
      });
      expect(await resolveTelegram42()).toBeNull();
      await signedIn(ADA).confirm(code);

      expect(await resolveTelegram42()).toMatchObject(ADA);
    });

    it('answers nobody but its issuer', async () => {
      const { resolveTelegram42, service, signedIn } = setup();
      const { code } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.TELEGRAM,
      );
      await service.claimFromChat(code, TELEGRAM_42);

      await expect(signedIn(BOB).readChallenge(code)).rejects.toMatchObject({
        status: 404,
      });
      await expect(signedIn(BOB).confirm(code)).rejects.toMatchObject({
        status: 404,
      });
      expect(await resolveTelegram42()).toBeNull();
    });

    it('is for the workspace it was made in', async () => {
      const { service, signedIn } = setup();
      const { code } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.TELEGRAM,
      );
      await service.claimFromChat(code, TELEGRAM_42);

      await expect(signedIn(ADA_IN_B).confirm(code)).rejects.toMatchObject({
        status: 404,
      });
      await signedIn(ADA).confirm(code);
    });

    it('counts only the first chat account that answers', async () => {
      const { service, signedIn } = setup();
      const { code } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.TELEGRAM,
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
      expect((await signedIn(ADA).readChallenge(code)).sender).toEqual({
        label: '@ada',
      });
    });

    it('is refused in another chat app', async () => {
      const { service, signedIn } = setup();
      const { code } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.TELEGRAM,
      );

      expect(
        await service.claimFromChat(code, {
          ...TELEGRAM_42,
          platform: CredentialPlatform.SLACK,
        }),
      ).toEqual({ status: 'expired' });
    });

    it('is offered only when the bot can answer', async () => {
      const { settings, signedIn } = setup();
      expect((await signedIn(ADA).list()).startablePlatforms).toEqual([
        CredentialPlatform.TELEGRAM,
      ]);

      settings.TELEGRAM_WEBHOOK_SECRET = undefined;

      expect((await signedIn(ADA).list()).startablePlatforms).toEqual([]);
      await expect(
        signedIn(ADA).startFromWeb(CredentialPlatform.TELEGRAM),
      ).rejects.toMatchObject({ status: 503 });
    });

    it('opens WhatsApp with the code written, once WhatsApp is set up', async () => {
      const { settings, signedIn } = setup();
      await expect(
        signedIn(ADA).startFromWeb(CredentialPlatform.WHATSAPP),
      ).rejects.toMatchObject({ status: 503 });

      Object.assign(settings, {
        GENFEEDAI_WEBHOOKS_URL: 'https://api.example.com',
        WHATSAPP_TWILIO_ACCOUNT_SID: 'AC1',
        WHATSAPP_TWILIO_AUTH_TOKEN: 'token',
        WHATSAPP_TWILIO_PHONE_NUMBER: '+1 415 523 8886',
      });

      expect((await signedIn(ADA).list()).startablePlatforms).toEqual([
        CredentialPlatform.TELEGRAM,
        CredentialPlatform.WHATSAPP,
      ]);
      const { code, url } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.WHATSAPP,
      );
      expect(url).toBe(`https://wa.me/14155238886?text=%2Flink%20${code}`);
    });

    it("opens Messenger on Genfeed's Page with the code, once Messenger is set up", async () => {
      const { settings, signedIn } = setup();
      await expect(
        signedIn(ADA).startFromWeb(CredentialPlatform.FACEBOOK),
      ).rejects.toMatchObject({ status: 503 });

      Object.assign(settings, {
        FACEBOOK_APP_SECRET: 'secret',
        MESSENGER_PAGE_ACCESS_TOKEN: 'token',
        MESSENGER_PAGE_ID: '1234567890',
      });

      expect((await signedIn(ADA).list()).startablePlatforms).toEqual([
        CredentialPlatform.TELEGRAM,
        CredentialPlatform.FACEBOOK,
      ]);
      const { code, url } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.FACEBOOK,
      );
      expect(url).toBe(`https://m.me/1234567890?ref=${code}`);
    });
  });

  describe('a Discord account approved in Discord', () => {
    const startDiscord = async () => {
      const harness = setup();
      Object.assign(harness.settings, DISCORD_SETTINGS);
      const start = await harness
        .signedIn(ADA)
        .startFromWeb(CredentialPlatform.DISCORD);
      return { ...harness, ...start };
    };

    it("opens Discord's approval with the code, once Discord is set up", async () => {
      const { settings, signedIn } = setup();
      await expect(
        signedIn(ADA).startFromWeb(CredentialPlatform.DISCORD),
      ).rejects.toMatchObject({ status: 503 });

      Object.assign(settings, DISCORD_SETTINGS);

      expect((await signedIn(ADA).list()).startablePlatforms).toContain(
        CredentialPlatform.DISCORD,
      );
      const { code, url } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.DISCORD,
      );
      const approval = new URL(url);
      expect(`${approval.origin}${approval.pathname}`).toBe(
        'https://discord.com/oauth2/authorize',
      );
      expect(Object.fromEntries(approval.searchParams)).toEqual({
        client_id: '1100',
        integration_type: '1',
        prompt: 'consent',
        redirect_uri: 'https://app.example.com/oauth/chat',
        response_type: 'code',
        scope: 'identify applications.commands',
        state: code,
      });
    });

    it('links the account Discord names, after its issuer confirmed', async () => {
      const { code, discord, service, signedIn } = await startDiscord();
      discord.approvals.set('discord-code', ADA_ON_DISCORD);

      await signedIn(ADA).claimFromApproval(code, 'discord-code');

      expect(discord.redirectUris).toEqual([
        'https://app.example.com/oauth/chat',
      ]);
      expect((await signedIn(ADA).readChallenge(code)).sender).toEqual({
        label: 'Ada',
      });
      expect(await service.resolve(CredentialPlatform.DISCORD, '555')).toBe(
        null,
      );
      await signedIn(ADA).confirm(code);
      expect(
        await service.resolve(CredentialPlatform.DISCORD, '555'),
      ).toMatchObject(ADA);
    });

    it('is claimed by nobody but its issuer', async () => {
      const { code, discord, signedIn } = await startDiscord();
      discord.approvals.set('discord-code', ADA_ON_DISCORD);

      await expect(
        signedIn(BOB).claimFromApproval(code, 'discord-code'),
      ).rejects.toMatchObject({ status: 404 });

      expect(discord.redirectUris).toEqual([]);
      expect((await signedIn(ADA).readChallenge(code)).sender).toBeNull();
    });

    it('is claimed once', async () => {
      const { code, discord, signedIn } = await startDiscord();
      discord.approvals.set('first', ADA_ON_DISCORD);
      discord.approvals.set('second', { ...ADA_ON_DISCORD, id: '666' });
      await signedIn(ADA).claimFromApproval(code, 'first');

      await expect(
        signedIn(ADA).claimFromApproval(code, 'second'),
      ).rejects.toMatchObject({ status: 404 });
      expect((await signedIn(ADA).readChallenge(code)).sender).toEqual({
        label: 'Ada',
      });
    });

    it('is only for a link started for Discord', async () => {
      const { discord, signedIn } = await startDiscord();
      const telegram = await signedIn(ADA).startFromWeb(
        CredentialPlatform.TELEGRAM,
      );
      discord.approvals.set('discord-code', ADA_ON_DISCORD);

      await expect(
        signedIn(ADA).claimFromApproval(telegram.code, 'discord-code'),
      ).rejects.toMatchObject({ status: 404 });
      expect(discord.redirectUris).toEqual([]);
    });

    it('is never taken from the person it is connected to', async () => {
      const { code, discord, service, signedIn } = await startDiscord();
      await connectDiscordTo(service, signedIn, BOB);
      discord.approvals.set('discord-code', ADA_ON_DISCORD);

      await signedIn(ADA).claimFromApproval(code, 'discord-code');

      await expect(signedIn(ADA).confirm(code)).rejects.toMatchObject({
        status: 409,
      });
      expect(
        await service.resolve(CredentialPlatform.DISCORD, '555'),
      ).toMatchObject(BOB);
    });

    it('fails without a link when Discord refuses the code', async () => {
      const { code, signedIn } = await startDiscord();

      await expect(
        signedIn(ADA).claimFromApproval(code, 'unknown'),
      ).rejects.toThrow('Discord refused the code');
      expect((await signedIn(ADA).readChallenge(code)).sender).toBeNull();
    });
  });

  describe('a Slack account that signed in with Slack', () => {
    const startSlack = async (
      connections: CredentialRow[] = [SLACK_T1_FOR_ADA],
    ) => {
      const harness = setup();
      Object.assign(harness.settings, SLACK_SETTINGS);
      harness.credentials.push(...connections);
      const start = await harness
        .signedIn(ADA)
        .startFromWeb(CredentialPlatform.SLACK);
      return { ...harness, ...start };
    };

    it('opens Sign in with Slack with the code, once Slack is set up', async () => {
      const { settings, signedIn } = setup();
      await expect(
        signedIn(ADA).startFromWeb(CredentialPlatform.SLACK),
      ).rejects.toMatchObject({ status: 503 });

      Object.assign(settings, SLACK_SETTINGS);

      expect((await signedIn(ADA).list()).startablePlatforms).toContain(
        CredentialPlatform.SLACK,
      );
      const { code, url } = await signedIn(ADA).startFromWeb(
        CredentialPlatform.SLACK,
      );
      const approval = new URL(url);
      expect(`${approval.origin}${approval.pathname}`).toBe(
        'https://slack.com/openid/connect/authorize',
      );
      expect(Object.fromEntries(approval.searchParams)).toEqual({
        client_id: '123.456',
        redirect_uri: 'https://app.example.com/oauth/chat',
        response_type: 'code',
        scope: 'openid profile',
        state: code,
      });
    });

    it('links the account in the workspace Slack names, after its issuer confirmed', async () => {
      const { code, service, signedIn, slack } = await startSlack();
      slack.approvals.set('slack-code', ADA_ON_SLACK);

      await signedIn(ADA).claimFromApproval(code, 'slack-code');

      expect(slack.redirectUris).toEqual([
        'https://app.example.com/oauth/chat',
      ]);
      expect((await signedIn(ADA).readChallenge(code)).sender).toEqual({
        label: 'Ada Lovelace',
      });
      await signedIn(ADA).confirm(code);
      expect(
        await service.resolve(CredentialPlatform.SLACK, 'T1:U555'),
      ).toMatchObject(ADA);
      expect(await service.resolve(CredentialPlatform.SLACK, 'U555')).toBe(
        null,
      );
      expect(await service.resolve(CredentialPlatform.SLACK, 'T2:U555')).toBe(
        null,
      );
    });

    it('asks to reconnect a workspace connected before the chat, and links once it is', async () => {
      const { code, credentials, service, signedIn, slack } = await startSlack([
        { ...SLACK_T1_FOR_ADA, grantedScopes: [] },
      ]);
      slack.approvals.set('slack-code', ADA_ON_SLACK);
      await signedIn(ADA).claimFromApproval(code, 'slack-code');

      await expect(signedIn(ADA).confirm(code)).rejects.toMatchObject({
        message: expect.stringContaining('Reconnect Slack'),
        status: 412,
      });
      expect(await service.resolve(CredentialPlatform.SLACK, 'T1:U555')).toBe(
        null,
      );

      credentials.push({ ...SLACK_T1_FOR_ADA, id: 'credential-slack-2' });
      await signedIn(ADA).confirm(code);
      expect(
        await service.resolve(CredentialPlatform.SLACK, 'T1:U555'),
      ).toMatchObject(ADA);
    });

    it('asks to reconnect when only another organization connected the workspace', async () => {
      const { code, service, signedIn, slack } = await startSlack([
        { ...SLACK_T1_FOR_ADA, organizationId: 'org-b', userId: 'bob' },
      ]);
      slack.approvals.set('slack-code', ADA_ON_SLACK);
      await signedIn(ADA).claimFromApproval(code, 'slack-code');

      await expect(signedIn(ADA).confirm(code)).rejects.toMatchObject({
        status: 412,
      });
      expect(await service.resolve(CredentialPlatform.SLACK, 'T1:U555')).toBe(
        null,
      );
    });

    it('is claimed by nobody but its issuer', async () => {
      const { code, signedIn, slack } = await startSlack();
      slack.approvals.set('slack-code', ADA_ON_SLACK);

      await expect(
        signedIn(BOB).claimFromApproval(code, 'slack-code'),
      ).rejects.toMatchObject({ status: 404 });

      expect(slack.redirectUris).toEqual([]);
      expect((await signedIn(ADA).readChallenge(code)).sender).toBeNull();
    });

    it('asks Slack, not Discord, about a link started for Slack', async () => {
      const { code, discord, signedIn, slack } = await startSlack();
      discord.approvals.set('shared-code', ADA_ON_DISCORD);
      slack.approvals.set('shared-code', ADA_ON_SLACK);

      await signedIn(ADA).claimFromApproval(code, 'shared-code');

      expect(discord.redirectUris).toEqual([]);
      expect(slack.redirectUris).toHaveLength(1);
    });

    it('fails without a link when Slack refuses the code', async () => {
      const { code, signedIn } = await startSlack();

      await expect(
        signedIn(ADA).claimFromApproval(code, 'unknown'),
      ).rejects.toThrow('Slack refused the code');
      expect((await signedIn(ADA).readChallenge(code)).sender).toBeNull();
    });
  });

  describe('a chat account that is already connected', () => {
    it('is never taken over by another person', async () => {
      const { connect, resolveTelegram42, service, signedIn } = setup();
      await connect(ADA);

      await expect(connect(BOB)).rejects.toMatchObject({ status: 409 });
      const { code } = await signedIn(BOB).startFromWeb(
        CredentialPlatform.TELEGRAM,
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

    it('moves to another workspace only after it was disconnected', async () => {
      const { connect, resolveTelegram42, service, signedIn } = setup();
      await connect(ADA);

      await expect(connect(ADA_IN_B)).rejects.toMatchObject({ status: 409 });
      const { code } = await signedIn(ADA_IN_B).startFromWeb(
        CredentialPlatform.TELEGRAM,
      );
      expect(await service.claimFromChat(code, TELEGRAM_42)).toEqual({
        status: 'connected-elsewhere',
      });
      expect(await resolveTelegram42()).toMatchObject(ADA);

      await service.unlinkFromChat(TELEGRAM_42);
      await connect(ADA_IN_B);
      expect(await resolveTelegram42()).toMatchObject(ADA_IN_B);
    });

    it('keeps working when only the link was asked for', async () => {
      const { connect, resolveTelegram42, service } = setup();
      await connect(ADA);

      await service.startFromChat(TELEGRAM_42);

      expect(await resolveTelegram42()).toMatchObject(ADA);
    });

    it('cannot be confirmed by someone who left the organization', async () => {
      const { connect, inactive, links } = setup();
      inactive.add('bob');

      await expect(connect(BOB)).rejects.toMatchObject({ status: 403 });
      expect(links).toHaveLength(0);
    });
  });

  describe('an X account the person signed in to', () => {
    const resolveX = (service: BotAccountLinksService) =>
      service.resolve(CredentialPlatform.TWITTER, '7001');

    it('acts for them once they connect it, and not before', async () => {
      const { credentials, service, signedIn } = setup();
      credentials.push(ADA_ON_X);

      await expect(signedIn(ADA).list()).resolves.toMatchObject({
        connectableAccounts: [
          {
            id: 'credential-x',
            organizationLabel: 'Label org-a',
            platform: CredentialPlatform.TWITTER,
            remoteLabel: '@ada',
          },
        ],
        links: [],
      });
      await expect(resolveX(service)).resolves.toBeNull();

      await signedIn(ADA).connectXAccount('credential-x');

      await expect(resolveX(service)).resolves.toMatchObject(ADA);
      await expect(signedIn(ADA).list()).resolves.toMatchObject({
        connectableAccounts: [],
        links: [{ platform: CredentialPlatform.TWITTER, remoteLabel: '@ada' }],
      });
    });

    it.each([
      ['someone else signed in to', { userId: 'bob' }],
      ['of another workspace', { organizationId: 'org-b' }],
      ['that is signed out', { isConnected: false }],
      ['that was removed', { isDeleted: true }],
      ['X has not named yet', { externalId: null }],
      ['on another platform', { platform: 'INSTAGRAM' }],
    ])('refuses a connection %s', async (_case, change) => {
      const { credentials, links, signedIn } = setup();
      credentials.push({ ...ADA_ON_X, ...change });

      await expect(signedIn(ADA).list()).resolves.toMatchObject({
        connectableAccounts: [],
      });
      await expect(
        signedIn(ADA).connectXAccount('credential-x'),
      ).rejects.toMatchObject({ status: 404 });
      expect(links).toEqual([]);
    });

    it('cannot be connected while X mentions are switched off', async () => {
      const { credentials, links, signedIn, xMentions } = setup();
      credentials.push(ADA_ON_X);
      xMentions.isOn = false;

      await expect(signedIn(ADA).list()).resolves.toMatchObject({
        connectableAccounts: [],
      });
      await expect(
        signedIn(ADA).connectXAccount('credential-x'),
      ).rejects.toMatchObject({ status: 404 });
      expect(links).toEqual([]);
    });

    it('is offered once when several brands use it', async () => {
      const { credentials, signedIn } = setup();
      credentials.push(ADA_ON_X, { ...ADA_ON_X, id: 'credential-x-2' });

      const { connectableAccounts } = await signedIn(ADA).list();

      expect(connectableAccounts.map(({ id }) => id)).toEqual(['credential-x']);
    });

    it('works in one workspace until it is disconnected there', async () => {
      const { credentials, service, signedIn } = setup();
      credentials.push(ADA_ON_X, {
        ...ADA_ON_X,
        id: 'credential-x-b',
        organizationId: 'org-b',
      });
      await signedIn(ADA).connectXAccount('credential-x');

      await expect(
        signedIn(ADA_IN_B).connectXAccount('credential-x-b'),
      ).rejects.toMatchObject({
        message: expect.stringContaining('Disconnect it there first'),
        status: 409,
      });
      await expect(resolveX(service)).resolves.toMatchObject(ADA);

      const { links } = await signedIn(ADA).list();
      await signedIn(ADA).unlink(links[0].id);
      await signedIn(ADA_IN_B).connectXAccount('credential-x-b');

      await expect(resolveX(service)).resolves.toMatchObject(ADA_IN_B);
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

  describe('what a chat works on', () => {
    it('keeps the conversation and the brand picked in the chat', async () => {
      const { connect, reachable, resolveTelegram42, service } = setup();
      await connect();
      const link = { ...ADA, linkId: 'link-1' };

      await service.setConversation(link, {
        brandId: 'brand-1',
        threadId: null,
      });
      await service.setConversation(link, { threadId: 'thread-1' });

      expect(await resolveTelegram42()).toMatchObject({
        brandId: 'brand-1',
        threadId: 'thread-1',
      });

      reachable.ids = ['brand-2'];
      expect((await resolveTelegram42())?.brandId).toBe('brand-2');
    });

    it('ignores a change made for somebody else', async () => {
      const { connect, resolveTelegram42, service } = setup();
      await connect();

      await service.setConversation(
        { ...BOB, linkId: 'link-1' },
        { threadId: 'thread-b' },
      );

      expect((await resolveTelegram42())?.threadId).toBeUndefined();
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
      const { connect, resolveTelegram42, signedIn } = setup();
      await connect();
      const [link] = (await signedIn(ADA).list()).links;

      expect((await signedIn(BOB).list()).links).toEqual([]);
      expect((await signedIn(ADA_IN_B).list()).links).toEqual([]);
      await expect(signedIn(BOB).unlink(link.id)).rejects.toMatchObject({
        status: 404,
      });
      expect(await resolveTelegram42()).not.toBeNull();

      await signedIn(ADA).unlink(link.id);
      expect(await resolveTelegram42()).toBeNull();
      expect((await signedIn(ADA).list()).links).toEqual([]);
    });
  });
});
