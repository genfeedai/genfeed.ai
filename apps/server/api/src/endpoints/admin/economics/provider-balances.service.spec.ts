import type { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { CacheClientService } from '@api/services/cache/cache-client.service';
import { ProviderCreditAlerts } from '@api/services/integrations/_shared/provider-credit-alerts.service';
import { PLATFORM_BALANCE_PROVIDERS } from '@genfeedai/contracts/interfaces/billing';
import type { Prisma } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { HttpService } from '@nestjs/axios';
import { ForbiddenException } from '@nestjs/common';
import { NEVER, of, throwError } from 'rxjs';
import { PLATFORM_PROVIDERS } from './provider-balance-readers';
import { ProviderBalancesService } from './provider-balances.service';

const secret = 'test-value-must-never-be-echoed';
function setup(keys: string[]) {
  const get = vi.fn();
  const logger = createMockLogger();
  const signals = new Map<string, string | { since: string; latest: string }>();
  const redis = {
    status: 'ready',
    del: async (key: string) => signals.delete(key),
    set: async (
      key: string,
      value: string,
      mode: string,
      _ttl?: number,
      get?: string,
    ) => {
      const previous = signals.get(key) ?? null;
      if (mode === 'NX' && signals.has(key)) return null;
      signals.set(key, value);
      return get === 'GET' ? previous : 'OK';
    },
  };
  const query = vi.fn().mockResolvedValue([]);
  const config = asConfigService({
    get: (key: string) =>
      key === 'WHATSAPP_TWILIO_ACCOUNT_SID'
        ? `AC${'a'.repeat(32)}`
        : keys.includes(key)
          ? secret
          : undefined,
  });
  const prisma = asPrismaService({ $queryRaw: query });
  const alerts = new ProviderCreditAlerts(
    { isReady: false } as CacheClientService,
    prisma,
    {} as ActivityRecorderService,
    config,
    logger,
    { getPublisher: () => redis } as unknown as RedisService,
  );
  const service = new ProviderBalancesService(
    config,
    { get } as unknown as HttpService,
    prisma,
    {
      get: async (key: string) => signals.get(key) ?? null,
    } as unknown as CacheService,
    alerts,
  );
  return { service, get, signals, query, logger };
}

describe('Platform provider balances', () => {
  it('returns every provider in the platform contract exactly once even when all reads fail', async () => {
    const { service, get, logger } = setup(
      PLATFORM_PROVIDERS.map((row) => row.key),
    );
    get.mockReturnValue(throwError(() => new Error(secret)));
    const { providers } = await service.getBalances();
    expect(providers.map((row) => row.provider).sort()).toEqual(
      [...PLATFORM_BALANCE_PROVIDERS].sort(),
    );
    expect(
      providers.every(
        (row) =>
          row.balance === null &&
          (row.status === 'unavailable' || row.status === 'error'),
      ),
    ).toBe(true);
    expect(logger.error).not.toHaveBeenCalled();
    expect(JSON.stringify(providers)).not.toContain(secret);
  });

  it('uses the X payer balance and never adds grants or leaks account data', async () => {
    const { service, get } = setup(['TWITTER_BEARER_TOKEN']);
    get.mockImplementation((url, options) => {
      if (
        url !== 'https://api.x.com/2/usage/credits' ||
        options.headers.Authorization !== `Bearer ${secret}`
      )
        throw new Error('wrong X request');
      return of({
        data: {
          data: {
            total_balance: 1.25,
            prepaid_balance: -1,
            free_balance: 2.25,
            free_grants: [{ amount: 2.25 }],
            payer: secret,
          },
        },
      });
    });
    const report = await service.getBalances();
    expect(report.providers).toMatchObject([
      {
        name: 'X',
        provider: 'twitter',
        balance: 1.25,
        unit: 'USD',
        status: 'low',
      },
    ]);
    expect(JSON.stringify(report)).not.toContain(secret);
  });

  it('reads an OAuth refusal without probing X with publishing credentials', async () => {
    const { service, get, signals } = setup(['TWITTER_CLIENT_ID']);
    const since = new Date().toISOString();
    signals.set('platform:provider:twitter:last-credit-refusal', {
      since,
      latest: since,
    });
    expect((await service.getBalances()).providers[0]).toMatchObject({
      status: 'out-of-credit',
      lastRefusalAt: since,
    });
    expect(get).not.toHaveBeenCalled();
  });

  it('never sends publishing credentials when an X app has no bearer token', async () => {
    const { service, get, logger } = setup(['TWITTER_CLIENT_ID']);
    expect((await service.getBalances()).providers).toMatchObject([
      {
        provider: 'twitter',
        balance: null,
        status: 'error',
        reason: expect.stringContaining('bearer token'),
      },
    ]);
    expect(get).not.toHaveBeenCalled();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('distinguishes X spend-cap refusals from access failures without inventing a number', async () => {
    const { service, get, logger } = setup(['TWITTER_BEARER_TOKEN']);
    get
      .mockReturnValueOnce(
        throwError(() => ({
          response: {
            status: 403,
            data: { type: 'https://api.x.com/2/problems/spend-cap-reached' },
          },
        })),
      )
      .mockReturnValueOnce(
        throwError(() => ({
          response: { status: 403, data: { detail: secret } },
        })),
      );
    expect((await service.getBalances()).providers).toMatchObject([
      {
        status: 'out-of-credit',
        balance: null,
        reason: expect.stringContaining('spend cap'),
      },
    ]);
    expect((await service.getBalances(true)).providers).toMatchObject([
      {
        status: 'error',
        balance: null,
        reason: expect.stringContaining('Key rejected'),
      },
    ]);
    expect(logger.error.mock.calls.map(([, e]) => e)).toMatchObject([
      {
        providerBalance: {
          provider: 'twitter',
          failure: 'insufficient-credit',
        },
      },
    ]);
  });

  it('shares alert episodes between scheduled and manual readings without querying spend in the worker', async () => {
    const { service, get, logger, query } = setup([
      'FAL_API_KEY',
      'REPLICATE_KEY',
      'TWITTER_BEARER_TOKEN',
    ]);
    let fal = 4;
    let x: number | null = 0;
    get.mockImplementation((url: string) => {
      if (url.includes('fal.ai'))
        return of({ data: { credits: { current_balance: fal } } });
      if (url.includes('api.x.com'))
        return x === null
          ? throwError(() => new Error(secret))
          : of({ data: { data: { total_balance: x } } });
      throw new Error('unexpected provider request');
    });
    await service.readConfigured();
    expect(query).not.toHaveBeenCalled();
    await service.getBalances(true);
    x = null;
    fal = 42;
    await service.readConfigured();
    await service.readConfigured();
    x = 1;
    fal = 2;
    await service.readConfigured();
    const alerts = logger.error.mock.calls.map(([, error]) => error);
    expect(alerts).toHaveLength(3);
    expect(alerts.slice(0, 2)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          providerBalance: { provider: 'fal', failure: 'low-balance' },
        }),
        expect.objectContaining({
          providerBalance: {
            provider: 'twitter',
            failure: 'insufficient-credit',
          },
        }),
      ]),
    );
    expect(alerts[2]).toMatchObject({
      providerBalance: { provider: 'fal', failure: 'low-balance' },
    });
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(secret);
  });

  it('keeps the uninterrupted refusal interval when an older job finishes', async () => {
    const { service, signals, query } = setup(['REPLICATE_KEY']);
    const now = Date.now();
    const since = new Date(now - 30000).toISOString();
    const latest = new Date(now - 5000).toISOString();
    signals.set('platform:provider:replicate:last-credit-refusal', {
      since,
      latest,
    });
    query.mockResolvedValue([
      {
        provider: 'replicate',
        lastSuccessAt: new Date(now - 15000),
        costMicros: 0n,
      },
    ]);
    expect((await service.getBalances(true)).providers[0]).toMatchObject({
      status: 'out-of-credit',
      lastRefusalAt: latest,
      refusalSince: since,
    });
    query.mockResolvedValue([
      {
        provider: 'replicate',
        lastSuccessAt: new Date(now - 1000),
        costMicros: 0n,
      },
    ]);
    expect((await service.getBalances(true)).providers[0]).toMatchObject({
      status: 'out-of-credit',
      lastRefusalAt: latest,
      refusalSince: since,
    });
  });

  it('drops the current refusal badge as soon as the platform accepts a job', async () => {
    const { service, signals } = setup(['REPLICATE_KEY']);
    const key = 'platform:provider:replicate:last-credit-refusal';
    signals.set(key, new Date().toISOString());
    expect((await service.getBalances()).providers[0].status).toBe(
      'out-of-credit',
    );
    signals.delete(key);
    expect((await service.getBalances()).providers[0]).toMatchObject({
      status: 'unavailable',
      lastRefusalAt: null,
    });
  });

  it('promotes Replicate until a later platform success and shares one alert per episode', async () => {
    const { service, get, signals, query, logger } = setup(['REPLICATE_KEY']);
    const now = Date.now();
    const at = (seconds: number) => new Date(now - seconds * 1000);
    const marker = 'platform:provider:replicate:last-credit-refusal';
    signals.set(marker, at(20).toISOString());
    const success = (seconds: number) =>
      query.mockResolvedValue([
        {
          provider: 'replicate',
          lastSuccessAt: at(seconds),
          costMicros: 3000000n,
        },
      ]);
    success(30);
    expect(await service.readConfigured()).toMatchObject([
      {
        provider: 'replicate',
        status: 'out-of-credit',
        balance: null,
        unit: null,
      },
    ]);
    const sweep: Prisma.Sql = query.mock.calls[0][0];
    expect(sweep.sql).toContain('m.provider IN');
    expect(sweep.sql).toContain('l.provider IN');
    expect(sweep.values).toContain('replicate');
    expect((await service.getBalances(true)).providers).toMatchObject([
      {
        status: 'out-of-credit',
        lastRefusalAt: at(20).toISOString(),
        lastSuccessAt: at(30).toISOString(),
        estimatedSpendUsd: 3,
        reason: expect.stringContaining('Balance not available from Replicate'),
      },
    ]);
    signals.set(marker, at(15).toISOString());
    await service.readConfigured();
    success(10);
    expect(await service.readConfigured()).toMatchObject([
      { status: 'unavailable' },
    ]);
    expect((await service.getBalances(true)).providers).toMatchObject([
      {
        status: 'unavailable',
        reason: 'Balance not available from Replicate',
      },
    ]);
    signals.set(marker, at(5).toISOString());
    await service.getBalances(true);
    await service.readConfigured();
    // A successful job and a second refusal can both happen between sweeps.
    success(3);
    signals.set(marker, at(1).toISOString());
    await Promise.all([service.getBalances(true), service.readConfigured()]);
    expect(logger.error.mock.calls.map(([, error]) => error)).toEqual(
      [1, 2, 3].map(() =>
        expect.objectContaining({
          providerBalance: {
            provider: 'replicate',
            failure: 'insufficient-credit',
          },
        }),
      ),
    );
    expect(get).not.toHaveBeenCalled();
  });

  it('shows a platform fal refusal even when the key cannot read billing', async () => {
    const { service, get, signals } = setup(['FAL_API_KEY']);
    const since = new Date().toISOString();
    signals.set('platform:provider:fal:last-credit-refusal', since);
    get.mockReturnValue(throwError(() => ({ response: { status: 403 } })));
    expect(await service.readConfigured()).toMatchObject([
      {
        provider: 'fal',
        status: 'out-of-credit',
        lastRefusalAt: since,
      },
    ]);
  });

  it('distinguishes no successful job from unavailable or expired evidence', async () => {
    const { service, signals, query, logger } = setup(['REPLICATE_KEY']);
    const marker = 'platform:provider:replicate:last-credit-refusal';
    signals.set(marker, new Date(Date.now() - 31 * 86400000).toISOString());
    expect(await service.readConfigured()).toMatchObject([
      { status: 'unavailable' },
    ]);
    const timestamp = new Date();
    signals.set(marker, timestamp.toISOString());
    query.mockRejectedValueOnce(new Error(secret));
    expect(await service.readConfigured()).toMatchObject([
      { status: 'unavailable' },
    ]);
    query.mockResolvedValueOnce([
      { provider: 'replicate', lastSuccessAt: timestamp, costMicros: null },
    ]);
    expect(await service.readConfigured()).toMatchObject([
      { status: 'unavailable' },
    ]);
    expect(logger.error).not.toHaveBeenCalled();
    expect(await service.readConfigured()).toMatchObject([
      {
        status: 'out-of-credit',
        lastSuccessAt: null,
        balance: null,
      },
    ]);
    expect(logger.error.mock.calls.map(([, error]) => error)).toMatchObject([
      {
        providerBalance: {
          provider: 'replicate',
          failure: 'insufficient-credit',
        },
      },
    ]);
  });

  it('keeps Replicate unavailable without a request and reports only recorded platform activity', async () => {
    const { service, get, signals, query } = setup(['REPLICATE_KEY']);
    const lastSuccessAt = new Date();
    const lastRefusalAt = new Date(Date.now() - 3500).toISOString();
    signals.set(
      'platform:provider:replicate:last-credit-refusal',
      lastRefusalAt,
    );
    query.mockResolvedValue([
      { provider: 'replicate', costMicros: 1550000n, lastSuccessAt },
    ]);
    const { providers } = await service.getBalances();
    expect(providers).toEqual([
      expect.objectContaining({
        name: 'Replicate',
        balance: null,
        unit: null,
        status: 'unavailable',
        reason: 'Balance not available from Replicate',
        lastSuccessAt: lastSuccessAt.toISOString(),
        lastRefusalAt,
        estimatedSpendUsd: 1.55,
      }),
    ]);
    expect(get).not.toHaveBeenCalled();
    const sql: Prisma.Sql = query.mock.calls[0][0];
    for (const alias of ['l', 'm']) {
      expect(sql.sql).toContain(`${alias}."isByok"=false`);
      expect(sql.sql).toContain(`${alias}."isDeleted"=false`);
    }
  });

  it('bounds a stalled request, hides provider errors and keeps a successful reading', async () => {
    vi.useFakeTimers();
    try {
      const { service, get, logger, query } = setup([
        'FAL_API_KEY',
        'ELEVENLABS_API_KEY',
        'OPENROUTER_API_KEY',
      ]);
      get
        .mockReturnValueOnce(
          throwError(() => ({
            response: { status: 403, data: secret },
            message: secret,
          })),
        )
        .mockReturnValueOnce(
          of({
            data: {
              character_limit: 50000,
              character_count: 15000,
              email: secret,
            },
          }),
        )
        .mockReturnValueOnce(NEVER);
      query.mockRejectedValue(new Error(secret));
      const pending = service.getBalances();
      await vi.advanceTimersByTimeAsync(2501);
      const { providers } = await pending;
      expect(providers).toMatchObject([
        {
          status: 'error',
          balance: null,
          reason: expect.stringContaining('billing:usage:read'),
        },
        { status: 'ok', balance: 35000, unit: 'characters' },
        {
          status: 'error',
          balance: null,
          reason: expect.stringContaining('timed out'),
        },
      ]);
      expect(
        JSON.stringify([
          providers,
          logger.error.mock.calls,
          logger.warn.mock.calls,
        ]),
      ).not.toContain(secret);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    [
      'HEYGEN_KEY',
      {
        data: {
          billing_type: 'wallet',
          wallet: { currency: 'usd', remaining_balance: 4 },
        },
      },
      4,
      'USD',
    ],
    [
      'HEYGEN_KEY',
      {
        data: {
          billing_type: 'wallet',
          wallet: { currency: 'credits', remaining_balance: 40 },
        },
      },
      40,
      'credits',
    ],
    [
      'HEYGEN_KEY',
      {
        data: {
          billing_type: 'subscription',
          subscription: {
            credits: {
              premium_credits: { remaining: 20 },
              add_on_credits: { remaining: 5 },
            },
          },
        },
      },
      25,
      'credits',
    ],
    [
      'HEYGEN_KEY',
      {
        data: {
          billing_type: 'usage_based',
          usage_based: { spending_cap_usd: 50, spending_current_usd: 7 },
        },
      },
      43,
      'USD',
    ],
    [
      'HEYGEN_KEY',
      {
        data: {
          billing_type: 'usage_based',
          usage_based: { spending_cap_usd: null, spending_current_usd: 5 },
        },
      },
      null,
      null,
    ],
    [
      'OPENROUTER_API_KEY',
      { data: { total_credits: 51, total_usage: 21 } },
      30,
      'USD',
    ],
    [
      'WHATSAPP_TWILIO_AUTH_TOKEN',
      { balance: '22.50', currency: 'EUR' },
      22.5,
      'EUR',
    ],
    ['CRUN_API_KEY', { code: 200, data: { balance: 123 } }, 123, 'credits'],
    ['MUREKA_API_KEY', { balance: 1245 }, 12.45, 'USD'],
    [
      'LEONARDO_KEY',
      {
        user_details: [
          { apiPaidTokens: 20, apiSubscriptionTokens: 90, paidTokens: 7000 },
        ],
      },
      110,
      'tokens',
    ],
    ['HEDRA_KEY', { balance: 17, currency: 'USD' }, 17, 'USD'],
    ['BEATAPI_API_KEY', { data: { credit_balance: 11 } }, 11, 'USD'],
  ] as const)(
    'uses the native %s unit for %j',
    async (key, data, balance, unit) => {
      const { service, get } = setup([key]);
      get.mockReturnValue(of({ data }));
      expect((await service.getBalances()).providers).toMatchObject([
        { balance, unit },
      ]);
    },
  );

  it('coalesces reads, bypasses the cache on refresh and alerts again only after recovery', async () => {
    const { service, get, logger } = setup(['FAL_API_KEY']);
    let amount = 3;
    get.mockImplementation(() =>
      of({ data: { credits: { current_balance: amount, currency: 'USD' } } }),
    );
    const [first, second] = await Promise.all([
      service.getBalances(),
      service.getBalances(true),
    ]);
    expect(second).toEqual(first);
    expect(first.providers[0]).toMatchObject({ status: 'low', balance: 3 });
    amount = 0;
    expect(await service.getBalances()).toEqual(first);
    expect((await service.getBalances(true)).providers[0].status).toBe(
      'out-of-credit',
    );
    amount = 11;
    expect((await service.getBalances(true)).providers[0].status).toBe('ok');
    amount = 1;
    await service.getBalances(true);
    expect(logger.error.mock.calls.map(([, e]) => e)).toEqual(
      [1, 2].map(() =>
        expect.objectContaining({
          providerBalance: { provider: 'fal', failure: 'low-balance' },
        }),
      ),
    );
  });

  it('denies brand-limited callers both pending and cached platform reports', async () => {
    const { service } = setup(['REPLICATE_KEY']);
    const pending = service.getBalances();
    const limited = () =>
      runWithBrandLimit(['one-brand'], () => service.getBalances());
    await expect(limited()).rejects.toBeInstanceOf(ForbiddenException);
    expect((await pending).providers[0].name).toBe('Replicate');
    await expect(limited()).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('never invents zero from missing fields', async () => {
    const { service, get } = setup(['FAL_API_KEY']);
    get.mockReturnValue(of({ data: { credits: { current_balance: null } } }));
    expect((await service.getBalances()).providers[0]).toMatchObject({
      status: 'error',
      balance: null,
    });
  });
});
