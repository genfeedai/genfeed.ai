import { randomUUID } from 'node:crypto';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { UserSetupService } from '@api/collections/users/services/user-setup.service';
import { EventCheckoutService } from '@api/events/event-checkout.service';
import { EventClaimService } from '@api/events/event-claim.service';
import { EventDeliveryEmailService } from '@api/events/event-delivery-email.service';
import { EventFulfilmentService } from '@api/events/event-fulfilment.service';
import type { EventImageGeneratorService } from '@api/events/event-image-generator.service';
import { EventOrderLinkService } from '@api/events/event-order-link.service';
import { EventOrdersService } from '@api/events/event-orders.service';
import { EventUploadsService } from '@api/events/event-uploads.service';
import type { ServerFunnelCaptureService } from '@api/services/analytics/server-funnel-capture.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type {
  StripeCheckoutSession,
  StripeService,
} from '@api/services/integrations/stripe/services/stripe.service';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PrismaClient } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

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
    });
    const email = `buyer-${randomUUID()}@example.com`;

    const config = {
      get: (key: string) =>
        ({
          BETTER_AUTH_SECRET: 'event-orders-test-secret',
          GENFEEDAI_PUBLIC_URL: 'https://genfeed.test',
          STRIPE_SECRET_KEY: 'sk_test_events',
        })[key],
    } as unknown as ConfigService;
    const logger = {
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as LoggerService;

    let sessionCounter = 0;
    const sessionsCreate = vi.fn(async (_params: unknown) => {
      sessionCounter += 1;
      return {
        id: `cs_test_${randomUUID()}_${sessionCounter}`,
        url: 'https://checkout.stripe.test/pay',
      };
    });
    const stripe = {
      stripe: { checkout: { sessions: { create: sessionsCreate } } },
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

    let generatorShouldFail = false;
    const generator = {
      generate: vi.fn(
        async (request: {
          onSubmitted: (predictionId: string) => Promise<void>;
        }) => {
          await request.onSubmitted(`pred-${randomUUID()}`);
          if (generatorShouldFail) {
            throw new Error('provider refused the photo');
          }
          return { data: Buffer.from('jpeg-bytes'), extension: 'jpg' };
        },
      ),
    } as unknown as EventImageGeneratorService;

    const sentEmails: Array<{
      idempotencyKey?: string;
      subject: string;
      text?: string;
      to: string;
    }> = [];
    const notifications = {
      deliverEmail: vi.fn(
        async (payload: {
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

    const db = prisma as unknown as PrismaService;
    const links = new EventOrderLinkService(config);
    const uploads = new EventUploadsService(db, files, logger);
    const checkout = new EventCheckoutService(
      db,
      stripe,
      config,
      links,
      uploads,
      logger,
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
    const fulfilment = new EventFulfilmentService(
      db,
      files,
      generator,
      deliveryEmail,
      funnel,
      logger,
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
    let setupIds = { brandId: '', organizationId: '' };
    const userSetup = {
      initializeUserResources: async () => ({
        brand: { id: setupIds.brandId },
        organization: { id: setupIds.organizationId },
      }),
    } as unknown as UserSetupService;
    const claims = new EventClaimService(
      db,
      orders,
      betterAuth,
      userSetup,
      config,
      logger,
    );

    async function newUpload(): Promise<string> {
      const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
      const { uploadId } = await uploads.create({
        buffer: jpeg,
        size: jpeg.length,
      });
      return uploadId;
    }

    /** Starts a checkout and returns the order id and the Stripe session it made. */
    async function startCheckout(lookKeys: string[]) {
      sessionsCreate.mockClear();
      await checkout.createCheckout('christmas', {
        attribution: { utmCampaign: 'xmas', utmSource: 'meta' },
        email,
        lookKeys,
        uploadId: await newUpload(),
      });
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        line_items: Array<{ price_data: { unit_amount: number } }>;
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

    async function payFor(lookKeys: string[]) {
      const { params, session } = await startCheckout(lookKeys);
      await fulfilment.handleCheckoutCompleted(
        paidSession(
          session.id,
          params.metadata,
          params.line_items[0].price_data.unit_amount,
        ),
      );
      return { orderId: params.metadata.orderId, params, session };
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

    beforeEach(() => {
      sentEmails.length = 0;
      captured.length = 0;
      magicLinks.length = 0;
      generatorShouldFail = false;
    });

    afterAll(async () => {
      // tenant-scope-ignore: test cleanup of rows this spec created by the buyer email.
      await prisma.eventOrder.deleteMany({ where: { email } });
      await prisma.$disconnect();
    });

    it('prices a checkout from the config and returns to the thanks page', async () => {
      const { params } = await startCheckout([LOOK_A, LOOK_B]);

      expect(params.line_items[0].price_data.unit_amount).toBe(700);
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
        uploadId: await newUpload(),
      });
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        cancel_url: string;
        success_url: string;
      };
      expect(params.cancel_url).toBe('https://genfeed.test/fr/christmas');
      expect(params.success_url).toContain('/fr/christmas/thanks?');
    });

    it('refuses an unknown look, an unknown event and a missing photo', async () => {
      await expect(
        checkout.createCheckout('christmas', {
          email,
          lookKeys: ['christmas-nope'],
          uploadId: await newUpload(),
        }),
      ).rejects.toThrow(/not available/);
      await expect(
        checkout.createCheckout('easter', {
          email,
          lookKeys: [LOOK_A],
          uploadId: await newUpload(),
        }),
      ).rejects.toThrow();
      await expect(
        checkout.createCheckout('christmas', {
          email,
          lookKeys: [LOOK_A],
          uploadId: 'does-not-exist',
        }),
      ).rejects.toThrow(/Upload your photo again/);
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
      expect(order.images).toHaveLength(6);
      expect(order.amountCents).toBe(700);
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
        amountCents: 500,
        event: 'christmas',
        looks: 1,
      });
      expect(JSON.stringify(paid[0])).not.toContain(email);

      const ready = sentEmails.filter((mail) => mail.to === email);
      expect(ready.length).toBeGreaterThanOrEqual(1);
      const mail = ready.at(-1);
      expect(mail?.subject).toBe('Your photos are ready');
      const token = links.tokenFor(orderId);
      expect(mail?.text).toContain(
        `https://genfeed.test/christmas/photos/${token}`,
      );
      expect(order.tokenHash).toBe(links.hashToken(token));
      expect(order.tokenHash).not.toContain(token);
    });

    it('sends the ready email again when the page is read after a failed send', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      // The first send failed: the order is ready but no email is recorded.
      await prisma.eventOrder.update({
        data: { deliveryEmailSentAt: null },
        where: { id: orderId },
      });
      sentEmails.length = 0;

      await orders.view(links.tokenFor(orderId));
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

      const suffix = randomUUID().slice(0, 8);
      const userId = `claim-user-${suffix}`;
      const organizationId = `claim-org-${suffix}`;
      const brandId = `claim-brand-${suffix}`;
      await prisma.user.create({
        data: {
          email: email.toUpperCase(),
          emailVerified: false,
          handle: `claim-${suffix}`,
          id: userId,
        },
      });
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: 'Claim fixture',
          slug: `claim-${suffix}`,
          userId,
        },
      });
      await prisma.brand.create({
        data: {
          id: brandId,
          label: 'Claim fixture',
          organizationId,
          slug: `claim-${suffix}`,
          userId,
        },
      });
      setupIds = { brandId, organizationId };

      // An unverified address proves nothing, so nothing moves.
      await claims.importForUser(userId);
      expect(
        (await prisma.eventOrder.findUniqueOrThrow({ where: { id: orderId } }))
          .claimedUserId,
      ).toBeNull();

      await prisma.user.update({
        data: { emailVerified: true },
        where: { id: userId },
      });
      await claims.importForUser(userId);
      await claims.importForUser(userId);

      const order = await prisma.eventOrder.findUniqueOrThrow({
        where: { id: orderId },
      });
      expect(order.claimedUserId).toBe(userId);
      const imported = await prisma.ingredient.findMany({
        where: { organizationId },
      });
      expect(imported).toHaveLength(3);
      expect(imported.every((row) => row.s3Key?.includes(orderId))).toBe(true);
      expect(imported.every((row) => row.brandId === brandId)).toBe(true);
      expect((await orders.view(token)).claimed).toBe(true);
    });

    it('imports nothing for an order whose buyer never asked to open it in Genfeed', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);

      const suffix = randomUUID().slice(0, 8);
      const userId = `noclaim-user-${suffix}`;
      await prisma.user.create({
        data: {
          email,
          emailVerified: true,
          handle: `noclaim-${suffix}`,
          id: userId,
        },
      });
      await claims.importForUser(userId);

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
      expect(view.availableLookKeys).not.toContain(LOOK_A);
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
      await expect(
        orders.checkoutSessionStatus('cs_unknown'),
      ).rejects.toThrow();
    });

    it('fails an order whose photos all fail, after two attempts, and sends no email', async () => {
      generatorShouldFail = true;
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

    it('adds looks to a paid order for the extra price and emails again when they are ready', async () => {
      const { orderId } = await payFor([LOOK_A]);
      await settle(orderId);
      const token = links.tokenFor(orderId);
      sentEmails.length = 0;

      sessionsCreate.mockClear();
      await checkout.addLooks(token, { lookKeys: [LOOK_A, LOOK_B, LOOK_C] });
      const params = sessionsCreate.mock.calls[0]?.[0] as unknown as {
        line_items: Array<{ price_data: { unit_amount: number } }>;
        metadata: Record<string, string>;
        success_url: string;
      };
      // LOOK_A is already in the order, so two looks at $2.
      expect(params.line_items[0].price_data.unit_amount).toBe(400);
      expect(params.success_url).toBe(
        `https://genfeed.test/christmas/photos/${token}?added=1`,
      );
      const session = (await sessionsCreate.mock.results[0]?.value) as {
        id: string;
      };
      await fulfilment.handleCheckoutCompleted(
        paidSession(session.id, params.metadata, 400),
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
      expect(order.status).toBe('ready');
      expect(order.lookKeys.sort()).toEqual([LOOK_A, LOOK_B, LOOK_C].sort());
      expect(order.images).toHaveLength(9);
      expect(order.amountCents).toBe(900);
      expect(sentEmails).toHaveLength(1);

      await expect(
        checkout.addLooks(token, { lookKeys: [LOOK_A] }),
      ).rejects.toThrow(/already in your order/);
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
