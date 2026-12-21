/**
 * Real-backend proof of the Stripe subscription -> credit-grant money path
 * (#1398, linking #334).
 *
 * Unlike a mocked Stripe flow, this spec:
 *  - Constructs a REAL Stripe webhook signature via the real Stripe SDK
 *    (`stripe.webhooks.generateTestHeaderString` / `constructEventAsync`) and
 *    invokes `StripeWebhookController.handleStripe` directly with the raw,
 *    signed payload — the same code path production traffic takes.
 *  - Writes to and reads from a REAL Postgres database via `PrismaService`
 *    (through `E2ETestModule.forRoot`), asserting on real `creditTransaction`
 *    / `creditBalance` rows.
 *
 * It proves two layers of webhook idempotency:
 *  1. Redis-level: replaying the identical Stripe event id is a no-op
 *     (`stripe:webhook:<event.id>` SET NX guard in the controller).
 *  2. Postgres-level: Stripe redelivering the SAME invoice under a NEW event
 *     id (e.g. a dashboard "Resend" or a retry after the 24h Redis TTL
 *     expires) must not double-grant credits. This is enforced by
 *     `StripeWebhookSupportService#hasSubscriptionCreditGrant`,
 *     keyed on a `referenceId`/`referenceType` persisted on the credit
 *     transaction row.
 *
 * Monthly and yearly plans share one path: every paid period resets the plan
 * credits through `CreditsUtilsService#resetOrganizationCredits`, which
 * persists that reference on its RESET row.
 */

// Allow skipping this file when the Prisma DB is not available
// Set SKIP_PRISMA_DB=true to skip all tests in this file
type SkippableSuiteFn = (name: string, fn: () => void | Promise<void>) => void;
type SkippableSuite = SkippableSuiteFn & { skip?: SkippableSuiteFn };
interface GlobalWithTestOverrides {
  describe: SkippableSuiteFn;
  it: SkippableSuiteFn;
  test: SkippableSuiteFn;
}

if (process.env.SKIP_PRISMA_DB === 'true') {
  const g = global as unknown as GlobalWithTestOverrides;
  const originalDescribe = describe as unknown as SkippableSuite;
  const originalIt = it as unknown as SkippableSuite;
  g.describe = (name, fn) =>
    originalDescribe.skip
      ? originalDescribe.skip(name, fn)
      : describe(name, fn);
  g.it = (name, fn) =>
    originalIt.skip ? originalIt.skip(name, fn) : it(name, fn);
  g.test = g.it;
}

import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { planEndMetadata } from '@api/collections/credits/services/plan-credit-share.util';
import { SeatRetentionService } from '@api/collections/members/services/seat-retention.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { SubscriptionCreditGrantService } from '@api/common/subscriptions/subscription-credit-grant.service';
import { StripeCheckoutWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-checkout-webhook.handler';
import { StripeCustomerWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-customer-webhook.handler';
import { StripeInvoiceWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-invoice-webhook.handler';
import { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import { StripeSubscriptionCreditReconcilerService } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-credit-reconciler.service';
import { StripeSubscriptionWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-subscription-webhook.handler';
import { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import { StripeWebhookBillingService } from '@api/endpoints/webhooks/stripe/stripe-webhook-billing.service';
import { StripeWebhookController } from '@api/endpoints/webhooks/stripe/webhooks.stripe.controller';
import { StripeWebhookService } from '@api/endpoints/webhooks/stripe/webhooks.stripe.service';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import {
  RELEASE_OWNED_CLAIM_SCRIPT,
  SET_OWNED_CLAIM_VALUE_SCRIPT,
} from '@api/services/cache/cache-claim-scripts';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { StripePaymentRevenueReferenceService } from '@api/services/integrations/stripe/services/stripe-payment-revenue-reference.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import { SystemEventsService } from '@api/services/system-events/system-events.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createTestBrand,
  createTestMember,
  createTestOrganization,
  generateIdString,
} from '@api-test/e2e/e2e-test.utils';
import type { TestDatabaseHelper } from '@api-test/e2e-test.module';
import {
  createTestDatabaseHelper,
  E2ETestModule,
} from '@api-test/e2e-test.module';
import { runtimeSettingsMock } from '@api-test/helpers/runtime-settings.mock';
import {
  CreditTransactionCategory,
  SubscriptionPlan,
} from '@genfeedai/contracts';
import type {
  ISubscriptionFindOneFilter,
  ISubscriptionOssReadModel,
  ISubscriptionsService,
} from '@genfeedai/contracts/interfaces/billing';
import { SUBSCRIPTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import { TIER_INCLUDED_MONTHLY_CREDITS } from '@genfeedai/pricing';
import { ConfigService } from '@libs/config/config.service';
import { RedisService } from '@libs/redis/redis.service';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Test, type TestingModule } from '@nestjs/testing';
import type { Request } from 'express';

vi.mock('@genfeedai/config/deployment', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@genfeedai/config/deployment')>();
  return {
    ...actual,
    isSelfHostedDeployment: () => false,
  };
});

const STRIPE_WEBHOOK_SECRET = 'whsec_test_stripe_webhook_credit_grant_e2e';
const SCALE_MONTHLY_PRICE_ID = 'price_e2escalemonthly';
const SCALE_YEARLY_PRICE_ID = 'price_e2escaleyearly';
const SUBSCRIPTION_CREDIT_REFERENCE_TYPE = 'stripe-invoice:subscription-grant';

const createRedisPublisherDouble = () => {
  const store = new Map<string, string>();
  return {
    del: vi.fn(async (key: string): Promise<number> => {
      return store.delete(key) ? 1 : 0;
    }),
    get: vi.fn(async (key: string): Promise<string | null> => {
      return store.get(key) ?? null;
    }),
    // The two owned-claim scripts the webhook controller runs, in memory.
    eval: vi.fn(
      async (
        script: string,
        _keyCount: number,
        ...args: (string | number)[]
      ): Promise<number> => {
        if (script === SET_OWNED_CLAIM_VALUE_SCRIPT) {
          const [claimKey, resultKey, token, value] = args as string[];
          if (store.get(claimKey) !== token) {
            return 0;
          }
          store.set(resultKey, value);
          return 1;
        }
        if (script === RELEASE_OWNED_CLAIM_SCRIPT) {
          const [claimKey, token] = args as string[];
          if (store.get(claimKey) !== token) {
            return 0;
          }
          store.delete(claimKey);
          return 1;
        }
        throw new Error('Unexpected Redis script in the Stripe webhook spec');
      },
    ),
    set: vi.fn(
      async (
        key: string,
        value: string,
        _ex: 'EX',
        _ttl: number,
        nx: 'NX',
      ): Promise<'OK' | null> => {
        if (nx === 'NX' && store.has(key)) {
          return null;
        }
        store.set(key, value);
        return 'OK';
      },
    ),
  };
};

const buildSubscriptionsServiceStub = (
  subscriptionsById: Map<string, ISubscriptionOssReadModel>,
): ISubscriptionsService => ({
  createForOrganization: vi.fn(async () => {
    throw new Error('createForOrganization is not exercised by this spec');
  }),
  findAll: vi.fn(async () => ({ docs: [], total: 0, totalDocs: 0 })),
  findByOrganizationId: vi.fn(async () => null),
  findByStripeCustomerId: vi.fn(async () => null),
  findOne: vi.fn(async (filter: ISubscriptionFindOneFilter) => {
    if (!filter.stripeSubscriptionId) {
      return null;
    }
    return subscriptionsById.get(filter.stripeSubscriptionId) ?? null;
  }),
  patch: vi.fn(async (id: string, data: unknown) => {
    for (const subscription of subscriptionsById.values()) {
      if (String(subscription.id) === id) {
        Object.assign(subscription, data as Record<string, unknown>);
        return subscription;
      }
    }
    return null;
  }),
  syncSubscriptionState: vi.fn(async () => undefined),
  syncWithStripe: vi.fn(
    async (subscription: ISubscriptionOssReadModel) => subscription,
  ),
});

const resolveScaleGrantCredits = (
  plan: string | null | undefined,
  stripePriceId?: string | null,
): number | null => {
  if (
    plan === SubscriptionPlan.MONTHLY &&
    stripePriceId === SCALE_MONTHLY_PRICE_ID
  ) {
    return TIER_INCLUDED_MONTHLY_CREDITS.scale;
  }
  if (
    plan === SubscriptionPlan.YEARLY &&
    stripePriceId === SCALE_YEARLY_PRICE_ID
  ) {
    return TIER_INCLUDED_MONTHLY_CREDITS.scale * 12;
  }
  return null;
};

// The weekly usage limit is off here, so a grant is the whole paid period,
// stamped with the period's end like the real service.
const buildCreditGrantServiceStub = () =>
  ({
    logUnresolvedGrant: vi.fn(),
    resolvePlanGrant: vi.fn(
      async ({
        period,
        plan,
        stripePriceId,
      }: Parameters<SubscriptionCreditGrantService['resolvePlanGrant']>[0]) => {
        const credits = resolveScaleGrantCredits(plan, stripePriceId);
        if (!credits) {
          return null;
        }
        return {
          credits,
          metadata:
            period && period.end > period.start
              ? planEndMetadata(period.end)
              : {},
        };
      },
    ),
    resolveTierFromPriceId: vi.fn(() => null),
  }) satisfies Pick<
    SubscriptionCreditGrantService,
    'logUnresolvedGrant' | 'resolvePlanGrant' | 'resolveTierFromPriceId'
  >;

const buildInvoicePaidEventPayload = (params: {
  eventId: string;
  invoiceId: string;
  stripeSubscriptionId: string;
}): string =>
  JSON.stringify({
    api_version: '2026-11-18.endive',
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        billing_reason: 'subscription_cycle',
        customer: `cus_${params.stripeSubscriptionId}`,
        id: params.invoiceId,
        metadata: {},
        object: 'invoice',
        parent: {
          subscription_details: {
            subscription: params.stripeSubscriptionId,
          },
        },
      },
    },
    id: params.eventId,
    livemode: false,
    object: 'event',
    pending_webhooks: 0,
    request: { id: null, idempotency_key: null },
    type: 'invoice.paid',
  });

describe('Stripe webhook subscription credit grant (#1398 real-backend E2E)', () => {
  let moduleRef: TestingModule;
  let dbHelper: TestDatabaseHelper;
  let controller: StripeWebhookController;
  let stripeService: StripeService;
  let prisma: PrismaService;
  let webhookSecret: string;
  let redisPublisherDouble: ReturnType<typeof createRedisPublisherDouble>;
  let billingAccountsService: BillingAccountsService;
  let subscriptionsById: Map<string, ISubscriptionOssReadModel>;
  const recordStripeEvent = vi.fn().mockResolvedValue(undefined);

  beforeAll(async () => {
    redisPublisherDouble = createRedisPublisherDouble();
    subscriptionsById = new Map();

    const moduleConfig = await E2ETestModule.forRoot({
      configOverrides: {
        STRIPE_SECRET_KEY: 'sk_test_stripe_webhook_credit_grant_e2e',
        STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY: SCALE_MONTHLY_PRICE_ID,
        STRIPE_WEBHOOK_SIGNING_SECRET: STRIPE_WEBHOOK_SECRET,
      },
      controllers: [StripeWebhookController],
      providers: [
        {
          provide: SystemEventsService,
          useValue: { recordStripeEvent },
        },
        StripeService,
        StripePaymentRevenueReferenceService,
        {
          provide: SubscriptionCreditGrantService,
          useFactory: buildCreditGrantServiceStub,
        },
        StripeWebhookService,
        {
          provide: EventFulfilmentService,
          useValue: { handleCheckoutCompleted: vi.fn() },
        },
        StripeInvoiceWebhookHandler,
        StripeSubscriptionCreditReconcilerService,
        StripeWebhookSupportService,
        {
          provide: SeatRetentionService,
          useValue: { apply: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: PlatformSettingsService,
          useValue: runtimeSettingsMock(),
        },
        CreditsUtilsService,
        CreditBalanceService,
        CreditTransactionsService,
        TransactionUtil,
        {
          provide: RedisService,
          useValue: { getPublisher: () => redisPublisherDouble },
        },
        StripeSubscriptionWebhookHandler,
        { provide: LifecycleEmailService, useValue: {} },
        { provide: StripeCheckoutWebhookHandler, useValue: {} },
        { provide: StripeCustomerWebhookHandler, useValue: {} },
        {
          provide: StripePaymentWebhookHandler,
          useValue: { applyEarlierReversals: async () => undefined },
        },
        {
          provide: SUBSCRIPTIONS_SERVICE,
          useValue: buildSubscriptionsServiceStub(subscriptionsById),
        },
        StripeWebhookBillingService,
        {
          provide: UsersService,
          useValue: {
            findOne: vi.fn().mockResolvedValue(null),
            patch: vi.fn().mockResolvedValue(null),
          },
        },
        {
          provide: AccessBootstrapCacheService,
          useValue: {
            invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
            invalidateForUser: vi.fn().mockResolvedValue(undefined),
          },
        },
        // The real recorder writes the revenue alert to the outbox in the
        // ledger transaction; only the post-commit transport is stubbed.
        ActivityRecorderService,
        {
          provide: WorkflowNotificationQueueService,
          useValue: { enqueue: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: OrganizationSettingsService,
          useValue: {
            findOne: vi.fn().mockResolvedValue(null),
            findOneSelect: vi.fn().mockResolvedValue(null),
            patch: vi.fn().mockResolvedValue(null),
          },
        },
        {
          provide: OrganizationsService,
          useValue: { findOne: vi.fn().mockResolvedValue(null) },
        },
        {
          provide: RequestContextCacheService,
          useValue: {
            invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
            invalidateForUser: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: NotificationsPublisherService,
          useValue: {
            emit: vi.fn().mockResolvedValue(undefined),
            publishInboxUpdate: vi.fn().mockResolvedValue(undefined),
          },
        },
        {
          provide: CacheInvalidationService,
          useValue: { invalidate: vi.fn().mockResolvedValue(undefined) },
        },
        {
          provide: EventEmitter2,
          useValue: { emit: vi.fn(), emitAsync: vi.fn().mockResolvedValue([]) },
        },
      ],
      useMockGuards: false,
    });

    moduleRef = await Test.createTestingModule({
      imports: [moduleConfig],
    }).compile();

    dbHelper = createTestDatabaseHelper(moduleRef);
    billingAccountsService = moduleRef.get(BillingAccountsService);
    controller = moduleRef.get(StripeWebhookController);
    stripeService = moduleRef.get(StripeService);
    prisma = moduleRef.get(PrismaService);
    webhookSecret = moduleRef
      .get(ConfigService)
      .get('STRIPE_WEBHOOK_SIGNING_SECRET') as string;
  });

  afterAll(async () => {
    await moduleRef?.close();
  });

  beforeEach(async () => {
    recordStripeEvent.mockReset().mockResolvedValue(undefined);
    await dbHelper.clearDatabase();
    subscriptionsById.clear();
  });

  const signAndBuildRequest = (payload: string): Request => {
    const signature = stripeService.stripe.webhooks.generateTestHeaderString({
      payload,
      secret: webhookSecret,
    });
    return {
      body: payload,
      headers: { 'stripe-signature': signature },
    } as unknown as Request;
  };

  const seedOrganizationWithSubscription = async (params: {
    plan: SubscriptionPlan;
    stripeSubscriptionId: string;
  }) => {
    const organizationId = generateIdString();
    const userId = generateIdString();
    const brandId = generateIdString();
    const organization = createTestOrganization({
      id: organizationId,
      label: `Test Org ${params.plan} ${organizationId}`,
      userId,
    });

    await dbHelper.seedCollection('organizations', [organization]);
    // currentBrandId is a required per-member invariant (#5219) -- every
    // seeded org needs a real brand for its member row to reference.
    await dbHelper.seedCollection('brands', [
      createTestBrand({ id: brandId, organizationId, userId }),
    ]);
    await dbHelper.seedCollection('members', [
      createTestMember({
        currentBrandId: brandId,
        organizationId,
        roleId: 'owner',
        userId,
      }),
    ]);
    await billingAccountsService.ensureForOrganization({
      organizationId,
      userId,
    });

    const subscription: ISubscriptionOssReadModel = {
      cancelAtPeriodEnd: false,
      id: generateIdString(),
      isDeleted: false,
      organizationId,
      plan: params.plan,
      status: 'active',
      stripePriceId:
        params.plan === SubscriptionPlan.YEARLY
          ? SCALE_YEARLY_PRICE_ID
          : SCALE_MONTHLY_PRICE_ID,
      stripeSubscriptionId: params.stripeSubscriptionId,
      userId,
    };
    const account =
      await billingAccountsService.resolveForOrganization(organizationId);
    const customer = await prisma.customer.create({
      data: {
        organizationId,
        billingAccountId: account.id,
        stripeCustomerId: `cus_${params.stripeSubscriptionId}`,
      },
    });
    await prisma.subscription.create({
      data: {
        id: String(subscription.id),
        organizationId,
        userId,
        customerId: customer.id,
        billingAccountId: account.id,
        stripeSubscriptionId: params.stripeSubscriptionId,
        stripePriceId: subscription.stripePriceId,
        plan: params.plan,
        status: 'ACTIVE',
      },
    });
    subscriptionsById.set(params.stripeSubscriptionId, subscription);

    return { organizationId, subscription };
  };

  it.each([
    'organization-account',
    'account-deleted',
    'customer-deleted',
    'subscription-deleted',
  ])(
    'rejects persistence after %s changes between resolve and write',
    async (change) => {
      const stripeSubscriptionId = `sub_${generateIdString()}`;
      const { organizationId, subscription } =
        await seedOrganizationWithSubscription({
          plan: SubscriptionPlan.MONTHLY,
          stripeSubscriptionId,
        });
      const billing = moduleRef.get(StripeWebhookBillingService);
      const identity = await billing.resolve({
        customer: `cus_${stripeSubscriptionId}`,
        stripeSubscriptionId,
      });
      if (change === 'organization-account') {
        const replacement = await prisma.billingAccount.create({
          data: { label: 'Replacement' },
        });
        await prisma.organization.update({
          where: { id: organizationId },
          data: { billingAccountId: replacement.id },
        });
      } else if (change === 'account-deleted') {
        await prisma.billingAccount.update({
          where: { id: identity.billingAccountId },
          data: { isDeleted: true },
        });
      } else if (change === 'customer-deleted') {
        await prisma.customer.update({
          where: { id: identity.subscription.customerId as string },
          data: { isDeleted: true },
        });
      } else {
        await prisma.subscription.update({
          where: { id: String(subscription.id) },
          data: { isDeleted: true },
        });
      }
      // Every case here moves an identity field the guard pins, so the CAS
      // matches no row. That is a stale read, not a proven conflict: the
      // delivery is rejected as retryable so Stripe re-resolves against the
      // current rows instead of the write being acknowledged and dropped.
      await expect(
        billing.persist(identity, { status: 'TRIALING', stripeSubscriptionId }),
      ).rejects.toMatchObject({ code: 'identity_stale', isRetryable: true });
      expect(
        (
          await prisma.subscription.findUnique({
            where: { id: String(subscription.id) },
          })
        )?.status,
      ).toBe('ACTIVE');
      expect(
        await prisma.creditTransaction.count({ where: { organizationId } }),
      ).toBe(0);
    },
  );

  it.each([
    ['created-first', false],
    ['invoice-first', false],
    ['created-first', true],
    ['invoice-first', true],
  ])(
    'deduplicates initial grant across %s arrival order with production metadata=%s',
    async (order, hasProductionMetadata) => {
      const stripeSubscriptionId = `sub_${generateIdString()}`;
      const { organizationId, subscription } =
        await seedOrganizationWithSubscription({
          plan: SubscriptionPlan.MONTHLY,
          stripeSubscriptionId,
        });
      await prisma.subscription.update({
        where: { id: String(subscription.id) },
        data: { stripeSubscriptionId: null },
      });
      const invoiceEvent = JSON.parse(
        buildInvoicePaidEventPayload({
          eventId: `evt_${generateIdString()}`,
          invoiceId: `in_${generateIdString()}`,
          stripeSubscriptionId,
        }),
      );
      invoiceEvent.data.object.billing_reason = 'subscription_create';
      const metadata = hasProductionMetadata
        ? {
            billing_account_type: 'organization',
            billing_organization_id: organizationId,
          }
        : {};
      invoiceEvent.data.object.parent.subscription_details.metadata = metadata;
      const createdEvent = {
        ...invoiceEvent,
        id: `evt_${generateIdString()}`,
        type: 'customer.subscription.created',
        data: {
          object: {
            id: stripeSubscriptionId,
            metadata,
            customer: { id: `cus_${stripeSubscriptionId}` },
            status: 'active',
            cancel_at_period_end: false,
            items: {
              data: [
                {
                  price: {
                    id: SCALE_MONTHLY_PRICE_ID,
                    recurring: { interval: 'month' },
                  },
                },
              ],
            },
          },
        },
      };
      const events =
        order === 'created-first'
          ? [createdEvent, invoiceEvent]
          : [invoiceEvent, createdEvent];
      for (const event of [
        ...events,
        { ...invoiceEvent, id: `evt_${generateIdString()}` },
      ]) {
        await controller.handleStripe(
          signAndBuildRequest(JSON.stringify(event)),
        );
      }
      expect(
        await prisma.subscription.count({ where: { organizationId } }),
      ).toBe(1);
      expect(await prisma.customer.count({ where: { organizationId } })).toBe(
        1,
      );
      expect(
        await prisma.creditTransaction.count({
          where: {
            organizationId,
            referenceId: `stripe-subscription:${stripeSubscriptionId}`,
            referenceType: 'stripe-subscription:initial-grant',
          },
        }),
      ).toBe(1);
    },
  );

  it('retries a signed monthly invoice after recording fails without consuming idempotency or granting credits early', async () => {
    const stripeSubscriptionId = `sub_${generateIdString()}`;
    const { organizationId } = await seedOrganizationWithSubscription({
      plan: SubscriptionPlan.MONTHLY,
      stripeSubscriptionId,
    });
    const payload = buildInvoicePaidEventPayload({
      eventId: `evt_${generateIdString()}`,
      invoiceId: `in_${generateIdString()}`,
      stripeSubscriptionId,
    });
    const request = signAndBuildRequest(payload);
    const recorderError = new Error('Event recording unavailable');
    recordStripeEvent.mockRejectedValueOnce(recorderError);
    redisPublisherDouble.set.mockClear();

    await expect(controller.handleStripe(request)).rejects.toBe(recorderError);

    expect(
      await prisma.creditTransaction.count({
        where: { organizationId, isDeleted: false },
      }),
    ).toBe(0);
    expect(redisPublisherDouble.set).not.toHaveBeenCalled();

    await expect(controller.handleStripe(request)).resolves.toEqual({
      success: true,
    });

    expect(
      await prisma.creditTransaction.count({
        where: { organizationId, isDeleted: false },
      }),
    ).toBe(1);
    const balance = await prisma.creditBalance.findFirst({
      where: { organizationId, isDeleted: false },
    });
    expect(balance?.balance).toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
    expect(recordStripeEvent).toHaveBeenCalledTimes(2);
    expect(redisPublisherDouble.set).toHaveBeenCalledTimes(1);
  });

  it('processes a monthly invoice.paid webhook exactly once when the identical Stripe event is replayed (Redis-level idempotency)', async () => {
    const stripeSubscriptionId = `sub_${generateIdString()}`;
    const { organizationId } = await seedOrganizationWithSubscription({
      plan: SubscriptionPlan.MONTHLY,
      stripeSubscriptionId,
    });

    const eventId = `evt_${generateIdString()}`;
    const payload = buildInvoicePaidEventPayload({
      eventId,
      invoiceId: `in_${generateIdString()}`,
      stripeSubscriptionId,
    });

    const firstResult = await controller.handleStripe(
      signAndBuildRequest(payload),
    );
    const secondResult = await controller.handleStripe(
      signAndBuildRequest(payload),
    );

    expect(firstResult).toEqual({ success: true });
    expect(secondResult).toEqual({ success: true });
    expect(recordStripeEvent).toHaveBeenCalledTimes(2);
    expect(recordStripeEvent).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: eventId, type: 'invoice.paid' }),
    );
    expect(recordStripeEvent).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: eventId, type: 'invoice.paid' }),
    );

    const transactions = await prisma.creditTransaction.findMany({
      where: {
        isDeleted: false,
        organizationId,
        referenceType: SUBSCRIPTION_CREDIT_REFERENCE_TYPE,
      },
    });
    expect(transactions).toHaveLength(1);
    expect(transactions[0]?.category).toBe(CreditTransactionCategory.RESET);

    const balance = await prisma.creditBalance.findFirst({
      where: { isDeleted: false, organizationId },
    });
    expect(balance?.balance).toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
  });

  it('does not double-grant credits for a MONTHLY subscription when Stripe redelivers the same invoice under a NEW event id (Postgres-level dedup)', async () => {
    const stripeSubscriptionId = `sub_${generateIdString()}`;
    const { organizationId } = await seedOrganizationWithSubscription({
      plan: SubscriptionPlan.MONTHLY,
      stripeSubscriptionId,
    });
    const invoiceId = `in_${generateIdString()}`;

    const firstDelivery = buildInvoicePaidEventPayload({
      eventId: `evt_${generateIdString()}`,
      invoiceId,
      stripeSubscriptionId,
    });
    const redelivery = buildInvoicePaidEventPayload({
      eventId: `evt_${generateIdString()}`,
      invoiceId,
      stripeSubscriptionId,
    });

    await controller.handleStripe(signAndBuildRequest(firstDelivery));
    await controller.handleStripe(signAndBuildRequest(redelivery));

    const transactions = await prisma.creditTransaction.findMany({
      where: {
        isDeleted: false,
        organizationId,
        referenceType: SUBSCRIPTION_CREDIT_REFERENCE_TYPE,
      },
    });
    expect(transactions).toHaveLength(1);

    const balance = await prisma.creditBalance.findFirst({
      where: { isDeleted: false, organizationId },
    });
    expect(balance?.balance).toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale);
  });

  it('does not double-reset credits for a YEARLY subscription when Stripe redelivers the same invoice under a NEW event id (#1398 fix: Postgres-level dedup)', async () => {
    const stripeSubscriptionId = `sub_${generateIdString()}`;
    const { organizationId } = await seedOrganizationWithSubscription({
      plan: SubscriptionPlan.YEARLY,
      stripeSubscriptionId,
    });
    const invoiceId = `in_${generateIdString()}`;

    const firstDelivery = buildInvoicePaidEventPayload({
      eventId: `evt_${generateIdString()}`,
      invoiceId,
      stripeSubscriptionId,
    });
    const redelivery = buildInvoicePaidEventPayload({
      eventId: `evt_${generateIdString()}`,
      invoiceId,
      stripeSubscriptionId,
    });

    await controller.handleStripe(signAndBuildRequest(firstDelivery));
    await controller.handleStripe(signAndBuildRequest(redelivery));

    const transactions = await prisma.creditTransaction.findMany({
      where: {
        isDeleted: false,
        organizationId,
        referenceType: SUBSCRIPTION_CREDIT_REFERENCE_TYPE,
      },
    });
    // Before the #1398 fix, resetOrganizationCredits had no way to persist a
    // referenceId/referenceType, so hasSubscriptionCreditGrant could
    // never find this row and the redelivery would reset credits a second
    // time (the balance would still read the yearly grant either way, since RESET is
    // absolute — but a second RESET row, and re-running side effects like
    // markOrganizationAsHavingCredits/websocket emits, would still occur).
    // The transaction-count assertion is the real proof of dedup.
    expect(transactions).toHaveLength(1);
    expect(transactions[0]?.category).toBe(CreditTransactionCategory.RESET);
    expect(transactions[0]?.referenceId).toBe(`stripe-invoice:${invoiceId}`);

    const balance = await prisma.creditBalance.findFirst({
      where: { isDeleted: false, organizationId },
    });
    expect(balance?.balance).toBe(TIER_INCLUDED_MONTHLY_CREDITS.scale * 12);
  });
});
