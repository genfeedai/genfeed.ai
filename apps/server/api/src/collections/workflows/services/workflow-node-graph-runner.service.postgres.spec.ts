import { randomUUID } from 'node:crypto';
import { WorkflowExecutionGraphService } from '@api/collections/workflows/services/workflow-execution-graph.service';
import type { TriggerEvent } from '@api/collections/workflows/services/workflow-executor.types';
import { WorkflowNodeClaimService } from '@api/collections/workflows/services/workflow-node-claim.service';
import { WorkflowNodeGraphRunnerService } from '@api/collections/workflows/services/workflow-node-graph-runner.service';
import { PrismaClient } from '@genfeedai/prisma';
import {
  createExecutableActionNode,
  type ExecutableNode,
  type ExecutableWorkflow,
} from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'Workflow graph runner claim settlement on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const id = randomUUID();

    beforeAll(async () => {
      await prisma.$executeRaw`INSERT INTO users (id, handle, "updatedAt") VALUES (${id}, ${id}, now())`;
      await prisma.$executeRaw`INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
      VALUES (${id}, ${id}, 'Claim settlement', ${id}, now())`;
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
      await prisma.$executeRaw`DELETE FROM workflow_executions WHERE id = ${id}`;
      await prisma.$executeRaw`WITH removed AS (
      DELETE FROM workflows WHERE id = ${id} RETURNING id
    ) DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await prisma.$executeRaw`DELETE FROM organizations WHERE id = ${id}`;
      await prisma.$executeRaw`DELETE FROM users WHERE id = ${id}`;
      await prisma.$disconnect();
    });

    it('surfaces the real error and keeps the claim completed when a step after settlement fails', async () => {
      const settlementError = new Error('continuation settlement write failed');
      const runner = new WorkflowNodeGraphRunnerService(
        {
          executeNode: async (node: ExecutableNode) => ({
            creditsUsed: 0,
            nodeId: node.id,
            retryCount: 0,
            startedAt: new Date(),
            status: 'running',
          }),
        } as never,
        new WorkflowExecutionGraphService(),
        { emitEvent: vi.fn(), trackNodeResult: vi.fn() } as never,
        {
          injectTriggerNode: vi.fn(),
          trackNodeCompleted: vi.fn(),
          trackNodeFailed: vi.fn(),
          trackNodeStarted: vi.fn(),
        } as never,
        { pauseForReviewGate: vi.fn() } as never,
        undefined,
        new WorkflowNodeClaimService(
          asPrismaService(prisma),
          createMockLogger(),
        ),
        {
          attachInitialOutput: async () => ({
            continuationId: 'continuation-1',
            finalOutput: { id: 'generated-image' },
            kind: 'claimed',
            succeeded: true,
          }),
          markSettlementFinished: async () => {
            throw settlementError;
          },
        } as never,
      );
      const node = createExecutableActionNode({
        actionId: 'imageGen',
        id: 'generate',
        label: 'Generate',
      });
      const workflow: ExecutableWorkflow = {
        edges: [],
        emitSharedEvents: false,
        id,
        lockedNodeIds: [],
        nodes: [node],
        organizationId: id,
        userId: id,
        versionId: id,
      };
      const triggerEvent: TriggerEvent = {
        data: {},
        organizationId: id,
        platform: 'internal',
        type: 'manual',
        userId: id,
      };

      await expect(
        runner.executeNodeGraph(workflow, triggerEvent, id, {
          startedAt: new Date(),
          workflowLabel: 'Claim settlement',
        }),
      ).rejects.toBe(settlementError);
      await expect(
        prisma.workflowNodeClaim.findFirst({
          select: { error: true, status: true },
          where: { executionId: id, nodeId: node.id, organizationId: id },
        }),
      ).resolves.toEqual({ error: null, status: 'completed' });
    });
  },
);
