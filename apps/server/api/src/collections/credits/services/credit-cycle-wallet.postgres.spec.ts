import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import type { CreditCycleWindow } from '@api/collections/credits/services/credit-cycle-window.util';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { FreeTrialService } from '@api/collections/credits/services/free-trial.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import type { ConfigService } from '@libs/config/config.service';
import type { LoggerService } from '@libs/logger/logger.service';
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

/**
 * The credits meter shows "N left of M". N is the wallet of the organization's
 * billing account; M and the used credits are totalled from the ledger. They
 * must come from the same ledger, or two organizations sharing an account, or
 * one that moved to another, see a total and a balance that never reconcile
 * (#11516: "0 of 5,000").
 */
describe.skipIf(!connectionString)(
  'the credits meter reads the wallet ledger of its billing account (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const logger = {
      debug: vi.fn(),
      error: vi.fn(),
      log: vi.fn(),
      warn: vi.fn(),
    } as unknown as LoggerService;
    let suffix: string;
    let credits: CreditsUtilsService;
    let shared: string;
    let payer: Workspace;
    let sibling: Workspace;
    let mover: Workspace;
    let elsewhere: string;

    const workspace = (role: string, billingAccountId: string): Workspace => ({
      billingAccountId,
      organizationId: `cw-${role}-org-${suffix}`,
      userId: `cw-${role}-user-${suffix}`,
    });

    async function seedOrganization(
      member: Workspace,
      balance?: number,
    ): Promise<void> {
      const db = database();
      await db.user.create({
        data: { handle: member.userId, id: member.userId },
      });
      await db.organization.create({
        data: {
          billingAccountId: member.billingAccountId,
          id: member.organizationId,
          label: member.organizationId,
          slug: member.organizationId,
          userId: member.userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: member.organizationId },
      });
      if (balance !== undefined) {
        await db.creditBalance.create({
          data: {
            balance,
            billingAccountId: member.billingAccountId,
            organizationId: member.organizationId,
            version: 0,
          },
        });
      }
    }

    const window = (): CreditCycleWindow => ({
      cycleEndAt: new Date(Date.now() + 30 * 24 * 3_600_000),
      cycleStartAt: new Date(Date.now() - 24 * 3_600_000),
    });

    const meter = async (member: Workspace) => {
      const balance = await credits.getOrganizationCreditsBalance(
        member.organizationId,
      );
      const metrics = await credits.getCycleRemainingMetrics(
        member.organizationId,
        window(),
        balance,
      );
      return { balance, ...metrics };
    };

    const grantPlan = (member: Workspace, amount: number) =>
      credits.resetOrganizationCredits(
        member.organizationId,
        amount,
        'monthly',
        'Monthly plan',
      );

    const spend = (member: Workspace, amount: number) =>
      credits.deductCreditsFromOrganization(
        member.organizationId,
        member.userId,
        amount,
        'Image generation',
        ActivitySource.SCRIPT,
      );

    beforeEach(async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      suffix = randomUUID();
      shared = `cw-shared-billing-${suffix}`;
      elsewhere = `cw-elsewhere-billing-${suffix}`;
      payer = workspace('payer', shared);
      sibling = workspace('sibling', shared);
      mover = workspace('mover', elsewhere);
      const db = database();
      await db.billingAccount.create({ data: { id: shared } });
      await db.billingAccount.create({ data: { id: elsewhere } });
      await seedOrganization(payer, 0);
      await seedOrganization(sibling);
      await seedOrganization(mover, 0);

      const prismaService = db as unknown as PrismaService;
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
      const freeTrial = new FreeTrialService(
        prismaService,
        transaction,
        balance,
        ledger,
        socket,
        cache,
        logger,
        { get: () => undefined } as unknown as ConfigService,
      );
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
        freeTrial,
      );
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      const db = database();
      const organizationIds = [
        payer.organizationId,
        sibling.organizationId,
        mover.organizationId,
      ];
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
        where: { billingAccountId: { in: [shared, elsewhere] } },
      });
      await db.organizationSetting.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
      await db.billingAccount.deleteMany({
        where: { id: { in: [shared, elsewhere] } },
      });
      await db.user.deleteMany({
        where: {
          id: { in: [payer.userId, sibling.userId, mover.userId] },
        },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('shows a sibling organization the plan another organization granted to the shared wallet', async () => {
      await grantPlan(payer, 5000);
      await spend(sibling, 300);

      const seen = await meter(sibling);

      expect(seen).toMatchObject({
        balance: 4700,
        cycleTotal: 5000,
        cycleUsed: 300,
      });
      expect(seen.cycleTotal - seen.cycleUsed).toBe(seen.balance);
      expect(await meter(payer)).toEqual(seen);
    });

    it('writes the wallet onto every grant, reset and refund it records', async () => {
      await grantPlan(payer, 1000);
      await credits.addOrganizationCreditsWithExpiration(
        payer.organizationId,
        200,
        ActivitySource.PAY_AS_YOU_GO,
        'Credit top-up',
        new Date(Date.now() + 365 * 24 * 3_600_000),
      );
      await spend(sibling, 50);
      await credits.refundOrganizationCredits(
        sibling.organizationId,
        50,
        ActivitySource.SCRIPT,
        'Failed generation',
        new Date(Date.now() + 365 * 24 * 3_600_000),
      );

      const rows = await database().creditTransaction.findMany({
        select: { billingAccountId: true, category: true },
        where: {
          organizationId: {
            in: [payer.organizationId, sibling.organizationId],
          },
        },
      });

      expect(rows.map((row) => row.category).sort()).toEqual([
        'add',
        'deduct',
        'refund',
        'reset',
      ]);
      expect(rows.every((row) => row.billingAccountId === shared)).toBe(true);
    });

    it('stops counting the old account once an organization moves, and keeps its untagged rows', async () => {
      await grantPlan(mover, 1000);
      await spend(mover, 100);
      expect(await meter(mover)).toMatchObject({
        balance: 900,
        cycleTotal: 1000,
        cycleUsed: 100,
      });

      // Moves to the shared account, which a plan of 5,000 funds. A row written
      // before the ledger carried an account stays with the organization.
      await grantPlan(payer, 5000);
      await database().organization.update({
        data: { billingAccountId: shared },
        where: { id: mover.organizationId },
      });
      await database().creditTransaction.create({
        data: {
          amount: 40,
          balanceAfter: 4960,
          category: CreditTransactionCategory.DEDUCT,
          organizationId: mover.organizationId,
        },
      });

      const seen = await meter(mover);

      expect(seen.balance).toBe(5000);
      expect(seen.cycleTotal).toBe(5000);
      expect(seen.cycleUsed).toBe(40);
      expect(await meter(payer)).toMatchObject({
        balance: 5000,
        cycleTotal: 5000,
      });
    });
  },
);
