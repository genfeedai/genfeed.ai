import { randomUUID } from 'node:crypto';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { WorkflowNodeClaimService } from '@api/collections/workflows/services/workflow-node-claim.service';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowExecutionGenerationBillingSchema } from '@api/helpers/utils/credits/workflow-generation-billing.schema';
import {
  applyWorkflowOperationEvidence,
  closeWorkflowDispatch,
  workflowGenerationOperationId,
} from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import type { WorkflowExecutionGenerationBilling } from '@genfeedai/contracts/interfaces/billing';
import { sleep } from '@genfeedai/helpers/async/sleep';
import { type Prisma, PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

function transactionGate() {
  let open = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, promise };
}

/** The funded video node as a motion control node, quoted from a measured 8 second reference. */
function motionControlFunding(
  executionId: string,
): WorkflowExecutionGenerationBilling {
  const plan = workflowFundingFixture(executionId);
  const [video, ...others] = plan.manifest.allocations;
  const { billableFingerprint: _frozen, ...frozen } = video.dispatch;
  const preparationContract = {
    ...frozen.preparationContract,
    actionId: 'motionControl' as const,
  };
  const compiled = {
    ...frozen,
    contractVersion: `workflow-media-v1:${quoteSnapshotHash(preparationContract)}`,
    preparationContract,
    quantities: {
      ...frozen.quantities,
      duration: 8,
      referenceEvidenceHash: 'a'.repeat(64),
    },
  };
  const motion = {
    ...video,
    actionId: 'motionControl' as const,
    dispatch: { ...compiled, billableFingerprint: quoteSnapshotHash(compiled) },
    nodeId: 'motion',
    quote: video.quote && { ...video.quote, quantities: compiled.quantities },
    operationId: workflowGenerationOperationId(
      executionId,
      'motion',
      'motionControl',
    ),
  };
  const allocations = [motion, ...others];
  const manifest = {
    ...plan.manifest,
    allocations,
    graphFingerprint: quoteSnapshotHash(['motion', 'image']),
    selectedNodeIds: ['motion', 'image'],
  };
  return {
    ...plan,
    manifest,
    manifestHash: quoteSnapshotHash(manifest),
    operations: allocations.map((allocation) => ({
      operationId: allocation.operationId,
      phase: 'unclaimed' as const,
    })),
  };
}

async function insertFundedExecution(
  pool: Pool,
  schema: string,
  executionId: string,
  funding?: WorkflowExecutionGenerationBilling,
) {
  const now = new Date();
  let plan = funding ?? workflowFundingFixture(executionId);
  plan.expiresAt = new Date(now.getTime() + 3_600_000).toISOString();
  plan = applyWorkflowOperationEvidence(
    plan,
    {
      operationId: plan.manifest.allocations[0].operationId,
      phase: 'claimed',
      claimId: 'initial-claim',
    },
    now,
  );
  await pool.query(
    `INSERT INTO "${schema}"."workflow_executions"
    ("id", "organizationId", "userId", "workflowVersionId", "status", "generationBilling")
    VALUES ($1, 'org-a', 'user-a', 'version-a', 'RUNNING', $2::jsonb)`,
    [executionId, JSON.stringify(plan)],
  );
  await pool.query(
    `INSERT INTO "${schema}"."credit_reservations"
    ("id", "billingAccountId", "organizationId", "actorUserId", "amount", "workloadType", "workloadId",
     "idempotencyKey", "metadata", "expiresAt", "workflowExecutionId")
    VALUES ($1, 'test-wallet', 'org-a', 'user-a', 6, 'workflow-generation', $2, $3, $4::jsonb, $5, $2)`,
    [
      plan.reservationId,
      executionId,
      `workflow-generation:${executionId}`,
      JSON.stringify({ preservedAudit: true, workflowFunding: plan }),
      plan.expiresAt,
    ],
  );
  return plan;
}

// Explicit isolated local test database only. Never fall back to DATABASE_URL.
const connectionString = process.env.WORKFLOW_BILLING_TEST_DATABASE_URL;
describe.skipIf(!connectionString)(
  'workflow financial proof PostgreSQL concurrency',
  () => {
    const schema = `billing_proof_${randomUUID().replaceAll('-', '')}`;
    let pool: Pool;
    let prisma: PrismaClient;
    beforeAll(async () => {
      if (!connectionString)
        throw new Error('Dedicated workflow billing test database is required');
      const url = new URL(connectionString);
      if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
        throw new Error(
          'Workflow proof test requires an isolated local PostgreSQL database',
        );
      pool = new Pool({ connectionString });
      // Only this test's fresh schema is written or dropped.
      await pool.query(`CREATE SCHEMA "${schema}"`);
      await pool.query(
        `CREATE TYPE "${schema}"."CreditReservationStatus" AS ENUM ('RESERVED', 'SETTLED', 'RELEASED', 'EXPIRED')`,
      );
      await pool.query(`CREATE TABLE "${schema}"."workflow_executions" (
      "id" text PRIMARY KEY, "organizationId" text NOT NULL, "isDeleted" boolean NOT NULL DEFAULT false,
      "userId" text NOT NULL, "workflowVersionId" text NOT NULL, "status" text NOT NULL, "generationAdmissionSource" jsonb, "generationBilling" jsonb, "result" jsonb, "updatedAt" timestamp(3) NOT NULL DEFAULT now()
    )`);
      await pool.query(`CREATE TABLE "${schema}"."workflow_node_claims" (
        "id" text PRIMARY KEY, "executionId" text NOT NULL REFERENCES "${schema}"."workflow_executions" ("id") ON DELETE CASCADE,
        "organizationId" text NOT NULL, "nodeId" text NOT NULL, "status" text NOT NULL,
        "createdAt" timestamp(3) NOT NULL DEFAULT now(), "output" jsonb, "error" text, "leaseOwnerId" text, "leaseExpiresAt" timestamp(3), "updatedAt" timestamp(3) NOT NULL,
        UNIQUE ("executionId", "nodeId")
      )`);
      await pool.query(`CREATE TABLE "${schema}"."credit_reservations" (
      "id" text PRIMARY KEY, "billingAccountId" text NOT NULL, "organizationId" text NOT NULL,
      "actorUserId" text, "brandId" text, "amount" double precision NOT NULL, "settledAmount" double precision,
      "status" "${schema}"."CreditReservationStatus" NOT NULL DEFAULT 'RESERVED',
      "workloadType" text, "workloadId" text, "idempotencyKey" text NOT NULL,
      "description" text, "source" text, "metadata" jsonb, "expiresAt" timestamp(3) NOT NULL,
      "isDeleted" boolean NOT NULL DEFAULT false, "createdAt" timestamp(3) NOT NULL DEFAULT now(),
      "updatedAt" timestamp(3) NOT NULL DEFAULT now(), "workflowExecutionId" text,
      "workflowNodeId" text, "workflowOperationId" text,
      "recoveryNextAttemptAt" timestamp(3), "recoveryAttempts" integer NOT NULL DEFAULT 0
    )`);
      url.searchParams.set('options', `-c search_path=${schema}`);
      prisma = new PrismaClient({
        adapter: new PrismaPg({ connectionString: url.toString() }, { schema }),
      });
    });
    afterAll(async () => {
      await prisma?.$disconnect();
      if (pool) {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
        await pool.end();
      }
    });

    function billingService() {
      return new WorkflowGenerationBillingService(
        asPrismaService(prisma),
        {} as CreditsUtilsService,
        createMockLogger(),
      );
    }
    async function savedFunding(plan: WorkflowExecutionGenerationBilling) {
      const row = await prisma.creditReservation.findFirstOrThrow({
        where: {
          id: plan.reservationId ?? '',
          organizationId: 'org-a',
          isDeleted: false,
        },
        select: { metadata: true },
      });
      return (
        row.metadata as unknown as {
          workflowFunding: WorkflowExecutionGenerationBilling;
        }
      ).workflowFunding;
    }

    it('admits parallel claims on one funded execution without deadlock retries or lost evidence', async () => {
      const executionId = 'parallel-claims';
      const plan = await insertFundedExecution(pool, schema, executionId);
      const claims = new WorkflowNodeClaimService(
        asPrismaService(prisma),
        createMockLogger(),
      );
      const billing = billingService();
      const gate = transactionGate();
      const leases = new Set<string>();
      const results = await Promise.all(
        plan.manifest.allocations.map(({ nodeId }) =>
          claims.tryClaim(
            { executionId, nodeId, organizationId: 'org-a' },
            async (tx, lease) => {
              // Both FK checks must hold their key-share locks before either admission.
              leases.add(lease.leaseOwnerId);
              if (leases.size === plan.manifest.allocations.length) gate.open();
              await gate.promise;
              await billing.admitClaimedNode(
                tx,
                executionId,
                'org-a',
                nodeId,
                lease.leaseOwnerId,
              );
            },
          ),
        ),
      );
      const saved = await savedFunding(plan);
      expect(saved.operations).toEqual(
        results.map((result, index) => {
          if (result.action !== 'claimed')
            throw new Error('Expected a new claim');
          return expect.objectContaining({
            operationId: plan.manifest.allocations[index].operationId,
            phase: 'claimed',
            claimId: result.lease.leaseOwnerId,
          });
        }),
      );
      expect(leases.size).toBe(plan.manifest.allocations.length);
    });

    it('funds every execution of an hourly burst although their transactions conflict', async () => {
      const plans = Array.from({ length: 40 }, (_, index) =>
        workflowFundingFixture(`burst-${String(index).padStart(3, '0')}`),
      );
      // Real rows carry kilobytes, so their heap pages are full and each update
      // writes the primary-key index page that the whole burst has read.
      await pool.query(
        `INSERT INTO "${schema}"."workflow_executions"
        ("id", "organizationId", "userId", "workflowVersionId", "status", "result")
        SELECT unnest($1::text[]), 'org-a', 'user-a', 'version-a', 'RUNNING', to_jsonb(repeat('x', 1500))`,
        [plans.map((plan) => plan.manifest.executionId)],
      );
      const url = new URL(connectionString ?? '');
      url.searchParams.set('options', `-c search_path=${schema}`);
      const burstClient = new PrismaClient({
        adapter: new PrismaPg(
          { connectionString: url.toString(), max: 20 },
          { schema },
        ),
      });
      // A networked database keeps each transaction open longer than loopback.
      const networkedClient = burstClient.$extends({
        query: {
          workflowExecution: {
            async updateMany({ args, query }) {
              await sleep(50);
              return query(args);
            },
          },
        },
      });
      // The wallet hold comes after the funding row commits and is not under test.
      const reachedWallet = new Error('funding row committed');
      const service = new WorkflowGenerationBillingService(
        asPrismaService(networkedClient),
        {
          findReservationForWorkload: async () => {
            throw reachedWallet;
          },
        } as unknown as CreditsUtilsService,
        createMockLogger(),
      );
      try {
        const outcomes = await Promise.allSettled(
          plans.map((plan) => service.prepareFunding(plan.manifest)),
        );
        expect(
          outcomes.filter(
            (outcome) =>
              outcome.status !== 'rejected' || outcome.reason !== reachedWallet,
          ),
        ).toEqual([]);
        const { rows } = await pool.query(
          `SELECT "id", "generationBilling"->'manifest'->>'executionId' AS "fundedId"
          FROM "${schema}"."workflow_executions" WHERE "id" LIKE 'burst-%' ORDER BY "id"`,
        );
        expect(rows).toEqual(
          plans.map(({ manifest: { executionId } }) => ({
            id: executionId,
            fundedId: executionId,
          })),
        );
      } finally {
        await burstClient.$disconnect();
      }
    }, 60_000);

    it('persists a motion control allocation with its reference evidence and fences it like any media node', async () => {
      const executionId = 'motion-control';
      const plan = await insertFundedExecution(
        pool,
        schema,
        executionId,
        motionControlFunding(executionId),
      );
      const [motion] = plan.manifest.allocations;
      const service = billingService();

      await prisma.$transaction((tx) =>
        service.recordSubmissionIntent(
          tx,
          executionId,
          'org-a',
          motion.operationId,
          motion.dispatch.billableFingerprint,
          'initial-claim',
        ),
      );
      await prisma.$transaction((tx) =>
        service.closeInTransaction(tx, executionId, 'org-a'),
      );

      const saved = await savedFunding(plan);
      expect(workflowExecutionGenerationBillingSchema.parse(saved)).toEqual(
        saved,
      );
      expect(saved.manifest.allocations[0]).toMatchObject({
        actionId: 'motionControl',
        dispatch: {
          quantities: { duration: 8, referenceEvidenceHash: 'a'.repeat(64) },
        },
      });
      expect(saved.dispatchClosed).toBe(true);
      expect(saved.operations.map((operation) => operation.phase)).toEqual([
        'submission-intent',
        'unsubmitted',
      ]);
    });

    it('refuses a motion control dispatch whose frozen quantities were edited after funding', async () => {
      const executionId = 'motion-control-edited';
      const plan = await insertFundedExecution(
        pool,
        schema,
        executionId,
        motionControlFunding(executionId),
      );
      const [motion] = plan.manifest.allocations;

      await expect(
        prisma.$transaction((tx) =>
          billingService().recordSubmissionIntent(
            tx,
            executionId,
            'org-a',
            motion.operationId,
            quoteSnapshotHash({
              ...motion.dispatch,
              quantities: { duration: 1 },
            }),
            'initial-claim',
          ),
        ),
      ).rejects.toThrow();
      const saved = await savedFunding(plan);
      expect(saved.operations.map((operation) => operation.phase)).toEqual([
        'claimed',
        'unclaimed',
      ]);
    });

    async function lapseAdmission(plan: WorkflowExecutionGenerationBilling) {
      const lapsed = {
        ...plan,
        expiresAt: new Date(Date.now() - 60_000).toISOString(),
      };
      await pool.query(
        `UPDATE "${schema}"."workflow_executions" SET "generationBilling" = $2::jsonb WHERE "id" = $1`,
        [plan.manifest.executionId, JSON.stringify(lapsed)],
      );
      await pool.query(
        `UPDATE "${schema}"."credit_reservations" SET "expiresAt" = $2, "metadata" = $3::jsonb WHERE "id" = $1`,
        [
          plan.reservationId,
          lapsed.expiresAt,
          JSON.stringify({ workflowFunding: lapsed }),
        ],
      );
    }

    it('reopens a lapsed admission on the same hold and amount', async () => {
      const executionId = 'renew-lapsed';
      const plan = await insertFundedExecution(pool, schema, executionId);
      await lapseAdmission(plan);
      const service = billingService();
      const submit = () =>
        prisma.$transaction((tx) =>
          service.recordSubmissionIntent(
            tx,
            executionId,
            'org-a',
            plan.manifest.allocations[0].operationId,
            plan.manifest.allocations[0].dispatch.billableFingerprint,
            'initial-claim',
          ),
        );
      await expect(submit()).rejects.toMatchObject({
        response: expect.objectContaining({
          detail: 'Workflow funding admission is closed',
        }),
      });

      await Promise.all([
        service.renewAdmission(executionId, 'org-a'),
        service.renewAdmission(executionId, 'org-a'),
      ]);
      await submit();

      const holds = await prisma.creditReservation.findMany({
        where: { workloadId: executionId, organizationId: 'org-a' },
        select: { amount: true, expiresAt: true, id: true, status: true },
      });
      expect(holds).toEqual([
        {
          amount: 6,
          expiresAt: expect.any(Date),
          id: plan.reservationId,
          status: 'RESERVED',
        },
      ]);
      expect(holds[0].expiresAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('never reopens funding whose closure wins the race against a renewal', async () => {
      const executionId = 'closure-beats-renewal';
      const plan = await insertFundedExecution(pool, schema, executionId);
      await lapseAdmission(plan);
      const service = billingService();
      const closed = transactionGate();
      const release = transactionGate();
      const closing = prisma.$transaction(async (tx) => {
        await service.closeInTransaction(tx, executionId, 'org-a');
        closed.open();
        await release.promise;
      });
      await closed.promise;
      const denied = expect(
        service.renewAdmission(executionId, 'org-a'),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          detail: 'Workflow funding admission is closed',
        }),
      });
      release.open();
      await closing;
      await denied;
      expect((await savedFunding(plan)).dispatchClosed).toBe(true);
    });

    it('fences a claimed provider dispatch when closure owns the execution mutex first', async () => {
      const plan = await insertFundedExecution(pool, schema, 'closure-wins');
      const service = billingService();
      const closed = transactionGate();
      const release = transactionGate();
      const closing = prisma.$transaction(async (tx) => {
        await service.closeInTransaction(tx, 'closure-wins', 'org-a');
        closed.open();
        await release.promise;
      });
      await closed.promise;
      const submitting = prisma.$transaction((tx) =>
        service.recordSubmissionIntent(
          tx,
          'closure-wins',
          'org-a',
          plan.manifest.allocations[0].operationId,
          plan.manifest.allocations[0].dispatch.billableFingerprint,
          'initial-claim',
        ),
      );
      const denied = expect(submitting).rejects.toMatchObject({
        response: expect.objectContaining({
          detail: 'Workflow funding admission is closed',
        }),
      });
      release.open();
      await closing;
      await denied;
      const saved = await savedFunding(plan);
      expect(saved.dispatchClosed).toBe(true);
      expect(saved.operations.map((operation) => operation.phase)).toEqual([
        'unsubmitted',
        'unsubmitted',
      ]);
    });

    it('retains submitted funding when provider intent owns the execution mutex before closure', async () => {
      const plan = await insertFundedExecution(pool, schema, 'intent-wins');
      const service = billingService();
      const submitted = transactionGate();
      const release = transactionGate();
      const submitting = prisma.$transaction(async (tx) => {
        await service.recordSubmissionIntent(
          tx,
          'intent-wins',
          'org-a',
          plan.manifest.allocations[0].operationId,
          plan.manifest.allocations[0].dispatch.billableFingerprint,
          'initial-claim',
        );
        submitted.open();
        await release.promise;
      });
      await submitted.promise;
      const closing = prisma.$transaction((tx) =>
        service.closeInTransaction(tx, 'intent-wins', 'org-a'),
      );
      release.open();
      await Promise.all([submitting, closing]);
      const saved = await savedFunding(plan);
      expect(saved.dispatchClosed).toBe(true);
      expect(saved.operations.map((operation) => operation.phase)).toEqual([
        'submission-intent',
        'unsubmitted',
      ]);
    });

    it('denies a stale claimant after reclaim commits before its provider intent', async () => {
      const plan = await insertFundedExecution(pool, schema, 'reclaim-wins');
      const service = billingService();
      const reclaimed = transactionGate();
      const release = transactionGate();
      const reclaiming = prisma.$transaction(async (tx) => {
        await service.admitNode(
          tx,
          'reclaim-wins',
          'org-a',
          'video',
          'new-claim',
        );
        reclaimed.open();
        await release.promise;
      });
      await reclaimed.promise;
      const submitting = prisma.$transaction((tx) =>
        service.recordSubmissionIntent(
          tx,
          'reclaim-wins',
          'org-a',
          plan.manifest.allocations[0].operationId,
          plan.manifest.allocations[0].dispatch.billableFingerprint,
          'initial-claim',
        ),
      );
      const denied = expect(submitting).rejects.toMatchObject({
        response: expect.objectContaining({
          detail: 'Workflow operation already has provider intent',
        }),
      });
      release.open();
      await reclaiming;
      await denied;
      expect((await savedFunding(plan)).operations[0]).toMatchObject({
        phase: 'claimed',
        claimId: 'new-claim',
      });
    });

    it('preserves both concurrent completions after hard purge removes the execution mutex', async () => {
      const now = new Date('2026-09-30T00:01:00.000Z');
      let plan = workflowFundingFixture();
      for (const allocation of plan.manifest.allocations) {
        plan = applyWorkflowOperationEvidence(
          plan,
          {
            operationId: allocation.operationId,
            phase: 'claimed',
            claimId: allocation.nodeId,
          },
          now,
        );
        plan = applyWorkflowOperationEvidence(
          plan,
          {
            operationId: allocation.operationId,
            phase: 'submission-intent',
            intentId: allocation.operationId,
            observedAt: now.toISOString(),
          },
          now,
        );
      }
      plan = closeWorkflowDispatch(plan, now);
      await pool.query(
        `INSERT INTO "${schema}"."credit_reservations"
      ("id", "billingAccountId", "organizationId", "actorUserId", "amount", "workloadType", "workloadId",
       "idempotencyKey", "metadata", "expiresAt", "workflowExecutionId")
      VALUES ($1, 'test-wallet', 'org-a', 'user-a', 6, 'workflow-generation', 'execution-a',
        'workflow-generation:execution-a', $2::jsonb, '2026-10-01', 'execution-a')`,
        [
          plan.reservationId,
          JSON.stringify({ preservedAudit: true, workflowFunding: plan }),
        ],
      );

      // Before the fix, both readers see old proof and then overwrite each other.
      // With the reservation lock, the first reader times out this rendezvous while
      // holding the row; the second reader then observes the committed first proof.
      let reads = 0;
      let releaseFirst: (() => void) | undefined;
      const rendezvous = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const concurrentClient = prisma.$extends({
        query: {
          creditReservation: {
            async findFirst({ args, query }) {
              const result = await query(args);
              reads += 1;
              if (reads === 2) releaseFirst?.();
              if (reads === 1)
                await Promise.race([
                  rendezvous,
                  // biome-ignore lint/style/noRestrictedGlobals: bounds the rendezvous: the first reader holds a real row lock, so the second never arrives
                  new Promise<void>((resolve) => setTimeout(resolve, 75)),
                ]);
              return result;
            },
          },
        },
      });
      const service = new WorkflowGenerationBillingService(
        asPrismaService(concurrentClient),
        {} as CreditsUtilsService,
        createMockLogger(),
      );
      await Promise.all(
        plan.manifest.allocations.map((allocation, index) =>
          concurrentClient.$transaction(
            (tx) =>
              service.recordOperationProof(
                tx as unknown as Prisma.TransactionClient,
                'execution-a',
                'org-a',
                {
                  operationId: allocation.operationId,
                  phase: 'completed',
                  intentId: allocation.operationId,
                  proofId: `durable-artifact-${index}`,
                  observedAt: now.toISOString(),
                  artifacts: [
                    {
                      ingredientId: `asset-${index}`,
                      assetKey: `durable/video-${index}.mp4`,
                      role: 'primary',
                    },
                  ],
                  completion: { completedOutputs: 1, successfulRequests: 1 },
                },
              ),
            { isolationLevel: 'ReadCommitted' },
          ),
        ),
      );
      const saved = await prisma.creditReservation.findFirst({
        where: {
          id: plan.reservationId ?? '',
          organizationId: 'org-a',
          isDeleted: false,
        },
        select: { metadata: true },
      });
      const metadata = saved?.metadata as unknown as {
        preservedAudit: boolean;
        workflowFunding: WorkflowExecutionGenerationBilling;
      };
      expect(metadata.preservedAudit).toBe(true);
      expect(
        metadata.workflowFunding.operations.map((operation) => operation.phase),
      ).toEqual(['completed', 'completed']);
    });
  },
);
