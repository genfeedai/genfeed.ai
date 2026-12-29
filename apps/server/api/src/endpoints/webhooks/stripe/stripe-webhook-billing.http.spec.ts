import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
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
import { HttpExceptionFilter } from '@api/helpers/filters/http-exception/http-exception.filter';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { SET_OWNED_CLAIM_VALUE_SCRIPT } from '@api/services/cache/cache-claim-scripts';
import { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { selectSoftwareSubscriptionItem } from '@api/services/integrations/stripe/services/stripe-software-item.util';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { SystemEventsService } from '@api/services/system-events/system-events.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { SubscriptionTier } from '@genfeedai/contracts';
import { SUBSCRIPTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config')>()),
  isSelfHostedDeployment: () => false,
}));

type Row = Record<string, unknown>;
type LogEntry = [string, Row | undefined];

const SUBSCRIPTION: Row = {
  billingAccountId: null,
  customerId: 'customer_1',
  id: 'db_sub',
  isDeleted: false,
  organizationId: 'org_1',
  stripeSubscriptionId: null,
  userId: 'user_1',
};
const CUSTOMER: Row = {
  billingAccountId: null,
  id: 'customer_1',
  isDeleted: false,
  organizationId: 'org_1',
  stripeCustomerId: 'cus_1',
};
// The identity fields the persist guard pins on the subscription row itself.
const GUARDED = [
  'billingAccountId',
  'customerId',
  'id',
  'isDeleted',
  'organizationId',
  'stripeSubscriptionId',
];
const created = {
  cancel_at_period_end: false,
  customer: { id: 'cus_1' },
  id: 'sub_1',
  items: { data: [{ price: { id: 'price_1' } }] },
  status: 'active',
};
const renewal = (object: Row) => ({
  data: {
    object: {
      billing_reason: 'subscription_cycle',
      customer: 'cus_1',
      ...object,
    },
  },
  id: 'evt_invoice',
  type: 'invoice.paid',
});

const scalarMatch = (row: Row, where: Row, keys = Object.keys(where)) =>
  keys.every((key) => row[key] === where[key]);

describe('Stripe billing HTTP composition', () => {
  // Stored rows, the delivered event and every effect a delivery can leave.
  let subscription: Row;
  let customer: Row;
  let event: Row;
  let isAccountMissing: boolean;
  let forcedUpdateCounts: number[];
  let concurrentMove: Row | undefined;
  let concurrentCustomerMove: Row | undefined;
  let resolvableTier: SubscriptionTier | null;
  let reconciled: Row[];
  let synced: unknown[];
  let tierUpdates: unknown[];
  let warnings: LogEntry[];
  let errors: LogEntry[];
  let claimedKeys: Map<string, string>;
  let releasedKeys: string[];
  let app: INestApplication;

  const deliver = () =>
    request(app.getHttpServer()).post('/webhooks/stripe/callback').send({});

  beforeEach(async () => {
    subscription = { ...SUBSCRIPTION };
    customer = { ...CUSTOMER };
    event = {
      data: { object: created },
      id: 'evt_1',
      type: 'customer.subscription.created',
    };
    isAccountMissing = false;
    forcedUpdateCounts = [];
    concurrentMove = undefined;
    concurrentCustomerMove = undefined;
    resolvableTier = null;
    reconciled = [];
    synced = [];
    tierUpdates = [];
    warnings = [];
    errors = [];
    claimedKeys = new Map();
    releasedKeys = [];

    const logger = createMockLogger({
      error: (message: string, context?: Row) => {
        errors.push([message, context]);
      },
      warn: (message: string, context?: Row) => {
        warnings.push([message, context]);
      },
    });
    const prisma = {
      customer: {
        findFirst: async ({ where }: { where: Row }) =>
          scalarMatch(customer, where) ? { ...customer } : null,
        findMany: async ({ where }: { where: Row }) =>
          scalarMatch(customer, where) ? [{ ...customer }] : [],
      },
      subscription: {
        findMany: async ({ where }: { where: Row }) =>
          scalarMatch(subscription, where) ? [{ ...subscription }] : [],
        updateMany: async ({ data, where }: { data: Row; where: Row }) => {
          if (concurrentMove) {
            Object.assign(subscription, concurrentMove);
            concurrentMove = undefined;
          }
          if (concurrentCustomerMove) {
            Object.assign(customer, concurrentCustomerMove);
            concurrentCustomerMove = undefined;
          }
          const forced = forcedUpdateCounts.shift();
          if (forced !== undefined) return { count: forced };
          if (!scalarMatch(subscription, where, GUARDED)) return { count: 0 };
          // The related customer row must still be the one `resolve` read.
          if (!scalarMatch(customer, (where.customer as { is: Row }).is)) {
            return { count: 0 };
          }
          Object.assign(subscription, data);
          return { count: 1 };
        },
      },
    };
    // Redis SET NX claims an event id and a promote or release only succeeds
    // for the delivery that owns the claim.
    const publisher = {
      eval: async (script: string, _keyCount: number, ...args: unknown[]) => {
        if (script === SET_OWNED_CLAIM_VALUE_SCRIPT) {
          const [claimKey, resultKey, token, value] = args as string[];
          if (claimedKeys.get(claimKey) !== token) return 0;
          claimedKeys.set(resultKey, value);
          return 1;
        }
        const [claimKey, token] = args as string[];
        if (claimedKeys.get(claimKey) !== token) return 0;
        releasedKeys.push(claimKey);
        claimedKeys.delete(claimKey);
        return 1;
      },
      get: async (key: string) => claimedKeys.get(key) ?? null,
      set: async (key: string, value: string) => {
        if (claimedKeys.has(key)) return null;
        claimedKeys.set(key, value);
        return 'OK';
      },
    };
    const support = {
      notifyOperatorOfBillingEvent: async () => undefined,
      recordProcessingFee: async () => undefined,
      recordRevenueEvent: async () => undefined,
      resolveSubscriptionPlan: () => 'monthly',
      resolveTierFromPriceId: () => resolvableTier,
      softwareItem: selectSoftwareSubscriptionItem,
      updateOrganizationTierAndModels: async (...args: unknown[]) => {
        tierUpdates.push(args);
      },
    };

    const module = await Test.createTestingModule({
      controllers: [StripeWebhookController],
      providers: [
        {
          provide: SystemEventsService,
          useValue: { recordStripeEvent: async () => undefined },
        },
        StripeWebhookService,
        StripeSubscriptionWebhookHandler,
        StripeInvoiceWebhookHandler,
        StripeWebhookBillingService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: BillingAccountsService,
          useValue: {
            resolveForOrganization: async () => {
              if (isAccountMissing) {
                isAccountMissing = false;
                return null;
              }
              return { id: 'ba_1', isDeleted: false, stripeCustomerId: null };
            },
          },
        },
        { provide: LoggerService, useValue: logger },
        { provide: RedisService, useValue: { getPublisher: () => publisher } },
        {
          provide: StripeService,
          useValue: { constructWebhookEvent: async () => event },
        },
        {
          provide: SUBSCRIPTIONS_SERVICE,
          useValue: {
            syncSubscriptionState: async (...args: unknown[]) => {
              synced.push(args);
            },
          },
        },
        {
          provide: StripeSubscriptionCreditReconcilerService,
          useValue: {
            reconcile: async (input: Row) => {
              reconciled.push(input);
            },
          },
        },
        { provide: StripeWebhookSupportService, useValue: support },
        { provide: UsersService, useValue: { findOne: async () => null } },
        { provide: LifecycleEmailService, useValue: {} },
        { provide: AccessBootstrapCacheService, useValue: {} },
        {
          provide: StripePaymentWebhookHandler,
          useValue: { applyEarlierReversals: async () => undefined },
        },
        ...[
          EventFulfilmentService,
          StripeCheckoutWebhookHandler,
          StripeCustomerWebhookHandler,
        ].map((provide) => ({ provide, useValue: {} })),
      ],
    })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.useGlobalFilters(
      new HttpExceptionFilter(
        logger,
        asConfigService({
          get: () => 'development',
        }),
      ),
    );
    await app.init();
    await app.listen(0, '127.0.0.1');
  });
  afterEach(async () => {
    await app.close();
  });

  const metadata = {
    billing_account_type: 'organization',
    billing_organization_id: 'org_1',
  };

  it.each([
    ['customer.subscription.created', { ...created, metadata }],
    [
      'invoice.paid',
      {
        billing_reason: 'subscription_cycle',
        customer: 'cus_1',
        id: 'in_production',
        parent: { subscription_details: { metadata, subscription: 'sub_1' } },
      },
    ],
  ])(
    'accepts production checkout metadata in real %s composition',
    async (type, object) => {
      event = { data: { object }, id: 'evt_production', type };

      await deliver().expect(200);

      expect(subscription.stripeSubscriptionId).toBe('sub_1');
      expect(reconciled).toEqual([
        expect.objectContaining({ billingAccountId: 'ba_1' }),
      ]);
      expect(warnings).toEqual([]);
      expect(errors).toEqual([]);
    },
  );

  it('returns one classified warning and 503, releases the claimed key, and retries after repair', async () => {
    isAccountMissing = true;

    const response = await deliver();

    expect(response.status).toBe(503);
    expect(response.body).toEqual({
      errors: [
        {
          code: 'identity_missing',
          detail: 'Stripe webhook billing reconciliation unavailable',
          status: '503',
          title: 'Service Unavailable',
        },
      ],
    });
    expect(warnings).toEqual([
      [
        expect.any(String),
        {
          code: 'identity_missing',
          errorName: 'StripeWebhookBillingError',
          eventId: 'evt_1',
          eventType: 'customer.subscription.created',
          kind: 'BILLING',
        },
      ],
    ]);
    expect(errors).toEqual([]);
    expect(releasedKeys).toEqual(['stripe:webhook:evt_1']);
    expect(subscription).toEqual(SUBSCRIPTION);
    expect(reconciled).toEqual([]);

    await deliver().expect(200);
    await deliver().expect(200);

    expect(subscription.stripeSubscriptionId).toBe('sub_1');
    expect(reconciled).toHaveLength(1);
  });

  it.each([
    [
      'a concurrent delivery moved the identity between resolve and persist',
      { stripeSubscriptionId: 'sub_1' },
      undefined,
      [],
    ],
    [
      'the related customer moved to a billing account between resolve and persist',
      undefined,
      { billingAccountId: 'ba_1' },
      [],
    ],
    ['the guard matched more than one row', undefined, undefined, [2]],
  ])(
    'stops every dependent write, returns 503 and completes on redelivery when %s',
    async (_case, move, customerMove, counts) => {
      resolvableTier = SubscriptionTier.PRO;
      concurrentMove = move;
      concurrentCustomerMove = customerMove;
      forcedUpdateCounts = counts;

      const response = await deliver();

      expect(response.status).toBe(503);
      expect(response.body.errors[0].code).toBe('identity_stale');
      expect(synced).toEqual([]);
      expect(tierUpdates).toEqual([]);
      expect(reconciled).toEqual([]);
      expect(warnings).toEqual([
        [
          expect.stringContaining('webhook billing rejected'),
          expect.objectContaining({
            code: 'identity_stale',
            eventId: 'evt_1',
            kind: 'BILLING',
          }),
        ],
      ]);
      expect(errors).toEqual([]);
      // The key is released so Stripe's redelivery re-resolves against the
      // updated row and completes the write.
      expect(releasedKeys).toEqual(['stripe:webhook:evt_1']);

      await deliver().expect(200);

      expect(subscription.stripeSubscriptionId).toBe('sub_1');
      expect(reconciled).toHaveLength(1);
      // The tier is written once, on the delivery that persisted the identity.
      expect(tierUpdates).toEqual([
        ['org_1', SubscriptionTier.PRO, expect.any(String)],
      ]);
    },
  );

  it('writes the resolvable tier once when a duplicate delivery is acknowledged', async () => {
    resolvableTier = SubscriptionTier.PRO;

    await deliver().expect(200);
    await deliver().expect(200);

    expect(tierUpdates).toEqual([
      ['org_1', SubscriptionTier.PRO, expect.any(String)],
    ]);
  });

  it.each([undefined, '', ' '])(
    'acknowledges invalid renewal invoice id %j without writes or a retry loop',
    async (id) => {
      event = renewal({
        id,
        parent: { subscription_details: { subscription: 'sub_1' } },
      });

      await deliver().expect(200);

      expect(subscription).toEqual(SUBSCRIPTION);
      expect(reconciled).toEqual([]);
      expect(warnings).toEqual([
        [
          expect.stringContaining('webhook billing acknowledged'),
          expect.objectContaining({ code: 'invalid_payload' }),
        ],
      ]);
      expect(errors).toEqual([]);
      expect(releasedKeys).toEqual([]);
    },
  );

  it('warns and acknowledges a subscription_cycle invoice with no subscription id', async () => {
    event = renewal({ id: 'in_no_subscription' });

    await deliver().expect(200);

    expect(subscription).toEqual(SUBSCRIPTION);
    expect(reconciled).toEqual([]);
    expect(warnings).toEqual([
      [
        expect.stringContaining('invoice carries no subscription id'),
        {
          billingReason: 'subscription_cycle',
          invoiceId: 'in_no_subscription',
        },
      ],
    ]);
    expect(errors).toEqual([]);
    expect(releasedKeys).toEqual([]);
  });

  it('treats null invoice period boundaries as absent instead of rejecting the payload', async () => {
    event = renewal({
      id: 'in_null_period',
      parent: { subscription_details: { subscription: 'sub_1' } },
      period_end: null,
      period_start: null,
    });

    await deliver().expect(200);

    expect(reconciled).toHaveLength(1);
    expect(reconciled[0]).toMatchObject({
      billingAccountId: 'ba_1',
      invoiceId: 'in_null_period',
    });
    expect(reconciled[0]).not.toHaveProperty('periodEnd');
    expect(reconciled[0]).not.toHaveProperty('periodStart');
    expect(warnings).toEqual([]);
    expect(errors).toEqual([]);
  });
});
