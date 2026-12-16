import { randomUUID } from 'node:crypto';
import { WorkflowNodeClaimService } from '@api/collections/workflows/services/workflow-node-claim.service';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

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
      await prisma.$executeRaw`DELETE FROM workflow_executions WHERE id = ${id}`;
      await prisma.$executeRaw`WITH removed AS (
      DELETE FROM workflows WHERE id = ${id} RETURNING id
    ) DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await prisma.$executeRaw`DELETE FROM organizations WHERE id = ${id}`;
      await prisma.$executeRaw`DELETE FROM users WHERE id = ${id}`;
      await prisma.$disconnect();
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
