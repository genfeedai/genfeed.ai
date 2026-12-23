import { randomUUID } from 'node:crypto';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.mock('@genfeedai/config', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usesMeteredCredits: () => true,
}));

const connectionString = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'holds taken at once on one wallet, on PostgreSQL',
  () => {
    const schema = `billing_hold_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    let service: CreditReservationService;

    beforeAll(async () => {
      const url = new URL(connectionString ?? '');
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        throw new Error('Isolated local database required');
      pool = new Pool({ connectionString });
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(
        `CREATE TYPE "${schema}"."CreditReservationStatus" AS ENUM ('RESERVED','SETTLED','RELEASED','EXPIRED')`,
      );
      await pool.query(`CREATE TABLE "${schema}"."credit_balances" (
      "id" text PRIMARY KEY,"organizationId" text,"billingAccountId" text,"balance" double precision NOT NULL DEFAULT 0,
      "heldAmount" double precision NOT NULL DEFAULT 0,"earnedBalance" double precision NOT NULL DEFAULT 0,"earnedSpent" double precision NOT NULL DEFAULT 0,"version" integer NOT NULL DEFAULT 0,"isDeleted" boolean NOT NULL DEFAULT false,
      "createdAt" timestamp(3) NOT NULL DEFAULT now(),"updatedAt" timestamp(3) NOT NULL DEFAULT now())`);
      await pool.query(`CREATE TABLE "${schema}"."credit_reservations" (
      "id" text PRIMARY KEY,"billingAccountId" text NOT NULL,"organizationId" text NOT NULL,"actorUserId" text,"brandId" text,
      "amount" double precision NOT NULL,"settledAmount" double precision,"status" "${schema}"."CreditReservationStatus" NOT NULL DEFAULT 'RESERVED',
      "workloadType" text,"workloadId" text,"idempotencyKey" text NOT NULL,"description" text,"source" text,"metadata" jsonb,
      "expiresAt" timestamp(3) NOT NULL,"isDeleted" boolean NOT NULL DEFAULT false,"createdAt" timestamp(3) NOT NULL DEFAULT now(),
      "updatedAt" timestamp(3) NOT NULL DEFAULT now(),"workflowExecutionId" text,"workflowNodeId" text,"workflowOperationId" text,"recoveryNextAttemptAt" timestamp(3),"recoveryAttempts" integer NOT NULL DEFAULT 0)`);
      await pool.query(
        `CREATE UNIQUE INDEX ON "${schema}"."credit_reservations" ("organizationId","idempotencyKey") WHERE "isDeleted" = false`,
      );
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
      });
      const client = asPrismaService(prisma);
      const logger = createMockLogger();
      service = new CreditReservationService(
        client,
        logger,
        new CreditBalanceService(client, logger),
        {} as CreditTransactionsService,
        new TransactionUtil(client, logger),
      );
    });

    afterAll(async () => {
      await prisma?.$disconnect();
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    });

    async function wallet(balance: number) {
      const id = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."credit_balances" ("id","organizationId","billingAccountId","balance") VALUES ($1,$2,$3,$4)`,
        [`wallet-${id}`, id, `account-${id}`, balance],
      );
      return {
        hold: (key: string) => ({
          actorUserId: `user-${id}`,
          amount: 10,
          billingAccountId: `account-${id}`,
          idempotencyKey: key,
          organizationId: id,
        }),
        async state() {
          const { rows } = await pool.query(
            `SELECT w."heldAmount" AS held, count(r."id")::int AS holds
             FROM "${schema}"."credit_balances" w
             LEFT JOIN "${schema}"."credit_reservations" r ON r."organizationId" = w."organizationId"
             WHERE w."organizationId" = $1 GROUP BY w."heldAmount"`,
            [id],
          );
          return rows[0];
        },
        /** Another writer commits to the wallet, as a sibling turn does. */
        touch: () =>
          pool.query(
            `UPDATE "${schema}"."credit_balances" SET "version" = "version" + 1 WHERE "organizationId" = $1`,
            [id],
          ),
      };
    }

    it('takes the hold after losing the wallet to other writers six times', async () => {
      const funded = await wallet(100);
      let lostRounds = 6;

      // Admission runs after the transaction's first read, so a commit made
      // here aborts this attempt with a real serialization failure.
      await service.reserve(funded.hold('contended'), async () => {
        if (lostRounds === 0) return;
        lostRounds -= 1;
        await funded.touch();
      });

      expect(lostRounds).toBe(0);
      await expect(funded.state()).resolves.toEqual({ held: 10, holds: 1 });
    }, 30_000);

    it('gives five turns that start at once a hold each', async () => {
      for (let round = 0; round < 5; round += 1) {
        const funded = await wallet(100);

        await Promise.all(
          Array.from({ length: 5 }, (_, turn) =>
            service.reserve(funded.hold(`turn-${turn}`)),
          ),
        );

        await expect(funded.state()).resolves.toEqual({ held: 50, holds: 5 });
      }
    }, 60_000);

    it('never holds more than the balance when turns race for it', async () => {
      const funded = await wallet(30);

      const results = await Promise.allSettled(
        Array.from({ length: 5 }, (_, turn) =>
          service.reserve(funded.hold(`turn-${turn}`)),
        ),
      );

      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(3);
      await expect(funded.state()).resolves.toEqual({ held: 30, holds: 3 });
    }, 30_000);

    it('holds once when one turn asks several times at once', async () => {
      const funded = await wallet(100);

      const holds = await Promise.all(
        Array.from({ length: 5 }, () => service.reserve(funded.hold('one'))),
      );

      expect(new Set(holds.map((hold) => hold.id)).size).toBe(1);
      await expect(funded.state()).resolves.toEqual({ held: 10, holds: 1 });
    }, 30_000);
  },
);
