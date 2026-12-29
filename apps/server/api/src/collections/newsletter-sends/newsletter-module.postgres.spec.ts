import { createHmac, generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { BrandKitAssetsService } from '@api/collections/brands/services/brand-kit-assets.service';
import type { CreatorDirectoryService } from '@api/collections/creator-payments/services/creator-directory.service';
import type { CreatorSubscriptionsService } from '@api/collections/creator-payments/services/creator-subscriptions.service';
import { NewsletterAnalyticsController } from '@api/collections/newsletter-analytics/controllers/newsletter-analytics.controller';
import { NewsletterAnalyticsService } from '@api/collections/newsletter-analytics/services/newsletter-analytics.service';
import { PublicNewsletterController } from '@api/collections/newsletter-sends/controllers/public-newsletter.controller';
import { NewsletterDeliveryLinksService } from '@api/collections/newsletter-sends/services/newsletter-delivery-links.service';
import {
  type NewsletterBrandLook,
  NewsletterEmailService,
} from '@api/collections/newsletter-sends/services/newsletter-email.service';
import { NewsletterProviderEventsService } from '@api/collections/newsletter-sends/services/newsletter-provider-events.service';
import { NewsletterPublicService } from '@api/collections/newsletter-sends/services/newsletter-public.service';
import { NewsletterRecipientAccessService } from '@api/collections/newsletter-sends/services/newsletter-recipient-access.service';
import { NewsletterSendsService } from '@api/collections/newsletter-sends/services/newsletter-sends.service';
import { NewsletterSettingsService } from '@api/collections/newsletter-sends/services/newsletter-settings.service';
import type { NewsletterUsageService } from '@api/collections/newsletter-sends/services/newsletter-usage.service';
import {
  createNewsletterToken,
  subscriberEmailHash,
} from '@api/collections/newsletter-sends/utils/newsletter-token.util';
import { BrandSubscribersService } from '@api/collections/newsletter-subscribers/services/brand-subscribers.service';
import type { NewslettersService } from '@api/collections/newsletters/services/newsletters.service';
import { EmailPerformanceService } from '@api/services/email-performance/email-performance.service';
import type { NotificationsService } from '@api/services/notifications/notifications.service';
import type {
  IEmailBatchDeliveryRequest,
  IEmailDeliveryRequest,
} from '@genfeedai/contracts/interfaces';
import { PrismaClient } from '@genfeedai/prisma';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ForbiddenException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import type { Request } from 'express';
import { Pool } from 'pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
// Share CI's explicitly provisioned verification DB; isolate every fixture in
// its own schema. Never use DATABASE_URL or production configuration.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

const MIGRATION_SQL = readFileSync(
  path.resolve(
    __dirname,
    '../../../../../../packages/prisma/prisma/migrations/20261109093000_newsletter_module/migration.sql',
  ),
  'utf8',
);

describe.skipIf(!connectionString)(
  'Newsletter subscribers and sends on PostgreSQL (#9724, #9726)',
  () => {
    const schema = `newsletter_${randomUUID().replaceAll('-', '')}`;
    const organizationId = 'org-newsletter';
    const user = {
      organizationId,
      userId: 'user-owner',
    } as AuthenticatedUser;
    let pool: Pool;
    let prisma: PrismaClient;
    let subscribers: BrandSubscribersService;
    let sends: NewsletterSendsService;
    let analytics: NewsletterAnalyticsController;
    let webhook: EmailPerformanceService;
    let postalAddress: string | null;
    let privateCdn = true;
    let publicNewsletter: NewsletterPublicService;
    /** Every email handed to the notifications app, in order. */
    let outbox: IEmailDeliveryRequest[];
    const deliverBatch = vi.fn<NotificationsService['deliverEmailBatch']>();
    let rejectNextDelivery = false;
    /** People who may no longer publish to the brand. */
    const withoutBrandAccess = new Set<string>();
    let hasSubscriberCapacity = true;
    const checkCapacity = vi.fn(async () => hasSubscriberCapacity);
    /** Emails left this month; null is a plan without a cap. */
    let remainingEmails: number | null = null;

    const capacity = vi.fn(async () => remainingEmails);

    beforeAll(async () => {
      if (!connectionString)
        throw new Error('Explicit disposable database required');
      const url = new URL(connectionString);
      if (
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
        !['/billing_scope_test', '/genfeed_6507_disposable'].includes(
          url.pathname,
        )
      )
        throw new Error('Disposable local database required');
      pool = new Pool({ connectionString });
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(`SET search_path TO "${schema}"`);
      const client = await pool.connect();
      try {
        await client.query(`SET search_path TO "${schema}"`);
        await client.query(
          `CREATE TYPE "AssetScope" AS ENUM ('USER','BRAND','ORGANIZATION','PUBLIC')`,
        );
        await client.query(
          `CREATE TABLE "brands" ("id" text PRIMARY KEY, "organizationId" text NOT NULL, "label" text NOT NULL, "slug" text NOT NULL, "scope" "AssetScope" NOT NULL DEFAULT 'PUBLIC', "isDeleted" boolean NOT NULL DEFAULT false)`,
        );
        await client.query(
          `CREATE TABLE "users" ("id" text PRIMARY KEY, "email" text, "emailVerified" boolean NOT NULL DEFAULT false, "isDeleted" boolean NOT NULL DEFAULT false)`,
        );
        await client.query(
          `CREATE TABLE "newsletters" ("id" text PRIMARY KEY, "organizationId" text NOT NULL, "brandId" text, "label" text NOT NULL, "content" text, "summary" text, "status" text NOT NULL DEFAULT 'draft', "publishedAt" timestamp(3), "isDeleted" boolean NOT NULL DEFAULT false)`,
        );
        await client.query(
          `CREATE TABLE "email_suppressions" ("recipientHash" text PRIMARY KEY, "reason" text NOT NULL, "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
        );
        await client.query(
          `CREATE TABLE "email_provider_events" ("id" text PRIMARY KEY, "providerMessageId" text NOT NULL, "eventType" text NOT NULL, "occurredAt" timestamp(3) NOT NULL, "processedAt" timestamp(3), "lastAttemptAt" timestamp(3), "createdAt" timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP)`,
        );
        await client.query(`
          CREATE TABLE articles (id text, label text, "organizationId" text, "brandId" text, "isDeleted" boolean);
          CREATE TABLE posts (LIKE articles);
          CREATE TABLE creator_subscriptions ("payerUserId" text, "organizationId" text, "brandId" text, "createdAt" timestamp, "isDeleted" boolean);
        `);
        // The real migration builds every newsletter table under test.
        await client.query(MIGRATION_SQL);
        await client.query(
          'CREATE TABLE "email_messages" ("id" text, "organizationId" text, "providerMessageId" text, "recipientHash" text, "isDeleted" boolean)',
        );
      } finally {
        client.release();
      }
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
      });
      const db = asPrismaService(prisma);
      const notifications = {
        deliverEmailBatch: deliverBatch,
        deliverEmail: async (request: IEmailDeliveryRequest) => {
          if (rejectNextDelivery) {
            rejectNextDelivery = false;
            throw new Error('Delivery unavailable');
          }
          outbox.push(request);
          return `msg-${outbox.length}-${randomUUID()}`;
        },
      } as unknown as NotificationsService;
      const config = asConfigService({
        apiUrl: 'https://api.genfeed.test',
        get isAuthorizedMediaDeliveryEnabled() {
          return privateCdn;
        },
        mediaUrlConfig: {
          cdnUrl: 'https://cdn.genfeed.test',
          signing: {
            privateKey: generateKeyPairSync('rsa', {
              modulusLength: 2048,
              privateKeyEncoding: { format: 'pem', type: 'pkcs1' },
            }).privateKey,
            keyPairId: 'TEST',
            ttlSeconds: 300,
          },
        },
        get: (key: string) =>
          key === 'TOKEN_ENCRYPTION_KEY' ? 'k'.repeat(32) : undefined,
      });
      const emails = new NewsletterEmailService(
        db,
        {} as NewsletterSettingsService,
        notifications,
        config,
      );
      vi.spyOn(emails, 'getBrandLook').mockImplementation(
        async (orgId, brandId) =>
          ({
            brand: {
              backgroundColor: null,
              bannerUrl: null,
              label: 'Field Notes',
              logoUrl: emails.brandAssetUrl(brandId, 'logo'),
              primaryColor: null,
            },
            brandId,
            footer: {
              attributionUrl: 'https://genfeed.ai',
              footerText: null,
              isAttributionEnabled: true,
              postalAddress,
              senderName: 'Field Notes',
            },
            fromName: 'Field Notes',
            organizationId: orgId,
            settings: {
              isWelcomeEnabled: false,
              replyTo: null,
              welcomeBody: null,
              welcomeSubject: null,
            },
            slug: 'field-notes',
          }) as unknown as NewsletterBrandLook,
      );
      const usage = {
        assertSendCapacity: async () => undefined,
        assertSubscriberCapacity: async () => undefined,
        hasSubscriberCapacity: checkCapacity,
        remainingEmails: capacity,
      } as unknown as NewsletterUsageService;
      const logger = createMockLogger();
      const brandAccess = {
        assert: async () => undefined,
        assertDistribution: async ({ userId }: { userId: string }) => {
          if (withoutBrandAccess.has(userId)) {
            throw new ForbiddenException('Brand access denied');
          }
        },
      } as unknown as BrandAccessService;
      // The profile's owner organization is looked up across tenants by the
      // real directory; here the handle resolves from the disposable table.
      const creators = {
        findPublicCreator: async (handle: string) => {
          const found = await pool.query<{
            id: string;
            label: string;
            organizationId: string;
            slug: string;
          }>(
            `SELECT "id","label","organizationId","slug" FROM "${schema}"."brands" WHERE "slug"=$1 AND "isDeleted"=false`,
            [handle],
          );
          const creator = found.rows[0];
          if (!creator) throw new Error('Creator not found');
          return creator;
        },
      } as unknown as CreatorDirectoryService;
      const deliveryLinks = new NewsletterDeliveryLinksService(emails, config);
      subscribers = new BrandSubscribersService(
        db,
        brandAccess,
        emails,
        usage,
        creators,
        logger,
        deliveryLinks,
      );
      publicNewsletter = new NewsletterPublicService(
        db,
        emails,
        {
          resolveBrandKitAssets: async (brand: string, org: string) => ({
            logo: { url: `https://cdn.genfeed.test/${org}/${brand}/logo.png` },
            banner: {
              url: `https://cdn.genfeed.test/${org}/${brand}/banner.png`,
            },
          }),
        } as unknown as BrandKitAssetsService,
        config,
      );
      analytics = new NewsletterAnalyticsController(
        new NewsletterAnalyticsService(db, brandAccess),
      );
      webhook = new EmailPerformanceService(
        db,
        notifications,
        {} as never,
        {} as never,
        {} as never,
        asConfigService({
          get: () => `whsec_${Buffer.from('local-test').toString('base64')}`,
        }),
        logger,
        new NewsletterProviderEventsService(db),
      );
      sends = new NewsletterSendsService(
        db,
        brandAccess,
        {} as NewslettersService,
        emails,
        usage,
        new NewsletterRecipientAccessService(
          db,
          {} as CreatorSubscriptionsService,
        ),
        new NewsletterProviderEventsService(db),
        logger,
        deliveryLinks,
      );
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    });

    beforeEach(() => {
      privateCdn = true;
      postalAddress = '1 Test Street';
      hasSubscriberCapacity = true;
      remainingEmails = null;
      outbox = [];
      deliverBatch
        .mockReset()
        .mockImplementation(
          async ({ messages }: IEmailBatchDeliveryRequest) => {
            outbox.push(...messages);
            return messages.map(() => ({ emailId: randomUUID() }));
          },
        );
      rejectNextDelivery = false;
      withoutBrandAccess.clear();
    });

    async function seedBrand(slug = 'field-notes'): Promise<string> {
      const brandId = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."brands" ("id","organizationId","label","slug") VALUES ($1,$2,'Field Notes',$3)`,
        [brandId, organizationId, slug],
      );
      return brandId;
    }

    async function seedSubscriber(
      brandId: string,
      email: string,
      status: string,
    ): Promise<string> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."brand_subscribers" ("id","organizationId","brandId","email","emailHash","status","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,now())`,
        [
          id,
          organizationId,
          brandId,
          email,
          subscriberEmailHash(email),
          status,
        ],
      );
      return id;
    }

    async function statusesOf(
      brandId: string,
    ): Promise<Record<string, string>> {
      const rows = await pool.query<{ email: string; status: string }>(
        `SELECT "email","status" FROM "${schema}"."brand_subscribers" WHERE "brandId"=$1 AND "isDeleted"=false ORDER BY "email"`,
        [brandId],
      );
      return Object.fromEntries(
        rows.rows.map((row) => [row.email, row.status]),
      );
    }

    async function seedAccount(
      email: string,
      isVerified: boolean,
    ): Promise<AuthenticatedUser> {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."users" ("id","email","emailVerified") VALUES ($1,$2,$3)`,
        [id, email, isVerified],
      );
      return { organizationId: 'org-reader', userId: id } as AuthenticatedUser;
    }

    async function seedSend(brandId: string): Promise<string> {
      const newsletterId = randomUUID();
      const sendId = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."newsletters" ("id","organizationId","brandId","label") VALUES ($1,$2,$3,'Issue 1')`,
        [newsletterId, organizationId, brandId],
      );
      await pool.query(
        `INSERT INTO "${schema}"."newsletter_sends" ("id","organizationId","brandId","newsletterId","userId","idempotencyKey","scheduledFor","subject","html","text","links","updatedAt") VALUES ($1,$2,$3,$4,'user-owner',$5,(now() AT TIME ZONE 'UTC') - interval '1 minute','Issue 1','<p>Hi</p><a href="{{link:0}}">Read</a><a href="{{unsubscribeUrl}}">Unsubscribe</a>','Hi Field Notes 1 Test Street {{unsubscribeUrl}}','["https://example.com/post"]'::jsonb,now())`,
        [
          sendId,
          organizationId,
          brandId,
          newsletterId,
          `newsletter/${newsletterId}`,
        ],
      );
      return sendId;
    }

    it('allows attribution to be turned off without a paid plan', async () => {
      const brandId = await seedBrand();
      const settings = new NewsletterSettingsService(asPrismaService(prisma));
      expect(
        (await settings.get(organizationId, brandId)).isAttributionEnabled,
      ).toBe(true);
      await settings.update(organizationId, brandId, {
        isAttributionEnabled: false,
      });
      expect(
        (await settings.get(organizationId, brandId)).isAttributionEnabled,
      ).toBe(false);
    });

    it('replays a lost acknowledgement with the same key and reconciles early receipts', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'early@example.test', 'active');
      await seedSubscriber(brandId, 'other@example.test', 'active');
      const sendId = await seedSend(brandId);
      const accepted = [{ emailId: randomUUID() }, { emailId: randomUUID() }];
      deliverBatch
        .mockImplementationOnce(async () => {
          await receipt(accepted[0].emailId, 'email.opened');
          throw new Error('Lost acknowledgement');
        })
        .mockResolvedValueOnce(accepted);
      await sends.processSend(sendId);
      await pool.query(
        `UPDATE "${schema}"."newsletter_send_recipients" SET "nextAttemptAt"=null WHERE "sendId"=$1`,
        [sendId],
      );
      await sends.processSend(sendId);
      expect(deliverBatch.mock.calls[1][0]).toEqual(
        deliverBatch.mock.calls[0][0],
      );
      const rows = await prisma.newsletterSendRecipient.findMany({
        where: { sendId },
        orderBy: { id: 'asc' },
      });
      expect(rows).toMatchObject([
        {
          status: 'sent',
          openCount: 1,
          providerMessageId: accepted[0].emailId,
        },
        {
          status: 'sent',
          openCount: 0,
          providerMessageId: accepted[1].emailId,
        },
      ]);
    });

    it('sends only the preview to a free reader and excludes suppressed, deleted and unsubscribed recipients on retry', async () => {
      const brandId = await seedBrand();
      for (const name of ['reader', 'suppressed', 'removed', 'left'])
        await seedSubscriber(brandId, `${name}@preview.test`, 'active');
      const sendId = await seedSend(brandId);
      await pool.query(
        `UPDATE "${schema}"."newsletters" SET "accessLevel"='paid' WHERE "brandId"=$1`,
        [brandId],
      );
      await pool.query(
        `UPDATE "${schema}"."newsletter_sends" SET "previewHtml"='<p>Preview</p>',"previewText"='Preview Field Notes 1 Test Street' WHERE "id"=$1`,
        [sendId],
      );
      deliverBatch.mockImplementationOnce(async ({ messages }) =>
        messages.map(() => ({ retryable: true, message: 'rate limited' })),
      );
      await sends.processSend(sendId);
      await pool.query(
        `UPDATE "${schema}"."newsletter_send_recipients" SET "nextAttemptAt"=null WHERE "sendId"=$1`,
        [sendId],
      );
      await pool.query(
        `UPDATE "${schema}"."brand_subscribers" SET "isDeleted"=true WHERE "brandId"=$1 AND "email"='removed@preview.test'`,
        [brandId],
      );
      await pool.query(
        `UPDATE "${schema}"."brand_subscribers" SET "status"='unsubscribed' WHERE "brandId"=$1 AND "email"='left@preview.test'`,
        [brandId],
      );
      await prisma.emailSuppression.create({
        data: {
          recipientHash: subscriberEmailHash('suppressed@preview.test'),
          reason: 'email.bounced',
        },
      });
      await sends.processSend(sendId);
      expect(outbox).toMatchObject([
        {
          to: 'reader@preview.test',
          html: '<p>Preview</p>',
          text: 'Preview Field Notes 1 Test Street',
        },
      ]);
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: sendId } }),
      ).toMatchObject({ sentCount: 1, skippedCount: 3 });
    });

    it('fails closed when the sender address changes after scheduling', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'compliance@batch.test', 'active');
      const sendId = await seedSend(brandId);
      postalAddress = '2 Other Street';
      await sends.processSend(sendId);
      expect(outbox).toEqual([]);
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: sendId } }),
      ).toMatchObject({ sentCount: 0, failedCount: 1 });
    });

    it('records partial results and retries only the transient failure with a new key', async () => {
      const brandId = await seedBrand();
      for (const name of ['ok', 'bad', 'retry'])
        await seedSubscriber(brandId, `${name}@batch.test`, 'active');
      const sendId = await seedSend(brandId);
      const accepted = randomUUID();
      deliverBatch.mockImplementationOnce(async ({ messages }) =>
        messages.map(({ to }) =>
          to === 'ok@batch.test'
            ? { emailId: accepted }
            : { message: 'rejected', retryable: to === 'retry@batch.test' },
        ),
      );
      await sends.processSend(sendId);
      const rows = await prisma.newsletterSendRecipient.findMany({
        where: { sendId },
        include: { subscriber: true },
      });
      expect(
        rows.find((r) => r.subscriber.email === 'ok@batch.test'),
      ).toMatchObject({ status: 'sent', providerMessageId: accepted });
      expect(
        rows.find((r) => r.subscriber.email === 'bad@batch.test'),
      ).toMatchObject({ status: 'failed', attemptCount: 1 });
      const retry = rows.find((r) => r.subscriber.email === 'retry@batch.test');
      expect(retry).toMatchObject({ status: 'pending', attemptCount: 1 });
      expect(retry?.nextAttemptAt?.getTime()).toBeGreaterThan(
        Date.now() + 50000,
      );
      await prisma.newsletterSendRecipient.update({
        where: { id: retry?.id },
        data: { nextAttemptAt: null },
      });
      await sends.processSend(sendId);
      expect(outbox.map((m) => m.to)).toEqual(['retry@batch.test']);
      expect(deliverBatch.mock.calls[0][0].idempotencyKey).not.toBe(
        deliverBatch.mock.calls[1][0].idempotencyKey,
      );
    });

    it('stops after five retryable failures', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'retry@exhausted.test', 'active');
      const sendId = await seedSend(brandId);
      deliverBatch.mockResolvedValue([{ message: 'busy', retryable: true }]);
      for (let attempt = 1; attempt <= 5; attempt++) {
        await sends.processSend(sendId);
        const row = await prisma.newsletterSendRecipient.findFirstOrThrow({
          where: { sendId },
        });
        expect(row).toMatchObject({
          attemptCount: attempt,
          status: attempt === 5 ? 'failed' : 'pending',
        });
        if (attempt !== 5)
          await prisma.newsletterSendRecipient.update({
            where: { id: row.id },
            data: { nextAttemptAt: null },
          });
      }
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: sendId } }),
      ).toMatchObject({ status: 'completed', failedCount: 1 });
    });

    it('pauses between pages and resumes only the unsent recipients', async () => {
      const brandId = await seedBrand();
      await Promise.all(
        Array.from({ length: 51 }, (_, i) =>
          seedSubscriber(brandId, `${i}@pause.test`, 'active'),
        ),
      );
      const sendId = await seedSend(brandId);
      deliverBatch.mockImplementationOnce(async ({ messages }) => {
        await sends.control(user, sendId, 'pause');
        outbox.push(...messages);
        return messages.map(() => ({ emailId: randomUUID() }));
      });
      await sends.processSend(sendId);
      expect(outbox).toHaveLength(50);
      await sends.control(user, sendId, 'resume');
      await sends.processSend(sendId);
      expect(outbox).toHaveLength(51);
      expect(new Set(outbox.map((item) => item.to)).size).toBe(51);
    });

    it('holds a part-sent issue whose sender lost the brand until someone else resumes it', async () => {
      const brandId = await seedBrand();
      await Promise.all(
        Array.from({ length: 51 }, (_, i) =>
          seedSubscriber(brandId, `${i}@lost-access.test`, 'active'),
        ),
      );
      const sendId = await seedSend(brandId);
      deliverBatch.mockImplementationOnce(async ({ messages }) => {
        await sends.control(user, sendId, 'pause');
        outbox.push(...messages);
        return messages.map(() => ({ emailId: randomUUID() }));
      });
      await sends.processSend(sendId);
      await sends.control(user, sendId, 'resume');
      withoutBrandAccess.add(user.userId);

      await sends.processSend(sendId);

      expect(outbox).toHaveLength(50);
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: sendId } }),
      ).toMatchObject({
        lastError: expect.stringContaining('can no longer publish'),
        lockedAt: null,
        sentCount: 50,
        status: 'paused',
      });

      await sends.control(
        { ...user, userId: 'user-editor' } as AuthenticatedUser,
        sendId,
        'resume',
      );
      await sends.processSend(sendId);
      expect(new Set(outbox.map((item) => item.to)).size).toBe(51);
      expect(outbox).toHaveLength(51);
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: sendId } }),
      ).toMatchObject({ status: 'completed', userId: 'user-editor' });
    });

    it('keeps accepted mail when cancellation overlaps the batch and stops before the next page', async () => {
      const brandId = await seedBrand();
      await Promise.all(
        Array.from({ length: 51 }, (_, i) =>
          seedSubscriber(brandId, `${i}@cancel.test`, 'active'),
        ),
      );
      const sendId = await seedSend(brandId);
      deliverBatch.mockImplementationOnce(async ({ messages }) => {
        await sends.control(user, sendId, 'cancel');
        return messages.map(() => ({ emailId: randomUUID() }));
      });
      await sends.processSend(sendId);
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: sendId } }),
      ).toMatchObject({ status: 'canceled', sentCount: 50, skippedCount: 1 });
      expect(outbox).toEqual([]);
    });

    it('rechecks suppression after a pause and never processes canceled sends', async () => {
      const brandId = await seedBrand();
      const email = 'held@example.com';
      await seedSubscriber(brandId, email, 'active');
      const paused = await seedSend(brandId);
      const canceled = await seedSend(brandId);
      await sends.control(user, paused, 'pause');
      await sends.control(user, canceled, 'cancel');
      await sends.processSend(paused);
      await sends.processSend(canceled);
      expect(outbox).toEqual([]);

      await prisma.emailSuppression.create({
        data: {
          recipientHash: subscriberEmailHash(email),
          reason: 'email.bounced',
        },
      });
      await sends.control(user, paused, 'resume');
      await sends.processSend(paused);
      expect(outbox).toEqual([]);
      expect(
        await prisma.newsletterSend.findUnique({ where: { id: paused } }),
      ).toMatchObject({
        skippedCount: 1,
        sentCount: 0,
        status: 'completed',
      });
    });

    it('honors old opt-out links without assigning a recent issue or overriding suppression', async () => {
      const brandId = await seedBrand();
      const email = 'legacy@example.com';
      const reader = await seedSubscriber(brandId, email, 'active');
      const bounced = await seedSubscriber(
        brandId,
        'suppressed@example.com',
        'bounced',
      );
      const sendId = await seedSend(brandId);
      await sends.processSend(sendId);
      const token = (id: string) =>
        createNewsletterToken('k'.repeat(32), 'unsubscribe', id);
      expect(await publicNewsletter.unsubscribe(token(reader))).toBe(
        'Field Notes',
      );
      expect(await publicNewsletter.unsubscribe(token(bounced))).toBe(
        'Field Notes',
      );
      expect(await statusesOf(brandId)).toEqual({
        [email]: 'unsubscribed',
        'suppressed@example.com': 'bounced',
      });
      const copy = await prisma.newsletterSendRecipient.findFirstOrThrow({
        where: { sendId },
      });
      expect(copy.unsubscribedAt).toBeNull();
    });

    it('attributes the footer to the issue and a later opt-out to the clicked send', async () => {
      const brandId = await seedBrand();
      const email = 'older@example.com';
      await seedSubscriber(brandId, email, 'active');
      const issueId = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."newsletters" ("id","organizationId","brandId","label","content","status") VALUES ($1,$2,$3,'First','Hello','published')`,
        [issueId, organizationId, brandId],
      );
      const first = await sends.create(user, issueId, {
        scheduledFor: '2099-01-01T00:00:00Z',
      });
      await sends.processSend(first.id);
      expect(outbox).toEqual([]);
      await prisma.newsletterSend.update({
        where: { id: first.id },
        data: { scheduledFor: new Date(0) },
      });
      await sends.processSend(first.id);
      const second = await seedSend(brandId);
      await sends.processSend(second);
      expect(outbox).toHaveLength(2);
      const token =
        /unsubscribe\/([^>]+)/.exec(
          outbox[0]?.headers?.['List-Unsubscribe'] ?? '',
        )?.[1] ?? '';
      expect(await publicNewsletter.unsubscribe(token)).toBe('Field Notes');
      expect(await publicNewsletter.unsubscribe(token)).toBe('Field Notes');
      expect(await statusesOf(brandId)).toEqual({ [email]: 'unsubscribed' });
      const rows = await prisma.newsletterSendRecipient.findMany({
        where: {
          sendId: { in: [first.id, second] },
          unsubscribedAt: { not: null },
        },
        select: { sendId: true },
      });
      expect(rows).toEqual([{ sendId: first.id }]);
      expect(outbox[0]?.html).toContain(`utm_content=${issueId}`);
      expect(outbox[0]?.html).not.toContain(email);
    });

    it('imports only new, valid, unsuppressed addresses', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'listed@example.com', 'active');
      await seedSubscriber(brandId, 'left@example.com', 'unsubscribed');
      await pool.query(
        `INSERT INTO "${schema}"."email_suppressions" ("recipientHash","reason") VALUES ($1,'email.bounced')`,
        [subscriberEmailHash('bounced@example.com')],
      );

      const summary = await subscribers.importCsv(user, brandId, {
        csv: 'email,name\nnew@example.com,New Reader\nLISTED@example.com,\nnot-an-email,\nleft@example.com,\nbounced@example.com,\n',
        hasConsent: true,
        isPreview: false,
      });

      expect(summary).toMatchObject({
        added: 1,
        duplicate: 1,
        invalid: 1,
        suppressed: 2,
        totalRows: 5,
      });
      expect(await statusesOf(brandId)).toEqual({
        'left@example.com': 'unsubscribed',
        'listed@example.com': 'active',
        'new@example.com': 'active',
      });
      expect(outbox).toEqual([]);
    });

    it('subscribes a signed-in reader with a verified email at once', async () => {
      const brandId = await seedBrand('verified-profile');
      const reader = await seedAccount('reader@example.com', true);

      expect(
        await subscribers.subscribeAccount(
          reader,
          { handle: 'verified-profile', source: 'profile' },
          '203.0.113.9',
        ),
      ).toEqual({ status: 'subscribed' });
      expect(await statusesOf(brandId)).toEqual({
        'reader@example.com': 'active',
      });
      const row = await pool.query<{
        consentMethod: string;
        userId: string;
      }>(
        `SELECT "consentMethod","userId" FROM "${schema}"."brand_subscribers" WHERE "brandId"=$1`,
        [brandId],
      );
      expect(row.rows).toEqual([
        { consentMethod: 'account', userId: reader.userId },
      ]);
      // No confirmation email, and pressing Subscribe again changes nothing.
      expect(outbox).toEqual([]);
      expect(
        await subscribers.subscribeAccount(
          reader,
          { handle: 'verified-profile' },
          null,
        ),
      ).toEqual({ status: 'subscribed' });
    });

    it('asks a reader with an unverified email to confirm it', async () => {
      const brandId = await seedBrand('unverified-profile');
      const reader = await seedAccount('unverified@example.com', false);

      expect(
        await subscribers.subscribeAccount(
          reader,
          { handle: 'unverified-profile' },
          null,
        ),
      ).toEqual({ status: 'confirmation_sent' });
      expect(await statusesOf(brandId)).toEqual({
        'unverified@example.com': 'pending',
      });
      expect(outbox.map((message) => message.to)).toEqual([
        'unverified@example.com',
      ]);
      const mail = outbox[0];
      const logo = /brands\/([^/"]+)\/logo/.exec(mail?.html ?? '')?.[1] ?? '';
      expect(logo).toContain(`${brandId}.`);
      const token =
        /unsubscribe\/([^>]+)/.exec(
          mail?.headers?.['List-Unsubscribe'] ?? '',
        )?.[1] ?? '';
      const controller = new PublicNewsletterController(publicNewsletter);
      expect(await controller.unsubscribe(token)).toContain(
        'You are unsubscribed',
      );
      expect(await statusesOf(brandId)).toEqual({
        'unverified@example.com': 'unsubscribed',
      });
    });

    it('lets an unverified reader retry a failed confirmation delivery immediately', async () => {
      const handle = 'retry-confirmation';
      const brandId = await seedBrand(handle);
      const reader = await seedAccount('retry@example.com', false);
      rejectNextDelivery = true;

      await expect(
        subscribers.subscribeAccount(reader, { handle }, null),
      ).rejects.toThrow();
      expect(outbox).toHaveLength(0);
      const retry = () =>
        subscribers.subscribeAccount(reader, { handle }, null);
      await expect(Promise.all([retry(), retry()])).resolves.toEqual([
        { status: 'confirmation_sent' },
        { status: 'confirmation_sent' },
      ]);
      await expect(retry()).resolves.toEqual({ status: 'confirmation_sent' });
      expect(outbox).toHaveLength(1);
      const token = /public\/newsletter\/confirm\/([A-Za-z0-9_-]{43})/.exec(
        outbox[0]?.html ?? '',
      )?.[1];
      expect(await subscribers.confirm(token ?? '')).toMatchObject({
        brandSlug: handle,
      });
      expect(await statusesOf(brandId)).toEqual({
        'retry@example.com': 'active',
      });
    });

    it('preserves a bounce recorded while an account is subscribing', async () => {
      const handle = 'concurrent-bounce';
      const brandId = await seedBrand(handle);
      const email = 'concurrent-bounce@example.com';
      const reader = await seedAccount(email, true);
      const id = await seedSubscriber(brandId, email, 'pending');
      checkCapacity.mockImplementationOnce(async () => {
        await pool.query(
          `UPDATE "${schema}"."brand_subscribers" SET status='bounced' WHERE id=$1`,
          [id],
        );
        return true;
      });

      await expect(
        subscribers.subscribeAccount(reader, { handle }, null),
      ).rejects.toThrow();
      expect(await statusesOf(brandId)).toEqual({ [email]: 'bounced' });
      expect(outbox).toHaveLength(0);
    });

    it('lets a reader who unsubscribed subscribe again, but never a bounced address', async () => {
      const brandId = await seedBrand('returning-profile');
      const returning = await seedAccount('returning@example.com', true);
      const bounced = await seedAccount('bounced@example.com', true);
      await seedSubscriber(brandId, 'returning@example.com', 'unsubscribed');
      await seedSubscriber(brandId, 'bounced@example.com', 'bounced');

      expect(
        await subscribers.subscribeAccount(
          returning,
          { handle: 'returning-profile' },
          null,
        ),
      ).toEqual({ status: 'subscribed' });
      await expect(
        subscribers.subscribeAccount(
          bounced,
          { handle: 'returning-profile' },
          null,
        ),
      ).rejects.toThrow('cannot send to this email address');
      expect(await statusesOf(brandId)).toEqual({
        'bounced@example.com': 'bounced',
        'returning@example.com': 'active',
      });
    });

    it('activates a public sign-up only after the emailed confirmation', async () => {
      const brandId = await seedBrand();

      await subscribers.subscribePublic(
        { brandId, email: 'Reader@Example.com', source: 'profile' },
        '203.0.113.9',
      );
      expect(await statusesOf(brandId)).toEqual({
        'reader@example.com': 'pending',
      });
      const confirmation = outbox[0];
      const token = /public\/newsletter\/confirm\/([A-Za-z0-9_-]{43})/.exec(
        confirmation?.html ?? '',
      )?.[1];
      expect(confirmation?.to).toBe('reader@example.com');

      expect(await subscribers.confirm(token ?? '')).toEqual({
        brandLabel: 'Field Notes',
        brandSlug: 'field-notes',
        isListFull: false,
      });
      expect(await statusesOf(brandId)).toEqual({
        'reader@example.com': 'active',
      });
      // The token is single use.
      expect(await subscribers.confirm(token ?? '')).toBeNull();
    });

    it('answers a public sign-up to a full list exactly like a listed address', async () => {
      const brandId = await seedBrand();
      hasSubscriberCapacity = false;

      await expect(
        subscribers.subscribePublic(
          { brandId, email: 'new@example.com', source: 'profile' },
          '203.0.113.9',
        ),
      ).resolves.toBeUndefined();
      expect(await statusesOf(brandId)).toEqual({});
      expect(outbox).toEqual([]);
    });

    it('keeps a confirmed reader pending while the list is full', async () => {
      const brandId = await seedBrand();
      await subscribers.subscribePublic(
        { brandId, email: 'late@example.com', source: 'profile' },
        null,
      );
      const token = /public\/newsletter\/confirm\/([A-Za-z0-9_-]{43})/.exec(
        outbox[0]?.html ?? '',
      )?.[1];
      hasSubscriberCapacity = false;

      expect(await subscribers.confirm(token ?? '')).toEqual({
        brandLabel: 'Field Notes',
        brandSlug: 'field-notes',
        isListFull: true,
      });
      expect(await statusesOf(brandId)).toEqual({
        'late@example.com': 'pending',
      });

      hasSubscriberCapacity = true;
      expect(await subscribers.confirm(token ?? '')).toMatchObject({
        isListFull: false,
      });
      expect(await statusesOf(brandId)).toEqual({
        'late@example.com': 'active',
      });
    });

    it("finds one issue's send among many by its newsletter id", async () => {
      const brandId = await seedBrand();
      const sendIds = [
        await seedSend(brandId),
        await seedSend(brandId),
        await seedSend(brandId),
      ];
      const { rows } = await pool.query(
        `SELECT "newsletterId" FROM "${schema}"."newsletter_sends" WHERE "id"=$1`,
        [sendIds[0]],
      );

      const page = await sends.list(user, brandId, 1, 1, rows[0].newsletterId);

      expect({
        ids: page.docs.map((send) => send.id),
        total: page.total,
      }).toEqual({
        ids: [sendIds[0]],
        total: 1,
      });
    });

    it('reserves the final monthly place for just one concurrent send', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'cap@example.test', 'active');
      const ids = [await seedSend(brandId), await seedSend(brandId)];
      const available = async () =>
        1 -
        (await prisma.newsletterSendRecipient.count({
          where: { sendId: { in: ids } },
        }));
      capacity
        .mockImplementationOnce(available)
        .mockImplementationOnce(available);
      await Promise.all(ids.map((id) => sends.processSend(id)));
      expect(outbox).toHaveLength(1);
      expect(
        (await prisma.newsletterSend.findMany({ where: { brandId } }))
          .map((s) => s.status)
          .sort(),
      ).toEqual(['completed', 'failed']);
    });

    it('fails a send that no longer fits the monthly email cap when it starts', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'a@example.com', 'active');
      await seedSubscriber(brandId, 'b@example.com', 'active');
      await seedSubscriber(brandId, 'c@example.com', 'active');
      const sendId = await seedSend(brandId);
      remainingEmails = 2;

      await sends.processSend(sendId);

      expect(outbox).toEqual([]);
      const send = await pool.query(
        `SELECT "status","lastError" FROM "${schema}"."newsletter_sends" WHERE "id"=$1`,
        [sendId],
      );
      expect(send.rows[0]).toEqual({
        lastError: 'NEWSLETTER_SEND_LIMIT: needs 3 emails, 2 left this month',
        status: 'failed',
      });
    });

    it('lists only published issues in the public archive and previews gated ones', async () => {
      const brandId = await seedBrand();
      const publicId = randomUUID();
      const paidId = randomUUID();
      const draftId = randomUUID();
      const body = `First paragraph.\n\n${'Paid readers only, this stays private. '.repeat(20)}`;
      await pool.query(
        `INSERT INTO "${schema}"."newsletters" ("id","organizationId","brandId","label","content","status","publishedAt","accessLevel") VALUES
          ($1,$4,$5,'Open issue',$6,'published',now() - interval '2 days','public'),
          ($2,$4,$5,'Paid issue',$6,'published',now() - interval '1 day','paid'),
          ($3,$4,$5,'Draft issue',$6,'draft',NULL,'public')`,
        [publicId, paidId, draftId, organizationId, brandId, body],
      );

      const archive = await publicNewsletter.getArchive(brandId);
      expect(archive.issues.map((issue) => issue.subject)).toEqual([
        'Paid issue',
        'Open issue',
      ]);
      expect(archive.brand).toEqual({
        id: brandId,
        label: 'Field Notes',
        slug: 'field-notes',
      });

      const open = await publicNewsletter.getArchiveIssue(publicId);
      expect(open.isPreview).toBe(false);
      expect(open.html).toContain('stays private');

      const paid = await publicNewsletter.getArchiveIssue(paidId);
      expect(paid.isPreview).toBe(true);
      expect(paid.html).toContain('First paragraph.');
      expect(paid.html).not.toContain('stays private');

      await expect(publicNewsletter.getArchiveIssue(draftId)).rejects.toThrow();
    });

    it('keeps the archive of a brand that is not public closed', async () => {
      const brandId = await seedBrand();
      const issueId = randomUUID();
      await pool.query(
        `UPDATE "${schema}"."brands" SET "scope"='USER' WHERE "id"=$1`,
        [brandId],
      );
      await pool.query(
        `INSERT INTO "${schema}"."newsletters" ("id","organizationId","brandId","label","content","status","publishedAt","accessLevel") VALUES ($1,$2,$3,'Open issue','Workspace only.','published',now(),'public')`,
        [issueId, organizationId, brandId],
      );

      await expect(publicNewsletter.getArchive(brandId)).rejects.toThrow();
      await expect(publicNewsletter.getArchiveIssue(issueId)).rejects.toThrow();
    });

    async function draft(brandId: string) {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."newsletters" ("id","organizationId","brandId","label","content") VALUES ($1,$2,$3,'Draft','Hello')`,
        [id, organizationId, brandId],
      );
      return id;
    }

    it('serves scoped public artwork before the first subscriber and signs the actual CDN redirect', async () => {
      const brandId = await seedBrand();
      for (const role of ['logo', 'banner'] as const) {
        const url = new URL(
          await publicNewsletter.brandAssetUrl(brandId, role),
        );
        expect(url.pathname).toBe(`/${organizationId}/${brandId}/${role}.png`);
        expect(url.searchParams.get('Key-Pair-Id')).toBe('TEST');
        expect(url.searchParams.get('Signature')).toBeTruthy();
        expect(Number(url.searchParams.get('Expires'))).toBeGreaterThan(
          Date.now() / 1000,
        );
      }
    });

    it('leaves public CDN URLs unsigned when authorization is disabled', async () => {
      privateCdn = false;
      const brandId = await seedBrand();
      expect(await publicNewsletter.brandAssetUrl(brandId, 'banner')).toBe(
        `https://cdn.genfeed.test/${organizationId}/${brandId}/banner.png`,
      );
    });

    it('limits private artwork to the signed brand and role in the authorized preview and test', async () => {
      const brandId = await seedBrand();
      const id = await draft(brandId);
      await pool.query(
        `UPDATE "${schema}"."brands" SET "scope"='USER' WHERE "id"=$1`,
        [brandId],
      );
      const member = {
        ...(await seedAccount('preview@example.test', true)),
        organizationId,
      };
      const preview = await sends.preview(member, id);
      await sends.sendTest(member, id);
      const token = /brands\/([^/"]+)\/logo/.exec(preview.html)?.[1] ?? '';
      expect(token).not.toBe(brandId);
      const other = await seedBrand();
      await expect(
        publicNewsletter.brandAssetUrl(token.replace(brandId, other), 'logo'),
      ).rejects.toThrow();
      expect(outbox[0]?.html).toContain(`/brands/${token}/logo`);
      await expect(
        publicNewsletter.brandAssetUrl(token, 'logo'),
      ).resolves.toContain(`/${brandId}/logo.png`);
      await expect(
        publicNewsletter.brandAssetUrl(token, 'banner'),
      ).rejects.toThrow();
      await seedSubscriber(brandId, 'present@example.test', 'active');
      await expect(
        publicNewsletter.brandAssetUrl(brandId, 'logo'),
      ).rejects.toThrow();
      await pool.query(
        `UPDATE "${schema}"."brands" SET "isDeleted"=true WHERE "id"=$1`,
        [brandId],
      );
      await expect(
        publicNewsletter.brandAssetUrl(token, 'logo'),
      ).rejects.toThrow();
    });

    it('exercises the unsubscribe form and one-click header on test mail without opting out the sender', async () => {
      const brandId = await seedBrand();
      const email = 'owner@example.test';
      const member = { ...(await seedAccount(email, true)), organizationId };
      await seedSubscriber(brandId, email, 'active');
      await sends.sendTest(member, await draft(brandId));
      expect(outbox).toHaveLength(1);
      const mail = outbox[0];
      expect(mail?.to).toBe(email);
      expect(mail?.headers?.['List-Unsubscribe-Post']).toBe(
        'List-Unsubscribe=One-Click',
      );
      const url = mail?.headers?.['List-Unsubscribe']?.slice(1, -1) ?? '';
      expect(url).toMatch(
        /^https:\/\/api\.genfeed\.test\/v1\/public\/newsletter\/unsubscribe\//,
      );
      expect(mail?.html).toContain(url);
      expect(mail?.text).toContain(url);
      const token = url.split('/').at(-1) ?? '';
      const controller = new PublicNewsletterController(publicNewsletter);
      const request = { originalUrl: new URL(url).pathname } as Request;
      expect(controller.unsubscribePage(request, token)).toContain(
        'method="post"',
      );
      expect(await controller.unsubscribe(token)).toContain(
        'No subscriptions were changed',
      );
      expect(await controller.unsubscribe(token)).toContain(
        'No subscriptions were changed',
      );
      expect(await controller.unsubscribe(`bad${token}`)).toContain(
        'Link not valid',
      );
      expect(await statusesOf(brandId)).toEqual({ [email]: 'active' });
      expect(await prisma.newsletterSend.count({ where: { brandId } })).toBe(0);
    });

    async function receipt(
      providerMessageId: string,
      type: string,
      id = randomUUID(),
    ) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const body = Buffer.from(
        JSON.stringify({
          type,
          created_at: new Date().toISOString(),
          data: { email_id: providerMessageId },
        }),
      );
      const signature = `v1,${createHmac('sha256', 'local-test').update(`${id}.${timestamp}.`).update(body).digest('base64')}`;
      await webhook.receiveWebhook(body, { id, timestamp, signature });
    }

    it('refuses to queue an issue without a postal address', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'compliance@example.test', 'active');
      const id = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."newsletters" ("id","organizationId","brandId","label","content","status") VALUES ($1,$2,$3,'Issue','Body','published')`,
        [id, organizationId, brandId],
      );
      postalAddress = '   ';
      await expect(
        sends.create(user, id, { scheduledFor: '2099-01-01T00:00:00Z' }),
      ).rejects.toThrow(/postal address/i);
      expect(await prisma.newsletterSend.count({ where: { brandId } })).toBe(0);
    });

    it('withholds paid content when the scheduled snapshot has no preview', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'free@example.test', 'active');
      const id = await seedSend(brandId);
      await pool.query(
        `UPDATE "${schema}"."newsletters" SET "accessLevel"='paid' WHERE "brandId"=$1`,
        [brandId],
      );
      await sends.processSend(id);
      expect(outbox).toEqual([]);
    });

    it('counts one open and one redirect even when reconciliation overlaps', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'click@example.test', 'active');
      const sendId = await seedSend(brandId);
      await sends.processSend(sendId);
      const { providerMessageId } =
        await prisma.newsletterSendRecipient.findFirstOrThrow({
          where: { sendId },
        });
      if (!providerMessageId) throw new Error('Missing receipt id');
      const token =
        /newsletter\/c\/([^"]+)/.exec(outbox[0]?.html ?? '')?.[1] ?? '';
      expect(await publicNewsletter.trackClick(token)).toBe(
        'https://example.com/post',
      );
      const id = randomUUID();
      await Promise.all(
        Array.from({ length: 5 }, () =>
          receipt(providerMessageId, 'email.opened', id),
        ),
      );
      const { data } = await analytics.get(user, brandId, {});
      expect(data.totals).toMatchObject({ uniqueOpens: 1, uniqueClicks: 1 });
      expect(data.sends).toMatchObject([
        { uniqueOpens: 1, totalOpens: 1, uniqueClicks: 1, totalClicks: 1 },
      ]);
      expect(data.topLinks).toMatchObject([
        { url: 'https://example.com/post', uniqueClicks: 1, totalClicks: 1 },
      ]);
      expect(JSON.stringify(data)).not.toContain('click@example.test');
      await receipt(providerMessageId, 'email.complained');
      expect(await statusesOf(brandId)).toEqual({
        'click@example.test': 'complained',
      });
      expect(
        await prisma.emailSuppression.findUnique({
          where: { recipientHash: subscriberEmailHash('click@example.test') },
        }),
      ).toMatchObject({ reason: 'email.complained' });
    });

    it('sends each active subscriber exactly once and applies a bounce', async () => {
      const brandId = await seedBrand();
      await seedSubscriber(brandId, 'a@example.com', 'active');
      await seedSubscriber(brandId, 'b@example.com', 'active');
      await seedSubscriber(brandId, 'c@example.com', 'active');
      await seedSubscriber(brandId, 'gone@example.com', 'unsubscribed');
      const sendId = await seedSend(brandId);

      await sends.processSend(sendId);
      await sends.processSend(sendId);

      expect(outbox.map((email) => email.to).sort()).toEqual([
        'a@example.com',
        'b@example.com',
        'c@example.com',
      ]);
      expect(outbox[0]?.headers?.['List-Unsubscribe-Post']).toBe(
        'List-Unsubscribe=One-Click',
      );
      expect(outbox[0]?.html).toContain(
        'https://api.genfeed.test/v1/public/newsletter/c/',
      );
      expect(outbox[0]?.html).not.toContain('https://example.com/post');
      const send = await pool.query(
        `SELECT "status","recipientCount","sentCount" FROM "${schema}"."newsletter_sends" WHERE "id"=$1`,
        [sendId],
      );
      expect(send.rows[0]).toEqual({
        recipientCount: 3,
        sentCount: 3,
        status: 'completed',
      });

      const bounced = await pool.query<{ providerMessageId: string }>(
        `SELECT r."providerMessageId" FROM "${schema}"."newsletter_send_recipients" r JOIN "${schema}"."brand_subscribers" s ON s."id" = r."subscriberId" WHERE s."email"='b@example.com'`,
      );
      const providerMessageId = bounced.rows[0]?.providerMessageId ?? '';
      await receipt(providerMessageId, 'email.bounced');

      expect(await statusesOf(brandId)).toEqual({
        'a@example.com': 'active',
        'b@example.com': 'bounced',
        'c@example.com': 'active',
        'gone@example.com': 'unsubscribed',
      });
      const suppression = await pool.query(
        `SELECT "reason" FROM "${schema}"."email_suppressions" WHERE "recipientHash"=$1`,
        [subscriberEmailHash('b@example.com')],
      );
      expect(suppression.rows).toEqual([{ reason: 'email.bounced' }]);
    });
  },
);
