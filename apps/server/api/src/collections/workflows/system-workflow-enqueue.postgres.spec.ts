import { randomUUID } from 'node:crypto';
import {
  createEnqueueHarness,
  enqueueDefinition,
} from '@api/collections/workflows/fixtures/system-workflow-enqueue.fixture';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh keys.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'duplicate submits of one system run on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const id = randomUUID();
    const harness = () => {
      const created = createEnqueueHarness(asPrismaService(prisma), {
        organizationId: id,
        userId: id,
        workflowId: id,
      });
      created.runner.registerWorkflow(enqueueDefinition);
      return created;
    };
    const stored = (idempotencyKey: string) =>
      prisma.workflowExecution.findMany({
        select: { id: true, status: true },
        where: { idempotencyKey, isDeleted: false, organizationId: id },
      });

    beforeAll(async () => {
      await prisma.user.create({ data: { handle: id, id } });
      await prisma.organization.create({
        data: { id, label: id, slug: id, userId: id },
      });
      await prisma.$executeRaw`WITH workflow AS (
        INSERT INTO workflows (id, "userId", "organizationId", "currentVersionId", "updatedAt")
        VALUES (${id}, ${id}, ${id}, ${id}, now()) RETURNING id
      )
      INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
      SELECT id, id, id, id, 1, '{"nodes":[],"edges":[]}'::jsonb, ${`sha256:v1:${'a'.repeat(64)}`} FROM workflow`;
    });

    afterAll(async () => {
      await prisma.$disconnect();
    });

    it('never fails a run that one of them queued', async () => {
      for (let round = 0; round < 40; round += 1) {
        const key = `queued:${round}:${id}`;
        const runs = harness();
        const submits = [runs.submit(key), runs.submit(key), runs.submit(key)];
        const [first, second, third] = await runs.queueing(3);
        // The two failures land before, beside and after the success.
        const order = [first.accept, second.fail, third.fail];
        order.push(...order.splice(0, round % 3));
        for (const settle of order) settle();
        await Promise.all(submits);

        expect(await stored(key)).toMatchObject([{ status: 'PENDING' }]);
        expect(runs.releasedHolds).toEqual([]);
      }
    }, 60_000);

    it('fails a run none of them queued, once', async () => {
      for (let round = 0; round < 40; round += 1) {
        const key = `unqueued:${round}:${id}`;
        const runs = harness();
        const submits = [runs.submit(key), runs.submit(key), runs.submit(key)];
        for (const attempt of await runs.queueing(3)) attempt.fail();
        await Promise.all(submits);

        const [run, ...others] = await stored(key);
        expect(others).toEqual([]);
        expect(run.status).toBe('FAILED');
        expect(runs.releasedHolds).toEqual([run.id]);
      }
    }, 60_000);
  },
);
