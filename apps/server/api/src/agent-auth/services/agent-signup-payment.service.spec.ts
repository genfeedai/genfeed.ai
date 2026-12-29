import { AgentSignupPaymentService } from '@api/agent-auth/services/agent-signup-payment.service';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import type { CheckoutCustomerService } from '@api/services/integrations/stripe/services/checkout-customer.service';
import type { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { AGENT_SIGNUP_FEATURE_FLAG } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ServiceUnavailableException } from '@nestjs/common';
import Stripe from 'stripe';

vi.mock('@api/collections/credits/services/never-paid-state.util', () => ({
  isPaidStartEnforced: () => true,
}));

type Signup = {
  checkoutSessionId: string | null;
  expiresAt: Date;
  id: string;
  organizationId: string;
  paidAt: Date | null;
  userId: string;
};
type Session = {
  expires_at: number;
  id: string;
  status: 'complete' | 'expired' | 'open';
  url: string | null;
};
type PaymentSessionArgs = Parameters<StripeService['createPaymentSession']>;

const NOW = new Date('2026-12-20T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;
const agent: AuthenticatedUser = {
  brandId: 'brand-1',
  id: 'user-1',
  isUnclaimedAgent: true,
  organizationId: 'org-1',
  userId: 'user-1',
};

function buildService({
  appUrl = 'https://app.example.com',
  expiresInMs = 72 * HOUR_MS,
  stripeFailure,
}: {
  appUrl?: string;
  expiresInMs?: number;
  /** What Stripe throws when asked for a payment link. */
  stripeFailure?: Error;
} = {}) {
  const signup: Signup = {
    checkoutSessionId: null,
    expiresAt: new Date(NOW.getTime() + expiresInMs),
    id: 'signup-1',
    organizationId: 'org-1',
    paidAt: null,
    userId: 'user-1',
  };
  const sessions = new Map<string, Session>();
  const customers: unknown[] = [];
  const offers: unknown[] = [];
  const redirects: unknown[] = [];
  const prisma = asPrismaService({
    agentSignup: {
      findFirst: async ({
        where,
      }: {
        where: { organizationId: string; userId: string };
      }) =>
        where.organizationId === signup.organizationId &&
        where.userId === signup.userId
          ? { ...signup }
          : null,
      updateMany: async ({
        data,
        where,
      }: {
        data: Partial<Signup>;
        where: Pick<Signup, 'checkoutSessionId' | 'paidAt'>;
      }) => {
        if (
          signup.checkoutSessionId !== where.checkoutSessionId ||
          signup.paidAt !== where.paidAt
        ) {
          return { count: 0 };
        }
        Object.assign(signup, data);
        return { count: 1 };
      },
    },
  });
  const flags = { [AGENT_SIGNUP_FEATURE_FLAG]: true };
  const read = (id: string) => {
    const session = sessions.get(id);
    if (!session) throw new Error(`No session ${id}`);
    return session;
  };
  const service = new AgentSignupPaymentService(
    {
      resolveCustomer: async (input: unknown) => {
        customers.push(input);
        return { canManageBilling: true, stripeCustomerId: 'cus_1' };
      },
    } as unknown as CheckoutCustomerService,
    asConfigService({
      get: (key: string) =>
        key === 'GENFEEDAI_APP_URL' ? appUrl : 'price_payg',
    }),
    {
      getFeatureSettingsState: async () => ({
        isResolved: true,
        settings: { flags },
      }),
    } as unknown as PlatformSettingsService,
    prisma,
    {
      createPaymentSession: async (...args: PaymentSessionArgs) => {
        if (stripeFailure) throw stripeFailure;
        const id = `cs_${sessions.size + 1}`;
        offers.push(args[6]);
        redirects.push(args[4]);
        const session: Session = {
          expires_at: Math.floor((args[7]?.getTime() ?? 0) / 1000),
          id,
          status: 'open',
          url: `https://checkout.example.com/${id}`,
        };
        sessions.set(id, session);
        return session;
      },
      stripe: {
        checkout: {
          sessions: {
            expire: async (id: string) =>
              Object.assign(read(id), { status: 'expired', url: null }),
            retrieve: async (id: string) => ({ ...read(id) }),
          },
        },
      },
    } as unknown as StripeService,
  );
  return {
    customers,
    flags,
    offers,
    read,
    redirects,
    service,
    sessions,
    signup,
  };
}

describe('AgentSignupPaymentService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates a link without an email and returns the same one when asked again', async () => {
    const { customers, offers, redirects, service, sessions } = buildService();

    const first = await service.getPayment(agent);
    const second = await service.getPayment(agent);

    expect(first).toEqual({
      checkout_expires: '2026-12-21T11:00:00.000Z',
      checkout_url: 'https://checkout.example.com/cs_1',
      payment_status: 'unpaid',
    });
    expect(second).toEqual(first);
    expect(sessions.size).toBe(1);
    expect(customers).toEqual([{ organizationId: 'org-1', userId: 'user-1' }]);
    expect(offers).toEqual(['agent-signup']);
    expect(redirects).toEqual([
      {
        cancel: 'https://app.example.com/agent-auth/claim?payment=cancelled',
        success:
          'https://app.example.com/agent-auth/claim?session={CHECKOUT_SESSION_ID}',
      },
    ]);
  });

  it('never keeps a link open longer than the workspace', async () => {
    const { service } = buildService({ expiresInMs: 2 * HOUR_MS });

    await expect(service.getPayment(agent)).resolves.toMatchObject({
      checkout_expires: '2026-12-20T14:00:00.000Z',
    });
  });

  it('replaces an expired link', async () => {
    const { read, service } = buildService();
    await service.getPayment(agent);
    read('cs_1').status = 'expired';

    await expect(service.getPayment(agent)).resolves.toMatchObject({
      checkout_url: 'https://checkout.example.com/cs_2',
    });
  });

  it('offers no second link once the first was paid', async () => {
    const { read, service, sessions, signup } = buildService();
    await service.getPayment(agent);
    read('cs_1').status = 'complete';

    await expect(service.getPayment(agent)).resolves.toEqual({
      payment_status: 'processing',
    });
    signup.paidAt = NOW;
    await expect(service.getPayment(agent)).resolves.toEqual({
      claim_url: 'https://app.example.com/agent-auth/claim?session=cs_1',
      payment_status: 'paid',
    });
    expect(sessions.size).toBe(1);
  });

  it('leaves one open link when two requests arrive together', async () => {
    const { service, sessions, signup } = buildService();

    const [first, second] = await Promise.all([
      service.getPayment(agent),
      service.getPayment(agent),
    ]);

    expect(first).toEqual(second);
    const open = [...sessions.values()].filter(
      ({ status }) => status === 'open',
    );
    expect(open.map(({ id }) => id)).toEqual([signup.checkoutSessionId]);
  });

  it('makes no new link while agent signup is switched off', async () => {
    const { flags, read, service, sessions, signup } = buildService();
    await service.getPayment(agent);
    flags[AGENT_SIGNUP_FEATURE_FLAG] = false;

    await expect(service.getPayment(agent)).resolves.toMatchObject({
      checkout_url: 'https://checkout.example.com/cs_1',
    });
    read('cs_1').status = 'expired';
    await expect(service.getPayment(agent)).rejects.toMatchObject({
      status: 503,
    });
    expect(sessions.size).toBe(1);
    signup.paidAt = NOW;
    await expect(service.getPayment(agent)).resolves.toEqual({
      claim_url: 'https://app.example.com/agent-auth/claim?session=cs_1',
      payment_status: 'paid',
    });
  });

  it('refuses a workspace about to expire', async () => {
    const { service, sessions } = buildService({ expiresInMs: 20 * 60_000 });

    await expect(service.getPayment(agent)).rejects.toMatchObject({
      response: { error: 'expired_token' },
      status: 400,
    });
    expect(sessions.size).toBe(0);
  });

  it.each([
    ['an ordinary key', { ...agent, isUnclaimedAgent: undefined }],
    ['another organization', { ...agent, organizationId: 'org-2' }],
  ])('finds nothing for %s', async (_label, user) => {
    const { service } = buildService();

    await expect(service.getPayment(user)).rejects.toMatchObject({
      status: 400,
    });
  });

  it('answers unavailable, without Stripe detail, when Stripe refuses our key', async () => {
    const expiredKey = new Stripe.errors.StripeAuthenticationError({
      code: 'api_key_expired',
      message: 'Expired API Key provided: sk_test_****abc123',
      statusCode: 401,
      type: 'invalid_request_error',
    });
    const { service } = buildService({ stripeFailure: expiredKey });

    const refusal = await service.getPayment(agent).catch((error) => error);

    expect(refusal).toBeInstanceOf(ServiceUnavailableException);
    expect(refusal.getStatus()).toBe(503);
    expect(JSON.stringify(refusal.getResponse())).not.toMatch(/sk_|Expired/);
    expect(refusal.cause).toBe(expiredKey);
  });

  it('says so when payments are not configured', async () => {
    const { service } = buildService({ appUrl: '' });

    await expect(service.getPayment(agent)).rejects.toMatchObject({
      status: 503,
    });
  });
});
