const billing = vi.hoisted(() => ({
  isNeverPaid: (_organizationId: string): boolean => true,
}));
vi.mock(
  '@api/collections/credits/services/never-paid-state.util',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('@api/collections/credits/services/never-paid-state.util')
    >()),
    isPaidStartEnforced: () => true,
    readIsNeverPaid: async (_client: unknown, organizationId: string) =>
      billing.isNeverPaid(organizationId),
  }),
);
// Without this the Stripe client is not built at all.
vi.mock('@genfeedai/config/deployment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@genfeedai/config/deployment')>()),
  isSelfHostedDeployment: () => false,
}));

import { AgentSignupPaymentService } from '@api/agent-auth/services/agent-signup-payment.service';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import type { OrganizationsService } from '@api/collections/organizations/services/organizations.service';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { UserOnboardingCompletionService } from '@api/collections/users/services/user-onboarding-completion.service';
import { UsersService } from '@api/collections/users/services/users.service';
import type { UserAccessCacheService } from '@api/common/services/user-access-cache.service';
import { StripeCheckoutWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-checkout-webhook.handler';
import { RolesGuard } from '@api/helpers/guards/roles/roles.guard';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import type {
  IServerFunnelCaptureInput,
  ServerFunnelCaptureService,
} from '@api/services/analytics/server-funnel-capture.service';
import { StripeController } from '@api/services/integrations/stripe/controllers/stripe.controller';
import { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import { OrganizationBillingAccountService } from '@api/services/integrations/stripe/services/organization-billing-account.service';
import {
  type StripeCheckoutSession,
  StripeService,
} from '@api/services/integrations/stripe/services/stripe.service';
import { LifecycleEmailService } from '@api/services/lifecycle-emails/lifecycle-email.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  matchesWorldRow,
  stripeWebhookWorld,
  type WorldRow,
} from '@api-test/fixtures/stripe-webhook.world';
import { AGENT_SIGNUP_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { SUBSCRIPTIONS_SERVICE } from '@genfeedai/contracts/interfaces/billing';
import {
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
} from '@genfeedai/pricing';
import { StripeCheckoutSerializer } from '@genfeedai/serializers';
import { asConfigService } from '@libs/config/config.mock';
import { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { INestApplication } from '@nestjs/common';
import type { EventEmitter2 } from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import type { NextFunction, Request, Response } from 'express';
import type Stripe from 'stripe';
import request from 'supertest';

const APP_URL = 'https://app.example.com';
const PAYG_PRICE = 'price_payg';
const CUSTOMER = 'cus_1';
const ORGANIZATION_ID = 'cmorganization00000000001';
const OTHER_ORGANIZATION_ID = 'cmorganization00000000002';
const member = {
  emailAddresses: [{ emailAddress: 'member@example.com' }],
  id: 'user_1',
  organizationId: ORGANIZATION_ID,
  userId: 'user_1',
} as unknown as AuthenticatedUser;

/** What the onboarding's Pay $5 button hands the web client. */
const STARTER = {
  offer: ONBOARDING_STARTER_OFFER,
  organizationId: ORGANIZATION_ID,
  quantity: ONBOARDING_STARTER_PACK.credits,
  stripePriceId: PAYG_PRICE,
};

/**
 * The $5 checkout from the web request to the finished onboarding, on the real
 * serializer, validation, controller, Stripe service and webhook handler. Only
 * Stripe itself and the tables are in memory.
 */
async function openWorld() {
  const w = stripeWebhookWorld();
  w.organizations.set(ORGANIZATION_ID, 'Candle Studio');
  w.subscriptions.push({
    organizationId: ORGANIZATION_ID,
    stripeCustomerId: CUSTOMER,
    userId: 'user_1',
  });
  w.users.push({
    id: 'user_1',
    isDeleted: false,
    isOnboardingCompleted: false,
  });
  billing.isNeverPaid = (organizationId) =>
    !w.ledger.some((row) => row.organizationId === organizationId);

  const signup = {
    checkoutSessionId: null as string | null,
    expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
    id: 'signup_1',
    organizationId: ORGANIZATION_ID,
    paidAt: null as Date | null,
    userId: 'user_1',
  };
  const tables = {
    agentSignup: {
      findFirst: async ({ where }: { where: WorldRow }) =>
        matchesWorldRow(signup, where) ? { ...signup } : null,
      updateMany: async ({
        data,
        where,
      }: {
        data: object;
        where: WorldRow;
      }) => {
        if (!matchesWorldRow(signup, where)) return { count: 0 };
        Object.assign(signup, data);
        return { count: 1 };
      },
    },
    apiKey: { updateManyAndReturn: async () => [{ id: 'key_1' }] },
  };
  const prisma = asPrismaService({
    ...tables,
    $transaction: async (run: (tx: typeof tables) => Promise<unknown>) =>
      run(tables),
  });

  const config = asConfigService({
    get: (key: string) =>
      ({
        GENFEEDAI_APP_URL: APP_URL,
        STRIPE_PRICE_PAYG: PAYG_PRICE,
        STRIPE_SECRET_KEY: 'sk_test',
      })[key],
  });
  const stripe = new StripeService(config, createMockLogger());
  const sessions = new Map<string, StripeCheckoutSession>();
  vi.spyOn(stripe.stripe.checkout.sessions, 'create').mockImplementation(((
    params: Stripe.Checkout.SessionCreateParams,
  ) => {
    const id = `cs_${sessions.size + 1}`;
    // The credits price is one cent a credit.
    const amount = params.line_items?.[0]?.quantity ?? 0;
    const session = {
      amount_subtotal: amount,
      amount_total: amount,
      created: 1_800_000_000,
      currency: 'usd',
      customer: params.customer,
      expires_at: params.expires_at ?? 0,
      id,
      metadata: params.metadata,
      mode: params.mode,
      payment_intent: null,
      payment_status: 'unpaid',
      status: 'open',
      total_details: null,
      url: `https://checkout.stripe.com/c/pay/${id}`,
    } as unknown as StripeCheckoutSession;
    sessions.set(id, session);
    return Promise.resolve(session);
  }) as never);

  const checkoutCustomer = {
    resolveCustomer: async () => ({
      canManageBilling: true,
      stripeCustomerId: CUSTOMER,
    }),
  } as unknown as CheckoutCustomerService;
  const lifecycleEmails = {
    recordCheckoutCompleted: async () => undefined,
    recordCheckoutStarted: async () => undefined,
  } as unknown as LifecycleEmailService;
  const users = {
    findOne: w.collaborators.users.findOne,
    findOneSelect: w.collaborators.users.findOne,
    patchAll: async (where: WorldRow, data: WorldRow) => {
      const rows = w.users.filter((row) => matchesWorldRow(row, where));
      for (const row of rows) Object.assign(row, data);
      return { modifiedCount: rows.length };
    },
  } as unknown as UsersService;

  const moduleRef = await Test.createTestingModule({
    controllers: [StripeController],
    providers: [
      { provide: BillingAccountsService, useValue: {} },
      { provide: CheckoutCustomerService, useValue: checkoutCustomer },
      { provide: ConfigService, useValue: config },
      { provide: LifecycleEmailService, useValue: lifecycleEmails },
      { provide: LoggerService, useValue: createMockLogger() },
      { provide: OrganizationBillingAccountService, useValue: {} },
      { provide: PrismaService, useValue: prisma },
      { provide: StripeService, useValue: stripe },
      { provide: SUBSCRIPTIONS_SERVICE, useValue: {} },
      { provide: UsersService, useValue: users },
    ],
  })
    .overrideGuard(RolesGuard)
    .useValue({ canActivate: () => true })
    .compile();
  const app: INestApplication = moduleRef.createNestApplication();
  app.use((req: Request, _res: Response, next: NextFunction) => {
    Object.assign(req, { user: member });
    next();
  });
  app.useGlobalPipes(new ValidationPipe());
  await app.init();

  const unused = {} as never;
  const webhook = new StripeCheckoutWebhookHandler(
    w.collaborators.logger,
    { invalidateVerificationCache: async () => undefined } as never,
    unused,
    w.collaborators.subscriptions,
    w.collaborators.creditsUtils,
    unused,
    users,
    unused,
    unused,
    unused,
    w.collaborators.organizationSettings,
    prisma,
    w.collaborators.accessBootstrap,
    unused,
    unused,
    w.support,
    unused,
    lifecycleEmails,
    unused,
    { recordPaygPurchase: async () => undefined } as never,
  );

  const events: IServerFunnelCaptureInput[] = [];
  const completion = new UserOnboardingCompletionService(
    users,
    {
      invalidateAll: async () => undefined,
    } as unknown as UserAccessCacheService,
    { emitAsync: async () => [] } as unknown as EventEmitter2,
    { patch: async () => undefined } as unknown as OrganizationsService,
    {
      capture: async (event: IServerFunnelCaptureInput) => {
        events.push(event);
      },
    } as unknown as ServerFunnelCaptureService,
  );

  const agentPayments = new AgentSignupPaymentService(
    checkoutCustomer,
    config,
    {
      getFeatureSettingsState: async () => ({
        isResolved: true,
        settings: { flags: { [AGENT_SIGNUP_FEATURE_FLAG]: true } },
      }),
    } as unknown as PlatformSettingsService,
    prisma,
    stripe,
  );

  return {
    agentPayments,
    app,
    /** Sends a checkout the way the web app does: through its serializer. */
    checkout: (body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post('/services/stripe/checkout')
        .set('Origin', APP_URL)
        .send(StripeCheckoutSerializer.serialize(body)),
    completion,
    events,
    grants: () => w.ledger.map((row) => row.amount),
    /** Stripe takes the money and delivers the event. */
    pay: async (id: string) => {
      const session = sessions.get(id);
      if (!session) throw new Error(`No session ${id}`);
      Object.assign(session, { payment_status: 'paid', status: 'complete' });
      await webhook.handleCheckoutCompleted(session, 'test');
    },
    sessions,
    signup,
    users: w.users,
  };
}

describe('the $5 checkout, from the request to the finished onboarding', () => {
  let world: Awaited<ReturnType<typeof openWorld>>;

  beforeEach(async () => {
    world = await openWorld();
  });

  afterEach(async () => {
    await world.app.close();
    vi.restoreAllMocks();
  });

  it('charges $5, grants 1,000 credits once and leaves the onboarding to finish once', async () => {
    const response = await world.checkout(STARTER);
    expect(response.body).not.toHaveProperty('message');
    expect(response.status).toBe(201);
    expect(world.sessions.get('cs_1')).toMatchObject({
      amount_subtotal: 500,
      metadata: {
        billing_organization_id: ORGANIZATION_ID,
        credits: '1000',
        offer: ONBOARDING_STARTER_OFFER,
      },
    });

    await world.pay('cs_1');
    await world.pay('cs_1');
    expect(world.grants()).toEqual([1_000]);
    // The first posts are written now: the person is not finished yet.
    expect(world.users[0]).toMatchObject({ isOnboardingCompleted: false });
    expect(world.events).toEqual([]);

    await world.completion.complete(member);
    await world.completion.complete(member);
    await world.pay('cs_1');
    expect(world.users[0]).toMatchObject({ isOnboardingCompleted: true });
    expect(world.events).toEqual([
      expect.objectContaining({
        distinctId: 'user_1',
        event: 'onboarding_completed',
      }),
    ]);
    expect(world.grants()).toEqual([1_000]);
  });

  it('grants 1,000 credits once when Checkout charges the start as €4.50', async () => {
    await world.checkout(STARTER).expect(201);
    // Stripe moves the session to euros once it knows where the buyer is.
    Object.assign(world.sessions.get('cs_1') ?? {}, {
      amount_subtotal: 450,
      amount_total: 450,
      currency: 'eur',
    });

    await world.pay('cs_1');
    await world.pay('cs_1');

    expect(world.grants()).toEqual([1_000]);
  });

  it('sells the offer at its own price whatever quantity the request names', async () => {
    await world.checkout({ ...STARTER, quantity: 50_000 }).expect(201);

    expect(world.sessions.get('cs_1')).toMatchObject({
      amount_subtotal: 500,
      metadata: { credits: '1000' },
    });
  });

  it.each([
    ['500 credits without the offer', { offer: undefined }],
    ['the offer an agent uses', { offer: 'agent-signup' }],
    ['less than the offer costs', { quantity: 1 }],
  ])('refuses %s', async (_case, change) => {
    await world.checkout({ ...STARTER, ...change }).expect(400);
    expect(world.sessions.size).toBe(0);
  });

  it('refuses to start the offer for another organization', async () => {
    await world
      .checkout({ ...STARTER, organizationId: OTHER_ORGANIZATION_ID })
      .expect(403);
    expect(world.sessions.size).toBe(0);
  });

  it('refuses the offer once the organization paid', async () => {
    await world.checkout(STARTER).expect(201);
    await world.pay('cs_1');

    await world.checkout(STARTER).expect(400);
    expect(world.sessions.size).toBe(1);
  });

  it('gives the bonus once when two checkouts opened before either was paid are paid together', async () => {
    await world.checkout(STARTER).expect(201);
    await world.checkout(STARTER).expect(201);

    const deliveries = await Promise.allSettled([
      world.pay('cs_1'),
      world.pay('cs_2'),
    ]);
    // Stripe sends again what was not acknowledged.
    expect(deliveries.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    await world.pay('cs_1');
    await world.pay('cs_2');

    expect(world.grants()).toEqual([1_000, 500]);
  });

  it('keeps the top-up minimum for every other purchase', async () => {
    const topUp = { ...STARTER, offer: undefined };
    await world.checkout({ ...topUp, quantity: 999 }).expect(400);
    await world.checkout({ ...topUp, quantity: 1_000 }).expect(201);
    expect(world.sessions.get('cs_1')?.amount_subtotal).toBe(1_000);
  });

  it('takes the $5 of a workspace an agent opened, grants the 500 credits once and records it as paid', async () => {
    const agent = { ...member, isUnclaimedAgent: true };
    await expect(world.agentPayments.getPayment(agent)).resolves.toMatchObject({
      checkout_url: 'https://checkout.stripe.com/c/pay/cs_1',
      payment_status: 'unpaid',
    });
    expect(world.sessions.get('cs_1')).toMatchObject({
      amount_subtotal: 500,
      metadata: { credits: '500', offer: 'agent-signup' },
    });

    await world.pay('cs_1');
    await world.pay('cs_1');

    expect(world.grants()).toEqual([500]);
    expect(world.signup.paidAt).toBeInstanceOf(Date);
    await expect(world.agentPayments.getPayment(agent)).resolves.toMatchObject({
      claim_url: expect.stringContaining('cs_1'),
      payment_status: 'paid',
    });
  });
});
