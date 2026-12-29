import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { LinkedInAdsAdapter } from '@api/services/ads-gateway/adapters/linkedin-ads.adapter';
import type { MetaAdsAdapter } from '@api/services/ads-gateway/adapters/meta-ads.adapter';
import { AdsGatewayController } from '@api/services/ads-gateway/ads-gateway.controller';
import { AdsGatewayService } from '@api/services/ads-gateway/ads-gateway.service';
import { AdsGatewayRequestContextService } from '@api/services/ads-gateway/ads-gateway-request-context.service';
import { INVALID_ADS_INSIGHTS_DATE_RANGE_MESSAGE } from '@api/services/ads-gateway/ads-insights-range.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import {
  type AdsAdapterContext,
  AdsPlatform,
} from '@genfeedai/contracts/interfaces';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import { EncryptionUtil } from '@libs/utils/encryption/encryption.util';
import { BadRequestException, NotImplementedException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const FIXED_NOW = new Date('2026-08-19T12:00:00.000Z');
const ORG = testId('org');
const ACCOUNT = 'act_12345';
const user = {
  id: 'user_authProvider_123',
  organizationId: ORG,
  userId: testId('user'),
} as unknown as User;

const PLATFORMS = [
  [AdsPlatform.META, CredentialPlatform.FACEBOOK],
  [AdsPlatform.GOOGLE, CredentialPlatform.GOOGLE_ADS],
  [AdsPlatform.TIKTOK, CredentialPlatform.TIKTOK_ADS],
  [AdsPlatform.X, CredentialPlatform.X_ADS],
] as const;
/** One connected login per platform, by platform name. */
const LOGIN: Record<string, string> = Object.fromEntries(
  PLATFORMS.map(([platform], index) => [
    platform,
    testId('credential', index + 1),
  ]),
);

type Call = { args: unknown[]; ctx: AdsAdapterContext; method: string };

/**
 * The controller, request context, gateway and credential services are real;
 * each ads provider is a fake that records what it was asked.
 */
function createWorld() {
  const tables = createInMemoryTables();
  for (const [platform, credentialPlatform] of PLATFORMS)
    tables.insert('credential', {
      accessToken: EncryptionUtil.encrypt(`${platform}-token`),
      accessTokenSecret:
        platform === AdsPlatform.X ? EncryptionUtil.encrypt('x-secret') : null,
      brandId: testId('brand'),
      externalParentId: null,
      id: LOGIN[platform],
      isConnected: true,
      organizationId: ORG,
      platform: toPrismaCredentialPlatform(credentialPlatform),
    });

  const calls: Call[] = [];
  /** How many logins were read from the database. */
  let reads = 0;
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => {
      if (statement.startsWith('credential.')) reads += 1;
    },
  }) as PrismaService;
  const logger = createMockLogger();

  const fake = (platform: string) => {
    const answer =
      (method: string) =>
      async (ctx: AdsAdapterContext, ...args: unknown[]) => {
        calls.push({ args, ctx, method });
        return `${platform} ${method}`;
      };
    return Object.fromEntries(
      [
        'getAdAccounts',
        'getAdInsights',
        'getAdSetInsights',
        'getCampaignInsights',
        'getTopPerformers',
        'listAdSets',
        'listAds',
        'listAdsByIds',
        'listCampaigns',
        'listDailyResults',
        'listEntityResults',
      ].map((method) => [method, answer(method)]),
    ) as Record<string, unknown>;
  };
  const adapters = {
    google: fake('google'),
    linkedin: fake('linkedin'),
    meta: fake('meta'),
    tiktok: fake('tiktok'),
    x: fake('x'),
  };
  const gateway = new AdsGatewayService(
    adapters.meta as unknown as MetaAdsAdapter,
    adapters.google as never,
    adapters.tiktok as never,
    adapters.x as never,
    adapters.linkedin as unknown as LinkedInAdsAdapter,
    logger,
  );
  const credentials = new CredentialsService(
    prisma,
    logger,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  return {
    adapters,
    calls,
    controller: new AdsGatewayController(
      gateway,
      new AdsGatewayRequestContextService(credentials),
      logger,
    ),
    login: (platform: string): Row =>
      tables
        .table('credential')
        .find((row) => row.id === LOGIN[platform]) as Row,
    reads: () => reads,
  };
}

describe('AdsGatewayController', () => {
  let h: ReturnType<typeof createWorld>;

  beforeEach(() => {
    vi.useFakeTimers({ now: FIXED_NOW, toFake: ['Date'] });
    h = createWorld();
  });
  afterEach(() => vi.useRealTimers());

  const lastCall = () => h.calls.at(-1) as Call;

  describe('login resolution', () => {
    it.each(PLATFORMS)(
      'asks %s with the decrypted login of this organization',
      async (platform) => {
        await expect(
          h.controller.getAdAccounts(user, platform, LOGIN[platform]),
        ).resolves.toBe(`${platform} getAdAccounts`);

        expect(lastCall().ctx).toMatchObject({
          accessToken: `${platform}-token`,
          credentialId: LOGIN[platform],
          organizationId: ORG,
        });
        expect(lastCall().ctx.accessTokenSecret).toBe(
          platform === AdsPlatform.X ? 'x-secret' : undefined,
        );
      },
    );

    it.each<[string, Row]>([
      ['of another organization', { organizationId: testId('org', 2) }],
      ['that was disconnected', { isConnected: false }],
      ['that was deleted', { isDeleted: true }],
      [
        'of another platform',
        {
          platform: toPrismaCredentialPlatform(CredentialPlatform.GOOGLE_ADS),
        },
      ],
      ['without an access token', { accessToken: null }],
    ])('refuses a login %s', async (_name, columns) => {
      Object.assign(h.login('meta'), columns);

      await expect(
        h.controller.listCampaigns(user, 'meta', LOGIN.meta, ACCOUNT),
      ).rejects.toThrow(NotFoundException);
      expect(h.calls).toEqual([]);
    });

    it('refuses an X login without its token secret', async () => {
      h.login('x').accessTokenSecret = null;

      await expect(
        h.controller.getAdAccounts(user, 'x', LOGIN.x),
      ).rejects.toThrow(NotFoundException);
      expect(h.calls).toEqual([]);
    });

    it('keeps an API key limited to some brands to the logins of those', async () => {
      const limitedTo = (brandId: string) =>
        ({ ...user, allowedBrandIds: [brandId] }) as unknown as User;

      await expect(
        h.controller.getAdAccounts(
          limitedTo(testId('brand', 2)),
          'meta',
          LOGIN.meta,
        ),
      ).rejects.toThrow(NotFoundException);
      await h.controller.getAdAccounts(
        limitedTo(testId('brand')),
        'meta',
        LOGIN.meta,
      );

      expect(h.calls).toHaveLength(1);
    });

    it('reads a client account through its stored manager unless the caller names one', async () => {
      h.login('google').externalParentId = 'stored-manager';
      const ask = (loginCustomerId?: string) =>
        h.controller.getAdAccounts(
          user,
          'google',
          LOGIN.google,
          loginCustomerId,
        );

      await ask();
      await ask('named-manager');

      expect(h.calls.map((call) => call.ctx.loginCustomerId)).toEqual([
        'stored-manager',
        'named-manager',
      ]);
    });

    it('refuses an unknown platform before reading a login', async () => {
      await expect(
        h.controller.getAdAccounts(user, 'snapchat', LOGIN.meta),
      ).rejects.toThrow(BadRequestException);
      expect(h.reads()).toBe(0);
    });
  });

  it.each([
    [
      'the campaigns of the account',
      (c: AdsGatewayController) =>
        c.listCampaigns(user, 'meta', LOGIN.meta, ACCOUNT),
      'listCampaigns',
      [],
    ],
    [
      'the ad sets of a campaign',
      (c: AdsGatewayController) =>
        c.listAdSets(user, 'meta', LOGIN.meta, ACCOUNT, 'camp_1'),
      'listAdSets',
      ['camp_1'],
    ],
    [
      'the ads of an ad set',
      (c: AdsGatewayController) =>
        c.listAds(user, 'meta', LOGIN.meta, ACCOUNT, 'adset_1'),
      'listAds',
      ['adset_1'],
    ],
    [
      'each ad named by id once',
      (c: AdsGatewayController) =>
        c.listAds(
          user,
          'meta',
          LOGIN.meta,
          ACCOUNT,
          undefined,
          undefined,
          '1,2abc,1',
        ),
      'listAdsByIds',
      [['1', '2abc']],
    ],
    [
      'the best ads by a metric',
      (c: AdsGatewayController) =>
        c.getTopPerformers(
          user,
          'meta',
          LOGIN.meta,
          ACCOUNT,
          'ctr',
          '5',
          'last_7d',
        ),
      'getTopPerformers',
      [{ datePreset: 'last_7d', limit: 5, metric: 'ctr' }],
    ],
    [
      'the results of every ad in the account',
      (c: AdsGatewayController) =>
        c.listEntityResults(
          user,
          'meta',
          LOGIN.meta,
          ACCOUNT,
          'ad',
          undefined,
          'last_7d',
        ),
      'listEntityResults',
      [
        {
          level: 'ad',
          parentId: undefined,
          timeRange: { since: '2026-08-12', until: '2026-08-18' },
        },
      ],
    ],
    [
      'the ad set results of a campaign',
      (c: AdsGatewayController) =>
        c.listEntityResults(
          user,
          'meta',
          LOGIN.meta,
          ACCOUNT,
          'adset',
          'camp_1',
          'today',
        ),
      'listEntityResults',
      [
        {
          level: 'adset',
          parentId: 'camp_1',
          timeRange: { since: '2026-08-19', until: '2026-08-19' },
        },
      ],
    ],
    [
      'results by day',
      (c: AdsGatewayController) =>
        c.listDailyResults(user, 'meta', LOGIN.meta, ACCOUNT, 'yesterday'),
      'listDailyResults',
      [{ timeRange: { since: '2026-08-18', until: '2026-08-18' } }],
    ],
    [
      'campaign insights over a custom range',
      (c: AdsGatewayController) =>
        c.getCampaignInsights(
          user,
          'meta',
          'camp_1',
          LOGIN.meta,
          ACCOUNT,
          undefined,
          '2026-03-01',
          '2026-03-14',
        ),
      'getCampaignInsights',
      ['camp_1', { timeRange: { since: '2026-03-01', until: '2026-03-14' } }],
    ],
    [
      'ad set insights over two weeks',
      (c: AdsGatewayController) =>
        c.getAdSetInsights(
          user,
          'meta',
          'adset_1',
          LOGIN.meta,
          ACCOUNT,
          'last_14d',
        ),
      'getAdSetInsights',
      ['adset_1', { timeRange: { since: '2026-08-05', until: '2026-08-18' } }],
    ],
    [
      'ad insights for one single day',
      (c: AdsGatewayController) =>
        c.getAdInsights(
          user,
          'meta',
          'ad_1',
          LOGIN.meta,
          ACCOUNT,
          undefined,
          '2026-03-07',
          '2026-03-07',
        ),
      'getAdInsights',
      ['ad_1', { timeRange: { since: '2026-03-07', until: '2026-03-07' } }],
    ],
  ])('asks the provider for %s', async (_name, ask, method, args) => {
    await expect(ask(h.controller)).resolves.toBe(`meta ${method}`);

    expect(lastCall()).toMatchObject({
      ctx: { accessToken: 'meta-token', adAccountId: ACCOUNT },
      method,
    });
    expect(lastCall().args).toEqual(args);
  });

  it.each([
    ['campaign', ''],
    ['campaign', '1'],
    ['adset', undefined],
    ['ad', ''],
    ['adset', ' '],
    ['account', undefined],
  ])('refuses results at level %s with parent %j', async (level, parentId) => {
    await expect(
      h.controller.listEntityResults(
        user,
        'meta',
        LOGIN.meta,
        ACCOUNT,
        level,
        parentId,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(h.reads()).toBe(0);
  });

  it.each([
    ['no ids', '', undefined],
    ['an empty id', '1,,2', undefined],
    ['a query fragment', '1) OR (1=1', undefined],
    [
      'too many ids',
      Array.from({ length: 51 }, (_, id) => id).join(),
      undefined,
    ],
    ['ids together with an ad set', '1', 'adset-1'],
  ])('refuses %s before reading a login', async (_case, adIds, adSetId) => {
    await expect(
      h.controller.listAds(
        user,
        'meta',
        LOGIN.meta,
        ACCOUNT,
        adSetId,
        undefined,
        adIds,
      ),
    ).rejects.toThrow(BadRequestException);
    expect(h.reads()).toBe(0);
  });

  it.each([
    ['a login', '', ACCOUNT, undefined],
    ['an account', LOGIN.meta, ' ', undefined],
    ['a known range', LOGIN.meta, ACCOUNT, 'last_quarter'],
  ])(
    'needs %s for results, by day and by entity',
    async (_case, login, account, preset) => {
      await expect(
        h.controller.listDailyResults(user, 'meta', login, account, preset),
      ).rejects.toThrow(BadRequestException);
      await expect(
        h.controller.listEntityResults(
          user,
          'meta',
          login,
          account,
          'ad',
          undefined,
          preset,
        ),
      ).rejects.toThrow(BadRequestException);
      expect(h.reads()).toBe(0);
    },
  );

  it.each([
    ['listDailyResults', 'by day'],
    ['listEntityResults', 'Bulk results'],
  ] as const)(
    'says when a platform has no %s before reading a login',
    async (method, message) => {
      delete h.adapters.x[method];
      const ask =
        method === 'listDailyResults'
          ? h.controller.listDailyResults(user, 'x', LOGIN.x, ACCOUNT)
          : h.controller.listEntityResults(user, 'x', LOGIN.x, ACCOUNT, 'ad');

      await expect(ask).rejects.toThrow(NotImplementedException);
      await expect(ask).rejects.toThrow(message);
      expect(h.reads()).toBe(0);
    },
  );

  it.each([
    ['unknown preset', 'last_quarter', undefined, undefined],
    ['malformed since', undefined, 'not-a-date', '2026-03-07'],
    ['non-calendar since', undefined, '2026-02-30', '2026-03-01'],
    ['partial since', undefined, '2026-03-01', undefined],
    ['partial until', undefined, undefined, '2026-03-07'],
    ['reversed range', undefined, '2026-03-07', '2026-03-01'],
    ['mixed preset and custom', 'last_7d', '2026-03-01', '2026-03-07'],
  ] as const)(
    'rejects a %s on every insight read before reading a login',
    async (_label, preset, since, until) => {
      const range = [preset, since, until] as const;
      for (const ask of [
        () =>
          h.controller.getCampaignInsights(
            user,
            'meta',
            'c',
            LOGIN.meta,
            ACCOUNT,
            ...range,
          ),
        () =>
          h.controller.getAdSetInsights(
            user,
            'meta',
            's',
            LOGIN.meta,
            ACCOUNT,
            ...range,
          ),
        () =>
          h.controller.getAdInsights(
            user,
            'meta',
            'a',
            LOGIN.meta,
            ACCOUNT,
            ...range,
          ),
        () =>
          h.controller.comparePlatforms(
            user,
            'meta',
            LOGIN.meta,
            ACCOUNT,
            ...range,
          ),
      ])
        await expect(ask()).rejects.toThrow(
          INVALID_ADS_INSIGHTS_DATE_RANGE_MESSAGE,
        );
      expect(h.reads()).toBe(0);
      expect(h.calls).toEqual([]);
    },
  );

  describe('comparing platforms', () => {
    const compare = (
      platforms = 'meta,google',
      logins = `${LOGIN.meta},${LOGIN.google}`,
      accounts = `${ACCOUNT},act_2`,
    ) =>
      h.controller.comparePlatforms(
        user,
        platforms,
        logins,
        accounts,
        'last_7d',
        undefined,
        undefined,
        undefined,
      );

    it('reads each platform with its own login and account over one range', async () => {
      for (const platform of ['meta', 'google'] as const) {
        const listCampaigns = h.adapters[platform].listCampaigns as (
          ctx: AdsAdapterContext,
        ) => Promise<unknown>;
        h.adapters[platform].listCampaigns = async (ctx: AdsAdapterContext) => {
          await listCampaigns(ctx);
          return [{ id: `${platform}-1` }];
        };
        h.adapters[platform].listEntityResults = async (
          ctx: AdsAdapterContext,
          params: unknown,
        ) => {
          h.calls.push({ args: [params], ctx, method: 'listEntityResults' });
          return [
            {
              entityId: `${platform}-1`,
              insights: { clicks: 10, impressions: 100, spend: 5 },
            },
          ];
        };
      }

      const result = await compare();

      expect(result.platforms).toMatchObject([
        { campaignCount: 1, platform: 'meta', totalSpend: 5 },
        { campaignCount: 1, platform: 'google', totalSpend: 5 },
      ]);
      expect(
        h.calls
          .filter((call) => call.method === 'listEntityResults')
          .map((call) => [
            call.ctx.accessToken,
            call.ctx.adAccountId,
            call.args,
          ]),
      ).toEqual(
        [
          ['meta-token', ACCOUNT],
          ['google-token', 'act_2'],
        ].map(([token, account]) => [
          token,
          account,
          [
            {
              level: 'campaign',
              timeRange: { since: '2026-08-12', until: '2026-08-18' },
            },
          ],
        ]),
      );
    });

    it('asks no provider when one of the logins is not of this organization', async () => {
      h.login('google').organizationId = testId('org', 2);

      await expect(compare()).rejects.toThrow(NotFoundException);
      expect(h.calls).toEqual([]);
    });

    it.each([
      ['meta,google', LOGIN.meta, `${ACCOUNT},act_2`],
      ['meta,google', `${LOGIN.meta},${LOGIN.google}`, ACCOUNT],
    ])(
      'refuses %s with lists of different lengths',
      async (platforms, logins, accounts) => {
        await expect(compare(platforms, logins, accounts)).rejects.toThrow(
          'same number of elements',
        );
        expect(h.reads()).toBe(0);
      },
    );
  });
});
