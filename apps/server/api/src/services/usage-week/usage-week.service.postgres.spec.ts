import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { addUtcMonths } from '@api/collections/credits/services/credit-cycle-window.util';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  buildUsageWeekGrant,
  getUsageWeek,
  type UsagePeriodWindow,
} from '@api/collections/credits/services/usage-week.util';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { CreditResetSupersededException } from '@api/exceptions/business-logic.exception';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import { UsageWeekService } from '@api/services/usage-week/usage-week.service';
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

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.CREDIT_BALANCE_TEST_DATABASE_URL;

const DAY_MS = 24 * 3_600_000;
const MONTHLY_CREDITS = 4_900;
const WEEK_CREDITS = 1_225;

describe.skipIf(!connectionString)(
  'a plan granted week by week (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const logger = createMockLogger();
    let organizationId: string;
    /** A second subscriber that can share the wallet. */
    let siblingId: string;
    let siblingSubscriptionId: string;
    let billingAccountId: string;
    let userId: string;
    let stripeSubscriptionId: string;
    let credits: CreditsUtilsService;
    let period: UsagePeriodWindow;

    const daysIn = (days: number) =>
      new Date(period.start.getTime() + days * DAY_MS);

    beforeEach(async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const suffix = randomUUID();
      organizationId = `week-org-${suffix}`;
      siblingId = `week-sibling-${suffix}`;
      siblingSubscriptionId = `sub_sibling_${suffix}`;
      billingAccountId = `week-billing-${suffix}`;
      userId = `week-user-${suffix}`;
      stripeSubscriptionId = `sub_${suffix}`;
      const start = new Date();
      period = { end: addUtcMonths(start, 1), months: 1, start };

      const db = database();
      await db.user.create({ data: { handle: userId, id: userId } });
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
      await db.organizationSetting.create({ data: { organizationId } });
      await db.creditBalance.create({
        data: { balance: 0, billingAccountId, organizationId, version: 0 },
      });
      await db.subscription.create({
        data: {
          currentPeriodEnd: period.end,
          currentPeriodStart: period.start,
          organizationId,
          plan: SubscriptionPlan.MONTHLY,
          status: 'ACTIVE',
          stripeSubscriptionId,
          userId,
        },
      });

      const prismaService = asPrismaService(db);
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
      const settings = {
        findOneSelect: (
          where: { organizationId: string },
          select: { hasEverHadCredits: true; id: true },
        ) => db.organizationSetting.findFirst({ select, where }),
        patch: (id: string, data: { hasEverHadCredits: boolean }) =>
          db.organizationSetting.update({ data, where: { id } }),
      } as unknown as OrganizationSettingsService;
      credits = new CreditsUtilsService(
        logger,
        prismaService,
        new BillingAccountsService(prismaService, logger),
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
        {
          emit: vi.fn().mockResolvedValue(undefined),
        } as unknown as NotificationsPublisherService,
        {
          invalidateForOrganization: vi.fn().mockResolvedValue(undefined),
        } as unknown as AccessBootstrapCacheService,
        transaction,
      );
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      const db = database();
      const organizationIds = [organizationId, siblingId];
      const where = { organizationId: { in: organizationIds } };
      await db.subscription.deleteMany({ where });
      await db.activity.deleteMany({ where });
      await db.creditTransaction.deleteMany({ where });
      await db.creditReservation.deleteMany({ where });
      await db.creditBalance.deleteMany({ where });
      await db.organizationSetting.deleteMany({ where });
      await db.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
      await db.billingAccount.deleteMany({ where: { id: billingAccountId } });
      await db.user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    /** The payment that opens the period, granted as its first week. */
    const payWeekly = (
      subscriptionId = stripeSubscriptionId,
      payingOrganizationId = organizationId,
    ) => {
      const grant = buildUsageWeekGrant(
        {
          monthlyCredits: MONTHLY_CREDITS,
          period,
          stripeSubscriptionId: subscriptionId,
        },
        period.start,
      );
      return reset(grant.credits, grant.metadata, payingOrganizationId);
    };

    const reset = (
      amount: number,
      metadata: Record<string, unknown> = {},
      payingOrganizationId = organizationId,
    ) =>
      credits.resetOrganizationCredits(
        payingOrganizationId,
        amount,
        SubscriptionPlan.MONTHLY,
        'Subscription payment',
        {
          metadata,
          referenceId: `stripe-invoice:${randomUUID()}`,
          referenceType: 'stripe-invoice:subscription-grant',
        },
      );

    const topUp = (amount: number) =>
      credits.addOrganizationCreditsWithExpiration(
        organizationId,
        amount,
        ActivitySource.PAY_AS_YOU_GO,
        'Credit top-up',
        new Date(Date.now() + 365 * DAY_MS),
      );

    const spend = (amount: number) =>
      credits.deductCreditsFromOrganization(
        organizationId,
        userId,
        amount,
        'Image generation',
        ActivitySource.SCRIPT,
      );

    const sweep = (now: Date, creditsService = credits) =>
      new UsageWeekService(
        asPrismaService(database()),
        creditsService,
        logger,
      ).resetAllDueWeeks(now, 2);

    const balance = async () =>
      (
        await database().creditBalance.findFirstOrThrow({
          select: { balance: true },
          where: { isDeleted: false, organizationId },
        })
      ).balance;

    const resets = () =>
      database().creditTransaction.findMany({
        orderBy: { createdAt: 'asc' },
        select: { amount: true, id: true, referenceType: true },
        where: { category: CreditTransactionCategory.RESET, organizationId },
      });

    it('resets to the next quarter when the week is over, and only then', async () => {
      await payWeekly();
      await spend(1_000);

      await sweep(daysIn(6.9));
      expect(await balance()).toBe(225);

      await sweep(daysIn(7));
      expect(await balance()).toBe(WEEK_CREDITS);
      expect((await resets()).map((row) => row.referenceType)).toEqual([
        'stripe-invoice:subscription-grant',
        'subscription-usage-week',
      ]);
    });

    it('grants the whole month over its four weeks and stops at the period end', async () => {
      await payWeekly();
      for (const day of [7, 14, 21, 25, 45]) {
        await sweep(daysIn(day));
      }

      const granted = await resets();
      expect(granted).toHaveLength(4);
      expect(granted.reduce((sum, row) => sum + row.amount, 0)).toBe(
        MONTHLY_CREDITS,
      );
    });

    it('keeps bought credits and drops unused weekly usage', async () => {
      await payWeekly();
      await topUp(500);
      await spend(100);

      await sweep(daysIn(8));
      expect(await balance()).toBe(WEEK_CREDITS + 500);

      // Past the week's limit the top-up pays, so only what is left returns.
      await spend(WEEK_CREDITS + 200);
      await sweep(daysIn(15));
      expect(await balance()).toBe(WEEK_CREDITS + 300);
    });

    it('resets once per week, also when two sweeps run together', async () => {
      await payWeekly();

      await Promise.all([sweep(daysIn(8)), sweep(daysIn(8))]);
      await spend(400);
      await sweep(daysIn(9));

      expect(await resets()).toHaveLength(2);
      expect(await balance()).toBe(WEEK_CREDITS - 400);
    });

    it('skips weeks missed during an outage instead of adding them up', async () => {
      await payWeekly();

      await sweep(daysIn(16));

      expect(await balance()).toBe(WEEK_CREDITS);
      expect(await resets()).toHaveLength(2);
    });

    it('leaves a period granted whole alone', async () => {
      await reset(MONTHLY_CREDITS);
      await spend(100);

      await sweep(daysIn(8));

      expect(await balance()).toBe(MONTHLY_CREDITS - 100);
    });

    it('leaves the weeks of another subscription alone', async () => {
      await payWeekly('sub_replaced');
      await spend(100);

      await sweep(daysIn(8));

      expect(await balance()).toBe(WEEK_CREDITS - 100);
    });

    it('gives each subscription on a shared wallet its own weeks', async () => {
      const db = database();
      await db.organization.create({
        data: {
          billingAccountId,
          id: siblingId,
          label: siblingId,
          slug: siblingId,
          userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: siblingId },
      });
      await db.subscription.create({
        data: {
          currentPeriodEnd: period.end,
          currentPeriodStart: period.start,
          organizationId: siblingId,
          plan: SubscriptionPlan.MONTHLY,
          status: 'ACTIVE',
          stripeSubscriptionId: siblingSubscriptionId,
          userId,
        },
      });
      await payWeekly();
      await payWeekly(siblingSubscriptionId, siblingId);
      expect(await balance()).toBe(2 * WEEK_CREDITS);
      await spend(WEEK_CREDITS + 300);

      expect(await sweep(daysIn(8))).toMatchObject({ failed: 0, resets: 2 });
      expect(await balance()).toBe(2 * WEEK_CREDITS);

      expect(await sweep(daysIn(9))).toMatchObject({ failed: 0, resets: 0 });
      expect(await sweep(daysIn(15))).toMatchObject({ failed: 0, resets: 2 });
      expect(await balance()).toBe(2 * WEEK_CREDITS);
    });

    it('stops when the subscription no longer pays', async () => {
      await payWeekly();
      await spend(100);
      await database().subscription.updateMany({
        data: { status: 'CANCELLED' },
        where: { organizationId },
      });

      await sweep(daysIn(8));

      expect(await balance()).toBe(WEEK_CREDITS - 100);
    });

    it('does not overwrite a renewal paid while the sweep runs', async () => {
      await payWeekly();
      const racing = Object.create(credits) as CreditsUtilsService;
      racing.resetOrganizationCredits = async (...args) => {
        await reset(MONTHLY_CREDITS);
        return credits.resetOrganizationCredits(...args);
      };

      await sweep(daysIn(8), racing);

      expect(await balance()).toBe(MONTHLY_CREDITS);
      expect(await resets()).toHaveLength(2);
    });

    it('refuses a reset that replaces anything but the latest one', async () => {
      await payWeekly();
      const [first] = await resets();
      await reset(MONTHLY_CREDITS);

      await expect(
        credits.resetOrganizationCredits(
          organizationId,
          WEEK_CREDITS,
          SubscriptionPlan.MONTHLY,
          'Weekly usage reset',
          { replacesResetId: first?.id },
        ),
      ).rejects.toBeInstanceOf(CreditResetSupersededException);
      expect(await balance()).toBe(MONTHLY_CREDITS);
    });

    it('reports the week and its reset date, not the month', async () => {
      await payWeekly();
      await topUp(500);
      await spend(245);
      const monthly = {
        period: 'month' as const,
        planCredits: MONTHLY_CREDITS,
        resetsAt: period.end,
      };

      const usage = await credits.getCreditUsage(organizationId, monthly);

      expect(usage).toEqual({
        extraUsageUsd: 5,
        included: {
          percentUsed: 20,
          period: 'week',
          resetsAt: getUsageWeek(period, period.start).endsAt.toISOString(),
        },
      });
    });
  },
);
