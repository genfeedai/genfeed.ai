import { randomUUID } from 'node:crypto';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import type { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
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
import { NewsletterAnalyticsService } from './newsletter-analytics.service';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit disposable migrated DB, shared with CI's PostgreSQL suites.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
const from = '2026-03-02T00:00:00.000Z';
const to = '2026-03-08T23:59:59.999Z';
const middle = new Date('2026-03-05T12:00:00.000Z');
const before = new Date(new Date(from).getTime() - 1);
const after = new Date(new Date(to).getTime() + 1);

describe.skipIf(!connectionString)(
  'Newsletter analytics PostgreSQL (#13014)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const db = () => {
      if (!prisma) throw new Error('Explicit disposable database required');
      return prisma;
    };
    const access = { assert: vi.fn(async () => undefined) };
    const service = new NewsletterAnalyticsService(
      prisma as unknown as PrismaService,
      access as unknown as BrandAccessService,
    );
    let userId: string;
    let organizationId: string;
    let foreignOrg: string;
    let brandId: string;
    let otherBrand: string;
    let foreignBrand: string;
    const report = () =>
      service.get({ organizationId, userId } as AuthenticatedUser, brandId, {
        from,
        to,
      });

    beforeEach(async () => {
      userId = randomUUID();
      organizationId = randomUUID();
      foreignOrg = randomUUID();
      brandId = randomUUID();
      otherBrand = randomUUID();
      foreignBrand = randomUUID();
      await db().user.create({ data: { id: userId, handle: userId } });
      for (const id of [organizationId, foreignOrg]) {
        await db().organization.create({
          data: { id, label: id, slug: id, userId },
        });
      }
      for (const [id, org] of [
        [brandId, organizationId],
        [otherBrand, organizationId],
        [foreignBrand, foreignOrg],
      ]) {
        await db().brand.create({
          data: { id, organizationId: org, userId, label: id, slug: id },
        });
      }
    });
    afterEach(async () => {
      const where = { organizationId: { in: [organizationId, foreignOrg] } };
      await db().creatorSubscription.deleteMany({ where });
      await db().newsletterLinkClick.deleteMany({ where });
      await db().newsletterSendRecipient.deleteMany({ where });
      await db().newsletterSend.deleteMany({ where });
      await db().brandSubscriber.deleteMany({ where });
      await db().newsletter.deleteMany({ where });
      await db().brand.deleteMany({ where });
      await db().organization.deleteMany({
        where: { id: { in: [organizationId, foreignOrg] } },
      });
      await db().user.delete({ where: { id: userId } });
    });
    afterAll(async () => {
      await prisma?.$disconnect();
    });

    async function subscriber(
      extra: Partial<Prisma.BrandSubscriberUncheckedCreateInput> = {},
    ) {
      const id = randomUUID();
      return db().brandSubscriber.create({
        data: {
          id,
          organizationId,
          brandId,
          email: `${id}@example.test`,
          emailHash: id,
          status: 'active',
          ...extra,
        },
      });
    }
    async function send(
      scheduledFor = middle,
      extra: Partial<Prisma.NewsletterSendUncheckedCreateInput> = {},
    ) {
      const newsletter = await db().newsletter.create({
        data: { organizationId, brandId, userId, label: 'Issue' },
      });
      return db().newsletterSend.create({
        data: {
          organizationId,
          brandId,
          newsletterId: newsletter.id,
          userId,
          idempotencyKey: randomUUID(),
          scheduledFor,
          subject: 'Issue subject',
          html: '<p>Issue</p>',
          text: 'Issue',
          links: ['https://example.test/article'],
          ...extra,
        },
      });
    }
    async function recipient(
      sendId: string,
      extra: Partial<Prisma.NewsletterSendRecipientUncheckedCreateInput> = {},
    ) {
      const reader = await subscriber();
      return db().newsletterSendRecipient.create({
        data: {
          organizationId,
          sendId,
          subscriberId: reader.id,
          recipientHash: reader.emailHash,
          ...extra,
        },
      });
    }
    async function click(
      sendId: string,
      recipientId: string,
      occurredAt = middle,
      extra: Partial<Prisma.NewsletterLinkClickUncheckedCreateInput> = {},
    ) {
      return db().newsletterLinkClick.create({
        data: {
          organizationId,
          sendId,
          recipientId,
          linkIndex: 0,
          occurredAt,
          ...extra,
        },
      });
    }

    it.each([
      'subscribed',
      'unsubscribed',
      'opened',
      'clicked',
      'bounced',
    ] as const)(
      'filters %s by occurrence before limiting, including both boundaries',
      async (kind) => {
        const issue = await send();
        const seed = async (at: Date) => {
          if (kind === 'subscribed' || kind === 'unsubscribed') {
            await subscriber({
              [kind === 'subscribed' ? 'confirmedAt' : 'unsubscribedAt']: at,
            });
          } else {
            const reader = await recipient(
              issue.id,
              kind === 'clicked'
                ? {}
                : { [kind === 'opened' ? 'openedAt' : 'bouncedAt']: at },
            );
            if (kind === 'clicked') await click(issue.id, reader.id, at);
          }
        };
        for (const at of [new Date(from), middle, new Date(to), before])
          await seed(at);
        // These newer rows must not consume the per-kind limit.
        for (let i = 0; i < 21; i++) await seed(after);
        expect((await report()).recentActivity).toEqual(
          [to, middle.toISOString(), from].map((occurredAt) => ({
            occurredAt,
            subject: ['subscribed', 'unsubscribed'].includes(kind)
              ? null
              : issue.subject,
            type: kind,
          })),
        );
      },
    );

    it('attributes paid readers to their last same-brand click within seven days', async () => {
      const early = await send();
      const last = await send();
      const other = await send(middle, { brandId: otherBrand });
      const reader = await subscriber({ userId });
      for (const [index, issue] of [early, last, other].entries()) {
        const copy = await db().newsletterSendRecipient.create({
          data: {
            organizationId,
            sendId: issue.id,
            subscriberId: reader.id,
            recipientHash: reader.emailHash,
            clickedAt: middle,
          },
        });
        await click(issue.id, copy.id, new Date(middle.getTime() + index));
      }
      try {
        await db().creatorSubscription.create({
          data: {
            organizationId,
            brandId,
            payerOrganizationId: foreignOrg,
            payerUserId: userId,
            priceCredits: 50,
            firstChargeTransferId: randomUUID(),
            currentPeriodStart: middle,
            currentPeriodEnd: after,
            createdAt: new Date(middle.getTime() + 3),
          },
        });
        const result = await report();
        expect(result.sends.find((row) => row.id === early.id)).toMatchObject({
          paidConversions: 0,
        });
        expect(result.sends.find((row) => row.id === last.id)).toMatchObject({
          paidConversions: 1,
          uniqueClicks: 1,
          totalClicks: 1,
        });
        await db().creatorSubscription.updateMany({
          where: { organizationId, brandId },
          data: { createdAt: new Date('2026-03-15T12:00:00Z') },
        });
        expect((await report()).sends).toMatchObject([
          { paidConversions: 0 },
          { paidConversions: 0 },
        ]);
      } finally {
        await db().creatorSubscription.deleteMany({
          where: { organizationId, brandId },
        });
      }
    });

    it('includes engagement on older sends without adding those sends to the delivery cohort', async () => {
      const old = await send(before, { subject: 'Older issue' });
      const reader = await recipient(old.id, {
        openedAt: middle,
        bouncedAt: middle,
      });
      await click(old.id, reader.id);
      await click(old.id, reader.id, new Date(middle.getTime() + 1));
      const result = await report();
      expect(result.recentActivity.map((item) => item.type).sort()).toEqual([
        'bounced',
        'clicked',
        'clicked',
        'opened',
      ]);
      expect(
        result.recentActivity.every((item) => item.subject === old.subject),
      ).toBe(true);
      expect(result.sends).toEqual([]);
      expect(result.totals.sends).toBe(0);
      expect(result.topLinks).toEqual([]);
    });

    it('excludes other brands, organizations, deleted activity and deleted sends', async () => {
      for (const scope of [
        { brandId: otherBrand },
        { brandId: foreignBrand, organizationId: foreignOrg },
        { isDeleted: true },
      ]) {
        await subscriber({
          confirmedAt: middle,
          unsubscribedAt: middle,
          ...scope,
        });
        const issue = await send(middle, scope);
        const reader = await recipient(issue.id, {
          openedAt: middle,
          bouncedAt: middle,
          organizationId: scope.organizationId ?? organizationId,
        });
        await click(issue.id, reader.id, middle, {
          organizationId: scope.organizationId ?? organizationId,
        });
      }
      const own = await send();
      const deleted = await recipient(own.id, {
        openedAt: middle,
        bouncedAt: middle,
        isDeleted: true,
      });
      await click(own.id, deleted.id, middle, { isDeleted: true });
      // Even inconsistent foreign-tenant rows pointing at an own send stay excluded.
      const foreign = await recipient(own.id, {
        organizationId: foreignOrg,
        openedAt: middle,
        bouncedAt: middle,
      });
      await click(own.id, foreign.id, middle, { organizationId: foreignOrg });
      await subscriber({
        organizationId: foreignOrg,
        confirmedAt: middle,
        unsubscribedAt: middle,
      });
      expect((await report()).recentActivity).toEqual([]);
    });

    it('reads real delivery, unique readers, repeated clicks, growth, sources and current audience', async () => {
      const issue = await send(middle, {
        status: 'completed',
        recipientCount: 3,
      });
      const first = await recipient(issue.id, {
        status: 'sent',
        deliveredAt: middle,
        openedAt: after,
        openCount: 3,
        clickedAt: middle,
        clickCount: 2,
      });
      await recipient(issue.id, {
        status: 'sent',
        deliveredAt: middle,
        openedAt: middle,
        openCount: 1,
        clickedAt: middle,
        clickCount: 1,
        complainedAt: middle,
        unsubscribedAt: middle,
      });
      await recipient(issue.id, { status: 'sent', bouncedAt: middle });
      await recipient(issue.id, {
        status: 'sent',
        deliveredAt: middle,
        openedAt: middle,
        openCount: 99,
        clickCount: 99,
        isDeleted: true,
      });
      await recipient(issue.id, {
        organizationId: foreignOrg,
        status: 'sent',
        deliveredAt: middle,
      });
      await click(issue.id, first.id);
      await click(issue.id, first.id);
      const second = await db().newsletterSendRecipient.findFirstOrThrow({
        where: { sendId: issue.id, clickCount: 1 },
      });
      await click(issue.id, second.id);
      await click(issue.id, first.id, middle, { isDeleted: true });
      await click(issue.id, first.id, middle, { organizationId: foreignOrg });
      await subscriber({ confirmedAt: middle, source: 'profile' });
      await subscriber({
        confirmedAt: before,
        unsubscribedAt: middle,
        status: 'unsubscribed',
      });
      const result = await report();
      expect(result.sends).toEqual([
        expect.objectContaining({
          id: issue.id,
          sent: 3,
          delivered: 2,
          openRate: 1,
          clickRate: 1,
          uniqueOpens: 2,
          totalOpens: 4,
          uniqueClicks: 2,
          totalClicks: 3,
          bounced: 1,
          complained: 1,
          unsubscribed: 1,
        }),
      ]);
      expect(result.totals).toMatchObject({
        sends: 1,
        sent: 3,
        delivered: 2,
        uniqueOpens: 2,
        uniqueClicks: 2,
        openRate: 1,
        clickRate: 1,
        bounced: 1,
        complained: 1,
        unsubscribed: 1,
        subscribers: 7,
        activeSubscribers: 6,
      });
      expect(result.topLinks).toEqual([
        {
          index: 0,
          sendId: issue.id,
          subject: issue.subject,
          totalClicks: 3,
          uniqueClicks: 2,
          url: 'https://example.test/article',
        },
      ]);
      expect(result.sources).toMatchObject([
        { count: 1, source: 'profile', net: 1 },
        { count: 0, source: 'manual', unsubscribed: 1, net: -1 },
      ]);
      expect(
        result.growth.find((point) => point.date === '2026-03-05'),
      ).toEqual({ date: '2026-03-05', subscribed: 1, unsubscribed: 1, net: 0 });
      expect(
        result.recentActivity.filter((item) => item.type === 'opened'),
      ).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain('@example.test');
    });

    it('reports daily growth and paid conversions for the originating issue without exposing subscriber input', async () => {
      const issue = await send();
      await subscriber({
        source: 'archive',
        sourceRef: issue.newsletterId,
        userId,
        confirmedAt: middle,
      });
      await subscriber({
        source: 'post',
        sourceRef: 'private@example.test',
        confirmedAt: before,
        unsubscribedAt: middle,
      });
      await db().creatorSubscription.create({
        data: {
          organizationId,
          brandId,
          payerOrganizationId: foreignOrg,
          payerUserId: userId,
          priceCredits: 50,
          firstChargeTransferId: randomUUID(),
          currentPeriodStart: middle,
          currentPeriodEnd: after,
          createdAt: new Date(middle.getTime() + 1),
        },
      });
      const result = await report();
      expect(result.totals).toMatchObject({ netGrowth: 0 });
      expect(result.sources).toMatchObject([
        {
          source: 'archive',
          label: 'Issue',
          count: 1,
          net: 1,
          paid: 1,
          growth: [{ date: '2026-03-05', net: 1 }],
        },
        { source: 'post', count: 0, unsubscribed: 1, net: -1, paid: 0 },
      ]);
      expect(JSON.stringify(result)).not.toContain('private@example.test');
    });

    it('returns the newest 20 activities across kinds in occurrence order', async () => {
      const issue = await send(before);
      const reader = await recipient(issue.id);
      for (let i = 0; i < 25; i++) {
        await click(issue.id, reader.id, new Date(middle.getTime() + i));
      }
      const latest = new Date(middle.getTime() + 100);
      await subscriber({ confirmedAt: latest });
      const result = await report();
      expect(result.recentActivity).toEqual([
        { occurredAt: latest.toISOString(), subject: null, type: 'subscribed' },
        ...Array.from({ length: 19 }, (_, i) => ({
          occurredAt: new Date(middle.getTime() + 24 - i).toISOString(),
          subject: issue.subject,
          type: 'clicked',
        })),
      ]);
    });

    it('returns empty reports, zero totals and a filled growth series without data', async () => {
      const result = await report();
      expect(result.recentActivity).toEqual([]);
      expect(result.sends).toEqual([]);
      expect(result.topLinks).toEqual([]);
      expect(result.sources).toEqual([]);
      expect(Object.values(result.totals).every((value) => value === 0)).toBe(
        true,
      );
      expect(result.growth).toHaveLength(7);
      expect(
        result.growth.every(
          (point) =>
            point.net === 0 &&
            point.subscribed === 0 &&
            point.unsubscribed === 0,
        ),
      ).toBe(true);
      expect(access.assert).toHaveBeenLastCalledWith(
        { organizationId, userId },
        brandId,
      );
    });
  },
);
