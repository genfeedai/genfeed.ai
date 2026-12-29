import { randomUUID } from 'node:crypto';
import {
  readTotalWorkflowExecutionCharges,
  readWorkflowExecutionCharges,
} from '@api/collections/workflow-executions/services/workflow-execution-charges.util';
import {
  buildCustomerExecutionSql,
  buildCustomerExecutionWhere,
} from '@api/collections/workflow-executions/services/workflow-execution-query.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { PrismaClient, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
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

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
// Skipped unless `CREDIT_BALANCE_TEST_DATABASE_URL` is set.
const connectionString = process.env.CREDIT_BALANCE_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
  'workflow execution charges against a real database',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) {
        throw new Error('CREDIT_BALANCE_TEST_DATABASE_URL is required');
      }
      return prisma as PrismaClient & PrismaService;
    };

    let suffix: string;
    let organizationId: string;
    let otherOrganizationId: string;
    const named = (name: string) => `${name}-${suffix}`;
    const workflowIds = () => ({
      agentTurn: [named('agent-turn')],
      authored: [named('authored')],
      batch: [named('batch')],
    });

    beforeEach(async () => {
      suffix = randomUUID();
      organizationId = named('org');
      otherOrganizationId = named('other-org');
      const userId = named('user');
      const db = database();
      await db.user.create({ data: { handle: userId, id: userId } });
      for (const id of [organizationId, otherOrganizationId]) {
        await db.organization.create({
          data: { id, label: id, slug: id, userId },
        });
      }
      for (const name of ['authored', 'agent-turn', 'batch', 'hidden']) {
        // A workflow and its current version reference each other, so one
        // statement has to insert both.
        await db.$executeRaw`
          WITH workflow AS (
            INSERT INTO workflows (id, label, "userId", "organizationId", "currentVersionId", "updatedAt")
            VALUES (${named(name)}, ${name}, ${userId}, ${organizationId}, ${named(`${name}-version`)}, now())
            RETURNING id
          )
          INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
          SELECT ${named(`${name}-version`)}, id, ${organizationId}, ${userId}, 1,
                 '{"nodes":[],"edges":[]}'::jsonb, ${named(name)}
          FROM workflow`;
      }

      const run = async (
        name: string,
        workflow: string,
        credits: number,
        extra: {
          createdAt?: Date;
          isDeleted?: boolean;
          metadata?: Record<string, string>;
          organizationId?: string;
          status?: WorkflowExecutionStatus;
          trigger?: string;
        } = {},
      ) => {
        const { metadata, ...columns } = extra;
        await db.workflowExecution.create({
          data: {
            id: named(name),
            organizationId,
            result: { metadata: metadata ?? {} },
            status: WorkflowExecutionStatus.COMPLETED,
            trigger: 'manual',
            userId,
            workflowId: named(workflow),
            workflowVersionId: named(`${workflow}-version`),
            ...columns,
          },
        });
        await db.creditTransaction.create({
          data: {
            amount: credits,
            category: CreditTransactionCategory.DEDUCT,
            organizationId: extra.organizationId ?? organizationId,
            workflowExecutionId: named(name),
          },
        });
      };
      const proactive = {
        canonicalId: 'agent.turn.execute',
        source: 'proactive',
      };
      await run('manual', 'authored', 1, {
        createdAt: new Date('2026-12-01T00:00:00.000Z'),
      });
      await run('failed', 'authored', 2, {
        createdAt: new Date('2026-12-02T00:00:00.000Z'),
        status: WorkflowExecutionStatus.FAILED,
        trigger: 'scheduled',
      });
      await run('batch-parent', 'batch', 4);
      await run('batch-of-a', 'batch', 512, {
        createdAt: new Date('2026-12-03T00:00:00.000Z'),
        metadata: { brandId: named('brand-a') },
      });
      await run('agent-a', 'agent-turn', 8, {
        metadata: {
          ...proactive,
          brandId: named('brand-a'),
          strategyId: named('strategy-a'),
        },
      });
      await run('agent-b', 'agent-turn', 16, {
        metadata: {
          ...proactive,
          brandId: named('brand-b'),
          strategyId: named('strategy-b'),
        },
      });
      // None of these is customer activity of this organization.
      await run('chat', 'agent-turn', 32, {
        metadata: { ...proactive, source: 'chat' },
      });
      await run('system', 'hidden', 64);
      await run('deleted', 'authored', 128, { isDeleted: true });
      await run('foreign', 'authored', 256, {
        organizationId: otherOrganizationId,
      });
    });

    afterEach(async () => {
      const db = database();
      const organizations = {
        organizationId: { in: [organizationId, otherOrganizationId] },
      };
      await db.creditTransaction.deleteMany({ where: organizations });
      await db.workflowExecution.deleteMany({ where: organizations });
      await db.$executeRaw`
        WITH removed AS (
          DELETE FROM workflows WHERE "organizationId" = ${organizationId} RETURNING id
        )
        DELETE FROM workflow_versions WHERE "workflowId" IN (SELECT id FROM removed)`;
      await db.organization.deleteMany({
        where: { id: { in: [organizationId, otherOrganizationId] } },
      });
      await db.user.deleteMany({ where: { id: named('user') } });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    it.each([
      ['no filter', () => ({}), 543],
      ['a brand', () => ({ brandId: named('brand-a') }), 523],
      ['another brand', () => ({ brandId: named('brand-b') }), 19],
      [
        'a brand and a date window',
        () => ({
          brandId: named('brand-a'),
          createdFrom: '2026-12-03T00:00:00.000Z',
          createdTo: '2026-12-04T00:00:00.000Z',
        }),
        512,
      ],
      ['a status', () => ({ status: WorkflowExecutionStatus.FAILED }), 2],
      ['a trigger', () => ({ trigger: 'scheduled' as const }), 2],
      ['a strategy', () => ({ strategyId: named('strategy-b') }), 16],
      ['a workflow', () => ({ workflowId: named('authored') }), 3],
      [
        'a date window',
        () => ({
          createdFrom: '2026-12-01T00:00:00.000Z',
          createdTo: '2026-12-02T00:00:00.000Z',
        }),
        1,
      ],
    ])(
      'totals the runs the list shows with %s',
      async (_name, filter, expected) => {
        const db = database();
        const query = filter() as Parameters<
          typeof buildCustomerExecutionWhere
        >[1] & {};
        const listed = await db.workflowExecution.findMany({
          select: { id: true },
          where: buildCustomerExecutionWhere(
            organizationId,
            query,
            workflowIds(),
          ),
        });
        const perRun = await readWorkflowExecutionCharges(
          db,
          organizationId,
          listed.map(({ id }) => id),
        );
        const total = await readTotalWorkflowExecutionCharges(
          db,
          organizationId,
          buildCustomerExecutionSql(organizationId, query, workflowIds()),
        );

        expect(
          [...perRun.values()].reduce(
            (sum, run) => sum + run.knownActualCredits,
            0,
          ),
        ).toBe(expected);
        expect(total).toBe(expected);
      },
    );

    it.each([
      ['every run, without a limit', undefined, 'user', 543],
      [
        'the runs of their brand and their own batches',
        ['brand-a'],
        'user',
        527,
      ],
      ["no batch run of somebody else's", ['brand-a'], 'teammate', 11],
      ['no agent run without a brand of theirs', [], 'teammate', 3],
    ])('shows and totals %s', async (_name, brands, viewer, expected) => {
      const db = database();
      const query = { viewerId: named(viewer) };
      const read = async () => {
        const listed = await db.workflowExecution.findMany({
          select: { id: true },
          where: buildCustomerExecutionWhere(
            organizationId,
            query,
            workflowIds(),
          ),
        });
        const perRun = await readWorkflowExecutionCharges(
          db,
          organizationId,
          listed.map(({ id }) => id),
        );
        return {
          listed: [...perRun.values()].reduce(
            (sum, run) => sum + run.knownActualCredits,
            0,
          ),
          total: await readTotalWorkflowExecutionCharges(
            db,
            organizationId,
            buildCustomerExecutionSql(organizationId, query, workflowIds()),
          ),
        };
      };

      await expect(
        brands ? runWithBrandLimit(brands.map(named), read) : read(),
      ).resolves.toEqual({ listed: expected, total: expected });
    });

    it('nets a refund off the run it belongs to', async () => {
      const db = database();
      await db.creditTransaction.create({
        data: {
          amount: 1.5,
          category: CreditTransactionCategory.REFUND,
          organizationId,
          workflowExecutionId: named('failed'),
        },
      });

      await expect(
        readWorkflowExecutionCharges(db, organizationId, [
          named('failed'),
          named('foreign'),
        ]),
      ).resolves.toEqual(
        new Map([
          [
            named('failed'),
            expect.objectContaining({ knownActualCredits: 0.5 }),
          ],
        ]),
      );
    });
  },
);
