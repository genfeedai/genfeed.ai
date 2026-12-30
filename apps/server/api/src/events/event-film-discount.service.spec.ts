import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventFilmDiscountService } from '@api/events/event-film-discount.service';
import type { EventOrderLinkService } from '@api/events/event-order-link.service';
import type { EventUploadsService } from '@api/events/event-uploads.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { CHRISTMAS_FILM } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const BUYER_EMAIL = 'ada@example.com';
const QUOTE_CENTS = CHRISTMAS_FILM.tiers.classic.prices.usd;
const ACCOUNT_CUSTOMER = 'cus_account';
const EVENT_CUSTOMER = 'cus_event_buyer';

interface SessionParams {
  customer?: string;
  customer_email?: string;
  discounts?: Array<{ coupon?: string; promotion_code?: string }>;
  expires_at?: number;
  metadata: Record<string, string>;
}

interface FakeSession {
  id: string;
  metadata: Record<string, string>;
  params: SessionParams;
  payment_status: string;
  status: string;
}

interface FakeRow {
  id: string;
  status: string;
  stripeSessionId: string | null;
}

const inAnHour = () => Math.floor(Date.now() / 1000) + 3600;
const inMinutes = () => Math.floor(Date.now() / 1000) + 600;

function promotion() {
  return {
    active: true,
    expires_at: null as number | null,
    id: 'promo_film',
    max_redemptions: null as number | null,
    metadata: { filmEvent: 'christmas' },
    promotion: {
      coupon: {
        id: 'coupon_film',
        max_redemptions: null as number | null,
        redeem_by: null as number | null,
        valid: true,
      },
      type: 'coupon',
    },
    restrictions: {
      first_time_transaction: false,
      minimum_amount: null as number | null,
      minimum_amount_currency: null as string | null,
    },
    times_redeemed: 0,
  };
}

describe('film discounts at checkout', () => {
  let code: ReturnType<typeof promotion>;
  let codeCustomer: string;
  let buyerEmail: string;
  let sessions: FakeSession[];
  let rows: FakeRow[];
  let claims: Map<string, string>;
  let accounts: Array<{ email: string; stripeCustomerId: string }>;

  const sessionById = (id: string) => {
    const session = sessions.find((candidate) => candidate.id === id);
    if (!session) throw new Error('No such session');
    return session;
  };
  const listCodes = vi.fn(async (query: { customer: string }) => ({
    data: query.customer === codeCustomer && code.active ? [code] : [],
  }));
  const createSession = vi.fn(async (params: SessionParams) => {
    const id = `cs_${sessions.length + 1}`;
    sessions.push({
      id,
      metadata: params.metadata,
      params,
      payment_status: 'unpaid',
      status: 'open',
    });
    return { id, url: `https://checkout.stripe.test/${id}` };
  });
  const customersCreate = vi.fn();
  const paymentIntents = vi.fn(async () => ({
    data: [] as Array<{ status: string }>,
  }));

  const stripe = {
    stripe: {
      checkout: {
        sessions: {
          create: createSession,
          expire: async (id: string) => {
            const session = sessionById(id);
            if (session.status !== 'open') throw new Error('Not open');
            session.status = 'expired';
          },
          retrieve: async (id: string) => sessionById(id),
        },
      },
      customers: {
        create: customersCreate,
        search: async () => ({ data: [{ id: EVENT_CUSTOMER }] }),
      },
      invoices: { list: async () => ({ data: [] }) },
      paymentIntents: { list: paymentIntents },
      products: { retrieve: async (id: string) => ({ id }) },
      promotionCodes: { list: listCodes, retrieve: async () => code },
    },
  } as unknown as StripeService;

  const prisma = asPrismaService({
    eventFilm: { updateMany: async () => ({ count: 1 }) },
    eventOrder: {
      findFirst: async () => ({
        checkouts: [],
        currency: 'usd',
        email: buyerEmail,
        film: {
          addons: [],
          answers: {},
          filmType: CHRISTMAS_FILM.types[0],
          letter: null,
          names: ['Ada'],
          phase: 'preview',
          tier: 'classic',
        },
        id: 'order-1',
        locale: 'en',
        paidAt: null,
        slug: 'christmas',
      }),
    },
    eventOrderCheckout: {
      count: async () => rows.filter((row) => row.status === 'paid').length,
      create: async () => {
        const row = {
          id: `checkout-${rows.length + 1}`,
          status: 'open',
          stripeSessionId: null,
        };
        rows.push(row);
        return row;
      },
      findMany: async () => rows.filter((row) => row.stripeSessionId),
      update: async (query: {
        data: Partial<FakeRow>;
        where: { id: string };
      }) => {
        Object.assign(
          rows.find((row) => row.id === query.where.id) ?? {},
          query.data,
        );
      },
    },
    user: {
      // Postgres ILIKE: `_` matches any one character.
      findMany: async (query: { where: { email: { equals: string } } }) => {
        const pattern = new RegExp(
          `^${query.where.email.equals.replaceAll('.', '\\.').replaceAll('_', '.')}$`,
          'i',
        );
        return accounts.filter((account) => pattern.test(account.email));
      },
    },
  });

  const cache = {
    acquireOwnedClaim: vi.fn(
      async (
        key: string,
        token: string,
      ): Promise<'claimed' | 'duplicate' | 'unavailable'> => {
        if (claims.has(key)) return 'duplicate';
        claims.set(key, token);
        return 'claimed';
      },
    ),
    releaseOwnedClaim: async (key: string) => claims.delete(key),
  };
  const logger = createMockLogger();

  const service = new EventCheckoutService(
    prisma,
    stripe,
    asConfigService({ get: () => 'sk_test_local' }),
    {
      filmUrl: () => 'https://genfeed.test/film',
      hashToken: (token: string) => token,
    } as unknown as EventOrderLinkService,
    {} as EventUploadsService,
    logger,
    { readSessionUserId: async () => null } as unknown as BetterAuthService,
    new EventFilmDiscountService(
      prisma,
      stripe,
      cache as unknown as CacheService,
      logger,
    ),
  );

  const buyFilm = () =>
    service.filmCheckout('token', { addons: [], tier: 'classic' });
  const lastParams = () => sessions.at(-1)?.params;
  const payableDiscounts = () =>
    sessions.filter(
      (session) => session.status === 'open' && session.params.discounts,
    );
  const expectFullPrice = () => {
    expect(lastParams()).toMatchObject({ customer_email: BUYER_EMAIL });
    expect(lastParams()).not.toHaveProperty('discounts');
    expect(lastParams()).not.toHaveProperty('customer');
  };

  beforeEach(() => {
    vi.clearAllMocks();
    code = promotion();
    codeCustomer = ACCOUNT_CUSTOMER;
    buyerEmail = BUYER_EMAIL;
    sessions = [];
    rows = [];
    claims = new Map();
    accounts = [{ email: BUYER_EMAIL, stripeCustomerId: ACCOUNT_CUSTOMER }];
  });

  it.each([
    ['an account customer', ACCOUNT_CUSTOMER],
    ['an event-buyer customer', EVENT_CUSTOMER],
  ])(
    'charges a signed-out buyer the reduced price of a discount on %s',
    async (_kind, customer) => {
      codeCustomer = customer;

      await buyFilm();

      expect(lastParams()).toMatchObject({
        customer_email: BUYER_EMAIL,
        discounts: [{ coupon: 'coupon_film' }],
        metadata: { filmPromotion: 'promo_film' },
      });
      expect(lastParams()).not.toHaveProperty('customer');
      expect(customersCreate).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'was switched off',
      () => {
        code.active = false;
      },
    ],
    [
      'has a coupon that is no longer valid',
      () => {
        code.promotion.coupon.valid = false;
      },
    ],
    [
      'ends before a payment page can close',
      () => {
        code.expires_at = inMinutes();
      },
    ],
    [
      'needs a larger purchase',
      () => {
        code.restrictions.minimum_amount = QUOTE_CENTS + 1;
        code.restrictions.minimum_amount_currency = 'usd';
      },
    ],
    [
      'has no redemption left',
      () => {
        code.max_redemptions = 1;
        code.times_redeemed = 1;
      },
    ],
    [
      'is for a first purchase and the address has paid before',
      () => {
        code.restrictions.first_time_transaction = true;
        rows.push({ id: 'old', status: 'paid', stripeSessionId: null });
      },
    ],
    [
      'is for a first purchase and the customer has paid before',
      () => {
        code.restrictions.first_time_transaction = true;
        paymentIntents.mockResolvedValueOnce({
          data: [{ status: 'succeeded' }],
        });
      },
    ],
    [
      'cannot be looked up',
      () => {
        listCodes.mockRejectedValueOnce(new Error('Stripe is down'));
      },
    ],
  ])('charges full price when the discount %s', async (_reason, arrange) => {
    arrange();

    await buyFilm();

    expectFullPrice();
  });

  it('closes the payment page when the discount ends', async () => {
    const endsAt = inAnHour();
    code.promotion.coupon.redeem_by = endsAt;

    await buyFilm();

    expect(lastParams()).toMatchObject({ expires_at: endsAt });
  });

  it('leaves only one payable page for a one-use discount', async () => {
    code.max_redemptions = 1;

    await buyFilm();
    await buyFilm();

    expect(payableDiscounts().map((session) => session.id)).toEqual(['cs_2']);
  });

  it('discounts one of two checkouts started together', async () => {
    code.promotion.coupon.max_redemptions = 1;

    await Promise.all([buyFilm(), buyFilm()]);

    expect(payableDiscounts()).toHaveLength(1);
  });

  it('charges full price once the one-use discount has been paid with', async () => {
    code.max_redemptions = 1;
    await buyFilm();
    // Stripe does not count a coupon applied this way against the code.
    Object.assign(sessionById('cs_1'), {
      payment_status: 'paid',
      status: 'complete',
    });
    rows[0].status = 'paid';

    await buyFilm();

    expectFullPrice();
  });

  it('charges full price when a limited discount cannot be held', async () => {
    code.max_redemptions = 1;
    cache.acquireOwnedClaim.mockResolvedValueOnce('unavailable');

    await buyFilm();

    expectFullPrice();
  });

  it('still opens checkout when Stripe refuses the discount', async () => {
    createSession.mockRejectedValueOnce(
      Object.assign(new Error('Coupon currency'), {
        type: 'StripeInvalidRequestError',
      }),
    );

    await expect(buyFilm()).resolves.toEqual({
      url: 'https://checkout.stripe.test/cs_1',
    });

    expectFullPrice();
  });

  it('does not take the discount of an account whose address only resembles the typed one', async () => {
    buyerEmail = 'a_a@example.com';
    accounts = [
      { email: 'ada@example.com', stripeCustomerId: ACCOUNT_CUSTOMER },
    ];

    await buyFilm();

    expect(lastParams()).not.toHaveProperty('discounts');
  });
});
