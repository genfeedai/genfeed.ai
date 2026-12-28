import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { BillingPayerService } from '@api/collections/billing-accounts/services/billing-payer.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import type { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type {
  MarketplaceApiClient,
  MarketplaceCreditPurchaseInput,
  MarketplaceCreditPurchaseResult,
  MarketplaceCreditQuoteResult,
  MarketplaceCreditRefundResult,
} from '@api/marketplace-integration/marketplace-api-client';
import { MarketplaceCreditPurchaseService } from '@api/marketplace-integration/marketplace-credit-purchase.service';
import { MarketplacePurchaseController } from '@api/marketplace-integration/marketplace-purchase.controller';
import { MarketplacePurchaseRequestsService } from '@api/marketplace-integration/marketplace-purchase-requests.service';
import { NotificationInboxService } from '@api/services/notifications/inbox/notification-inbox.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivitySource,
  CreditTransactionCategory,
  MemberRole,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import {
  discoverBillingAccountModelNames,
  discoverTenantModels,
} from '@libs/prisma/discover-tenant-models';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { createTenantGuardExtension } from '@libs/prisma/tenant-guard.extension';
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

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
const schema = readFileSync(
  path.resolve(
    __dirname,
    '../../../../../packages/prisma/prisma/schema.prisma',
  ),
  'utf8',
);

function deferred() {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

const LISTING_ID = 'listing-workflow-1';
const GEN_PRICE = 2175;

/**
 * Stands in for the marketplace service. It states the GEN price itself and
 * keeps one purchase per call key, as the real service route does, so the
 * tests can break it on purpose: refuse, go silent, or lose the refund call.
 */
class FakeMarketplace {
  purchases = new Map<
    string,
    MarketplaceCreditPurchaseInput & { id: string }
  >();
  recordCalls = 0;
  quote: MarketplaceCreditQuoteResult = {
    creditPrice: GEN_PRICE,
    title: 'Product launch reel',
    slug: 'shop/reel',
    revision: 'original',
    status: 'ok',
  };
  recordMode: 'ok' | 'reject-409' | 'down' = 'ok';
  /** A down marketplace still stores the purchase when it answers late. */
  storeWhenDown = false;
  refundMode: 'ok' | 'down' = 'ok';
  /** Call keys the marketplace wrote as refunded, so a late record is refused. */
  tombstones = new Set<string>();
  /** Runs after a purchase is stored and before the answer reaches the caller. */
  beforeAnswer: (() => Promise<void>) | null = null;

  asClient(): MarketplaceApiClient {
    return {
      getCreditQuote: async () => this.quote,
      recordCreditPurchase: async (
        input: MarketplaceCreditPurchaseInput,
      ): Promise<MarketplaceCreditPurchaseResult> => {
        this.recordCalls += 1;
        if (this.tombstones.has(input.idempotencyKey)) {
          return {
            httpStatus: 409,
            reason: 'This purchase was refunded',
            status: 'rejected',
          };
        }
        if (this.recordMode === 'reject-409') {
          return {
            httpStatus: 409,
            reason: 'This buyer already owns this item',
            status: 'rejected',
          };
        }
        const existing = this.purchases.get(input.idempotencyKey);
        if (
          !existing &&
          this.recordMode === 'ok' &&
          this.quote.status === 'ok' &&
          input.creditsPaid !== this.quote.creditPrice
        ) {
          return {
            httpStatus: 409,
            reason: `The GEN price of this listing is ${this.quote.creditPrice}`,
            status: 'rejected',
          };
        }
        if (this.recordMode === 'down') {
          if (this.storeWhenDown && !existing) {
            this.purchases.set(input.idempotencyKey, {
              ...input,
              id: `purchase-${this.purchases.size + 1}`,
            });
          }
          return { status: 'unavailable' };
        }
        const purchase = existing ?? {
          ...input,
          id: `purchase-${this.purchases.size + 1}`,
        };
        this.purchases.set(input.idempotencyKey, purchase);
        await this.beforeAnswer?.();
        return { purchaseId: purchase.id, status: 'recorded' };
      },
      refundCreditPurchase: async (
        input: MarketplaceCreditPurchaseInput,
        _serviceToken: string,
        options: { keepCompleted?: boolean } = {},
      ): Promise<MarketplaceCreditRefundResult> => {
        if (this.refundMode === 'down') return { status: 'unavailable' };
        // Like the real service: a settling call leaves a completed purchase.
        const completed = this.purchases.get(input.idempotencyKey);
        if (completed && options.keepCompleted) {
          return { purchaseId: completed.id, status: 'completed' };
        }
        if (!this.purchases.delete(input.idempotencyKey)) {
          // Like the real service: with the call's fields, write the key as
          // refunded; without them there is nothing to write.
          if (!input.buyerId || !input.listingId) return { status: 'absent' };
          this.tombstones.add(input.idempotencyKey);
        }
        return { status: 'refunded' };
      },
    } as unknown as MarketplaceApiClient;
  }
}

describe.skipIf(!connectionString)(
  'paying for a marketplace listing with credits (PostgreSQL, CLOUD tenant guard)',
  () => {
    const client = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!client) throw new Error('A test database URL is required');
      return client;
    };
    const logger = createMockLogger();
    let suffix: string;
    let organizationId: string;
    let billingAccountId: string;
    let userId: string;
    let marketplace: FakeMarketplace;
    let service: MarketplaceCreditPurchaseService;
    let requests: MarketplacePurchaseRequestsService;
    let inbox: NotificationInboxService;
    let credits: CreditsUtilsService;
    let signServiceToken: ReturnType<typeof vi.fn>;

    // Role keys are unique and shared by every organization, so they stay.
    const roleId = async (key: MemberRole): Promise<string> => {
      const role = await database().role.upsert({
        create: { key, label: key },
        update: {},
        where: { key },
      });
      return role.id;
    };

    async function seedWallet(balance: number): Promise<void> {
      const db = database();
      await db.user.create({
        data: { firstName: 'Ada', handle: userId, id: userId },
      });
      await db.billingAccount.create({ data: { id: billingAccountId } });
      await db.organization.create({
        data: {
          billingAccountId,
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      const brand = await db.brand.create({
        data: {
          label: 'Brand',
          organizationId,
          slug: `brand-${suffix}`,
          userId,
        },
      });
      await db.member.create({
        data: {
          brands: { connect: { id: brand.id } },
          currentBrandId: brand.id,
          organizationId,
          roleId: await roleId(MemberRole.OWNER),
          userId,
        },
      });
      await db.creditBalance.create({
        data: { balance, billingAccountId, organizationId },
      });
      await db.creditTransaction.create({
        data: {
          amount: balance,
          balanceAfter: balance,
          billingAccountId,
          category: CreditTransactionCategory.ADD,
          organizationId,
          source: ActivitySource.PAY_AS_YOU_GO,
        },
      });
    }

    const balance = async () =>
      (
        await database().creditBalance.findFirstOrThrow({
          select: { balance: true },
          where: { isDeleted: false, organizationId },
        })
      ).balance;

    const ledger = async () =>
      (
        await database().creditTransaction.findMany({
          orderBy: { createdAt: 'asc' },
          select: { amount: true, category: true },
          where: { organizationId },
        })
      )
        .filter((row) => row.category !== CreditTransactionCategory.ADD)
        .map((row) => `${row.category}:${row.amount}`);

    const pay = (idempotencyKey = 'attempt-1') =>
      runWithTenantContext({ organizationId }, () =>
        service.payWithCredits({
          idempotencyKey,
          listingId: LISTING_ID,
          organizationId,
          userId,
        }),
      );

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      suffix = randomUUID();
      organizationId = `mkt-org-${suffix}`;
      billingAccountId = `mkt-billing-${suffix}`;
      userId = `mkt-user-${suffix}`;
      marketplace = new FakeMarketplace();
      signServiceToken = vi.fn().mockResolvedValue('signed-service-token');
      const prisma = asPrismaService(
        database().$extends(
          createTenantGuardExtension({
            billingAccountModelNames: discoverBillingAccountModelNames(schema),
            isCloud: true,
            tenantModelNames: new Set(
              discoverTenantModels(schema).map(({ model }) => model),
            ),
          }),
        ),
      );
      const balances = new CreditBalanceService(prisma, logger);
      const transactions = new CreditTransactionsService(
        prisma,
        logger,
        balances,
        {
          invalidate: vi.fn().mockResolvedValue(undefined),
        } as unknown as CacheInvalidationService,
      );
      credits = new CreditsUtilsService(
        logger,
        prisma,
        new BillingAccountsService(prisma, logger),
        balances,
        {} as CreditReservationService,
        transactions,
        {} as OrganizationSettingsService,
        {
          emit: vi.fn().mockResolvedValue(undefined),
        } as unknown as NotificationsPublisherService,
        {
          invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
        } as unknown as AccessBootstrapCacheService,
        new TransactionUtil(prisma, logger),
      );
      service = new MarketplaceCreditPurchaseService(
        logger,
        marketplace.asClient(),
        credits,
        transactions,
        { signServiceToken } as unknown as BetterAuthService,
        new BillingPayerService(prisma),
      );
      inbox = new NotificationInboxService(prisma);
      requests = new MarketplacePurchaseRequestsService(
        prisma,
        marketplace.asClient(),
        service,
        {
          publishInboxUpdate: vi.fn().mockResolvedValue(undefined),
        } as unknown as NotificationsPublisherService,
        logger,
      );
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      const db = database();
      const scoped = { organizationId };
      await db.notificationInboxItem.deleteMany({ where: scoped });
      await db.notificationDelivery.deleteMany({ where: scoped });
      await db.notificationEvent.deleteMany({ where: scoped });
      await db.marketplacePurchaseRequest.deleteMany({ where: scoped });
      await db.organizationSetting.deleteMany({ where: scoped });
      await db.creditTransaction.deleteMany({ where: scoped });
      await db.creditBalance.deleteMany({ where: scoped });
      await db.member.deleteMany({ where: scoped });
      await db.brand.deleteMany({ where: scoped });
      await db.organization.deleteMany({ where: { id: organizationId } });
      await db.billingAccount.deleteMany({ where: { id: billingAccountId } });
      await db.user.deleteMany({
        where: {
          id: { in: [userId, `requester-${suffix}`, `admin-${suffix}`] },
        },
      });
    });

    afterAll(async () => {
      await client?.$disconnect();
    });

    describe('workspace purchase requests', () => {
      const scoped = <T>(work: () => Promise<T>) =>
        runWithTenantContext({ organizationId }, work);
      const requester = () => ({
        organizationId,
        userId: `requester-${suffix}`,
      });
      const owner = () => ({ organizationId, userId });
      const admin = () => ({ organizationId, userId: `admin-${suffix}` });
      const ask = () =>
        scoped(() => requests.ask(requester(), LISTING_ID, GEN_PRICE));
      const buy = (id: string, actor = owner()) =>
        scoped(() => requests.decide(actor, id, 'buy'));
      const readInbox = (id: string) =>
        scoped(() => inbox.list(organizationId, id));
      const requestId = async () => {
        const { request } = await ask();
        if (!request) throw new Error('Expected an open request');
        return request.id;
      };

      async function seed(balance = 5000) {
        await seedWallet(balance);
        const brand = await database().brand.findFirstOrThrow({
          where: { organizationId },
        });
        for (const actor of [requester(), admin()]) {
          await database().user.create({
            data: { id: actor.userId, handle: actor.userId, firstName: 'Sam' },
          });
          await database().member.create({
            data: {
              ...actor,
              currentBrandId: brand.id,
              brands: { connect: { id: brand.id } },
              roleId: await roleId(
                actor.userId === requester().userId
                  ? MemberRole.CREATOR
                  : MemberRole.ADMIN,
              ),
            },
          });
        }
      }

      it('defaults to off and refuses a direct charge through the API even with a forged body', async () => {
        await seed();
        const setting = await database().organizationSetting.create({
          data: { organizationId },
        });
        expect(setting.isMarketplaceMemberPurchaseEnabled).toBe(false);
        const controller = new MarketplacePurchaseController(requests, service);
        const user = {
          ...requester(),
          id: requester().userId,
          brandId: 'brand',
        };
        const forged = {
          idempotencyKey: 'bypass',
          userId,
          canBuy: true,
          approval: { requesterId: user.userId },
        };
        await expect(
          scoped(() =>
            controller.payWithCredits(LISTING_ID, forged, user, organizationId),
          ),
        ).rejects.toMatchObject({ status: 403 });
        expect(await balance()).toBe(5000);
        expect(await ledger()).toEqual([]);
        expect(marketplace.purchases.size).toBe(0);
      });

      it('keeps one open request under concurrent asks, with no email or charge, and cancels all copies', async () => {
        await seed();
        const [first, second] = await Promise.all([requestId(), requestId()]);
        expect(first).toBe(second);
        expect(await ledger()).toEqual([]);
        expect(
          await database().notificationDelivery.findMany({
            where: { organizationId },
            select: { channel: true, provider: true, status: true },
          }),
        ).toEqual(
          Array(2).fill({
            channel: 'in_app',
            provider: 'inbox',
            status: 'delivered',
          }),
        );
        for (const actor of [owner(), admin()]) {
          expect((await readInbox(actor.userId)).docs).toMatchObject([
            {
              marketplaceRequest: {
                id: first,
                requester: 'Sam',
                title: 'Product launch reel',
                credits: GEN_PRICE,
                status: 'pending',
              },
            },
          ]);
        }
        await expect(
          scoped(() => requests.cancel(admin(), first)),
        ).rejects.toMatchObject({ status: 404 });
        await scoped(() => requests.cancel(requester(), first));
        expect((await readInbox(userId)).docs).toEqual([]);
        await expect(buy(first)).rejects.toMatchObject({ status: 409 });
        expect(await ledger()).toEqual([]);
        expect(await requestId()).not.toBe(first);
      });

      it('charges once for two simultaneous admins and a retry, with the member as buyer', async () => {
        await seed();
        const id = await requestId();
        const outcomes = await Promise.allSettled([buy(id), buy(id, admin())]);
        expect(outcomes.some((result) => result.status === 'fulfilled')).toBe(
          true,
        );
        await expect(buy(id)).resolves.toMatchObject({ status: 'bought' });
        expect(await balance()).toBe(5000 - GEN_PRICE);
        expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
        const row =
          await database().marketplacePurchaseRequest.findFirstOrThrow({
            where: { id, organizationId },
          });
        expect([userId, admin().userId]).toContain(row.decidedByUserId);
        expect(
          await database().creditTransaction.findFirst({
            where: {
              organizationId,
              category: CreditTransactionCategory.DEDUCT,
            },
          }),
        ).toMatchObject({ actorUserId: row.decidedByUserId });
        expect([...marketplace.purchases.values()]).toMatchObject([
          {
            buyerId: requester().userId,
            organizationId,
            creditsPaid: GEN_PRICE,
            listingRevision: 'original',
          },
        ]);
        expect((await readInbox(requester().userId)).docs).toMatchObject([
          { marketplaceRequest: { status: 'bought' } },
        ]);
        expect((await readInbox(admin().userId)).docs).toEqual([]);
      });

      it('rejects a workspace admin using the ID of a request in another workspace', async () => {
        await seed();
        const id = await requestId();
        const other = `other-${suffix}`;
        const db = database();
        await db.organization.create({
          data: { id: other, label: other, slug: other, userId },
        });
        try {
          const brand = await db.brand.create({
            data: { organizationId: other, userId, slug: other, label: other },
          });
          for (const actor of [owner(), requester()]) {
            await db.member.create({
              data: {
                organizationId: other,
                userId: actor.userId,
                currentBrandId: brand.id,
                brands: { connect: { id: brand.id } },
                roleId: await roleId(MemberRole.ADMIN),
              },
            });
          }
          await runWithTenantContext({ organizationId: other }, async () => {
            const actor = { organizationId: other, userId };
            const member = {
              organizationId: other,
              userId: requester().userId,
            };
            expect(
              (await requests.access(member, LISTING_ID)).request,
            ).toBeNull();
            expect((await inbox.list(other, userId)).docs).toEqual([]);
            await expect(
              requests.decide(actor, id, 'buy'),
            ).rejects.toMatchObject({ status: 404 });
            await expect(requests.cancel(member, id)).rejects.toMatchObject({
              status: 404,
            });
          });
          expect(await ledger()).toEqual([]);
        } finally {
          await db.member.deleteMany({ where: { organizationId: other } });
          await db.brand.deleteMany({ where: { organizationId: other } });
          await db.organization.delete({ where: { id: other } });
        }
      });

      it('rejects member approval, tells the requester about a decline and permits a fresh ask', async () => {
        await seed();
        const id = await requestId();
        await expect(buy(id, requester())).rejects.toMatchObject({
          status: 403,
        });
        await scoped(() => requests.decide(admin(), id, 'decline'));
        expect((await readInbox(requester().userId)).docs).toMatchObject([
          { marketplaceRequest: { status: 'declined' } },
        ]);
        expect(await requestId()).not.toBe(id);
        expect(await ledger()).toEqual([]);
      });

      it.each([
        'inactive',
        'deleted',
        'banned',
        'unassigned',
        'read-only',
        'demoted',
      ])('rechecks access before spending (%s)', async (change) => {
        await seed();
        const id = await requestId();
        const db = database();
        if (change === 'demoted')
          await db.member.updateMany({
            where: owner(),
            data: { roleId: await roleId(MemberRole.CREATOR) },
          });
        else if (change === 'read-only')
          await db.member.updateMany({
            where: requester(),
            data: { roleId: await roleId(MemberRole.ANALYTICS) },
          });
        else if (change === 'banned')
          await db.user.update({
            where: { id: requester().userId },
            data: { banned: true },
          });
        else if (change === 'unassigned') {
          const member = await db.member.findFirstOrThrow({
            where: requester(),
          });
          await db.member.update({
            where: { id: member.id },
            data: { brands: { set: [] } },
          });
        } else
          await db.member.updateMany({
            where: requester(),
            data:
              change === 'inactive' ? { isActive: false } : { isDeleted: true },
          });
        await expect(buy(id)).rejects.toMatchObject({ status: 403 });
        expect(await ledger()).toEqual([]);
      });

      it('honors a switch change on ask, approval, cancellation and direct payment', async () => {
        await seed();
        const id = await requestId();
        await database().organizationSetting.create({
          data: { organizationId, isMarketplaceMemberPurchaseEnabled: true },
        });
        await expect(ask()).rejects.toMatchObject({ status: 409 });
        await expect(buy(id)).rejects.toMatchObject({ status: 400 });
        await scoped(() => requests.cancel(requester(), id));
        expect(await ledger()).toEqual([]);
        await scoped(() =>
          service.payWithCredits({
            ...requester(),
            listingId: LISTING_ID,
            idempotencyKey: 'direct',
          }),
        );
        expect(await balance()).toBe(5000 - GEN_PRICE);
      });

      it.each(['price', 'revision', 'removed'])(
        'never debits for a stale offer (%s)',
        async (change) => {
          await seed();
          const id = await requestId();
          if (marketplace.quote.status !== 'ok')
            throw new Error('Expected quote');
          if (change === 'price') marketplace.quote.creditPrice++;
          else if (change === 'revision')
            marketplace.quote.revision = 'replacement';
          else marketplace.quote = { status: 'not-found' };
          await expect(buy(id)).rejects.toMatchObject({ status: 412 });
          expect(await ledger()).toEqual([]);
          expect((await readInbox(requester().userId)).docs).toMatchObject([
            { marketplaceRequest: { status: 'changed' } },
          ]);
        },
      );

      async function pauseDebit(id: string) {
        const entered = deferred();
        const release = deferred();
        const debit = credits.deductCreditsFromOrganization.bind(credits);
        vi.spyOn(
          credits,
          'deductCreditsFromOrganization',
        ).mockImplementationOnce(async (...args) => {
          entered.resolve();
          await release.promise;
          return debit(...args);
        });
        const delayed = buy(id);
        await Promise.race([entered.promise, delayed]);

        return { delayed, release: release.resolve };
      }

      async function checkAfterTimeout(id: string) {
        const clock = vi
          .spyOn(Date, 'now')
          .mockReturnValue(Date.now() + 61_000);
        try {
          return await buy(id, admin());
        } finally {
          clock.mockRestore();
        }
      }

      it('keeps processing when the debit commits between the first ledger read and reopening', async () => {
        await seed();
        const id = await requestId();
        const { delayed, release } = await pauseDebit(id);
        const stored = deferred();
        const answer = deferred();
        marketplace.beforeAnswer = () => {
          stored.resolve();
          return answer.promise;
        };
        const settle = service.settleRequest.bind(service);
        vi.spyOn(service, 'settleRequest').mockImplementationOnce(
          async (request) => {
            const result = await settle(request);
            release();
            await Promise.race([stored.promise, delayed]);
            return result;
          },
        );
        try {
          await expect(checkAfterTimeout(id)).rejects.toMatchObject({
            status: 409,
          });
          await expect(
            scoped(() => requests.decide(admin(), id, 'decline')),
          ).rejects.toMatchObject({ status: 409 });
        } finally {
          release();
          answer.resolve();
          await Promise.allSettled([delayed]);
        }
        await expect(delayed).resolves.toEqual({ status: 'bought' });
        expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
        expect((await readInbox(requester().userId)).docs).toMatchObject([
          { marketplaceRequest: { status: 'bought' } },
        ]);
      });

      it.each(['before', 'after'])(
        'fences a delayed debit %s decline after Check payment reopened the request',
        async (order) => {
          await seed();
          const id = await requestId();
          const { delayed, release } = await pauseDebit(id);
          try {
            await expect(checkAfterTimeout(id)).resolves.toEqual({
              status: 'pending',
            });
            if (order === 'before') {
              release();
              await expect(delayed).rejects.toMatchObject({ status: 409 });
            }
            await expect(
              scoped(() => requests.decide(admin(), id, 'decline')),
            ).resolves.toEqual({ status: 'declined' });
          } finally {
            release();
            await Promise.allSettled([delayed]);
          }
          await expect(delayed).rejects.toMatchObject({ status: 409 });
          expect(await balance()).toBe(5000);
          expect(await ledger()).toEqual([]);
          expect(marketplace.purchases.size).toBe(0);
          expect((await readInbox(requester().userId)).docs).toMatchObject([
            { marketplaceRequest: { status: 'declined' } },
          ]);
        },
      );

      it('settles an existing payment instead of reporting a false decline', async () => {
        await seed();
        const id = await requestId();
        marketplace.recordMode = 'down';
        marketplace.refundMode = 'down';
        marketplace.storeWhenDown = true;
        await expect(buy(id)).rejects.toMatchObject({ status: 503 });
        // Recreate the inconsistent pending row a timed-out checkout used to leave.
        await database().marketplacePurchaseRequest.updateMany({
          where: { id, organizationId },
          data: { status: 'pending', decidedByUserId: null },
        });
        marketplace.refundMode = 'ok';
        await expect(
          scoped(() => requests.decide(admin(), id, 'decline')),
        ).resolves.toEqual({ status: 'bought' });
        expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
        expect((await readInbox(requester().userId)).docs).toMatchObject([
          { marketplaceRequest: { status: 'bought' } },
        ]);
      });

      it('keeps the original request when credits are short', async () => {
        await seed(100);
        const id = await requestId();
        await expect(buy(id)).rejects.toMatchObject({ status: 402 });
        expect(await balance()).toBe(100);
        expect(await requestId()).toBe(id);
      });

      it.each([true, false])(
        'recovers a lost answer without another debit (recorded: %s)',
        async (recorded) => {
          await seed();
          const id = await requestId();
          marketplace.recordMode = 'down';
          marketplace.refundMode = 'down';
          marketplace.storeWhenDown = recorded;
          await expect(buy(id)).rejects.toMatchObject({ status: 503 });
          expect(await balance()).toBe(5000 - GEN_PRICE);
          await expect(
            scoped(() => requests.cancel(requester(), id)),
          ).rejects.toMatchObject({ status: 404 });
          const row =
            await database().marketplacePurchaseRequest.findFirstOrThrow({
              where: { id, organizationId },
            });
          expect(row.status).toBe('processing');
          await database().marketplacePurchaseRequest.updateMany({
            where: { id, organizationId },
            data: { updatedAt: new Date(Date.now() - 61_000) },
          });
          marketplace.refundMode = 'ok';
          await expect(buy(id, admin())).resolves.toMatchObject({
            status: recorded ? 'bought' : 'refunded',
          });
          expect(await balance()).toBe(recorded ? 5000 - GEN_PRICE : 5000);
          expect(
            (await ledger()).filter((entry) => entry.startsWith('deduct:')),
          ).toHaveLength(1);
        },
      );

      it('settles a refused payment as refunded and accepts a new attempt', async () => {
        await seed();
        const id = await requestId();
        marketplace.recordMode = 'reject-409';
        await expect(buy(id)).resolves.toEqual({ status: 'refunded' });
        expect(await balance()).toBe(5000);
        expect((await readInbox(requester().userId)).docs).toMatchObject([
          { marketplaceRequest: { status: 'refunded' } },
        ]);
        marketplace.recordMode = 'ok';
        const fresh = await requestId();
        expect(fresh).not.toBe(id);
        await buy(fresh);
        expect(await balance()).toBe(5000 - GEN_PRICE);
      });
    });

    it('takes the GEN price once and leaves one completed purchase in the marketplace', async () => {
      await seedWallet(5000);

      const result = await pay();

      expect(result).toEqual({
        creditsPaid: GEN_PRICE,
        listingId: LISTING_ID,
        purchaseId: 'purchase-1',
      });
      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(marketplace.purchases.size).toBe(1);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('takes nothing more and creates no second purchase when the request is retried', async () => {
      await seedWallet(5000);

      const first = await pay();
      const retry = await pay();

      expect(retry).toEqual(first);
      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(marketplace.purchases.size).toBe(1);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('still completes a retry after the balance has dropped below the price', async () => {
      await seedWallet(GEN_PRICE + 5);
      marketplace.recordMode = 'down';
      marketplace.refundMode = 'down';
      await expect(pay()).rejects.toThrow('could not confirm');
      expect(await balance()).toBe(5);

      marketplace.recordMode = 'ok';
      const result = await pay();

      expect(result.purchaseId).toBe('purchase-1');
      expect(await balance()).toBe(5);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('takes nothing and reports the shortfall when the balance is too low', async () => {
      await seedWallet(1000);

      const attempt = pay();

      await expect(attempt).rejects.toMatchObject({
        status: 402,
        response: {
          meta: { available: 1000, missing: 1175, required: GEN_PRICE },
        },
      });
      expect(await balance()).toBe(1000);
      expect(marketplace.recordCalls).toBe(0);
      expect(await ledger()).toEqual([]);
    });

    it('returns the credits when the marketplace refuses the purchase', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'reject-409';

      await expect(pay()).rejects.toMatchObject({ status: 409 });

      expect(await balance()).toBe(5000);
      expect(marketplace.purchases.size).toBe(0);
      expect(await ledger()).toEqual([
        `deduct:${GEN_PRICE}`,
        `refund:${GEN_PRICE}`,
      ]);
    });

    // Postgres aborts a Serializable ledger write that overlaps another
    // buyer's write; the aborted write rolled back whole, so the purchase
    // flow runs it again.
    const abortNextLedgerWrite = (
      ledgerWrite:
        | 'deductCreditsFromOrganization'
        | 'refundOrganizationCredits',
    ) => {
      const write = credits[ledgerWrite].bind(credits) as (
        ...args: unknown[]
      ) => Promise<void>;
      const spy = vi.spyOn(credits, ledgerWrite);
      spy.mockRejectedValueOnce({ code: 'P2034' });
      spy.mockImplementation(async (...args: unknown[]) => write(...args));
    };

    it('takes the credits once when the ledger aborts the charge as a serialization conflict', async () => {
      await seedWallet(5000);
      abortNextLedgerWrite('deductCreditsFromOrganization');

      const result = await pay();

      expect(result.creditsPaid).toBe(GEN_PRICE);
      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('still returns the credits when the ledger aborts the refund as a serialization conflict', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'reject-409';
      abortNextLedgerWrite('refundOrganizationCredits');

      await expect(pay()).rejects.toMatchObject({ status: 409 });

      expect(await balance()).toBe(5000);
      expect(await ledger()).toEqual([
        `deduct:${GEN_PRICE}`,
        `refund:${GEN_PRICE}`,
      ]);
    });

    it('returns the credits when the marketplace is down and holds no purchase', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';

      await expect(pay()).rejects.toThrow('credits were returned');

      expect(await balance()).toBe(5000);
      expect(marketplace.purchases.size).toBe(0);
    });

    it('completes the purchase when the marketplace answered too late but did record it', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';
      marketplace.storeWhenDown = true;

      const result = await pay();

      expect(result).toEqual({
        creditsPaid: GEN_PRICE,
        listingId: LISTING_ID,
        purchaseId: 'purchase-1',
      });
      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(marketplace.purchases.size).toBe(1);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('ends a request that lost its answer with the purchase a concurrent request of the attempt completed', async () => {
      await seedWallet(5000);
      const first = await pay();
      marketplace.recordMode = 'down';

      const second = await pay();

      expect(second).toEqual(first);
      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(marketplace.purchases.size).toBe(1);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('keeps the credits taken while it cannot learn whether the purchase exists', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';
      marketplace.refundMode = 'down';

      await expect(pay()).rejects.toThrow('could not confirm');

      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(await ledger()).toEqual([`deduct:${GEN_PRICE}`]);
    });

    it('charges a new buying attempt after an earlier one failed and was returned', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'reject-409';
      await expect(pay('attempt-1')).rejects.toMatchObject({ status: 409 });

      marketplace.recordMode = 'ok';
      const result = await pay('attempt-2');

      expect(result.creditsPaid).toBe(GEN_PRICE);
      expect(await balance()).toBe(5000 - GEN_PRICE);
      expect(await ledger()).toEqual([
        `deduct:${GEN_PRICE}`,
        `refund:${GEN_PRICE}`,
        `deduct:${GEN_PRICE}`,
      ]);
    });

    it('refuses to charge the same attempt again once its credits went back', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'reject-409';
      await expect(pay('attempt-1')).rejects.toMatchObject({ status: 409 });

      marketplace.recordMode = 'ok';
      const retry = pay('attempt-1');

      await expect(retry).rejects.toThrow('Start a new purchase');
      expect(await balance()).toBe(5000);
      expect(marketplace.purchases.size).toBe(0);
      expect(await ledger()).toEqual([
        `deduct:${GEN_PRICE}`,
        `refund:${GEN_PRICE}`,
      ]);
    });

    it('does not let a record that lands after the credits went back complete the purchase', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';
      await expect(pay('attempt-1')).rejects.toThrow('credits were returned');
      const lateCall = {
        buyerId: userId,
        creditsPaid: GEN_PRICE,
        idempotencyKey: `marketplace-purchase:${organizationId}:${userId}:${LISTING_ID}:attempt-1`,
        listingId: LISTING_ID,
        organizationId,
      };

      marketplace.recordMode = 'ok';
      const late = await marketplace
        .asClient()
        .recordCreditPurchase(lateCall, 'signed-service-token');

      expect(late).toMatchObject({ status: 'rejected' });
      expect(marketplace.purchases.size).toBe(0);
      expect(await balance()).toBe(5000);
    });

    it('undoes the purchase when another request returned the credits while this one was recording', async () => {
      await seedWallet(5000);
      const callKey = `marketplace-purchase:${organizationId}:${userId}:${LISTING_ID}:attempt-1`;
      marketplace.beforeAnswer = async () => {
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 365);
        await runWithTenantContext({ organizationId }, () =>
          credits.refundOrganizationCredits(
            organizationId,
            GEN_PRICE,
            'marketplace-purchase-refund',
            'Marketplace purchase not completed - credit refund',
            expiresAt,
            {
              actorUserId: userId,
              idempotencyKey: `${callKey}:refund`,
              referenceId: callKey,
              referenceType: 'marketplace_purchase',
            },
          ),
        );
      };

      await expect(pay('attempt-1')).rejects.toThrow('Start a new purchase');

      expect(marketplace.purchases.size).toBe(0);
      expect(await balance()).toBe(5000);
      expect(await ledger()).toEqual([
        `deduct:${GEN_PRICE}`,
        `refund:${GEN_PRICE}`,
      ]);
    });

    it('keeps the amount an attempt took when the price changes before its retry', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';
      marketplace.refundMode = 'down';
      await expect(pay()).rejects.toThrow('could not confirm');

      marketplace.recordMode = 'ok';
      marketplace.refundMode = 'ok';
      marketplace.quote = { creditPrice: 3000, status: 'ok' };
      const retry = pay();

      await expect(retry).rejects.toMatchObject({ status: 409 });
      expect(await balance()).toBe(5000);
      expect(marketplace.purchases.size).toBe(0);
      expect(await ledger()).toEqual([
        `deduct:${GEN_PRICE}`,
        `refund:${GEN_PRICE}`,
      ]);
    });

    it('can still return the credits when the listing is gone by the retry', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';
      marketplace.refundMode = 'down';
      await expect(pay()).rejects.toThrow('could not confirm');

      marketplace.refundMode = 'ok';
      marketplace.quote = { status: 'not-found' };
      marketplace.recordMode = 'reject-409';
      await expect(pay()).rejects.toMatchObject({ status: 409 });

      expect(await balance()).toBe(5000);
    });

    it('takes no credits when the service token cannot be signed', async () => {
      await seedWallet(5000);
      signServiceToken.mockRejectedValue(new Error('no Better Auth instance'));

      await expect(pay()).rejects.toThrow();

      expect(await balance()).toBe(5000);
      expect(await ledger()).toEqual([]);
      expect(marketplace.recordCalls).toBe(0);
    });

    const demoteBuyer = async () =>
      database().member.updateMany({
        data: { roleId: await roleId(MemberRole.CREATOR) },
        where: { organizationId, userId },
      });

    it('takes nothing from a member who may not spend for the workspace', async () => {
      await seedWallet(5000);
      await demoteBuyer();

      await expect(pay()).rejects.toMatchObject({
        message: 'An owner or admin of this workspace can do this.',
        status: 403,
      });

      expect(await balance()).toBe(5000);
      expect(await ledger()).toEqual([]);
      expect(marketplace.recordCalls).toBe(0);
    });

    it('lets an attempt that took the credits finish after the buyer lost the right', async () => {
      await seedWallet(5000);
      marketplace.recordMode = 'down';
      marketplace.refundMode = 'down';
      await expect(pay()).rejects.toThrow('could not confirm');
      await demoteBuyer();

      marketplace.recordMode = 'ok';

      expect((await pay()).purchaseId).toBe('purchase-1');
      expect(await balance()).toBe(5000 - GEN_PRICE);
      await expect(pay('attempt-2')).rejects.toMatchObject({ status: 403 });
    });

    it('takes nothing for a listing that cannot be paid in credits', async () => {
      await seedWallet(5000);
      marketplace.quote = { status: 'not-payable' };

      await expect(pay()).rejects.toMatchObject({ status: 400 });

      expect(await balance()).toBe(5000);
      expect(marketplace.recordCalls).toBe(0);
    });
  },
);
