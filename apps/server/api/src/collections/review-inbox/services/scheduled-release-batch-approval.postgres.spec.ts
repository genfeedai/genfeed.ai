import { randomUUID } from 'node:crypto';
import { McpApprovalsService } from '@api/collections/mcp-approvals/services/mcp-approvals.service';
import { ReviewInboxDecisionService } from '@api/collections/review-inbox/services/review-inbox-decision.service';
import { ScheduledReleaseBatchApprovalService } from '@api/collections/review-inbox/services/scheduled-release-batch-approval.service';
import { PrismaClient } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');

// Same isolated database as the other review inbox integration tests.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'Scheduled batch decisions in PostgreSQL',
  () => {
    const db = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const prisma = asPrismaService(db ?? {});
    const logger = {
      error: vi.fn(),
      log: vi.fn(),
      debug: vi.fn(),
      warn: vi.fn(),
    };
    const approvals = new McpApprovalsService(
      prisma,
      logger as never,
      {} as never,
    );
    const publisher = {
      assertBrandAccess: async () => {},
      create: async (
        _org: string,
        _user: string,
        _releases: unknown[],
        options: { indexes: number[] },
      ) => ({
        created: options.indexes.map((index) => ({
          index,
          releaseId: `release-${index}`,
        })),
        errors: [],
      }),
    };
    const batches = new ScheduledReleaseBatchApprovalService(
      prisma,
      approvals,
      publisher as never,
      logger as never,
    );
    const inbox = new ReviewInboxDecisionService(
      prisma,
      {} as never,
      {} as never,
      approvals,
      {} as never,
      batches,
    );
    const args = { releases: [{ title: 'A' }, { title: 'B' }] };
    let organizationId: string;
    let userId: string;
    let id: string;
    beforeEach(async () => {
      organizationId = randomUUID();
      userId = randomUUID();
      id = randomUUID();
      await prisma.user.create({ data: { id: userId, handle: userId } });
      await prisma.organization.create({
        data: {
          id: organizationId,
          label: organizationId,
          slug: organizationId,
          userId,
        },
      });
      await prisma.mcpApproval.create({
        data: {
          id,
          organizationId,
          userId,
          toolName: 'create_scheduled_release',
          arguments: args,
        },
      });
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await prisma.mcpApproval.deleteMany({ where: { id, organizationId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
      await prisma.user.deleteMany({ where: { id: userId } });
    });
    afterAll(async () => {
      await db?.$disconnect();
    });

    function approve(excluded: number) {
      return inbox.decide(
        { id: userId, userId, organizationId, brandId: 'brand-1' },
        {
          brandIds: undefined,
          canApprovePosts: true,
          canResolveMcpApprovals: true,
          canResolveWorkflowGates: true,
        },
        {
          decision: 'approve',
          itemId: `mcp_approval:${id}`,
          excludedIndexes: [excluded],
        },
      );
    }

    it('leaves the pending selection untouched when resolution fails', async () => {
      vi.spyOn(approvals, 'resolve').mockRejectedValueOnce(
        new Error('interrupted'),
      );
      await expect(approve(1)).rejects.toThrow('interrupted');
      const pending = await approvals.findOwned(id, organizationId);
      expect(pending.status).toBe('PENDING');
      expect(pending.arguments).toEqual(args);
    });

    it('recovers exactly the winning selection after competing decisions and a failed dispatch', async () => {
      vi.spyOn(publisher, 'create').mockRejectedValueOnce(
        new Error('dispatch interrupted'),
      );
      const results = await Promise.allSettled([approve(0), approve(1)]);
      const errors = results.map((result) =>
        result.status === 'rejected' ? result.reason.message : null,
      );
      expect([...errors].sort()).toEqual([
        'Approval already resolved',
        'dispatch interrupted',
      ]);
      const removed = errors.indexOf('dispatch interrupted');
      const recovered = await batches.resumeStalled(
        organizationId,
        id,
        {},
        undefined,
        new Date(Date.now() + 180_000),
      );
      expect(recovered?.created.map((entry) => entry.index)).toEqual([
        1 - removed,
      ]);
    });
  },
);
