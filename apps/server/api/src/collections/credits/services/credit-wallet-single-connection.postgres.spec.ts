import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditPaymentReversalService } from '@api/collections/credits/services/credit-payment-reversal.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditTransfersService } from '@api/collections/credits/services/credit-transfers.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import {
  ActivitySource,
  BillingRevenueSource,
  CreditTransactionCategory,
  CreditTransferKind,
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

type Workspace = {
  billingAccountId: string;
  organizationId: string;
  userId: string;
};

// The pool holds one connection, so a query that leaves the open transaction
// has none to run on and the wallet operation fails.
describe.skipIf(!connectionString)(
  'wallet changes run on their transaction connection (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({
          adapter: new PrismaPg({
            connectionString,
            connectionTimeoutMillis: 3_000,
            max: 1,
          }),
        })
      : null;
    const database = () => {
      if (!prisma) throw new Error('A test database URL is required');
      return prisma;
    };
    const logger = createMockLogger();
    let owner: Workspace;
    let payee: Workspace;
    let credits: CreditsUtilsService;
    let transfers: CreditTransfersService;
    let reversals: CreditPaymentReversalService;

    function workspace(role: string, suffix: string): Workspace {
      return {
        billingAccountId: `sc-${role}-billing-${suffix}`,
        organizationId: `sc-${role}-org-${suffix}`,
        userId: `sc-${role}-user-${suffix}`,
      };
    }

    async function seedWorkspace(seed: Workspace): Promise<void> {
      const db = database();
      await db.user.create({ data: { handle: seed.userId, id: seed.userId } });
      await db.billingAccount.create({ data: { id: seed.billingAccountId } });
      await db.organization.create({
        data: {
          billingAccountId: seed.billingAccountId,
          id: seed.organizationId,
          label: seed.organizationId,
          slug: seed.organizationId,
          userId: seed.userId,
        },
      });
      await db.organizationSetting.create({
        data: { organizationId: seed.organizationId },
      });
    }

    const balanceOf = async (seed: Workspace) =>
      (
        await database().creditBalance.findFirstOrThrow({
          select: { balance: true },
          where: { isDeleted: false, organizationId: seed.organizationId },
        })
      ).balance;

    /** A credit pack paid through Checkout, as the webhook grants it. */
    const buy = (amount: number, checkoutSessionId: string) =>
      credits.addOrganizationCreditsWithExpiration(
        owner.organizationId,
        amount,
        ActivitySource.PAY_AS_YOU_GO,
        'Credit pack purchase',
        new Date(Date.now() + 365 * 24 * 3_600_000),
        {
          referenceId: checkoutSessionId,
          referenceType: 'stripe-checkout-session:organization-payment',
        },
      );

    beforeEach(async () => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      const suffix = randomUUID();
      owner = workspace('owner', suffix);
      payee = workspace('payee', suffix);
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
      transfers = new CreditTransfersService(
        billingAccounts,
        balance,
        ledger,
        transaction,
        socket,
        cache,
        logger,
      );
      reversals = new CreditPaymentReversalService(
        prismaService,
        billingAccounts,
        balance,
        ledger,
        transaction,
        socket,
        cache,
        logger,
      );
      await seedWorkspace(owner);
      await seedWorkspace(payee);
    });

    afterEach(async () => {
      vi.unstubAllEnvs();
      const db = database();
      const seeded = [owner, payee];
      const where = {
        organizationId: { in: seeded.map((seed) => seed.organizationId) },
      };
      await db.billingRevenueEvent.deleteMany({ where });
      await db.activity.deleteMany({ where });
      await db.creditTransaction.deleteMany({ where });
      await db.creditBalance.deleteMany({ where });
      await db.organizationSetting.deleteMany({ where });
      await db.organization.deleteMany({
        where: { id: { in: seeded.map((seed) => seed.organizationId) } },
      });
      await db.billingAccount.deleteMany({
        where: { id: { in: seeded.map((seed) => seed.billingAccountId) } },
      });
      await db.user.deleteMany({
        where: { id: { in: seeded.map((seed) => seed.userId) } },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('adds and deducts credits', async () => {
      await buy(100, `cs_${owner.organizationId}`);

      await credits.deductCreditsFromOrganization(
        owner.organizationId,
        owner.userId,
        30,
        'Image generation',
      );

      expect(await balanceOf(owner)).toBe(70);
    }, 60_000);

    it('takes back the credits of a refunded payment', async () => {
      const checkoutSessionId = `cs_${owner.organizationId}`;
      await database().billingRevenueEvent.create({
        data: {
          amountMinor: 10_000,
          currency: 'usd',
          occurredAt: new Date(),
          organizationId: owner.organizationId,
          source: BillingRevenueSource.CREDIT_PURCHASE,
          stripeObjectId: checkoutSessionId,
        },
      });
      await buy(100, checkoutSessionId);

      await reversals.withdraw({
        adjustedGrossMinor: 10_000,
        adjustmentId: `re_${owner.organizationId}`,
        checkoutSessionId,
        originalGrossMinor: 10_000,
      });

      expect(await balanceOf(owner)).toBe(0);
    }, 60_000);

    it('transfers credits between two organizations', async () => {
      await buy(100, `cs_${owner.organizationId}`);

      await transfers.transfer({
        amount: 25,
        idempotencyKey: `tip-${owner.organizationId}`,
        kind: CreditTransferKind.TIP,
        message: 'Loved this piece',
        payeeOrganizationId: payee.organizationId,
        payerOrganizationId: owner.organizationId,
        payerUserId: owner.userId,
      });

      expect(await balanceOf(owner)).toBe(75);
      expect(await balanceOf(payee)).toBe(25);
      expect(
        await database().creditTransaction.count({
          where: {
            category: CreditTransactionCategory.TRANSFER_IN,
            organizationId: payee.organizationId,
          },
        }),
      ).toBe(1);
    }, 60_000);
  },
);
