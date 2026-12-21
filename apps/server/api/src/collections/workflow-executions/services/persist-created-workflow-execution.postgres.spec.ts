import { randomUUID } from 'node:crypto';
import { persistCreatedWorkflowExecutionWithAdmission } from '@api/collections/workflow-executions/services/persist-created-workflow-execution.util';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

const connectionString = process.env.BILLING_ACCOUNT_SCOPE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'Keyed workflow execution creation on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const id = randomUUID();

    beforeAll(async () => {
      await prisma.$executeRaw`INSERT INTO users (id, handle, "updatedAt") VALUES (${id}, ${id}, now())`;
      await prisma.$executeRaw`INSERT INTO organizations (id, "userId", label, slug, "updatedAt")
      VALUES (${id}, ${id}, 'Keyed execution', ${id}, now())`;
      await prisma.$executeRaw`WITH workflow AS (
      INSERT INTO workflows (id, "userId", "organizationId", "currentVersionId", "updatedAt")
      VALUES (${id}, ${id}, ${id}, ${id}, now()) RETURNING id
    )
    INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
    SELECT id, id, id, id, 1, '{"nodes":[],"edges":[]}'::jsonb, ${`sha256:v1:${'a'.repeat(64)}`} FROM workflow`;
    });

    afterAll(async () => {
      await prisma.$executeRaw`DELETE FROM workflow_executions WHERE "organizationId" = ${id}`;
      await prisma.$executeRaw`WITH removed AS (
      DELETE FROM workflows WHERE id = ${id} RETURNING id
    ) DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await prisma.$executeRaw`DELETE FROM organizations WHERE id = ${id}`;
      await prisma.$executeRaw`DELETE FROM users WHERE id = ${id}`;
      await prisma.$disconnect();
    });

    it('gives two workers racing on one job key the same execution', async () => {
      const idempotencyKey = `queued-trigger:race:${id}`;
      const create = () =>
        persistCreatedWorkflowExecutionWithAdmission(asPrismaService(prisma), {
          admission: {
            actorUserId: id,
            organizationId: id,
            selection: { mode: 'full', respectLocks: false },
            trigger: { data: {}, platform: 'twitter', type: 'mention' },
            workflowId: id,
            workflowVersionId: id,
          },
          data: {
            idempotencyKey,
            organizationId: id,
            userId: id,
            workflowId: id,
            workflowVersionId: id,
          },
          idempotencyKey,
          organizationId: id,
        });

      const results = await Promise.all(Array.from({ length: 4 }, create));

      expect(new Set(results.map((row) => row.id)).size).toBe(1);
      await expect(
        prisma.workflowExecution.count({
          where: { idempotencyKey, isDeleted: false, organizationId: id },
        }),
      ).resolves.toBe(1);
    });
  },
);
