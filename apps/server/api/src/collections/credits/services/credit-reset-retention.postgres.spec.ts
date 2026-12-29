import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivitySource,
  CreditTransactionCategory,
  SubscriptionPlan,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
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

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL. It
// has its own database so its serializable writes cannot collide with the
// ledger property test in billing_scope_test.
const connectionString = process.env.CREDIT_BALANCE_TEST_DATABASE_URL;

type Workspace = {
  billingAccountId: string;
  organizationId: string;
  userId: string;
};

describe.skipIf(!connectionString)(
  'a plan reset replaces the included credits only (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const logger = createMockLogger();
    let suffix: string;
    let owner: Workspace;
    /** A second organization that can share the owner's billing account. */
    let sibling: Workspace;
    let credits: CreditsUtilsService;

    function workspace(role: string): Workspace {
      return {
        billingAccountId: `es-${role}-billing-${suffix}`,
        organizationId: `es-${role}-org-${suffix}`,
        userId: `es-${role}-user-${suffix}`,
      };
    }

    async function seedWorkspace(seed: {
      balance: number;
      earnedBalance?: number;
      heldAmount?: number;
    }): Promise<void> {
      const db = database();
      await db.user.create({
        data: { handle: owner.userId, id: owner.userId },
      });
      await db.billingAccount.create({ data: { id: owner.billingAccountId } });
      await db.organization.create({
        data: {
          billingAccountId: owner.billingAccountId,
          id: owner.organizationId,
          label: owner.organizationId,
          slug: owner.organizationId,
          userId: owner.userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: owner.organizationId },
      });
      await db.creditBalance.create({
        data: {
          balance: seed.balance,
          billingAccountId: owner.billingAccountId,
          earnedBalance: seed.earnedBalance ?? 0,
          heldAmount: seed.heldAmount ?? 0,
          organizationId: owner.organizationId,
          version: 0,
        },
      });
    }

    async function linkSibling(): Promise<void> {
      const db = database();
      await db.organization.create({
        data: {
          billingAccountId: sibling.billingAccountId,
          id: sibling.organizationId,
          label: sibling.organizationId,
          slug: sibling.organizationId,
          userId: sibling.userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: sibling.organizationId },
      });
    }

    const wallet = () =>
      database().creditBalance.findFirstOrThrow({
        select: { balance: true, earnedBalance: true, heldAmount: true },
        where: { isDeleted: false, organizationId: owner.organizationId },
      });

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      suffix = randomUUID();
      owner = workspace('owner');
      sibling = {
        ...workspace('sibling'),
        billingAccountId: owner.billingAccountId,
        userId: owner.userId,
      };
      const prismaService = asPrismaService(database());
      const transaction = new TransactionUtil(prismaService, logger);
      const balance = new CreditBalanceService(prismaService, logger);
      const ledger = new CreditTransactionsService(
        prismaService,
        logger,
        balance,
        {
          invalidate: vi.fn().mockResolvedValue(undefined),
        } as unknown as CacheInvalidationService,
      );
      const socket = {
        emit: vi.fn().mockResolvedValue(undefined),
      } as unknown as NotificationsPublisherService;
      const cache = {
        invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
      } as unknown as AccessBootstrapCacheService;
      const settings = {
        findOneSelect: (
          where: { organizationId: string },
          select: { hasEverHadCredits: true; id: true },
        ) => database().organizationSetting.findFirst({ select, where }),
        patch: (id: string, data: { hasEverHadCredits: boolean }) =>
          database().organizationSetting.update({ data, where: { id } }),
      } as unknown as OrganizationSettingsService;
      const billingAccounts = new BillingAccountsService(prismaService, logger);
      credits = new CreditsUtilsService(
        logger,
        prismaService,
        billingAccounts,
        balance,
        new CreditReservationService(
          prismaService,
          logger,
          balance,
          ledger,
          transaction,
        ),
        ledger,
        settings,
        socket,
        cache,
        transaction,
      );
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      const db = database();
      const organizationIds = [owner.organizationId, sibling.organizationId];
      await db.activity.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditTransaction.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditReservation.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditBalance.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.organizationSetting.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
      await db.billingAccount.deleteMany({
        where: {
          id: owner.billingAccountId,
        },
      });
      await db.user.deleteMany({
        where: { id: owner.userId },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    const inAYear = () => new Date(Date.now() + 365 * 24 * 3_600_000);
    const aDayAgo = () => new Date(Date.now() - 24 * 3_600_000);

    const topUp = (
      amount: number,
      expiresAt = inAYear(),
      organizationId = owner.organizationId,
    ) =>
      credits.addOrganizationCreditsWithExpiration(
        organizationId,
        amount,
        ActivitySource.PAY_AS_YOU_GO,
        'Credit top-up',
        expiresAt,
      );

    const spend = (amount: number) =>
      credits.deductCreditsFromOrganization(
        owner.organizationId,
        owner.userId,
        amount,
        'Image generation',
        ActivitySource.SCRIPT,
      );

    const renew = (
      amount: number,
      invoiceId: string = randomUUID(),
      plan: SubscriptionPlan = SubscriptionPlan.YEARLY,
      organizationId = owner.organizationId,
      planEndsAt = inAYear(),
    ) =>
      credits.resetOrganizationCredits(
        organizationId,
        amount,
        plan,
        'Subscription renewal',
        {
          metadata: { planEndsAt: planEndsAt.toISOString() },
          referenceId: `stripe-invoice:${invoiceId}`,
          referenceType: 'stripe-invoice:subscription-grant',
        },
      );

    const changePlan = (amount: number) =>
      credits.resetOrganizationCredits(
        owner.organizationId,
        amount,
        'change_to_yearly',
        'Plan change',
      );

    it('keeps the unspent top-up through plan changes and the renewal', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(5000);
      await spend(2000);
      expect((await wallet()).balance).toBe(4000);

      await changePlan(2000);
      expect((await wallet()).balance).toBe(6000);

      await changePlan(1500);
      expect((await wallet()).balance).toBe(5500);

      await renew(1000);
      expect((await wallet()).balance).toBe(5000);
    });

    it('keeps a top-up exactly once across renewals and drops unspent plan credits', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(500);

      await renew(1000);
      expect((await wallet()).balance).toBe(1500);

      await renew(1000);
      expect((await wallet()).balance).toBe(1500);

      await spend(1200);
      await renew(1000);
      expect((await wallet()).balance).toBe(1300);
    });

    it('keeps credits bought before the first subscription payment', async () => {
      await seedWorkspace({ balance: 0 });
      await topUp(500);
      await credits.addOrganizationCreditsWithExpiration(
        owner.organizationId,
        500,
        'starter-bonus',
        'First payment bonus',
        inAYear(),
      );
      await spend(100);

      await renew(1900, 'first-payment', SubscriptionPlan.MONTHLY);
      expect((await wallet()).balance).toBe(2800);
    });

    it('does not reset twice when the same invoice is delivered again', async () => {
      const invoiceId = `replayed-${suffix}`;
      await seedWorkspace({ balance: 0 });
      await topUp(500);
      await renew(1000, invoiceId);
      await spend(300);

      await expect(renew(1000, invoiceId)).rejects.toMatchObject({
        code: 'P2002',
      });
      expect((await wallet()).balance).toBe(1200);
    });

    it('resets a monthly plan and carries only bought credits into a yearly one', async () => {
      await seedWorkspace({ balance: 0 });
      // A monthly grant written before monthly renewals reset the plan.
      await credits.addOrganizationCreditsWithExpiration(
        owner.organizationId,
        1900,
        SubscriptionPlan.MONTHLY,
        'Monthly subscription billing period',
        inAYear(),
      );
      await topUp(700);

      await renew(1900, randomUUID(), SubscriptionPlan.MONTHLY);
      expect((await wallet()).balance).toBe(2600);

      await changePlan(22_800);
      expect((await wallet()).balance).toBe(23_500);

      await renew(22_800);
      expect((await wallet()).balance).toBe(23_500);
    });

    it('keeps a top-up bought by another organization on the same wallet', async () => {
      await seedWorkspace({ balance: 0 });
      await linkSibling();
      await renew(1000);
      await topUp(600, inAYear(), sibling.organizationId);
      expect((await wallet()).balance).toBe(1600);

      await renew(1000);
      expect((await wallet()).balance).toBe(1600);
    });

    describe('two subscriptions on one wallet', () => {
      const renewSibling = (amount: number, planEndsAt?: Date) =>
        renew(
          amount,
          randomUUID(),
          SubscriptionPlan.YEARLY,
          sibling.organizationId,
          planEndsAt,
        );
      const inDays = (days: number) =>
        new Date(Date.now() + days * 24 * 3_600_000);

      beforeEach(async () => {
        await seedWorkspace({ balance: 0 });
        await linkSibling();
      });

      it('keeps the other plan usage and replaces only its own', async () => {
        await renewSibling(2000);
        await renew(1000);
        expect((await wallet()).balance).toBe(3000);

        // Each renewal again: nothing doubles and nothing is lost.
        await renew(1000);
        await renewSibling(2000);
        await renew(1000);
        expect((await wallet()).balance).toBe(3000);
      });

      it('spends the usage that ends soonest first, then bought credits', async () => {
        await renewSibling(2000, inDays(300));
        await renew(1000, randomUUID(), undefined, undefined, inDays(20));
        await topUp(500);

        // 1000 of the owner's usage, then 400 of the sibling's.
        await spend(1400);
        await renew(1000, randomUUID(), undefined, undefined, inDays(20));
        expect((await wallet()).balance).toBe(1000 + 1600 + 500);

        // All usage of both plans and 100 bought credits.
        await spend(2700);
        await renew(1000);
        expect((await wallet()).balance).toBe(1000 + 400);

        // The sibling's usage is gone until its own renewal.
        await renewSibling(2000);
        expect((await wallet()).balance).toBe(3000 + 400);
      });

      it('drops the other plan usage once its period is over', async () => {
        await renewSibling(2000, aDayAgo());
        await renew(1000);
        expect((await wallet()).balance).toBe(1000);
      });

      it('keeps the usage an organization brought to the wallet', async () => {
        await renew(1000);
        await renew(1000);
        // Joined with 700 left of a reset made on its own wallet.
        await database().creditTransaction.create({
          data: {
            amount: 2000,
            billingAccountId: owner.billingAccountId,
            category: CreditTransactionCategory.RESET,
            createdAt: new Date(Date.now() - 3_600_000),
            metadata: { planEndsAt: inAYear().toISOString() },
            organizationId: sibling.organizationId,
            source: SubscriptionPlan.YEARLY,
          },
        });
        await database().creditBalance.updateMany({
          data: { balance: { increment: 700 } },
          where: { organizationId: owner.organizationId },
        });

        await renew(1000);
        expect((await wallet()).balance).toBe(1700);
      });

      it('does not bring back usage an earlier renewal dropped', async () => {
        await renewSibling(2000);
        // How a renewal left the wallet before shares were recorded.
        await renew(1000);
        await database().creditTransaction.updateMany({
          data: { metadata: { retainedGrants: [] } },
          where: {
            category: CreditTransactionCategory.RESET,
            organizationId: owner.organizationId,
          },
        });
        await database().creditBalance.updateMany({
          data: { balance: 1000 },
          where: { organizationId: owner.organizationId },
        });

        await renew(1000);
        expect((await wallet()).balance).toBe(1000);
      });

      it('reads the percent used over the plan usage of both', async () => {
        await renewSibling(3000);
        await renew(1000);
        await topUp(500);
        await spend(1000);

        expect(await usage(1000)).toMatchObject({
          extraUsageUsd: 5,
          included: { percentUsed: 25 },
        });
      });
    });

    it('spends plan credits before top-up credits', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(500);
      await spend(300);

      await changePlan(1000);
      expect((await wallet()).balance).toBe(1500);
    });

    it('drops a top-up that has expired and keeps one that has not', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(400, aDayAgo());
      await topUp(250);

      await changePlan(1000);
      expect((await wallet()).balance).toBe(1250);
    });

    it('keeps earned and bought credits at a plan change and at the renewal', async () => {
      await seedWorkspace({ balance: 6, earnedBalance: 6 });
      await renew(100);
      await topUp(40);

      await changePlan(100);
      expect(await wallet()).toMatchObject({ balance: 146, earnedBalance: 6 });

      await renew(100);
      expect(await wallet()).toMatchObject({ balance: 146, earnedBalance: 6 });
    });

    const usage = (planCredits: number) =>
      credits.getCreditUsage(owner.organizationId, {
        period: 'year',
        planCredits,
        resetsAt: inAYear(),
      });

    it('reads plan usage from the last grant and bought credits as dollars', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(500);
      expect(await usage(9999)).toMatchObject({
        extraUsageUsd: 5,
        included: { percentUsed: 0 },
      });

      await spend(250);
      expect(await usage(9999)).toMatchObject({
        extraUsageUsd: 5,
        included: { percentUsed: 25 },
      });

      await spend(1000);
      expect(await usage(9999)).toMatchObject({
        extraUsageUsd: 2.5,
        included: { percentUsed: 100 },
      });

      await renew(1000);
      expect(await usage(9999)).toMatchObject({
        extraUsageUsd: 2.5,
        included: { percentUsed: 0 },
      });
    });

    it('keeps the plan usage already spent when a top-up expires', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(500, aDayAgo());
      await topUp(200);
      await spend(500);
      expect(await usage(1000)).toMatchObject({
        extraUsageUsd: 2,
        included: { percentUsed: 50 },
      });

      await spend(800);
      expect(await usage(1000)).toMatchObject({
        extraUsageUsd: 2,
        included: { percentUsed: 100 },
      });
    });

    it('reads the balance and its plan together while the plan changes', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);

      const readWallet = credits.getWalletSnapshot.bind(credits);
      const walletRead = vi
        .spyOn(credits, 'getWalletSnapshot')
        .mockImplementationOnce(async (organizationId, tx) => {
          const before = await readWallet(organizationId, tx);
          await changePlan(2000);
          return before;
        });
      expect(await usage(1000)).toMatchObject({
        included: { percentUsed: 0 },
      });
      walletRead.mockRestore();
    });

    it('counts credits held by running generations as used', async () => {
      await seedWorkspace({ balance: 0, heldAmount: 400 });
      await renew(1000);
      await topUp(500);
      expect(await usage(1000)).toMatchObject({
        extraUsageUsd: 5,
        included: { percentUsed: 40 },
      });
    });

    it('resets while generations hold more credits than the new plan holds', async () => {
      await seedWorkspace({ balance: 300, heldAmount: 300 });
      await renew(100);
      expect(await wallet()).toMatchObject({ balance: 100, heldAmount: 300 });

      await changePlan(50);
      expect(await wallet()).toMatchObject({ balance: 50, heldAmount: 300 });
    });
  },
);
