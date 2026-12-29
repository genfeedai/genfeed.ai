import { randomUUID } from 'node:crypto';
import { batchChildExecutionKey } from '@api/collections/turbo-projects/services/turbo-project-workflow-output.util';
import {
  BatchWorkflowResultsService,
  WORKFLOW_RUN_OUTPUT_CATEGORIES,
} from '@api/collections/workflows/services/batch-workflow-results.service';
import {
  findWorkflowRunPreviews,
  listWorkflowRunOutputIngredients,
} from '@api/collections/workflows/utils/workflow-run-output-ingredient.util';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: CI provisions this fully migrated, disposable database for the
// *.postgres.spec.ts suites. Never DATABASE_URL, never a shared server.
const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;
if (connectionString) {
  const url = new URL(connectionString);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/test/i.test(url.pathname)
  ) {
    throw new Error('Batch results proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)(
  'BatchWorkflowResultsService against a fully migrated PostgreSQL',
  () => {
    const suffix = randomUUID();
    const userId = `batch-user-${suffix}`;
    const orgId = `batch-org-${suffix}`;
    const otherOrgId = `batch-other-org-${suffix}`;
    const workflowId = `batch-workflow-${suffix}`;
    const versionId = `batch-version-${suffix}`;
    const parentId = `batch-parent-${suffix}`;
    const childVersionId = `child-version-${suffix}`;
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const service = new BatchWorkflowResultsService(asPrismaService(prisma));
    const childId = (index: number) => `batch-child-${index}-${suffix}`;

    async function insertExecution(input: {
      id: string;
      idempotencyKey?: string;
      organizationId?: string;
      result?: unknown;
      status: 'COMPLETED' | 'FAILED' | 'PENDING' | 'RUNNING';
      error?: string;
    }) {
      await prisma.$executeRaw`
        INSERT INTO workflow_executions
          (id, "workflowId", "workflowVersionId", "userId", "organizationId",
           status, "idempotencyKey", result, error, "updatedAt")
        VALUES
          (${input.id}, ${workflowId}, ${versionId}, ${userId},
           ${input.organizationId ?? orgId},
           ${input.status}::"WorkflowExecutionStatus", ${input.idempotencyKey ?? null},
           ${JSON.stringify(input.result ?? {})}::jsonb, ${input.error ?? null}, now())`;
    }

    beforeAll(async () => {
      await prisma.$executeRaw`
        INSERT INTO users (id, handle, "updatedAt") VALUES (${userId}, ${userId}, now())`;
      for (const id of [orgId, otherOrgId]) {
        await prisma.$executeRaw`
          INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
          VALUES (${id}, ${userId}, 'Batch fixture', ${id}, now())`;
      }
      await prisma.$executeRaw`
        WITH workflow AS (
          INSERT INTO workflows (id, "userId", "organizationId", "currentVersionId", "updatedAt")
          VALUES (${workflowId}, ${userId}, ${orgId}, ${versionId}, now())
          RETURNING id
        )
        INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
        SELECT ${versionId}, id, ${orgId}, ${userId}, 1,
               '{"nodes":[],"edges":[]}'::jsonb, ${`batch-hash-${suffix}`}
        FROM workflow`;

      await insertExecution({
        id: parentId,
        result: {
          inputValues: {
            childWorkflowId: workflowId,
            childWorkflowVersionId: childVersionId,
            items: ['asset-a', 'asset-b', 'asset-c', 'asset-d'],
          },
          metadata: {
            batchExecution: { childWorkflowVersionId: childVersionId },
          },
        },
        status: 'RUNNING',
      });
      const key = (index: number) =>
        batchChildExecutionKey({
          childWorkflowVersionId: childVersionId,
          index,
          parentExecutionId: parentId,
        });
      await insertExecution({
        id: childId(0),
        idempotencyKey: key(0),
        status: 'COMPLETED',
      });
      await insertExecution({
        error: 'Provider refused the image',
        id: childId(1),
        idempotencyKey: key(1),
        status: 'FAILED',
      });
      await insertExecution({
        id: childId(2),
        idempotencyKey: key(2),
        status: 'RUNNING',
      });
      // Index 3 has not started: no child row yet.

      await prisma.$executeRaw`
        INSERT INTO ingredients (id, "organizationId", category, "updatedAt")
        VALUES (${`video-out-${suffix}`}, ${orgId}, 'VIDEO'::"IngredientCategory", now())`;
      await prisma.$executeRaw`
        INSERT INTO workflow_execution_node_results
          (id, "organizationId", "executionId", "nodeId", "nodeType", status, output, "updatedAt")
        VALUES (${`result-${suffix}`}, ${orgId}, ${childId(0)}, 'video-gen', 'genfeedAction',
                'completed', ${JSON.stringify({ id: `video-out-${suffix}` })}::jsonb, now())`;
    });

    afterAll(async () => {
      await prisma.$executeRaw`DELETE FROM workflow_execution_node_results WHERE "organizationId" = ${orgId}`;
      await prisma.$executeRaw`DELETE FROM ingredients WHERE "organizationId" = ${orgId}`;
      await prisma.$executeRaw`DELETE FROM workflow_executions WHERE "organizationId" = ${orgId}`;
      await prisma.$executeRaw`
        WITH removed AS (
          DELETE FROM workflows WHERE "organizationId" = ${orgId} RETURNING id
        )
        DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await prisma.$executeRaw`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
      await prisma.$executeRaw`DELETE FROM users WHERE id = ${userId}`;
      await prisma.$disconnect();
    });

    it('reports every item in the order of the input list with its output asset', async () => {
      const results = await service.read(orgId, parentId);

      expect(results).toEqual({
        runId: parentId,
        doneCount: 2,
        failedCount: 1,
        itemCount: 4,
        items: [
          {
            executionId: childId(0),
            index: 0,
            outputAssetId: `video-out-${suffix}`,
            outputCategory: 'VIDEO',
            status: 'completed',
          },
          {
            error: 'Provider refused the image',
            executionId: childId(1),
            index: 1,
            status: 'failed',
          },
          { executionId: childId(2), index: 2, status: 'running' },
          { index: 3, status: 'pending' },
        ],
        status: 'RUNNING',
      });
    });

    it('is not a batch for an execution that is not a run over a list', async () => {
      expect(await service.read(orgId, childId(0))).toBeNull();
    });

    it('does not read a batch of another organization', async () => {
      expect(await service.read(otherOrgId, parentId)).toBeNull();
    });

    describe('the media one run made', () => {
      const runId = childId(0);
      const finalId = `video-out-${suffix}`;

      async function outputsOf(
        organizationId: string,
        id = runId,
        batchOutputIds: string[] = [],
      ) {
        const execution = await prisma.workflowExecution.findUniqueOrThrow({
          select: { createdAt: true, id: true },
          where: { id },
        });
        const outputs = await listWorkflowRunOutputIngredients(
          asPrismaService(prisma),
          organizationId,
          execution,
          WORKFLOW_RUN_OUTPUT_CATEGORIES,
          batchOutputIds,
        );
        return outputs.map((output) => output.id);
      }

      it('lists the final output first, then the clips made on the way', async () => {
        const clipId = `clip-${suffix}`;
        await prisma.$executeRaw`
          INSERT INTO ingredients (id, "organizationId", category, "workflowExecutionId", "updatedAt")
          VALUES (${clipId}, ${orgId}, 'VIDEO'::"IngredientCategory", ${runId}, now())`;

        expect(await outputsOf(orgId)).toEqual([finalId, clipId]);
      });

      it('leaves out media the run was given', async () => {
        const inputId = `input-${suffix}`;
        await prisma.$executeRaw`
          INSERT INTO ingredients (id, "organizationId", category, "createdAt", "updatedAt")
          VALUES (${inputId}, ${orgId}, 'IMAGE'::"IngredientCategory", now() - interval '1 day', now())`;
        await prisma.$executeRaw`
          INSERT INTO workflow_execution_node_results
            (id, "organizationId", "executionId", "nodeId", "nodeType", status, output, "updatedAt")
          VALUES (${`input-result-${suffix}`}, ${orgId}, ${runId}, 'image-input', 'imageInput',
                  'completed', ${JSON.stringify({ id: inputId })}::jsonb, now())`;

        const outputs = await outputsOf(orgId);
        expect(outputs).toContain(finalId);
        expect(outputs).not.toContain(inputId);
      });

      it('lists what the items of a batch made on the batch itself', async () => {
        expect(await outputsOf(orgId, parentId)).toEqual([]);
        expect(await outputsOf(orgId, parentId, [finalId])).toEqual([finalId]);
      });

      it('returns nothing to another organization', async () => {
        expect(await outputsOf(otherOrgId, runId, [finalId])).toEqual([]);
      });

      it('names the steps that returned an asset and says when it was deleted', async () => {
        const deletedId = `deleted-${suffix}`;
        await prisma.$executeRaw`
          INSERT INTO ingredients (id, "organizationId", category, "workflowExecutionId", "isDeleted", "updatedAt")
          VALUES (${deletedId}, ${orgId}, 'IMAGE'::"IngredientCategory", ${runId}, true, now())`;
        await prisma.$executeRaw`
          INSERT INTO workflow_execution_node_results
            (id, "organizationId", "executionId", "nodeId", "nodeType", status, output, "updatedAt")
          VALUES (${`deleted-result-${suffix}`}, ${orgId}, ${runId}, 'cover', 'imageGen',
                  'completed', ${JSON.stringify({ id: deletedId })}::jsonb, now())`;
        const run = await prisma.workflowExecution.findUniqueOrThrow({
          select: { createdAt: true, id: true },
          where: { id: runId },
        });

        const outputs = await listWorkflowRunOutputIngredients(
          asPrismaService(prisma),
          orgId,
          run,
          WORKFLOW_RUN_OUTPUT_CATEGORIES,
        );

        expect(outputs.find(({ id }) => id === deletedId)).toEqual({
          category: 'IMAGE',
          id: deletedId,
          isDeleted: true,
          nodeIds: ['cover'],
        });
        expect(outputs.find(({ id }) => id === finalId)?.isDeleted).toBe(false);
      });

      it('picks one kept asset per run for a list, within the organization', async () => {
        const runs = await prisma.workflowExecution.findMany({
          include: { nodeResults: true },
          where: { id: { in: [runId, childId(2)] }, organizationId: orgId },
        });
        const previewsFor = (organizationId: string) =>
          findWorkflowRunPreviews(
            asPrismaService(prisma),
            organizationId,
            runs,
            WORKFLOW_RUN_OUTPUT_CATEGORIES,
          );

        const previews = await previewsFor(orgId);
        expect([...previews.keys()]).toEqual([runId]);
        expect(previews.get(runId)).toEqual({ category: 'VIDEO', id: finalId });
        expect(await previewsFor(otherOrgId)).toEqual(new Map());
      });
    });
  },
);
