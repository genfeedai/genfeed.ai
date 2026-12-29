import { randomUUID } from 'node:crypto';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import type { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { runReservedAgentLlmRound } from '@api/services/agent-orchestrator/utils/agent-llm-round-reservation.util';
import { runAgentModelRequest } from '@api/services/agent-orchestrator/utils/agent-model-request.util';
import { saveAgentReply } from '@api/services/agent-orchestrator/utils/agent-persisted-response-metadata.util';
import { AgentMessageRole } from '@genfeedai/contracts';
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
      await pool.query(
        `CREATE TYPE "${schema}"."WorkflowExecutionStatus" AS ENUM ('PENDING','RUNNING','COMPLETED','FAILED','CANCELLED')`,
      );
      await pool.query(`CREATE TABLE "${schema}"."workflow_executions" (
        id text PRIMARY KEY, "organizationId" text NOT NULL, "isDeleted" boolean DEFAULT false,
        status "${schema}"."WorkflowExecutionStatus" NOT NULL DEFAULT 'RUNNING',
        "completedAt" timestamp(3), "updatedAt" timestamp(3) DEFAULT now())`);
      await pool.query(`CREATE TABLE "${schema}"."agent_messages" (
        id text PRIMARY KEY, "threadId" text NOT NULL, "organizationId" text NOT NULL,
        "userId" text, "brandId" text, role text NOT NULL, content text, "toolCalls" jsonb,
        "toolResults" jsonb, metadata jsonb, "artifactReferences" jsonb DEFAULT '[]',
        "artifactVersionPinIds" text[] DEFAULT '{}', "mentionedUserIds" text[] DEFAULT '{}',
        "isLegacyArtifactReferenceEligible" boolean DEFAULT false, "artifactReferenceEligibleReadCount" integer DEFAULT 0,
        "legacyArtifactReferenceReadCount" integer DEFAULT 0, "legacyArtifactReferenceLastUsedAt" timestamp(3),
        "legacyArtifactReferenceLastSource" text, "isDeleted" boolean DEFAULT false,
        "createdAt" timestamp(3) DEFAULT now(), "updatedAt" timestamp(3) DEFAULT now())`);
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

    function transactionGate() {
      let resolve = () => {};
      const promise = new Promise<void>((open) => {
        resolve = open;
      });
      return { promise, resolve };
    }

    // The execution, wallet and reservation transitions use real PostgreSQL.
    // Omit unrelated media tasks, workflow metadata and ledger decoration.
    async function agentTurn() {
      const funded = await wallet(4900);
      const { organizationId, actorUserId, billingAccountId } =
        funded.hold('turn');
      const executionId = randomUUID();
      await pool.query(
        `INSERT INTO "${schema}"."workflow_executions" (id,"organizationId") VALUES ($1,$2)`,
        [executionId, organizationId],
      );
      const client = asPrismaService(
        prisma.$extends({
          query: {
            crunGenerationTask: { findMany: async () => [] },
            creditTransaction: {
              findFirst: async () => null,
              updateMany: async () => ({ count: 0 }),
            },
            workflowExecution: {
              findFirst: async ({ args, query }) =>
                query({
                  ...args,
                  select: { id: true, organizationId: true, status: true },
                }),
            },
          },
        }),
      );
      const logger = createMockLogger();
      const transactions = new TransactionUtil(client, logger);
      const balances = new CreditBalanceService(client, logger);
      const entries = {
        createTransactionEntry: async () => undefined,
      } as unknown as CreditTransactionsService;
      const reservations = new CreditReservationService(
        client,
        logger,
        balances,
        entries,
        transactions,
      );
      const published: number[] = [];
      const credits = new CreditsUtilsService(
        logger,
        client,
        {
          resolveForOrganization: async () => ({ id: billingAccountId }),
        } as never,
        balances,
        reservations,
        entries,
        {} as never,
        {
          emit: async (_path: string, event: { balance: number }) =>
            published.push(event.balance),
        } as never,
        { invalidateForOrganization: async () => undefined } as never,
        transactions,
      );
      const executions = new WorkflowExecutionsService(
        client,
        logger,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        undefined,
        undefined,
        undefined,
        credits,
      );
      const status = () =>
        prisma.workflowExecution.findFirstOrThrow({
          where: { id: executionId, organizationId },
          select: { status: true },
        });
      const messages = new AgentMessagesService(client, logger, {
        resolveReferencesFromMetadata: async () => [],
      } as never);
      const dispatches: number[] = [];
      const round = (
        index: number,
        respond: () => Promise<void> = async () => {},
        charge = 1,
        finalReply = false,
      ) =>
        runReservedAgentLlmRound({
          actorUserId,
          credits,
          executionId,
          organizationId,
          maximumCredits: 1,
          requestedModel: 'test',
          waived: false,
          idempotencyKey: `${executionId}:agent-llm-round:${index}`,
          pricer: {
            calculateRoundProviderCostUsd: async () => 0.01,
            toRoundCredits: () => charge,
          },
          run: () =>
            runAgentModelRequest(
              { findOneSelect: status } as never,
              { organizationId, executionId, userId: actorUserId },
              async () => {
                dispatches.push(index);
                await respond();
                return {
                  choices: finalReply
                    ? [
                        {
                          index: 0,
                          finish_reason: 'stop' as const,
                          message: {
                            role: 'assistant' as const,
                            content: 'Final reply',
                          },
                        },
                      ]
                    : [],
                  id: 'reply',
                  model: 'test',
                  usage: {
                    prompt_tokens: 1,
                    completion_tokens: 1,
                    total_tokens: 2,
                    cost: 0.01,
                  },
                };
              },
            ),
        });
      return {
        round,
        save: (result: Awaited<ReturnType<typeof round>>) =>
          saveAgentReply(messages, credits, result.pendingReply, {
            activeRunId: executionId,
            content: 'Final reply',
            organizationId,
            role: AgentMessageRole.ASSISTANT,
            room: 'thread',
            userId: actorUserId,
          }),
        replies: () =>
          prisma.agentMessage.findMany({
            where: { organizationId, isDeleted: false },
            select: { content: true },
            take: 2,
          }),
        dispatches,
        published,
        stop: () => executions.cancelExecution(executionId, organizationId),
        balance: () => credits.getOrganizationCreditsBalance(organizationId),
        snapshot: () => credits.getWalletSnapshot(organizationId),
        holds: () =>
          prisma.creditReservation.findMany({
            where: { organizationId },
            orderBy: { idempotencyKey: 'asc' },
            select: { status: true, settledAmount: true },
          }),
      };
    }

    it('charges only earlier work when Stop wins between the final model result and the reply write', async () => {
      const turn = await agentTurn();
      await turn.round(1);
      const result = await turn.round(2, undefined, 1, true);
      await Promise.all([turn.stop(), turn.stop()]);
      await expect(turn.save(result)).rejects.toThrow('Agent run cancelled');
      await expect(turn.round(2)).rejects.toThrow('Agent run cancelled');
      expect(await turn.replies()).toEqual([]);
      expect(await turn.snapshot()).toMatchObject({
        available: 4899,
        held: 0,
        settled: 4899,
      });
    });

    it('keeps a reply saved just before Stop visible and charged once through redelivery', async () => {
      const turn = await agentTurn();
      const result = await turn.round(1, undefined, 1, true);
      await turn.save(result);
      await Promise.all([turn.stop(), turn.stop()]);
      await expect(turn.round(1)).rejects.toThrow('Agent run cancelled');
      expect(await turn.replies()).toEqual([{ content: 'Final reply' }]);
      expect(await turn.snapshot()).toMatchObject({
        available: 4899,
        held: 0,
        settled: 4899,
      });
    });

    it('rolls back the hold settlement and overflow together when inserting the reply fails', async () => {
      const turn = await agentTurn();
      const result = await turn.round(1, undefined, 3, true);
      await pool.query(
        `ALTER TABLE "${schema}"."agent_messages" ADD CONSTRAINT reject_reply CHECK (false) NOT VALID`,
      );
      try {
        await expect(turn.save(result)).rejects.toThrow('reject_reply');
      } finally {
        await pool.query(
          `ALTER TABLE "${schema}"."agent_messages" DROP CONSTRAINT reject_reply`,
        );
      }
      expect(await turn.snapshot()).toMatchObject({
        available: 4899,
        held: 1,
        settled: 4900,
      });
      await turn.stop();
      expect(await turn.snapshot()).toMatchObject({
        available: 4900,
        held: 0,
        settled: 4900,
      });
      expect(await turn.replies()).toEqual([]);
    });

    it('saves one reply on concurrent redelivery, with its exact fractional balance', async () => {
      const turn = await agentTurn();
      const result = await turn.round(1, undefined, 0.25, true);
      const replay = await turn.round(1, undefined, 0.25, true);
      expect(await Promise.all([turn.save(result), turn.save(replay)])).toEqual(
        [4899.75, 4899.75],
      );
      await turn.stop();
      expect(await turn.snapshot()).toMatchObject({
        available: 4899.75,
        held: 0,
        settled: 4899.75,
      });
      expect(await turn.replies()).toEqual([{ content: 'Final reply' }]);
    });

    it('never adds a new overflow debit when redelivery produces a more expensive answer', async () => {
      const turn = await agentTurn();
      await turn.save(await turn.round(1, undefined, 1, true));
      await turn.save(await turn.round(1, undefined, 3, true));
      await turn.stop();
      expect(await turn.replies()).toEqual([{ content: 'Final reply' }]);
      expect(await turn.snapshot()).toMatchObject({
        available: 4899,
        held: 0,
        settled: 4899,
      });
    });

    it('orders a simultaneous Stop and reply by the same execution lock', async () => {
      const turn = await agentTurn();
      const result = await turn.round(1, undefined, 1, true);
      const [saved, stopped] = await Promise.allSettled([
        turn.save(result),
        turn.stop(),
      ]);
      expect(stopped.status).toBe('fulfilled');
      const committed = saved.status === 'fulfilled';
      if (!committed)
        expect(saved.reason).toMatchObject({ message: 'Agent run cancelled' });
      expect(await turn.replies()).toEqual(
        committed ? [{ content: 'Final reply' }] : [],
      );
      const balance = committed ? 4899 : 4900;
      expect(await turn.snapshot()).toMatchObject({
        available: balance,
        held: 0,
        settled: balance,
      });
    });

    it('Stop before dispatch and redelivery never take a credit or reach the provider', async () => {
      const turn = await agentTurn();
      await turn.stop();
      await expect(turn.round(1)).rejects.toThrow('Agent run cancelled');
      expect(turn.dispatches).toEqual([]);
      expect(await turn.holds()).toEqual([]);
      expect(await turn.balance()).toBe(4900);
    });

    it('does not charge a one-credit response delivered after Stop', async () => {
      const turn = await agentTurn();
      const before = await turn.balance();
      const outcome = await turn
        .round(1, async () => {
          expect(await turn.balance()).toBe(before - 1);
          await turn.stop();
        })
        .catch((error: unknown) => error);
      expect(await turn.balance()).toBe(before);
      expect(outcome).toMatchObject({ message: 'Agent run cancelled' });
    });

    it('returns 4899 to 4900 at Stop even if the worker vanishes, then ignores a late expensive reply and redelivery', async () => {
      const turn = await agentTurn();
      expect(await turn.balance()).toBe(4900);
      const started = transactionGate();
      const reply = transactionGate();
      const pending = turn.round(
        1,
        async () => {
          started.resolve();
          await reply.promise;
        },
        3,
      );
      await Promise.race([started.promise, pending]);
      expect(await turn.balance()).toBe(4899);
      await Promise.all([turn.stop(), turn.stop()]);
      expect(await turn.snapshot()).toMatchObject({
        available: 4900,
        held: 0,
        settled: 4900,
      });
      expect(turn.published).toEqual([4899, 4900]);
      reply.resolve();
      await expect(pending).rejects.toThrow('Agent run cancelled');
      await expect(turn.round(1)).rejects.toThrow('Agent run cancelled');
      expect(turn.dispatches).toEqual([1]);
      expect(await turn.holds()).toEqual([
        { status: 'RELEASED', settledAmount: null },
      ]);
      expect(await turn.balance()).toBe(4900);
    });

    it('keeps a completed round charged and releases only the interrupted round', async () => {
      const turn = await agentTurn();
      await turn.round(1);
      expect(await turn.balance()).toBe(4899);
      await expect(
        turn.round(2, async () => {
          expect(await turn.balance()).toBe(4898);
          await turn.stop();
          throw new Error('transport aborted');
        }),
      ).rejects.toThrow('transport aborted');
      expect(await turn.holds()).toEqual([
        { status: 'SETTLED', settledAmount: 1 },
        { status: 'RELEASED', settledAmount: null },
      ]);
      expect(await turn.snapshot()).toMatchObject({
        available: 4899,
        held: 0,
        settled: 4899,
      });
    });

    it('concurrent Stop and settlement leave exactly one matching wallet outcome', async () => {
      const turn = await agentTurn();
      const started = transactionGate();
      const reply = transactionGate();
      const pending = turn.round(1, async () => {
        started.resolve();
        await reply.promise;
      });
      await Promise.race([started.promise, pending]);
      reply.resolve();
      const [outcome, stop] = await Promise.allSettled([pending, turn.stop()]);
      expect(stop.status).toBe('fulfilled');
      const settled = outcome.status === 'fulfilled';
      if (!settled)
        expect(outcome.reason).toMatchObject({
          message: 'Agent run cancelled',
        });
      expect(await turn.holds()).toEqual([
        {
          status: settled ? 'SETTLED' : 'RELEASED',
          settledAmount: settled ? 1 : null,
        },
      ]);
      expect(await turn.snapshot()).toMatchObject({
        available: settled ? 4899 : 4900,
        held: 0,
      });
    });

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
