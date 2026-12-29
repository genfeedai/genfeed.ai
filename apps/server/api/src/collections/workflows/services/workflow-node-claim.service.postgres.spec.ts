import { randomUUID } from 'node:crypto';
import type { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import { runWithWorkflowGenerationDispatch } from '@api/collections/workflow-executions/services/workflow-generation-dispatch.context';
import { WorkflowNodeClaimService } from '@api/collections/workflows/services/workflow-node-claim.service';
import { WorkflowNodeContinuationService } from '@api/collections/workflows/services/workflow-node-continuation.service';
import { quoteSnapshotHash } from '@api/helpers/utils/credits/quote-snapshot.util';
import { workflowGenerationOperationId } from '@api/helpers/utils/credits/workflow-generation-evidence.util';
import { workflowFundingFixture } from '@api/helpers/utils/credits/workflow-generation-funding.fixture';
import { lockWorkflowFundingRecoveryExecution } from '@api/helpers/utils/credits/workflow-generation-recovery.util';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { reconcileAvatarClaimAbort } from './workflow-claim-reconciliation.util';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'Workflow node claim replay on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const service = new WorkflowNodeClaimService(
      asPrismaService(prisma),
      createMockLogger(),
    );
    const id = randomUUID();
    const params = { executionId: id, nodeId: 'landscape', organizationId: id };

    beforeAll(async () => {
      await prisma.$executeRaw`INSERT INTO users (id, handle, "updatedAt") VALUES (${id}, ${id}, now())`;
      await prisma.$executeRaw`INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
      VALUES (${id}, ${id}, 'Claim replay', ${id}, now())`;
      await prisma.$executeRaw`WITH workflow AS (
      INSERT INTO workflows (id, "userId", "organizationId", "currentVersionId", "updatedAt")
      VALUES (${id}, ${id}, ${id}, ${id}, now()) RETURNING id
    )
    INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
    SELECT id, id, id, id, 1, '{}'::jsonb, id FROM workflow`;
      await prisma.$executeRaw`INSERT INTO workflow_executions
      (id, "workflowId", "workflowVersionId", "userId", "organizationId", status, "updatedAt")
      VALUES (${id}, ${id}, ${id}, ${id}, ${id}, 'RUNNING', now())`;
    });

    afterAll(async () => {
      await prisma.$executeRaw`DELETE FROM credit_reservations WHERE "organizationId" = ${id}`;
      await prisma.$executeRaw`DELETE FROM billing_accounts WHERE id = ${id}`;
      await prisma.$executeRaw`DELETE FROM workflow_executions WHERE id = ${id}`;
      await prisma.$executeRaw`WITH removed AS (
      DELETE FROM workflows WHERE id = ${id} RETURNING id
    ) DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await prisma.$executeRaw`DELETE FROM ingredients WHERE "organizationId" = ${id}`;
      await prisma.$executeRaw`DELETE FROM organizations WHERE id = ${id}`;
      await prisma.$executeRaw`DELETE FROM users WHERE id = ${id}`;
      await prisma.$disconnect();
    });

    it('requires both matching durable outputs and settles the failed execution only once', async () => {
      const executionId = randomUUID();
      const nodes = ['wide', 'tall'].map((nodeId) => ({
        id: nodeId,
        type: 'aiAvatarVideo',
      }));
      const nodeResults = nodes.map((node) => ({
        nodeId: node.id,
        nodeType: node.type,
        status: WorkflowExecutionStatus.COMPLETED,
        output: { video: { id: node.id } },
      }));
      const row = await prisma.workflowExecution.create({
        data: {
          id: executionId,
          organizationId: id,
          workflowVersionId: id,
          workflowId: id,
          userId: id,
          status: 'FAILED',
          error: 'workflowNodeClaim.findFirst 25P02',
          progress: 44,
          creditsUsed: 7,
          nodeResults: {
            create: nodeResults.map((result) => ({
              ...result,
              organizationId: id,
            })),
          },
        },
      });
      try {
        const run = {
          ...row,
          durationMs: row.durationMs ?? undefined,
          nodeResults,
          result: null,
        };
        const settle = () =>
          reconcileAvatarClaimAbort(asPrismaService(prisma), run, nodes);
        for (const result of nodeResults) {
          expect(await settle()).toBe(false);
          await prisma.workflowNodeClaim.create({
            data: {
              executionId,
              organizationId: id,
              status: 'completed',
              nodeId: result.nodeId,
              output: result.output,
            },
          });
        }
        const wrongOutput = {
          ...run,
          nodeResults: nodeResults.map((result) => ({
            ...result,
            output: { video: { id: 'other' } },
          })),
        };
        expect(
          await reconcileAvatarClaimAbort(
            asPrismaService(prisma),
            wrongOutput,
            nodes,
          ),
        ).toBe(false);
        expect((await Promise.all([settle(), settle()])).sort()).toEqual([
          false,
          true,
        ]);
        expect(
          await prisma.workflowExecution.findFirstOrThrow({
            where: { id: executionId, organizationId: id },
          }),
        ).toMatchObject({
          status: 'COMPLETED',
          progress: 100,
          creditsUsed: 7,
          error: null,
        });
      } finally {
        await prisma.workflowExecution.deleteMany({
          where: { id: executionId, organizationId: id },
        });
      }
    });

    it('locks recovery evidence alongside a sibling claim foreign key', async () => {
      await prisma.$transaction(async (sibling) => {
        await sibling.$queryRaw`SELECT id FROM workflow_executions WHERE id = ${id} FOR KEY SHARE`;
        const execution = await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '500ms'`;
          return lockWorkflowFundingRecoveryExecution(tx, id, id);
        });
        expect(execution?.actorUserId).toBe(id);
      });
    });

    it('preserves a provider rejection through owner-scoped graph completion', async () => {
      const nodeId = 'image';
      const actionId = 'imageGen';
      const funding = workflowFundingFixture(id);
      Object.assign(funding.manifest, {
        organizationId: id,
        actorUserId: id,
        workflowVersionId: id,
      });
      funding.manifestHash = quoteSnapshotHash(funding.manifest);
      await prisma.$executeRaw`UPDATE workflow_executions SET "generationBilling" = ${JSON.stringify(funding)}::jsonb WHERE id = ${id} AND "organizationId" = ${id}`;
      await prisma.$executeRaw`INSERT INTO billing_accounts (id, "updatedAt") VALUES (${id}, now())`;
      await prisma.$executeRaw`INSERT INTO credit_reservations
        (id, "organizationId","billingAccountId","actorUserId",amount,"workloadId","workloadType","idempotencyKey",metadata,"expiresAt","updatedAt")
        VALUES (${funding.reservationId},${id},${id},${id},6,${id},'workflow-generation',${`workflow-generation:${id}`},
        ${JSON.stringify({ workflowFunding: funding })}::jsonb, now()+interval '1 hour', now())`;
      const released: string[] = [];
      const billing = new WorkflowGenerationBillingService(
        asPrismaService(prisma),
        {
          releaseReservation: async ({
            reservationId,
          }: {
            reservationId: string;
          }) => {
            released.push(reservationId);
          },
        } as unknown as CreditsUtilsService,
        createMockLogger(),
      );
      const claim = await service.tryClaim({ ...params, nodeId }, (tx, lease) =>
        billing.admitClaimedNode(tx, id, id, nodeId, lease.leaseOwnerId),
      );
      if (claim.action !== 'claimed')
        throw new Error('Expected the image lease');
      const allocation = funding.manifest.allocations[1];
      await prisma.$transaction((tx) =>
        billing.recordSubmissionIntent(
          tx,
          id,
          id,
          allocation.operationId,
          allocation.dispatch.billableFingerprint,
          claim.lease.leaseOwnerId,
        ),
      );
      // A sibling terminates the run while the image submission is in flight.
      await billing.closeExecution(id, id);
      expect(released).toEqual([]);
      const continuations = new WorkflowNodeContinuationService(
        asPrismaService(prisma),
        createMockLogger(),
        undefined,
        undefined,
        billing,
      );
      await prisma.$executeRaw`INSERT INTO ingredients (id, "organizationId", category, "updatedAt")
        VALUES (${id}, ${id}, 'IMAGE', now())`;
      const continuation = await prisma.workflowNodeContinuation.create({
        data: {
          actionId,
          executionId: id,
          nodeId,
          organizationId: id,
          ingredientId: id,
          workflowVersionId: id,
          provider: 'replicate',
        },
      });
      const error = 'Provider rejected the image reference';
      await runWithWorkflowGenerationDispatch(
        {
          claimId: claim.lease.leaseOwnerId,
          inputs: new Map(),
          executionId: id,
          organizationId: id,
          operationId: workflowGenerationOperationId(id, nodeId, actionId),
        },
        () =>
          continuations.failProviderSubmission({
            continuationId: continuation.id,
            organizationId: id,
            error,
          }),
      );
      await service.complete({ ...claim.lease, status: 'failed', error });
      expect(released).toEqual([funding.reservationId]);
      const stored = await prisma.workflowNodeClaim.findFirstOrThrow({
        where: { organizationId: id, executionId: id, nodeId },
      });
      expect(stored).toMatchObject({
        status: 'failed',
        error,
        leaseOwnerId: null,
      });
    });

    it('reports when a claim left by a dead worker can be reclaimed', async () => {
      const executionId = randomUUID();
      await prisma.$executeRaw`INSERT INTO workflow_executions
        (id, "workflowId", "workflowVersionId", "userId", "organizationId", status, "updatedAt")
        VALUES (${executionId}, ${id}, ${id}, ${id}, ${id}, 'RUNNING', now())`;
      const held = { executionId, organizationId: id };
      try {
        expect(await service.findHeldClaimExpiry(held)).toBeNull();

        // The worker claims the node and dies: nothing renews or completes it.
        await service.tryClaim({ ...held, nodeId: 'publish' });
        const stored = await prisma.workflowNodeClaim.findFirstOrThrow({
          where: { ...held, nodeId: 'publish' },
        });
        const expiry = await service.findHeldClaimExpiry({
          ...held,
          liveAt: new Date(),
        });
        expect(expiry).toEqual(stored.leaseExpiresAt);
        expect(
          await service.findHeldClaimExpiry({
            ...held,
            liveAt: expiry ?? undefined,
          }),
        ).toBeNull();
        expect(
          await service.findHeldClaimExpiry({
            executionId,
            organizationId: randomUUID(),
          }),
        ).toBeNull();

        // A provider-callback suspension owns its claim: its callback resumes it.
        await prisma.$executeRaw`INSERT INTO ingredients (id, "organizationId", category, "updatedAt")
          VALUES (${executionId}, ${id}, 'IMAGE', now())`;
        await prisma.workflowNodeContinuation.create({
          data: {
            ...held,
            actionId: 'imageGen',
            ingredientId: executionId,
            nodeId: 'publish',
            provider: 'replicate',
            workflowVersionId: id,
          },
        });
        expect(await service.findHeldClaimExpiry(held)).toBeNull();
      } finally {
        await prisma.workflowNodeContinuation.deleteMany({ where: held });
        await prisma.workflowExecution.deleteMany({
          where: { id: executionId, organizationId: id },
        });
      }
    });

    it('replays a completed branch inside admission without reserving credits again', async () => {
      const first = await service.tryClaim(params);
      if (first.action !== 'claimed')
        throw new Error('Expected the initial lease');
      const output = { video: { id: 'saved-video' } };
      await service.complete({ ...first.lease, status: 'completed', output });
      const replay = await service.tryClaim(params, async () => {
        throw new Error('A replay must skip funding');
      });
      expect(replay).toEqual({ action: 'skip', status: 'completed', output });
    });
  },
);
