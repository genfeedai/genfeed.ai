import { randomUUID } from 'node:crypto';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventClaimService } from '@api/events/event-claim.service';
import { EventDeliveryEmailService } from '@api/events/event-delivery-email.service';
import type { EventFilmDiscountService } from '@api/events/event-film-discount.service';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import { EventLibraryImportService } from '@api/events/event-library-import.service';
import {
  EVENT_IMAGE_COST_CENTS,
  EVENT_IMAGE_MODEL,
  findEventLookGeneration,
} from '@api/events/event-look-generation';
import type { EventMetaConsent } from '@api/events/event-meta-consent';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { EventOrdersService } from '@api/events/event-orders.service';
import { EventPurchaseQueueService } from '@api/events/event-purchase-queue.service';
import { EventUploadsService } from '@api/events/event-uploads.service';
import type { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import { ReplicateProviderError } from '@api/services/integrations/replicate/errors/replicate-provider.error';
import type {
  StripeCheckoutSession,
  StripeService,
} from '@api/services/integrations/stripe/services/stripe.service';
import { MediaGenerationService } from '@api/services/media-generation/media-generation.service';
import { createMediaGenerationService } from '@api/services/media-generation/media-generation.testing';
import { createReplicateServiceMock } from '@api/services/media-generation/replicate-service.testing';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import { AgentFailureReason } from '@genfeedai/contracts';
import {
  EVENT_PAGES,
  EVENT_SLUGS,
  type EventSlug,
} from '@genfeedai/contracts/constants';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.mock('@libs/security/bounded-download', () => ({
  downloadBounded: async () => ({ data: Buffer.from('jpeg-bytes') }),
}));

// Explicit opt-in only: CI provisions this fully migrated, disposable database for the
// *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Event orders proof needs a disposable local database');
  }
}

const LOOK_A = 'christmas-card';
const LOOK_B = 'christmas-snow-globe';
const LOOK_C = 'christmas-winter-walk';

describe.skipIf(!connectionString)(
  'event orders against a fully migrated PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
      log: [{ emit: 'event', level: 'query' }],
    });
    /** Tables this spec's own client wrote to, in order. */
    const writtenTables: string[] = [];
    prisma.$on('query', ({ query }) => {
      const table =
        /\b(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:"\w+"\.)?"(\w+)"/i.exec(
          query,
        )?.[1];
      if (table) writtenTables.push(table);
    });
    const email = `buyer-${randomUUID()}@example.com`;

    const config = asConfigService({
      get: (key: string) =>
        ({
          BETTER_AUTH_SECRET: 'event-orders-test-secret',
          GENFEEDAI_PUBLIC_URL: 'https://genfeed.test',
          STRIPE_SECRET_KEY: 'sk_test_events',
        })[key],
    });
    const logger = createMockLogger();

    let sessionCounter = 0;
    const sessionsCreate = vi.fn(async (_params: unknown) => {
      sessionCounter += 1;
      return {
        id: `cs_test_${randomUUID()}_${sessionCounter}`,
        url: 'https://checkout.stripe.test/pay',
      };
    });
    const customersCreate = vi.fn(async (_params: unknown) => ({
      id: `cus_event_${randomUUID()}`,
    }));
    let customerSearchHit: { id: string } | null = null;
    const customersSearch = vi.fn(async (_params: unknown) => ({
      data: customerSearchHit ? [customerSearchHit] : [],
    }));
    const productsRetrieve = vi.fn(async (id: string) => {
      if (!knownProducts.has(id)) {
        throw new Error('No such product');
      }
      return { id };
    });
    const knownProducts = new Set<string>();
    const productsCreate = vi.fn(async (params: { id: string }) => {
      knownProducts.add(params.id);
      return { id: params.id };
    });
    const stripe = {
      stripe: {
        checkout: { sessions: { create: sessionsCreate } },
        customers: {
          create: customersCreate,
          retrieve: vi.fn(async (id: string) => ({ id })),
          search: customersSearch,
        },
        products: { create: productsCreate, retrieve: productsRetrieve },
      },
    } as unknown as StripeService;

    const deletedObjects: string[] = [];
    const files = {
      getPresignedDownloadUrlForObjectKey: vi.fn(
        async (key: string) => `https://signed.test/${key}`,
      ),
      deleteStoredObject: vi.fn(async (key: string) => {
        deletedObjects.push(key);
      }),
      uploadToS3: vi.fn(async (name: string) => ({
        height: 1536,
        s3Key: `ingredients/images/${name}`,
        width: 1024,
      })),
    } as unknown as FilesClientService;

    const replicate = createReplicateServiceMock();
    const media = createMediaGenerationService(replicate.service);
    const throttled = () =>
      new ReplicateProviderError(
        AgentFailureReason.RATE_LIMITED,
        'Replicate throttled the request (rate limit or low credit).',
        { isRetryable: true, statusCode: 429 },
      );
    const refuseEveryPhoto = () => {
      replicate.state.failWith = () => 'provider refused the photo';
    };
    /** Every photo of one look fails; the other looks come out. */
    const refuseLook = (lookKey: string) => {
      const prompt = findEventLookGeneration('christmas', lookKey)?.prompt;
      if (!prompt) throw new Error(`Unknown look ${lookKey}`);
      replicate.state.failWith = ({ input }) =>
        String(input.prompt).startsWith(prompt)
          ? 'provider refused the photo'
          : null;
    };

    const sentEmails: Array<{
      html?: string;
      idempotencyKey?: string;
      subject: string;
      text?: string;
      to: string;
    }> = [];
    const notifications = {
      deliverEmail: vi.fn(
        async (payload: {
          html?: string;
          idempotencyKey?: string;
          subject: string;
          text?: string;
          to: string;
        }) => {
          sentEmails.push(payload);
          return 'email-id';
        },
      ),
    } as unknown as NotificationsService;

    const db = asPrismaService(prisma);
    const links = new EventOrderLinkService(config);
    const uploads = new EventUploadsService(db, files, logger);
    let signedInUserId: string | null = null;
    const sessions = {
      readSessionUserId: async () => signedInUserId,
    } as unknown as BetterAuthService;
    const checkout = new EventCheckoutService(
      db,
      stripe,
      config,
      links,
      uploads,
      logger,
      sessions,
      // Photo purchases never ask for a film discount.
      {} as EventFilmDiscountService,
    );
    const captured: Array<{
      distinctId: string;
      event: string;
      properties?: Record<string, unknown>;
    }> = [];
    const funnel = {
      capture: async (input: (typeof captured)[number]) => {
        captured.push(input);
      },
    } as unknown as ServerFunnelCaptureService;
    const deliveryEmail = new EventDeliveryEmailService(
      links,
      notifications,
      logger,
    );
    let setupIds = { brandId: '', organizationId: '' };
    const userSetup = {
      initializeUserResources: async () => ({
        brand: { id: setupIds.brandId },
        organization: { id: setupIds.organizationId },
      }),
    } as unknown as UserSetupService;
    const library = new EventLibraryImportService(db, userSetup, logger);
    const purchases: unknown[] = [];
    let redisOffline = false;
    const purchaseQueue = new EventPurchaseQueueService({
      add: async (name: string, data: unknown, options: unknown) => {
        if (redisOffline) throw new Error('Redis offline');
        purchases.push({ name, data, options });
      },
    } as never);
    const fulfilment = new EventFulfilmentService(
      db,
      files,
      media,
      deliveryEmail,
      library,
      funnel,
      logger,
      purchaseQueue,
    );
    const orders = new EventOrdersService(
      db,
      files,
      links,
      fulfilment,
      deliveryEmail,
      logger,
    );

    const magicLinks: Array<{ callbackURL: string; email: string }> = [];
    const betterAuth = {
      isEnabled: true,
      requestMagicLink: async (input: {
        callbackURL: string;
        email: string;
      }) => {
        magicLinks.push(input);
      },
    } as unknown as BetterAuthService;
    const claims = new EventClaimService(db, orders, betterAuth, config);

    async function newUpload(): Promise<string> {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
      const { uploadId } = await uploads.create({
        buffer: jpeg,
        size: jpeg.length,
      });
      return uploadId;
    }

    /** Starts a checkout and returns the order id and the Stripe session it made. */
    async function startCheckout(
      lookKeys: string[],
      photos = 3,
      locale?: 'de' | 'en' | 'es' | 'fr',
      consent?: EventMetaConsent,
      slug: EventSlug = 'christmas',
    ) {
      sessionsCreate.mockClear();
      await checkout.createCheckout(
        slug,
        {
          attribution: { utmCampaign: 'xmas', utmSource: 'meta' },
          email,
          locale,
          lookKeys,
          photos,
          uploadId: await newUpload(),
        },
        consent,
      );
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        line_items: Array<{
          price_data: { currency: string; unit_amount: number };
        }>;
        metadata: Record<string, string>;
        success_url: string;
      };
      const session = (await sessionsCreate.mock.results[0]?.value) as {
        id: string;
      };
      return { params, session };
    }

    function paidSession(
      sessionId: string,
      metadata: Record<string, string>,
      amountTotal: number,
    ): StripeCheckoutSession {
      return {
        amount_total: amountTotal,
        id: sessionId,
        metadata,
        payment_status: 'paid',
      } as unknown as StripeCheckoutSession;
    }

    async function payFor(
      lookKeys: string[],
      photos = 3,
      locale?: 'de' | 'en' | 'es' | 'fr',
      slug: EventSlug = 'christmas',
    ) {
      const { params, session } = await startCheckout(
        lookKeys,
        photos,
        locale,
        undefined,
        slug,
      );
      await fulfilment.handleCheckoutCompleted(
        paidSession(
          session.id,
          params.metadata,
          params.line_items[0].price_data.unit_amount,
        ),
      );
      return { orderId: params.metadata.orderId, params, session };
    }

    /**
     * The database, except that a transaction which reads an order waits until
     * `parties` transactions have read it, or another one waits to lock it.
     */
    function pauseAfterOrderRead(parties: number) {
      let arrived = 0;
      const pause = async () => {
        if (arrived >= parties) return;
        arrived += 1;
        await vi.waitFor(
          async () => {
            if (arrived >= parties) return;
            const [{ waiting }] = await prisma.$queryRaw<
              Array<{ waiting: number }>
            >`SELECT count(*)::int AS "waiting" FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%event_orders%FOR UPDATE%'`;
            expect(waiting).toBeGreaterThan(0);
          },
          { interval: 10, timeout: 5_000 },
        );
      };
      const bound = <T extends object>(target: T, key: string | symbol) => {
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      };
      const wrapTx = (tx: Prisma.TransactionClient) =>
        new Proxy(tx, {
          get(target, key) {
            if (key !== 'eventOrder') return bound(target, key);
            return new Proxy(target.eventOrder, {
              get(orders, method) {
                if (method !== 'findUniqueOrThrow')
                  return bound(orders, method);
                return async (args: Prisma.EventOrderFindUniqueOrThrowArgs) => {
                  const row = await orders.findUniqueOrThrow(args);
                  await pause();
                  return row;
                };
              },
            });
          },
        });
      return asPrismaService(
        new Proxy(prisma, {
          get(target, key) {
            if (key !== '$transaction') return bound(target, key);
            return (run: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
              target.$transaction((tx) => run(wrapTx(tx)));
          },
        }),
      );
    }

    /** Payment starts generation in the background; wait for it to finish. */
    async function settle(orderId: string): Promise<void> {
      await vi.waitFor(
        async () => {
          const order = await prisma.eventOrder.findUniqueOrThrow({
            where: { id: orderId },
          });
          expect(['ready', 'failed']).toContain(order.status);
          // The ready email goes out after the status flips; wait for it so a
          // test that clears the outbox does not see it arrive late.
          if (order.status === 'ready') {
            expect(order.deliveryEmailSentAt).not.toBeNull();
          }
        },
        { interval: 25, timeout: 10_000 },
      );
    }

    const accounts: Array<{ organizationId: string; userId: string }> = [];

    /** A user with an organization and brand, as sign-up leaves them. */
    async function createAccount(input: {
      email?: string;
      emailVerified: boolean;
    }) {
      const suffix = randomUUID().slice(0, 8);
      const userId = `acct-user-${suffix}`;
      const organizationId = `acct-org-${suffix}`;
      const brandId = `acct-brand-${suffix}`;
      await prisma.user.create({
        data: {
          email: input.email ?? email,
          emailVerified: input.emailVerified,
          handle: `acct-${suffix}`,
          id: userId,
        },
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: 'Account fixture',
          slug: `acct-${suffix}`,
          userId,
        },
      });
      await prisma.brand.create({
        data: {
          id: brandId,
          label: 'Account fixture',
          organizationId,
          slug: `acct-${suffix}`,
          userId,
        },
      });
      setupIds = { brandId, organizationId };
      accounts.push({ organizationId, userId });
      return { brandId, organizationId, userId };
    }

    afterEach(async () => {
      for (const account of accounts.splice(0)) {
        await prisma.ingredient.deleteMany({
          where: { organizationId: account.organizationId },
        });
        await prisma.brand.deleteMany({
          where: { organizationId: account.organizationId },
        });
        await prisma.organization.deleteMany({
          where: { id: account.organizationId },
        });
        await prisma.user.deleteMany({ where: { id: account.userId } });
      }
    });

    beforeEach(() => {
      sentEmails.length = 0;
      purchases.length = 0;
      redisOffline = false;
      captured.length = 0;
      magicLinks.length = 0;
      signedInUserId = null;
      replicate.reset();
    });

    afterAll(async () => {
      // tenant-scope-ignore: test cleanup of rows this spec created by the buyer email.
      await prisma.eventOrder.deleteMany({ where: { email } });
      await prisma.$disconnect();
    });

    it('prices a checkout from the config and returns to the thanks page', async () => {
      const { params } = await startCheckout([LOOK_A, LOOK_B]);

      expect(params.line_items[0].price_data.unit_amount).toBe(499);
      expect(params.metadata.type).toBe('event-pack');
      expect(params.success_url).toBe(
        'https://genfeed.test/christmas/thanks?session_id={CHECKOUT_SESSION_ID}',
      );
      const order = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: params.metadata.orderId },
      });
      expect(order.status).toBe('pending');
      expect(order.lookKeys).toEqual([]);
      expect(order.attribution).toMatchObject({ utmSource: 'meta' });
    });

    it('prefixes every url with a non-English locale', async () => {
      sessionsCreate.mockClear();
      await checkout.createCheckout('christmas', {
        email,
        locale: 'fr',
        lookKeys: [LOOK_A],
        photos: 3,
        uploadId: await newUpload(),
      });
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        cancel_url: string;
        locale: string;
        success_url: string;
      };
      expect(params.cancel_url).toBe(
        'https://genfeed.test/fr/christmas/photos',
      );
      expect(params.success_url).toContain('/fr/christmas/thanks?');
      // Stripe's page reads in the language of the page the buyer came from.
      expect(params.locale).toBe('fr');
    });

    it('refuses an unknown look, an unknown event and a missing photo', async () => {
      await expect(
        checkout.createCheckout('christmas', {
          email,
          lookKeys: ['christmas-nope'],
          photos: 3,
          uploadId: await newUpload(),
        }),
      ).rejects.toThrow(/not available/);
      await expect(
        checkout.createCheckout('easter', {
          email,
          lookKeys: [LOOK_A],
          photos: 3,
          uploadId: await newUpload(),
        }),
      ).rejects.toThrow();
      await expect(
        checkout.createCheckout('christmas', {
          email,
          lookKeys: [LOOK_A],
          photos: 3,
          uploadId: 'does-not-exist',
        }),
      ).rejects.toThrow(/Upload your photo again/);
    });

    it('queues only the first consented payment across concurrent Stripe deliveries', async () => {
      const consent = {
        granted: true,
        fbp: 'fb.1.1700000000000.1234',
      } as const;
      const { params, session } = await startCheckout(
        [LOOK_A],
        3,
        'fr',
        consent,
      );
      const paid = paidSession(session.id, params.metadata, 399);
      await Promise.all([
        fulfilment.handleCheckoutCompleted(paid),
        fulfilment.handleCheckoutCompleted(paid),
      ]);
      const { orderId, checkoutId } = params.metadata;
      await settle(orderId);
      expect(purchases).toEqual([
        {
          name: 'purchase',
          data: { checkoutId, orderId, amountCents: 399 },
          options: expect.objectContaining({
            jobId: `event-purchase-${orderId}`,
            attempts: 5,
            backoff: { type: 'exponential', delay: 30000 },
          }),
        },
      ]);
      expect(JSON.stringify(captured)).not.toContain(consent.fbp);
      const extraId = randomUUID();
      const extra = await prisma.eventOrderCheckout.create({
        data: {
          orderId,
          lookKeys: [LOOK_B],
          photos: 3,
          stripeSessionId: extraId,
          metaConsent: consent,
        },
      });
      await fulfilment.handleCheckoutCompleted(
        paidSession(extraId, { orderId, checkoutId: extra.id }, 499),
      );
      await settle(orderId);
      expect(purchases).toHaveLength(1);
    });

    it('delivers the photos even when Redis rejects the purchase job', async () => {
      redisOffline = true;
      const { params, session } = await startCheckout([LOOK_A], 3, 'en', {
        granted: true,
      });
      await fulfilment.handleCheckoutCompleted(
        paidSession(session.id, params.metadata, 499),
      );
      await settle(params.metadata.orderId);
      expect(purchases).toEqual([]);
      expect((await orders.checkoutSessionStatus(session.id)).status).toBe(
        'ready',
      );
    });

    it('records a payment once and makes three photos per look', async () => {
      const { orderId, params, session } = await payFor([LOOK_A, LOOK_B]);
      const amount = params.line_items[0].price_data.unit_amount;

      // Stripe redelivers the same event.
      await fulfilment.handleCheckoutCompleted(
        paidSession(session.id, params.metadata, amount),
      );

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.lookKeys.sort()).toEqual([LOOK_A, LOOK_B].sort());
      expect(order.images).toHaveLength(3);
      expect(order.amountCents).toBe(499);
      expect(purchases).toEqual([]);
      expect(order.paidAt).not.toBeNull();
      await settle(orderId);
    });

    it('ignores a checkout that is not paid', async () => {
      const { params, session } = await startCheckout([LOOK_A]);
      await fulfilment.handleCheckoutCompleted({
        ...paidSession(session.id, params.metadata, 500),
        payment_status: 'unpaid',
      } as StripeCheckoutSession);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: params.metadata.orderId },
      });
      expect(order.status).toBe('pending');
    });

    it('generates every photo, emails the private link once and records the cost', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      // A second pass, as a page read would start, changes nothing.
      await fulfilment.advance(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.status).toBe('ready');
      expect(order.costCents).toBe(15);
      expect(order.images.every((image) => image.status === 'ready')).toBe(
        true,
      );
      expect(order.images[0].width).toBe(1024);

      const paid = captured.filter(
        (item) => item.distinctId === `event-order:${orderId}`,
      );
      expect(paid).toHaveLength(1);
      expect(paid[0].event).toBe('event_paid');
      expect(paid[0].properties).toMatchObject({
        amountCents: 499,
        event: 'christmas',
        looks: 1,
      });
      expect(JSON.stringify(paid[0])).not.toContain(email);

      const ready = sentEmails.filter((mail) => mail.to === email);
      expect(ready.length).toBeGreaterThanOrEqual(1);
      const mail = ready.at(-1);
      expect(mail?.subject).toBe('Your Christmas photos are ready');
      // The first photos show inline, linked to the private page.
      expect(mail?.html?.match(/<img [^>]*alt="Christmas card"/g)).toHaveLength(
        3,
      );
      const token = links.tokenFor(orderId);
      expect(mail?.text).toContain(
        `https://genfeed.test/christmas/photos/${token}`,
      );
      expect(order.tokenHash).toBe(links.hashToken(token));
      expect(order.tokenHash).not.toContain(token);
    });

    it('sends the ready email again when the page is read after a failed send', async () => {
      vi.mocked(notifications.deliverEmail).mockRejectedValueOnce(
        new Error('Delivery failed'),
      );
      let release!: () => void;
      const pending = new Promise<void>((resolve) => {
        release = resolve;
      });
      const attachment = vi
        .spyOn(library, 'attachReadyOrder')
        .mockImplementationOnce(() => pending);
      try {
        const { orderId } = await payFor([LOOK_A]);
        // The first email failed, but generation is still attaching the photos.
        await vi.waitFor(
          () => expect(attachment).toHaveBeenCalledWith(orderId),
          { interval: 25, timeout: 10_000 },
        );
        const order = await prisma.eventOrder.findUniqueOrThrow({
          where: { id: orderId },
        });
        expect(order.status).toBe('ready');
        expect(order.deliveryEmailSentAt).toBeNull();

        const token = links.tokenFor(orderId);
        await Promise.all([orders.view(token), orders.view(token)]);
        await vi.waitFor(
          async () => {
            const current = await prisma.eventOrder.findUniqueOrThrow({
              where: { id: orderId },
            });
            expect(current.deliveryEmailSentAt).not.toBeNull();
          },
          { interval: 25, timeout: 10_000 },
        );
        expect(sentEmails).toHaveLength(1);
        expect(sentEmails[0].idempotencyKey).toBe(`events/ready/${orderId}/1`);
      } finally {
        release();
        attachment.mockRestore();
      }
    });

    it('removes old unpaid photos and unpaid orders but keeps a paid order photo', async () => {
      const paid = await payFor([LOOK_A]);
      await settle(paid.orderId);
      const paidOrder = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: paid.orderId },
      });
      const unpaidUploadId = await newUpload();
      const unpaidUpload = await prisma.eventUpload.findUniqueOrThrow({
        where: { id: unpaidUploadId },
      });
      const longAgo = new Date(Date.now() - 10 * 24 * 60 * 60_000);
      await prisma.eventUpload.updateMany({
        data: { createdAt: longAgo },
        where: {
          storageKey: { in: [unpaidUpload.storageKey, paidOrder.sourceKey] },
        },
      });
      const { checkoutUrl } = await checkout
        .createCheckout('christmas', {
          email: 'abandoned@example.com',
          lookKeys: [LOOK_A],
          photos: 3,
          uploadId: await newUpload(),
        })
        .then((result) => ({ checkoutUrl: result.url }));
      expect(checkoutUrl).toContain('checkout.stripe.test');
      await prisma.eventOrder.updateMany({
        data: { createdAt: longAgo },
        where: { email: 'abandoned@example.com' },
      });
      deletedObjects.length = 0;

      await uploads.sweepStale();

      expect(deletedObjects).toContain(unpaidUpload.storageKey);
      expect(deletedObjects).not.toContain(paidOrder.sourceKey);
      const remaining = await prisma.eventUpload.findMany({
        where: {
          storageKey: { in: [unpaidUpload.storageKey, paidOrder.sourceKey] },
        },
      });
      expect(remaining).toHaveLength(0);
      const abandoned = await prisma.eventOrder.findFirstOrThrow({
        where: { email: 'abandoned@example.com' },
      });
      expect(abandoned.isDeleted).toBe(true);
      const kept = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: paid.orderId },
      });
      expect(kept.isDeleted).toBe(false);
    });

    it('emails a sign-in link for a claim and imports the photos when that buyer signs in', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      const token = links.tokenFor(orderId);

      // Someone with the photo link asks to open them in Genfeed: the answer
      // carries no way in, and the link goes to the paid address only.
      const answer = await claims.requestClaim(token);
      expect(JSON.stringify(answer)).not.toContain(email);
      expect(magicLinks).toHaveLength(1);
      expect(magicLinks[0].email).toBe(email);
      expect(magicLinks[0].callbackURL).toContain('utm_source=event-christmas');
      await claims.requestClaim(token);
      expect(magicLinks).toHaveLength(1);

      const { brandId, organizationId, userId } = await createAccount({
        email: email.toUpperCase(),
        emailVerified: false,
      });

      // An unverified address proves nothing, so nothing moves.
      await library.importForUser(userId);
      expect(
        (await prisma.eventOrder.findUniqueOrThrow({ where: { id: orderId } }))
          .claimedUserId,
      ).toBeNull();

      await prisma.user.update({
        data: { emailVerified: true },
        where: { id: userId },
      });
      await library.importForUser(userId);
      await library.importForUser(userId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      expect(order.claimedUserId).toBe(userId);
      const imported = await prisma.ingredient.findMany({
        where: { organizationId, s3Key: { contains: orderId } },
      });
      expect(imported).toHaveLength(3);
      expect(imported.every((row) => row.s3Key?.includes(orderId))).toBe(true);
      expect(imported.every((row) => row.brandId === brandId)).toBe(true);
      expect((await orders.view(token)).claimed).toBe(true);
    });

    it('puts the photos in the Library of an account that signs in later with the paid address, without a claim request', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      const account = await createAccount({ emailVerified: true });

      await library.importForUser(account.userId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      expect(order.claimedUserId).toBe(account.userId);
      const imported = await prisma.ingredient.findMany({
        where: {
          organizationId: account.organizationId,
          s3Key: { contains: orderId },
        },
      });
      expect(imported).toHaveLength(3);
    });

    it('puts the photos straight into the Library when the paid address already has a verified account', async () => {
      const account = await createAccount({ emailVerified: true });
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);

      await vi.waitFor(
        async () => {
          const order = await prisma.eventOrder.findUniqueOrThrow({
            where: { id: orderId },
          });
          expect(order.claimedUserId).toBe(account.userId);
        },
        { interval: 25, timeout: 10_000 },
      );
      const imported = await prisma.ingredient.findMany({
        where: {
          organizationId: account.organizationId,
          s3Key: { contains: orderId },
        },
      });
      expect(imported).toHaveLength(3);
      expect(imported.every((row) => row.brandId === account.brandId)).toBe(
        true,
      );
    });

    it('leaves the photos on the private link when the account with that address is unverified', async () => {
      const account = await createAccount({ emailVerified: false });
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      await library.importForUser(account.userId);

      expect(
        (await prisma.eventOrder.findUniqueOrThrow({ where: { id: orderId } }))
          .claimedUserId,
      ).toBeNull();
    });

    it('keeps a paid order apart from an account whose address only resembles it', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      // `_` stands for any one character in an SQL pattern: here, the `-`.
      const account = await createAccount({
        email: email.replace('-', '_'),
        emailVerified: true,
      });

      await library.importForUser(account.userId);

      expect(
        (await prisma.eventOrder.findUniqueOrThrow({ where: { id: orderId } }))
          .claimedUserId,
      ).toBeNull();
    });

    it('attaches a ready order only to the account with exactly its address', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      await createAccount({ emailVerified: true });
      await prisma.eventOrder.update({
        data: { email: email.replace('-', '_') },
        where: { id: orderId },
      });

      await library.attachReadyOrder(orderId);

      expect(
        (await prisma.eventOrder.findUniqueOrThrow({ where: { id: orderId } }))
          .claimedUserId,
      ).toBeNull();
    });

    it('opens the order only on its private token', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);

      const view = await orders.view(links.tokenFor(orderId));
      expect(view.status).toBe('ready');
      expect(view.photoCount).toBe(3);
      expect(view.looks).toHaveLength(1);
      expect(view.looks[0].images[0].url).toMatch(/^https:\/\/signed\.test\//);
      expect(view.emailMasked).toMatch(/^b\*\*\*@example\.com$/);
      expect(JSON.stringify(view)).not.toContain(email);

      await expect(orders.view('x'.repeat(43))).rejects.toThrow();
      await expect(orders.view('short')).rejects.toThrow();
    });

    it('does not open an unpaid or an expired order', async () => {
      const { params } = await startCheckout([LOOK_A]);
      const unpaidToken = links.tokenFor(params.metadata.orderId);
      await expect(orders.view(unpaidToken)).rejects.toThrow();

      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      // tenant-scope-ignore: test setup on the order this spec created.
      await prisma.eventOrder.update({
        data: { expiresAt: new Date(Date.now() - 1000) },
        where: { id: orderId },
      });
      await expect(orders.view(links.tokenFor(orderId))).rejects.toThrow();
    });

    it('reports the checkout status without the token', async () => {
      const { orderId, session } = await payFor([LOOK_A]);
      await settle(orderId);

      const status = await orders.checkoutSessionStatus(session.id);
      expect(status.status).toBe('ready');
      expect(JSON.stringify(status)).not.toContain(links.tokenFor(orderId));
      // The page the buyer lands on shows each photo of this checkout as it finishes.
      expect(status.photos).toHaveLength(3);
      expect(status.photos.every((photo) => photo.status === 'ready')).toBe(
        true,
      );
      expect(status.photos[0].url).toMatch(/^https:\/\/signed\.test\//);
      await expect(
        orders.checkoutSessionStatus('cs_unknown'),
      ).rejects.toThrow();
    });

    it('fails an order whose photos all fail, after two attempts, and sends no email', async () => {
      refuseEveryPhoto();
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.status).toBe('failed');
      expect(order.images.every((image) => image.status === 'failed')).toBe(
        true,
      );
      expect(order.images.every((image) => image.attempts === 2)).toBe(true);
      expect(order.images[0].error).toBe('provider refused the photo');
      expect(sentEmails).toHaveLength(0);
    });

    it.each(EVENT_SLUGS.filter((slug) => EVENT_PAGES[slug].looks.length > 0))(
      'makes %s photos through the shared generation service',
      async (slug) => {
        const [{ key }] = EVENT_PAGES[slug].looks;
        const { orderId } = await payFor([key], 3, 'en', slug);
        await settle(orderId);

        const order = await prisma.eventOrder.findUniqueOrThrow({
          include: { images: true },
          where: { id: orderId },
        });
        expect(order).toMatchObject({ slug, status: 'ready' });
        expect(
          order.images.map(({ predictionId }) => predictionId).sort(),
        ).toEqual(
          replicate.state.submissions
            .map(({ predictionId }) => predictionId)
            .sort(),
        );
        const look = findEventLookGeneration(slug, key);
        for (const { input, model } of replicate.state.submissions) {
          expect(model).toBe(look?.model);
          expect(input.prompt).toContain(look?.prompt);
        }
      },
    );

    it('never has two photos of one order at a provider whose model takes one at a time', async () => {
      const { orderId } = await payFor([LOOK_A, LOOK_B], 10);
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.status).toBe('ready');
      expect(order.images).toHaveLength(10);
      expect(replicate.state.submissions).toHaveLength(10);
      expect(replicate.state.peakInFlight).toEqual({ [EVENT_IMAGE_MODEL]: 1 });
    });

    it('does not call an order with a failed photo ready, and sends no ready email', async () => {
      refuseLook(LOOK_B);
      const { orderId } = await payFor([LOOK_A, LOOK_B]);
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(
        new Set(
          order.images.map((image) => `${image.lookKey}:${image.status}`),
        ),
      ).toEqual(new Set([`${LOOK_A}:ready`, `${LOOK_B}:failed`]));
      expect(order).toMatchObject({
        deliveryEmailSentAt: null,
        readyAt: null,
        status: 'failed',
      });
      expect(sentEmails).toHaveLength(0);
    });

    it('sends the ready email once a free retry completes the order', async () => {
      refuseLook(LOOK_B);
      const { orderId } = await payFor([LOOK_A, LOOK_B]);
      await settle(orderId);
      expect(sentEmails).toHaveLength(0);

      replicate.state.failWith = () => null;
      const token = links.tokenFor(orderId);
      const missing = (await orders.view(token)).looks.flatMap(
        (look) => look.failed,
      );
      for (const photo of missing) {
        await orders.regenerate(token, photo.id);
      }
      await vi.waitFor(
        async () => {
          expect((await orders.view(token)).status).toBe('ready');
          expect(sentEmails).toHaveLength(1);
        },
        { interval: 25, timeout: 10_000 },
      );
      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.readyAt).not.toBeNull();
      // Every photo is paid for once: refused submissions cost nothing.
      expect(order.costCents).toBe(
        order.images.length * EVENT_IMAGE_COST_CENTS,
      );
    });

    it('finishes an order a restart left behind, without paying again for a submitted photo', async () => {
      const { params } = await startCheckout([LOOK_A]);
      const { orderId } = params.metadata;
      const lost = new Date(Date.now() - 60 * 60_000);
      await prisma.eventOrder.update({
        data: { paidAt: lost, status: 'generating' },
        where: { id: orderId },
      });
      await prisma.eventOrderImage.createMany({
        data: [
          {
            attempts: 1,
            lookKey: LOOK_A,
            orderId,
            position: 0,
            predictionId: 'pred-before-restart',
            startedAt: lost,
            status: 'running',
          },
          { lookKey: LOOK_A, orderId, position: 1 },
          { lookKey: LOOK_A, orderId, position: 2 },
        ],
      });

      await fulfilment.resumeUnfinishedOrders();
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.status).toBe('ready');
      expect(order.images.every((image) => image.status === 'ready')).toBe(
        true,
      );
      expect(replicate.state.polled).toContain('pred-before-restart');
      expect(replicate.state.submissions).toHaveLength(order.images.length - 1);
      expect(order.costCents).toBe(
        order.images.length * EVENT_IMAGE_COST_CENTS,
      );
      expect(sentEmails).toHaveLength(1);
    });

    it('generates each photo once when Stripe repeats a webhook', async () => {
      const { params, session } = await startCheckout([LOOK_A, LOOK_B]);
      const paid = paidSession(
        session.id,
        params.metadata,
        params.line_items[0].price_data.unit_amount,
      );
      await Promise.all([
        fulfilment.handleCheckoutCompleted(paid),
        fulfilment.handleCheckoutCompleted(paid),
      ]);
      await settle(params.metadata.orderId);
      await fulfilment.handleCheckoutCompleted(paid);
      await settle(params.metadata.orderId);

      expect(replicate.state.submissions).toHaveLength(3);
      expect(sentEmails).toHaveLength(1);
    });

    it('charges no credits for a guest order, whether it succeeds or fails', async () => {
      // Other specs write credits to this database at the same time, so look at
      // what this order writes rather than at how many rows the tables hold.
      writtenTables.length = 0;
      const succeeded = await payFor([LOOK_A]);
      await settle(succeeded.orderId);
      refuseEveryPhoto();
      const refused = await payFor([LOOK_A]);
      await settle(refused.orderId);

      expect(writtenTables).toContain('event_orders');
      expect(
        writtenTables.filter((table) => table.startsWith('credit_')),
      ).toEqual([]);
    });

    it('lets the buyer retry a failed photo for free, up to twice, and never when the picture itself was refused', async () => {
      refuseEveryPhoto();
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      const token = links.tokenFor(orderId);

      const failedView = await orders.view(token);
      const failed = failedView.looks[0].failed;
      expect(failed).toHaveLength(3);
      expect(failed.every((photo) => photo.canRegenerate)).toBe(true);
      expect(failed[0].kind).toBe('unknown');

      replicate.state.failWith = () => null;
      await orders.regenerate(token, failed[0].id);
      await settle(orderId);

      const afterOne = await orders.view(token);
      // Two paid photos are still missing, so the order is not ready.
      expect(afterOne.status).toBe('failed');
      expect(afterOne.looks[0].images).toHaveLength(1);
      expect(afterOne.looks[0].failed).toHaveLength(2);
      const retried = await prisma.eventOrderImage.findUniqueOrThrow({
        where: { id: failed[0].id },
      });
      expect(retried).toMatchObject({ regenerations: 1, status: 'ready' });
      expect(sentEmails).toHaveLength(0);

      // A photo the provider refused is not offered, and the server refuses it too.
      await prisma.eventOrderImage.update({
        data: { failureKind: 'photo' },
        where: { id: failed[1].id },
      });
      await expect(orders.regenerate(token, failed[1].id)).rejects.toThrow();
      const refused = (await orders.view(token)).looks[0].failed.find(
        (photo) => photo.id === failed[1].id,
      );
      expect(refused?.canRegenerate).toBe(false);

      // After two free retries the third is refused.
      await prisma.eventOrderImage.update({
        data: { regenerations: 2 },
        where: { id: failed[2].id },
      });
      await expect(orders.regenerate(token, failed[2].id)).rejects.toThrow();
      // A ready photo cannot be "retried" either.
      await expect(orders.regenerate(token, failed[0].id)).rejects.toThrow();
    });

    it('waits and goes again when Replicate throttles a photo, so a low balance does not leave the order short', async () => {
      MediaGenerationService.throttleWaitMs = 5;
      replicate.state.submitErrors = [throttled(), throttled()];
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.status).toBe('ready');
      expect(order.images.every((image) => image.status === 'ready')).toBe(
        true,
      );
      MediaGenerationService.throttleWaitMs = 15_000;
    });

    it('keeps every look when two further packs settle at the same time', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      const token = links.tokenFor(orderId);
      const sessions: StripeCheckoutSession[] = [];
      for (const lookKey of [LOOK_B, LOOK_C]) {
        sessionsCreate.mockClear();
        await checkout.addLooks(token, { lookKeys: [lookKey], photos: 3 });
        const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
          line_items: Array<{ price_data: { unit_amount: number } }>;
          metadata: Record<string, string>;
        };
        const session = (await sessionsCreate.mock.results[0]?.value) as {
          id: string;
        };
        sessions.push(
          paidSession(
            session.id,
            params.metadata,
            params.line_items[0].price_data.unit_amount,
          ),
        );
      }
      // Each payment reads the order before the other writes, unless one waits.
      const racing = new EventFulfilmentService(
        pauseAfterOrderRead(2),
        files,
        media,
        deliveryEmail,
        library,
        funnel,
        logger,
        purchaseQueue,
      );
      await Promise.all(
        sessions.map((session) => racing.handleCheckoutCompleted(session)),
      );
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.lookKeys.sort()).toEqual([LOOK_A, LOOK_B, LOOK_C].sort());
      expect(order.images).toHaveLength(9);
    });

    it('delivers an order whose delayed payment settles after cleanup retired it', async () => {
      const { params, session } = await startCheckout([LOOK_A]);
      const { orderId } = params.metadata;
      await prisma.eventOrder.update({
        data: { createdAt: new Date(Date.now() - 10 * 24 * 60 * 60_000) },
        where: { id: orderId },
      });
      await uploads.sweepStale();
      const retired = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      expect(retired.isDeleted).toBe(true);

      await fulfilment.handleCheckoutCompleted(
        paidSession(
          session.id,
          params.metadata,
          params.line_items[0].price_data.unit_amount,
        ),
      );
      await settle(orderId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.isDeleted).toBe(false);
      expect(order.images).toHaveLength(3);
      expect((await orders.checkoutSessionStatus(session.id)).status).toBe(
        'ready',
      );
    });

    it('adds a further pack to a paid order, continuing each look after its photos, and emails again when they are ready', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      const token = links.tokenFor(orderId);
      sentEmails.length = 0;

      sessionsCreate.mockClear();
      await checkout.addLooks(token, {
        lookKeys: [LOOK_A, LOOK_B, LOOK_C],
        photos: 10,
      });
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        line_items: Array<{ price_data: { unit_amount: number } }>;
        metadata: Record<string, string>;
        success_url: string;
      };
      expect(params.line_items[0].price_data.unit_amount).toBe(799);
      expect(params.success_url).toBe(
        `https://genfeed.test/christmas/photos/${token}?added=1`,
      );
      const session = (await sessionsCreate.mock.results[0]?.value) as {
        id: string;
      };
      await fulfilment.handleCheckoutCompleted(
        paidSession(session.id, params.metadata, 799),
      );
      await vi.waitFor(
        async () => {
          const current = await prisma.eventOrder.findUniqueOrThrow({
            where: { id: orderId },
          });
          expect(current.lookKeys).toHaveLength(3);
          expect(current.status).toBe('ready');
          expect(sentEmails).toHaveLength(1);
        },
        { interval: 25, timeout: 10_000 },
      );

      const order = await prisma.eventOrder.findUniqueOrThrow({
        include: { images: true },
        where: { id: orderId },
      });
      expect(order.lookKeys.sort()).toEqual([LOOK_A, LOOK_B, LOOK_C].sort());
      // 3 from the first pack, then 10 split 4, 3, 3 across the three looks.
      expect(order.images).toHaveLength(13);
      const count = (lookKey: string) =>
        order.images.filter((image) => image.lookKey === lookKey).length;
      expect(count(LOOK_A)).toBe(7);
      expect(count(LOOK_B)).toBe(3);
      expect(count(LOOK_C)).toBe(3);
      const positionsOfA = order.images
        .filter((image) => image.lookKey === LOOK_A)
        .map((image) => image.position)
        .sort((x, y) => x - y);
      expect(positionsOfA).toEqual([0, 1, 2, 3, 4, 5, 6]);
      expect(order.amountCents).toBe(499 + 799);
      expect(sentEmails).toHaveLength(1);

      await expect(
        checkout.addLooks(token, { lookKeys: [LOOK_A, LOOK_B], photos: 1 }),
      ).rejects.toThrow(/covers at most/);
      await expect(
        checkout.addLooks(token, { lookKeys: [LOOK_A], photos: 7 }),
      ).rejects.toThrow(/not available/);
    });

    it('sells only the packs the event offers and no more looks than photos', async () => {
      await expect(
        checkout.createCheckout('christmas', {
          email,
          lookKeys: [LOOK_A],
          photos: 5,
          uploadId: await newUpload(),
        }),
      ).rejects.toThrow(/not available/);
      await expect(
        checkout.createCheckout('christmas', {
          email,
          lookKeys: [LOOK_A, LOOK_B],
          photos: 1,
          uploadId: await newUpload(),
        }),
      ).rejects.toThrow(/covers at most/);
    });

    it('prices a single photo at $2.99 and a pack of ten at $7.99', async () => {
      const single = await startCheckout([LOOK_A], 1);
      expect(single.params.line_items[0].price_data.unit_amount).toBe(299);
      const ten = await startCheckout([LOOK_A, LOOK_B, LOOK_C], 10);
      expect(ten.params.line_items[0].price_data.unit_amount).toBe(799);
    });

    it('sells in euros on the French, German and Spanish pages and in dollars elsewhere', async () => {
      for (const locale of ['fr', 'de', 'es'] as const) {
        const { params } = await startCheckout([LOOK_A], 3, locale);
        expect(params.line_items[0].price_data).toMatchObject({
          currency: 'eur',
          unit_amount: 499,
        });
      }
      const english = await startCheckout([LOOK_A], 3, 'en');
      expect(english.params.line_items[0].price_data.currency).toBe('usd');
    });

    it('keeps a further pack in the currency the order was first paid in', async () => {
      const { orderId } = await payFor([LOOK_A], 1, 'fr');
      await settle(orderId);
      const order = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      expect(order.currency).toBe('eur');

      sessionsCreate.mockClear();
      await checkout.addLooks(links.tokenFor(orderId), {
        lookKeys: [LOOK_A, LOOK_B],
        photos: 3,
        locale: 'en',
      });
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        line_items: Array<{ price_data: { currency: string } }>;
        locale: string;
      };
      expect(params.line_items[0].price_data.currency).toBe('eur');
      expect(params.locale).toBe('en');

      // Without a page language, the further pack reads in the order's.
      sessionsCreate.mockClear();
      await checkout.addLooks(links.tokenFor(orderId), {
        lookKeys: [LOOK_A, LOOK_B],
        photos: 3,
      });
      const fallback = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        locale: string;
      };
      expect(fallback.locale).toBe('fr');
    });

    it('puts every purchase of a signed-in buyer on one named Stripe customer and one named product', async () => {
      signedInUserId = (await createAccount({ emailVerified: true })).userId;
      customersCreate.mockClear();
      productsCreate.mockClear();
      knownProducts.clear();
      customerSearchHit = null;
      const first = await startCheckout([LOOK_A], 1);
      expect(customersCreate).toHaveBeenCalledTimes(1);
      expect(first.params).toMatchObject({
        customer: expect.stringMatching(/^cus_event_/),
      });
      expect(first.params).not.toHaveProperty('customer_email');
      expect(
        (
          first.params.line_items[0] as unknown as {
            price_data: { product: string };
          }
        ).price_data.product,
      ).toBe('event-christmas-photos');
      expect(productsCreate).toHaveBeenCalledTimes(1);
      expect(productsCreate.mock.calls[0]?.[0]).toMatchObject({
        id: 'event-christmas-photos',
        name: 'Christmas photos',
      });

      // The next checkout finds the customer and the product instead of making new ones.
      customerSearchHit = { id: 'cus_existing_buyer' };
      const second = await startCheckout([LOOK_A], 1);
      expect(customersCreate).toHaveBeenCalledTimes(1);
      expect(productsCreate).toHaveBeenCalledTimes(1);
      expect(second.params).toMatchObject({ customer: 'cus_existing_buyer' });

      // Without that session the same address pays as a guest.
      signedInUserId = null;
      const guest = await startCheckout([LOOK_A], 1);
      expect(guest.params).toMatchObject({ customer_email: email });
      expect(guest.params).not.toHaveProperty('customer');
      customerSearchHit = null;
    });

    it('emails the link again once per cooldown and says nothing about unknown buyers', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      sentEmails.length = 0;

      await orders.resend({ email: email.toUpperCase(), slug: 'christmas' });
      await orders.resend({ email, slug: 'christmas' });
      await orders.resend({
        email: 'nobody@example.com',
        slug: 'christmas',
      });

      const links_ = sentEmails.filter(
        (mail) => mail.subject === 'Your private photo link',
      );
      expect(links_.length).toBeGreaterThanOrEqual(1);
      expect(links_.every((mail) => mail.to === email)).toBe(true);
      expect(sentEmails.some((mail) => mail.to === 'nobody@example.com')).toBe(
        false,
      );
    });
  },
);
