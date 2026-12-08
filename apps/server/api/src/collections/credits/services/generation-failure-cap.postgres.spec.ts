import { randomUUID } from 'node:crypto';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import {
  GENERATION_FAILURE_CAP,
  GENERATION_FAILURE_WINDOW_MS,
  GenerationPausedAfterFailuresException,
} from '@api/collections/credits/services/generation-failure-cap.util';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CreditReservationStatus } from '@genfeedai/contracts';
import {
  GENERATION_POOL_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { PrismaClient } from '@genfeedai/prisma';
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

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
const MINUTE_MS = 60 * 1000;

describe.skipIf(!connectionString)(
  'pausing generation after repeated refunded failures (PostgreSQL)',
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
    let userId: string;
    let organizationId: string;
    let otherOrganizationId: string;
    let billingAccountId: string;
    let otherBillingAccountId: string;
    let service: CreditReservationService;

    async function seedOrganization(
      id: string,
      billingId: string,
    ): Promise<void> {
      const db = database();
      await db.billingAccount.create({ data: { id: billingId } });
      await db.organization.create({
        data: {
          billingAccountId: billingId,
          id,
          label: id,
          slug: id,
          userId,
        },
      });
      await db.creditBalance.create({
        data: {
          balance: 1_000,
          billingAccountId: billingId,
          heldAmount: 0,
          organizationId: id,
          version: 0,
        },
      });
    }

    /** Hold rows as the billing code leaves them, `count` of them at `updatedAt`. */
    async function seedHolds(input: {
      amount?: number;
      count: number;
      organization?: { billingId: string; id: string };
      status: CreditReservationStatus;
      updatedAt: Date;
      workloadType?: string;
    }): Promise<void> {
      const owner = input.organization ?? {
        billingId: billingAccountId,
        id: organizationId,
      };
      await database().creditReservation.createMany({
        data: Array.from({ length: input.count }, (_, index) => ({
          amount: input.amount ?? 5,
          billingAccountId: owner.billingId,
          expiresAt: new Date(Date.now() + 60 * MINUTE_MS),
          idempotencyKey: `seed-${randomUUID()}-${index}`,
          organizationId: owner.id,
          status: input.status,
          updatedAt: input.updatedAt,
          workloadId: `ingredient-${randomUUID()}`,
          workloadType: input.workloadType ?? MEDIA_GENERATION_WORKLOAD_TYPE,
        })),
      });
    }

    const reserve = (
      workloadType: string,
      idempotencyKey = `reserve-${randomUUID()}`,
    ) =>
      service.reserve({
        actorUserId: userId,
        amount: 10,
        billingAccountId,
        idempotencyKey,
        organizationId,
        workloadId: `workload-${randomUUID()}`,
        workloadType,
      });

    const recently = () => new Date(Date.now() - 5 * MINUTE_MS);

    beforeEach(async () => {
      suffix = randomUUID();
      userId = `gfc-user-${suffix}`;
      organizationId = `gfc-org-${suffix}`;
      otherOrganizationId = `gfc-other-${suffix}`;
      billingAccountId = `gfc-billing-${suffix}`;
      otherBillingAccountId = `gfc-other-billing-${suffix}`;
      const prismaService = database() as unknown as PrismaService;
      const balance = new CreditBalanceService(prismaService, logger);
      const ledger = new CreditTransactionsService(
        prismaService,
        logger,
        balance,
        {
          invalidate: vi.fn().mockResolvedValue(undefined),
        } as unknown as CacheInvalidationService,
      );
      service = new CreditReservationService(
        prismaService,
        logger,
        balance,
        ledger,
        new TransactionUtil(prismaService, logger),
      );
      await database().user.create({ data: { handle: userId, id: userId } });
      await seedOrganization(organizationId, billingAccountId);
      await seedOrganization(otherOrganizationId, otherBillingAccountId);
    });

    afterEach(async () => {
      if (!suffix) return;
      const db = database();
      const organizationIds = [organizationId, otherOrganizationId];
      await db.creditReservation.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.creditBalance.deleteMany({
        where: { organizationId: { in: organizationIds } },
      });
      await db.organization.deleteMany({
        where: { id: { in: organizationIds } },
      });
      await db.billingAccount.deleteMany({
        where: { id: { in: [billingAccountId, otherBillingAccountId] } },
      });
      await db.user.deleteMany({ where: { id: userId } });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it('admits a generation while failures are under the cap', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP - 1,
        status: CreditReservationStatus.RELEASED,
        updatedAt: recently(),
      });

      const hold = await reserve(GENERATION_POOL_WORKLOAD_TYPE);

      expect(hold.status).toBe(CreditReservationStatus.RESERVED);
    });

    it('pauses new generations at the cap and leaves the wallet untouched', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.RELEASED,
        updatedAt: recently(),
      });

      const attempt = reserve(GENERATION_POOL_WORKLOAD_TYPE);

      await expect(attempt).rejects.toBeInstanceOf(
        GenerationPausedAfterFailuresException,
      );
      await expect(attempt).rejects.toMatchObject({ status: 429 });
      const wallet = await database().creditBalance.findFirstOrThrow({
        where: { organizationId },
      });
      expect(wallet.heldAmount).toBe(0);
    });

    it('counts expired holds as failures too', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.EXPIRED,
        updatedAt: recently(),
      });

      await expect(
        reserve(MEDIA_GENERATION_WORKLOAD_TYPE),
      ).rejects.toBeInstanceOf(GenerationPausedAfterFailuresException);
    });

    it('lets generations start again once the failures leave the window', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.RELEASED,
        updatedAt: new Date(
          Date.now() - GENERATION_FAILURE_WINDOW_MS - MINUTE_MS,
        ),
      });

      const hold = await reserve(GENERATION_POOL_WORKLOAD_TYPE);

      expect(hold.status).toBe(CreditReservationStatus.RESERVED);
    });

    it('does not count settled holds or pools emptied by splitting', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.SETTLED,
        updatedAt: recently(),
      });
      await seedHolds({
        amount: 0,
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.RELEASED,
        updatedAt: recently(),
      });

      const hold = await reserve(GENERATION_POOL_WORKLOAD_TYPE);

      expect(hold.status).toBe(CreditReservationStatus.RESERVED);
    });

    it('keeps one organization failures from pausing another', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        organization: {
          billingId: otherBillingAccountId,
          id: otherOrganizationId,
        },
        status: CreditReservationStatus.RELEASED,
        updatedAt: recently(),
      });

      const hold = await reserve(GENERATION_POOL_WORKLOAD_TYPE);

      expect(hold.status).toBe(CreditReservationStatus.RESERVED);
    });

    it('only pauses generation, not other credit holds', async () => {
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.RELEASED,
        updatedAt: recently(),
      });

      const hold = await reserve('text-generation-hold');

      expect(hold.status).toBe(CreditReservationStatus.RESERVED);
    });

    it('returns a hold that already exists instead of pausing a retried request', async () => {
      const first = await reserve(
        GENERATION_POOL_WORKLOAD_TYPE,
        'same-request',
      );
      await seedHolds({
        count: GENERATION_FAILURE_CAP,
        status: CreditReservationStatus.RELEASED,
        updatedAt: recently(),
      });

      const retry = await reserve(
        GENERATION_POOL_WORKLOAD_TYPE,
        'same-request',
      );

      expect(retry.id).toBe(first.id);
    });
  },
);
