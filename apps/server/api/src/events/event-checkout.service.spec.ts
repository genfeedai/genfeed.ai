import type { IncomingHttpHeaders } from 'node:http';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventFilmDiscountService } from '@api/events/event-film-discount.service';
import type { EventOrderLinkService } from '@api/events/event-order-link.service';
import type { EventUploadsService } from '@api/events/event-uploads.service';
import { PublicEventsController } from '@api/events/public-events.controller';
import type { CacheService } from '@api/services/cache/cache.service';
import type { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { CHRISTMAS_FILM, EVENT_PAGES } from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { Request } from 'express';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const BUYER_EMAIL = 'ada@example.com';
const LOOK = EVENT_PAGES.christmas.looks[0].key;
const PHOTOS = 3;
const ACCOUNT_CUSTOMER = 'cus_account';
const BUYER_CUSTOMER = 'cus_event_buyer';

const ANONYMOUS: IncomingHttpHeaders = {};
const SIGNED_IN: IncomingHttpHeaders = { cookie: 'ada' };
const SIGNED_IN_ELSEWHERE: IncomingHttpHeaders = { cookie: 'bob' };
const SIGNED_IN_UNVERIFIED: IncomingHttpHeaders = { cookie: 'carol' };

interface FakeUser {
  email: string;
  emailVerified: boolean;
  id: string;
  isDeleted: boolean;
  stripeCustomerId: string | null;
}

interface FakeUserWhere {
  email?: { equals: string };
  emailVerified?: boolean;
  id?: string;
  isDeleted?: boolean;
}

interface SessionParams {
  allow_promotion_codes?: boolean;
  customer?: string;
  customer_email?: string;
  discounts?: Array<{ coupon?: string; promotion_code?: string }>;
  metadata?: Record<string, string>;
}

const FILM_PROMOTION = {
  expires_at: null,
  id: 'promo_film',
  max_redemptions: null,
  metadata: { filmEvent: 'christmas' },
  promotion: {
    coupon: {
      id: 'coupon_film',
      max_redemptions: null,
      redeem_by: null,
      valid: true,
    },
    type: 'coupon',
  },
  restrictions: {
    first_time_transaction: false,
    minimum_amount: null,
    minimum_amount_currency: null,
  },
  times_redeemed: 0,
};

describe('EventCheckoutService buyer identity', () => {
  let users: FakeUser[];
  let previousCheckout: Record<string, unknown> | null;
  let openSessionCustomer: string | null;
  let openSessionPromotion: string | undefined;

  const sessionsCreate = vi.fn(async (_params: SessionParams) => ({
    id: 'cs_new',
    url: 'https://checkout.stripe.test/new',
  }));
  const sessionsExpire = vi.fn(async (_id: string) => ({}));
  const customersSearch = vi.fn(async (_query: unknown) => ({
    data: [] as Array<{ id: string }>,
  }));
  const customersCreate = vi.fn(async (_params: unknown) => ({
    id: BUYER_CUSTOMER,
  }));

  const stripe = {
    stripe: {
      checkout: {
        sessions: {
          create: sessionsCreate,
          expire: sessionsExpire,
          retrieve: vi.fn(async () => ({
            customer: openSessionCustomer,
            metadata: { filmPromotion: openSessionPromotion },
            status: 'open',
            url: 'https://checkout.stripe.test/open',
          })),
        },
      },
      customers: {
        create: customersCreate,
        retrieve: vi.fn(async (id: string) => ({ id })),
        search: customersSearch,
      },
      products: { retrieve: vi.fn(async (id: string) => ({ id })) },
      promotionCodes: {
        list: vi.fn(async ({ customer }: { customer: string }) => ({
          data: customer === ACCOUNT_CUSTOMER ? [FILM_PROMOTION] : [],
        })),
      },
    },
  } as unknown as StripeService;

  const prisma = asPrismaService({
    eventFilm: { updateMany: vi.fn(async () => ({ count: 1 })) },
    eventOrder: {
      create: vi.fn(async () => ({ checkouts: [{ id: 'checkout-1' }] })),
      // A look purchase reads a paid photo order; a film purchase reads the
      // film order, which is the one that includes its film.
      findFirst: vi.fn(async (query: { include?: unknown }) => ({
        checkouts: previousCheckout ? [previousCheckout] : [],
        currency: 'usd',
        email: BUYER_EMAIL,
        film: query.include
          ? {
              addons: [],
              answers: {},
              filmType: CHRISTMAS_FILM.types[0],
              letter: null,
              names: ['Ada'],
              phase: 'preview',
              tier: 'classic',
            }
          : null,
        id: 'order-1',
        locale: 'en',
        paidAt: null,
        slug: 'christmas',
      })),
    },
    eventOrderCheckout: {
      create: vi.fn(async () => ({ id: 'checkout-2' })),
      update: vi.fn(async () => ({})),
    },
    user: {
      findMany: vi.fn(async ({ where }: { where: FakeUserWhere }) =>
        users.filter((user) => user.email === where.email?.equals),
      ),
      findFirst: vi.fn(async ({ where }: { where: FakeUserWhere }) => {
        const found = users.find(
          (user) =>
            (where.id === undefined || user.id === where.id) &&
            (where.email === undefined || user.email === where.email.equals) &&
            (where.emailVerified === undefined ||
              user.emailVerified === where.emailVerified) &&
            (where.isDeleted === undefined ||
              user.isDeleted === where.isDeleted),
        );
        return found ?? null;
      }),
    },
  });

  const service = new EventCheckoutService(
    prisma,
    stripe,
    asConfigService({ get: () => 'sk_test_local' }),
    {
      filmUrl: () => 'https://genfeed.test/film',
      hashToken: (token: string) => token,
      pageUrl: () => 'https://genfeed.test/page',
      tokenHashFor: (id: string) => id,
    } as unknown as EventOrderLinkService,
    {
      findUsable: async () => ({ storageKey: 'uploads/photo.jpg' }),
    } as unknown as EventUploadsService,
    createMockLogger(),
    {
      readSessionUserId: async (headers: IncomingHttpHeaders) =>
        headers.cookie ? `user-${headers.cookie}` : null,
    } as unknown as BetterAuthService,
    new EventFilmDiscountService(
      prisma,
      stripe,
      {} as CacheService,
      createMockLogger(),
    ),
  );

  const buyPhotos = (headers: IncomingHttpHeaders) =>
    service.createCheckout(
      'christmas',
      {
        email: ' Ada@Example.com ',
        lookKeys: [LOOK],
        photos: PHOTOS,
        uploadId: 'upload-1',
      },
      undefined,
      headers,
    );
  const addLooks = (headers: IncomingHttpHeaders) =>
    service.addLooks('token', { lookKeys: [LOOK], photos: PHOTOS }, headers);
  const buyFilm = (headers: IncomingHttpHeaders) =>
    service.filmCheckout(
      'token',
      { addons: [], tier: 'classic' },
      undefined,
      headers,
    );
  const lastSession = () => sessionsCreate.mock.calls.at(-1)?.[0];

  const controller = new PublicEventsController(
    {} as never,
    {} as never,
    service,
    {} as never,
    {} as never,
    {} as never,
  );
  const requestFrom = (headers: IncomingHttpHeaders) =>
    ({ cookies: {}, headers, ip: '127.0.0.1' }) as unknown as Request;

  beforeEach(() => {
    vi.clearAllMocks();
    previousCheckout = null;
    openSessionCustomer = null;
    openSessionPromotion = undefined;
    users = [
      {
        email: BUYER_EMAIL,
        emailVerified: true,
        id: 'user-ada',
        isDeleted: false,
        stripeCustomerId: ACCOUNT_CUSTOMER,
      },
      {
        email: 'bob@example.com',
        emailVerified: true,
        id: 'user-bob',
        isDeleted: false,
        stripeCustomerId: 'cus_bob',
      },
    ];
  });

  describe.each([
    ['nobody is signed in', ANONYMOUS],
    ['another account is signed in', SIGNED_IN_ELSEWHERE],
  ])('when %s', (_case, headers) => {
    it.each([
      ['a photo purchase', buyPhotos],
      ['a further pack', addLooks],
    ])('opens %s for the address alone', async (_purchase, buy) => {
      await buy(headers);

      expect(lastSession()).toMatchObject({ customer_email: BUYER_EMAIL });
      expect(lastSession()).not.toHaveProperty('customer');
      expect(lastSession()).not.toHaveProperty('discounts');
      expect(customersSearch).not.toHaveBeenCalled();
      expect(customersCreate).not.toHaveBeenCalled();
    });

    it('opens a film purchase as a guest with the discount of the address', async () => {
      await buyFilm(headers);

      expect(lastSession()).toMatchObject({
        customer_email: BUYER_EMAIL,
        discounts: [{ coupon: 'coupon_film' }],
      });
      expect(lastSession()).not.toHaveProperty('customer');
      expect(customersCreate).not.toHaveBeenCalled();
    });
  });

  it('opens a purchase for the address alone while the account has not verified it', async () => {
    users = [
      {
        email: BUYER_EMAIL,
        emailVerified: false,
        id: 'user-carol',
        isDeleted: false,
        stripeCustomerId: ACCOUNT_CUSTOMER,
      },
    ];

    await buyPhotos(SIGNED_IN_UNVERIFIED);

    expect(lastSession()).toMatchObject({ customer_email: BUYER_EMAIL });
    expect(lastSession()).not.toHaveProperty('customer');
    expect(customersCreate).not.toHaveBeenCalled();
  });

  it.each([
    ['a photo purchase', buyPhotos],
    ['a further pack', addLooks],
  ])(
    'opens %s on the account customer for its signed-in owner',
    async (_purchase, buy) => {
      await buy(SIGNED_IN);

      expect(lastSession()).toMatchObject({ customer: ACCOUNT_CUSTOMER });
      expect(lastSession()).not.toHaveProperty('customer_email');
    },
  );

  it('gives a signed-in buyer without an account customer one for the address', async () => {
    users[0].stripeCustomerId = null;

    await buyPhotos(SIGNED_IN);

    expect(lastSession()).toMatchObject({ customer: BUYER_CUSTOMER });
  });

  it('applies the private film discount for the signed-in owner of the address', async () => {
    await buyFilm(SIGNED_IN);

    expect(lastSession()).toMatchObject({
      customer: ACCOUNT_CUSTOMER,
      discounts: [{ promotion_code: 'promo_film' }],
    });
  });

  describe('resuming an open film checkout', () => {
    beforeEach(() => {
      previousCheckout = {
        amountCents: CHRISTMAS_FILM.tiers.classic.prices.usd,
        filmAddons: [],
        filmTier: 'classic',
        id: 'checkout-1',
        stripeSessionId: 'cs_open',
      };
    });

    it('replaces a customer checkout when the request is not its signed-in buyer', async () => {
      openSessionCustomer = ACCOUNT_CUSTOMER;
      openSessionPromotion = 'promo_film';

      await expect(buyFilm(ANONYMOUS)).resolves.toEqual({
        url: 'https://checkout.stripe.test/new',
      });

      expect(sessionsExpire).toHaveBeenCalledWith('cs_open');
      expect(lastSession()).toMatchObject({ customer_email: BUYER_EMAIL });
      expect(lastSession()).not.toHaveProperty('customer');
    });

    it('replaces a guest checkout once the buyer signs in, so the discount applies', async () => {
      await expect(buyFilm(SIGNED_IN)).resolves.toEqual({
        url: 'https://checkout.stripe.test/new',
      });

      expect(lastSession()).toMatchObject({
        customer: ACCOUNT_CUSTOMER,
        discounts: [{ promotion_code: 'promo_film' }],
      });
    });

    it.each([
      ['a guest checkout for a guest', ANONYMOUS, null],
      ['a customer checkout for its buyer', SIGNED_IN, ACCOUNT_CUSTOMER],
    ])('keeps %s', async (_case, headers, customer) => {
      openSessionCustomer = customer;
      openSessionPromotion = 'promo_film';

      await expect(buyFilm(headers)).resolves.toEqual({
        url: 'https://checkout.stripe.test/open',
      });

      expect(sessionsCreate).not.toHaveBeenCalled();
    });
  });

  it.each([
    [
      'the photo checkout route',
      (request: Request) =>
        controller.createCheckout(
          'christmas',
          {
            email: BUYER_EMAIL,
            lookKeys: [LOOK],
            photos: PHOTOS,
            uploadId: 'upload-1',
          },
          request,
        ),
    ],
    [
      'the further pack route',
      (request: Request) =>
        controller.addLooks(
          'token',
          { lookKeys: [LOOK], photos: PHOTOS },
          request,
        ),
    ],
    [
      'the film checkout route',
      (request: Request) =>
        controller.filmCheckout(
          'token',
          { addons: [], tier: 'classic' },
          request,
        ),
    ],
  ])('reads the buyer session from the request on %s', async (_route, call) => {
    await call(requestFrom(SIGNED_IN));

    expect(lastSession()).toMatchObject({ customer: ACCOUNT_CUSTOMER });
  });
});
