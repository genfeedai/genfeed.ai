import { randomUUID } from 'node:crypto';
import { WorkflowRunVariationsService } from '@api/collections/workflows/services/workflow-run-variations.service';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { PrismaClient } from '@genfeedai/prisma';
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
    throw new Error('Run variations proof needs a disposable local database');
  }
}

describe.skipIf(!connectionString)(
  'WorkflowRunVariationsService against a fully migrated PostgreSQL',
  () => {
    const suffix = randomUUID();
    const userId = `variation-user-${suffix}`;
    const orgId = `variation-org-${suffix}`;
    const otherOrgId = `variation-other-org-${suffix}`;
    const workflowId = `variation-workflow-${suffix}`;
    const versionId = `variation-version-${suffix}`;
    const plainVersionId = `plain-version-${suffix}`;
    const runId = `variation-run-${suffix}`;
    const plainRunId = `plain-run-${suffix}`;
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const service = new WorkflowRunVariationsService(
      prisma as unknown as PrismaService,
    );
    const node = (id: string, variationIndex?: number) => ({
      data: {
        config: {
          actionId: 'imageGen',
          ...(variationIndex === undefined ? {} : { variationIndex }),
        },
        label: id,
      },
      id,
      type: 'genfeedAction',
    });

    async function insertRun(id: string, version: string) {
      await prisma.$executeRaw`
        INSERT INTO workflow_executions
          (id, "workflowId", "workflowVersionId", "userId", "organizationId",
           status, "updatedAt")
        VALUES
          (${id}, ${workflowId}, ${version}, ${userId}, ${orgId},
           'COMPLETED'::"WorkflowExecutionStatus", now())`;
    }

    async function insertResult(
      executionId: string,
      nodeId: string,
      status: string,
      output: unknown,
    ) {
      await prisma.$executeRaw`
        INSERT INTO workflow_execution_node_results
          (id, "organizationId", "executionId", "nodeId", "nodeType", status, output, "updatedAt")
        VALUES (${`result-${nodeId}-${executionId}`}, ${orgId}, ${executionId}, ${nodeId},
                'genfeedAction', ${status}, ${JSON.stringify(output)}::jsonb, now())`;
    }

    beforeAll(async () => {
      await prisma.$executeRaw`
        INSERT INTO users (id, handle, "updatedAt") VALUES (${userId}, ${userId}, now())`;
      for (const id of [orgId, otherOrgId]) {
        await prisma.$executeRaw`
          INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
          VALUES (${id}, ${userId}, 'Variation fixture', ${id}, now())`;
      }
      const threeBranches = {
        edges: [],
        nodes: [node('image-1', 1), node('image-2', 2), node('image-3', 3)],
      };
      const noBranches = { edges: [], nodes: [node('image')] };
      const versions = [
        { graph: threeBranches, id: versionId, number: 1 },
        { graph: noBranches, id: plainVersionId, number: 2 },
      ];
      // The workflow points at its current version, so both rows go in one statement.
      await prisma.$executeRaw`
        WITH workflow AS (
          INSERT INTO workflows (id, "userId", "organizationId", "currentVersionId", "updatedAt")
          VALUES (${workflowId}, ${userId}, ${orgId}, ${versionId}, now())
          RETURNING id
        )
        INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
        SELECT v.id, workflow.id, ${orgId}, ${userId}, v.version, v.graph::jsonb, 'hash-' || v.id
        FROM workflow,
          jsonb_to_recordset(${JSON.stringify(
            versions.map((version) => ({
              graph: JSON.stringify(version.graph),
              id: version.id,
              version: version.number,
            })),
          )}::jsonb) AS v(id text, version int, graph text)`;

      await insertRun(runId, versionId);
      await insertRun(plainRunId, plainVersionId);
      await prisma.$executeRaw`
        INSERT INTO ingredients (id, "organizationId", category, "updatedAt")
        VALUES (${`image-out-${suffix}`}, ${orgId}, 'IMAGE'::"IngredientCategory", now())`;
      // The run asked for one variation: branch 1 ran, branches 2 and 3 were skipped.
      await insertResult(runId, 'image-1', 'completed', {
        id: `image-out-${suffix}`,
      });
      await insertResult(runId, 'image-2', 'skipped', {});
      await insertResult(runId, 'image-3', 'skipped', {});
    });

    afterAll(async () => {
      await prisma.$executeRaw`DELETE FROM workflow_execution_node_results WHERE "organizationId" = ${orgId}`;
      await prisma.$executeRaw`DELETE FROM ingredients WHERE "organizationId" = ${orgId}`;
      await prisma.$executeRaw`DELETE FROM workflow_executions WHERE "organizationId" = ${orgId}`;
      await prisma.$executeRaw`
        WITH removed AS (
          DELETE FROM workflows WHERE id = ${workflowId} RETURNING id
        )
        DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await prisma.$executeRaw`DELETE FROM organizations WHERE id IN (${orgId}, ${otherOrgId})`;
      await prisma.$executeRaw`DELETE FROM users WHERE id = ${userId}`;
      await prisma.$disconnect();
    });

    it('reports every declared variation in order: the asset it made and the ones skipped, not failed', async () => {
      expect(await service.read(orgId, runId)).toEqual({
        available: 3,
        runId,
        status: 'COMPLETED',
        variations: [
          {
            assetCategory: 'IMAGE',
            assetId: `image-out-${suffix}`,
            status: 'completed',
            variationIndex: 1,
          },
          { status: 'skipped', variationIndex: 2 },
          { status: 'skipped', variationIndex: 3 },
        ],
      });
    });

    it('is null for a workflow that declares no variations', async () => {
      expect(await service.read(orgId, plainRunId)).toBeNull();
    });

    it('is null for another organization', async () => {
      expect(await service.read(otherOrgId, runId)).toBeNull();
    });
  },
);
