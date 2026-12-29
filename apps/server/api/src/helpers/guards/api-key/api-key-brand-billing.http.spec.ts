/**
 * HTTP-level billing reach of API keys limited to some brands (#9130, #14151).
 * The real billing controllers sit behind the real global `CombinedAuthGuard`,
 * the real `ApiKeyAuthGuard` and the real response cache. Billing data belongs
 * to the whole organization, so a brand-limited key is refused on it and reads
 * only the credit balance; an unrestricted key reads it all.
 */

import { BetterAuthGuard } from '@api/auth/better-auth/guards/better-auth.guard';
import { RedisCacheInterceptor } from '@api/cache/redis/redis-cache.interceptor';
import type { ApiKeyDocument } from '@api/collections/api-keys/schemas/api-key.schema';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { BillingAccountsController } from '@api/collections/billing-accounts/controllers/billing-accounts.controller';
import { BillingAccountMigrationService } from '@api/collections/billing-accounts/services/billing-account-migration.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreatorEarningsController } from '@api/collections/creator-payments/controllers/creator-earnings.controller';
import { CreatorEarningsService } from '@api/collections/creator-payments/services/creator-earnings.service';
import { CreditsController } from '@api/collections/credits/controllers/credits.controller';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { TopbarBalancesService } from '@api/collections/credits/services/topbar-balances.service';
import { RequestContextMiddleware } from '@api/common/middleware/request-context.middleware';
import { CostReportingController } from '@api/endpoints/cost-reporting/cost-reporting.controller';
import { CostReportingService } from '@api/endpoints/cost-reporting/cost-reporting.service';
import { ApiKeyAuthGuard } from '@api/helpers/guards/api-key/api-key.guard';
import { CombinedAuthGuard } from '@api/helpers/guards/combined-auth/combined-auth.guard';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { CacheService } from '@api/services/cache/cache.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { ActionOrigin, ApiKeyCategory } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { type INestApplication, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import request from 'supertest';

vi.mock('@genfeedai/auth-client/server', () => ({
  isBetterAuthEnabled: () => false,
}));

const OWN_BRAND = testId('ownbrand');

const KEY_METADATA: Record<string, Record<string, unknown> | null> = {
  gf_test_open: null,
  gf_test_restricted: { allowedBrandIds: [OWN_BRAND] },
};

const apiKeysService = {
  checkRateLimit: async () => ({
    allowed: true,
    limit: 60,
    retryAfterSeconds: 0,
  }),
  findByKey: async (plainKey: string) =>
    plainKey in KEY_METADATA
      ? ({
          allowedIps: [],
          category: ApiKeyCategory.GENFEEDAI,
          defaultBrandId: null,
          expiresAt: null,
          id: plainKey,
          isRevoked: false,
          key: 'hashed',
          metadata: KEY_METADATA[plainKey],
          organizationId: 'org-1',
          rateLimit: 60,
          scopes: ['admin', 'analytics:read', 'credits:read'],
          userId: 'user-1',
        } as unknown as ApiKeyDocument)
      : null,
  canSwitchOrganizations: () => false,
  findRecordOutsideBrands: async () => undefined,
  hasScope: ApiKeysService.prototype.hasScope,
  isActiveMember: async () => true,
  isIpAllowed: () => true,
  isMcpOAuthSession: () => false,
  readMcpAccessMode: () => 'standard',
  resolveActionOrigin: () => ActionOrigin.API,
  resolveAnyBrandId: async () => OWN_BRAND,
  resolveEffectiveOrganizationId: async () => 'org-1',
  resolveLiveAllowedBrandIds: async (
    _organizationId: string,
    brandIds: readonly string[],
  ) => [...brandIds],
  resolveValidDefaultBrandId: async () => undefined,
  updateLastUsed: async () => undefined,
};

const USAGE = {
  breakdown: [{ amount: 12, count: 3, source: 'image' }],
  currentBalance: 88,
  dailySeries: [],
  monthlySeries: [],
  trendPercentage: 5,
  usage30Days: 40,
  usage7Days: 12,
  weeklySeries: [],
};

const cached = new Map<string, unknown>();
const cacheService = {
  get: async (key: string) => cached.get(key) ?? null,
  readTagEpochs: async () => [],
  set: async (key: string, value: unknown) => {
    cached.set(key, value);
  },
  setUnlessTagsInvalidated: async (key: string, value: unknown) => {
    cached.set(key, value);
  },
};

const REFUSED_ROUTES = [
  '/credits/transactions',
  '/credits/last-purchase-baseline',
  '/costs/workflows',
  '/costs/workflows/export',
  '/costs/summary',
  '/costs/entries',
  '/costs/export',
  '/costs/usage/export',
  '/creator-payments/earnings',
  '/billing-accounts/current',
] as const;

describe('billing data and API keys limited to some brands', () => {
  let app: INestApplication;

  const get = (path: string, key: string) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${key}`);

  beforeEach(async () => {
    vi.stubEnv('GENFEED_CLOUD', '1');
    vi.stubEnv('NEXT_PUBLIC_GENFEED_CLOUD', undefined);
    cached.clear();
    const module = await Test.createTestingModule({
      controllers: [
        BillingAccountsController,
        CostReportingController,
        CreatorEarningsController,
        CreditsController,
      ],
      providers: [
        { provide: ApiKeysService, useValue: apiKeysService },
        ApiKeyAuthGuard,
        {
          provide: BetterAuthGuard,
          useValue: {
            canActivate: () => {
              throw new UnauthorizedException();
            },
          },
        },
        { provide: PrismaService, useValue: {} },
        {
          provide: CreditTransactionsService,
          useValue: {
            getBalanceMetrics: async () => ({ currentBalance: 88 }),
            getLastPurchaseBaseline: async () => ({ currentBalance: 88 }),
            getOrganizationTransactions: async () => [],
            getUsageMetrics: async () => USAGE,
          },
        },
        { provide: TopbarBalancesService, useValue: {} },
        { provide: CostReportingService, useValue: {} },
        { provide: CreatorEarningsService, useValue: {} },
        { provide: BillingAccountsService, useValue: {} },
        { provide: BillingAccountMigrationService, useValue: {} },
        { provide: CacheService, useValue: cacheService },
        {
          provide: LoggerService,
          useValue: {
            debug: () => undefined,
            error: () => undefined,
            log: () => undefined,
            warn: () => undefined,
          },
        },
        {
          provide: RequestContextMiddleware,
          useValue: { hydrate: async () => undefined },
        },
        { provide: APP_GUARD, useClass: CombinedAuthGuard },
        { provide: APP_INTERCEPTOR, useClass: RedisCacheInterceptor },
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllEnvs();
  });

  it.each(REFUSED_ROUTES)('refuses a brand-limited key on %s', async (path) => {
    const response = await get(path, 'gf_test_restricted');

    expect(response.status).toBe(403);
    expect(response.body.message).toContain('limited to certain brands');
    expect(response.body.message).toContain('unrestricted key');
  });

  it('serves the credit ledger to an unrestricted key', async () => {
    const response = await get('/credits/transactions', 'gf_test_open');

    expect(response.status).toBe(200);
  });

  it('gives a brand-limited key the balance with no usage figures', async () => {
    const open = await get('/credits/usage', 'gf_test_open');
    const restricted = await get('/credits/usage', 'gf_test_restricted');
    const openAgain = await get('/credits/usage', 'gf_test_open');

    expect(open.body.data.attributes).toEqual(USAGE);
    expect(restricted.status).toBe(200);
    expect(restricted.body.data.attributes).toEqual({ currentBalance: 88 });
    expect(openAgain.body.data.attributes).toEqual(USAGE);
  });
});
