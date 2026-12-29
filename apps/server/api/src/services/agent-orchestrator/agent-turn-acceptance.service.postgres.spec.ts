import { randomUUID } from 'node:crypto';
import { AgentScopeContextService } from '@api/agent-context/agent-scope-context.service';
import { BrandAccessService } from '@api/authorization/brand-access/brand-access.service';
import { AgentMessagesService } from '@api/collections/agent-messages/services/agent-messages.service';
import { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import { AgentTurnClaimsService } from '@api/collections/agent-threads/services/agent-turn-claims.service';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import type { ServerPrisma } from '@api/server.dependencies';
import { AgentTurnAcceptanceService } from '@api/services/agent-orchestrator/agent-turn-acceptance.service';
import { AgentThreadMode } from '@genfeedai/contracts';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Shares the database the thread-access spec uses; every test
// uses fresh ids and rows are not cleaned up.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'identical agent turns sent at once on PostgreSQL',
  () => {
    const prisma = new PrismaClient({
      adapter: new PrismaPg({ connectionString: connectionString ?? '' }),
    });
    const logger = createMockLogger();
    const id = randomUUID();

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

    const service = () => {
      const database = asPrismaService(prisma);
      const brandAccess = new BrandAccessService(database);
      return new AgentTurnAcceptanceService(
        logger,
        database,
        new AgentScopeContextService(
          prisma as unknown as Pick<
            ServerPrisma,
            'agentMessage' | 'agentThread' | 'brand'
          >,
          logger,
          brandAccess,
          new AgentThreadAccessService(database, brandAccess),
        ),
        // Stands in for the queue only: the run is created by the service the
        // workflow runner creates it with.
        {
          enqueueWorkflow: async (input: {
            idempotencyKey: string;
            organizationId: string;
            userId: string;
          }) => {
            const execution = await new WorkflowExecutionsService(
              database,
              logger,
              {} as never,
              {} as never,
              {} as never,
              {} as never,
            ).createExecution(input.userId, input.organizationId, {
              idempotencyKey: input.idempotencyKey,
              workflowId: id,
              workflowVersionId: id,
            });
            return { executionId: execution.id };
          },
        } as never,
        new AgentMessagesService(database, logger, {
          resolveReferencesFromMetadata: async () => [],
        } as never),
        {} as never,
        { publishTurnAccepted: async () => undefined } as never,
        new AgentTurnClaimsService(database),
      );
    };

    it('gives each of them the one turn and the one thread', async () => {
      for (let round = 0; round < 5; round += 1) {
        const clientRequestId = randomUUID();
        const send = () =>
          service().accept(
            {
              agentMode: AgentThreadMode.AUTO,
              clientRequestId,
              content: 'A coast',
            },
            { organizationId: id, userId: id },
          );

        const results = await Promise.all(Array.from({ length: 4 }, send));

        const [first] = results;
        for (const result of results) {
          expect({ ...result, queuedAt: '' }).toEqual({
            ...first,
            queuedAt: '',
          });
        }
        await expect(
          prisma.agentThread.count({
            where: { id: first?.threadId, organizationId: id },
          }),
        ).resolves.toBe(1);
        await expect(
          prisma.agentMessage.count({
            where: { organizationId: id, threadId: first?.threadId },
          }),
        ).resolves.toBe(1);
      }
    });
  },
);
