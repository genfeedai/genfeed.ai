import { randomUUID } from 'node:crypto';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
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
import { ActivitySource } from '@genfeedai/contracts';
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

describe.skipIf(!connectionString)(
  'a plan reset keeps credits bought as top-ups (PostgreSQL)',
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
    let owner: Workspace;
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

    const wallet = () =>
      database().creditBalance.findFirstOrThrow({
        select: { balance: true, earnedBalance: true, heldAmount: true },
        where: { isDeleted: false, organizationId: owner.organizationId },
      });

    beforeEach(() => {
      vi.stubEnv('GENFEED_CLOUD', '1');
      suffix = randomUUID();
      owner = workspace('owner');
      const prismaService = database() as unknown as PrismaService;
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
      const organizationIds = [owner.organizationId];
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

    const topUp = (amount: number, expiresAt = inAYear()) =>
      credits.addOrganizationCreditsWithExpiration(
        owner.organizationId,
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

    const renew = (amount: number) =>
      credits.resetOrganizationCredits(
        owner.organizationId,
        amount,
        'yearly',
        'Yearly renewal',
      );

    const changePlan = (amount: number) =>
      credits.resetOrganizationCredits(
        owner.organizationId,
        amount,
        'change_to_yearly',
        'Plan change',
        { keepTopUps: true },
      );

    it('keeps the unspent top-up through a plan change and drops it at the renewal', async () => {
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
      expect((await wallet()).balance).toBe(1000);
    });

    it('does not bring a dropped top-up back at a later plan change', async () => {
      await seedWorkspace({ balance: 0 });
      await renew(1000);
      await topUp(500);

      await renew(1000);
      await changePlan(2000);
      expect((await wallet()).balance).toBe(2000);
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

    it('keeps earned credits at a plan change and at the renewal', async () => {
      await seedWorkspace({ balance: 6, earnedBalance: 6 });
      await renew(100);
      await topUp(40);

      await changePlan(100);
      expect(await wallet()).toMatchObject({ balance: 146, earnedBalance: 6 });

      await renew(100);
      expect(await wallet()).toMatchObject({ balance: 106, earnedBalance: 6 });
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
