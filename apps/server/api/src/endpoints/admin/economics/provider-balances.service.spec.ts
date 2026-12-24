import type { CacheService } from '@api/services/cache/cache.service';
import type { Prisma } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { RedisService } from '@libs/redis/redis.service';
import type { HttpService } from '@nestjs/axios';
import { ForbiddenException } from '@nestjs/common';
import { NEVER, of, throwError } from 'rxjs';
import { ProviderBalancesService } from './provider-balances.service';

const secret = 'test-value-must-never-be-echoed';
function setup(keys: string[]) {
  const get = vi.fn();
  const logger = createMockLogger();
  const signals = new Map<string, string>();
  const redis = {
    status: 'ready',
    del: async (key: string) => signals.delete(key),
    set: async (key: string, value: string, mode: string) => {
      if (mode === 'NX' && signals.has(key)) return null;
      signals.set(key, value);
      return 'OK';
    },
  };
  const query = vi.fn().mockResolvedValue([]);
  const service = new ProviderBalancesService(
    asConfigService({
      get: (key: string) =>
        key === 'WHATSAPP_TWILIO_ACCOUNT_SID'
          ? `AC${'a'.repeat(32)}`
          : keys.includes(key)
            ? secret
            : undefined,
    }),
    { get } as unknown as HttpService,
    asPrismaService({ $queryRaw: query }),
    {
      get: async (key: string) => signals.get(key) ?? null,
    } as unknown as CacheService,
    { getPublisher: () => redis } as unknown as RedisService,
    logger,
  );
  return { service, get, signals, query, logger };
}

describe('Platform provider balances', () => {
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
