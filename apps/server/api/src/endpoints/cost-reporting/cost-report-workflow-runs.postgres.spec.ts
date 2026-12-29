import { randomUUID } from 'node:crypto';
import { CostReportingService } from '@api/endpoints/cost-reporting/cost-reporting.service';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import { PrismaClient, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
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

// Explicit opt-in only: an isolated migrated database, never DATABASE_URL.
// Skipped unless `CREDIT_BALANCE_TEST_DATABASE_URL` is set.
const connectionString = process.env.CREDIT_BALANCE_TEST_DATABASE_URL;
const RANGE = { from: '2026-12-01', to: '2026-12-31' };

describe.skipIf(!connectionString)(
  'workflow runs report against a real database',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) {
        throw new Error('CREDIT_BALANCE_TEST_DATABASE_URL is required');
      }
      return prisma;
    };
    const service = () => new CostReportingService(asPrismaService(database()));

    let suffix: string;
    let organizationId: string;
    let minute: number;
    const named = (name: string) => `${name}-${suffix}`;

    async function addWorkflow(
      name: string,
      { brand, isSystem = false }: { brand?: string; isSystem?: boolean } = {},
    ): Promise<void> {
      // A workflow and its current version reference each other, so one
      // statement has to insert both.
      await database().$executeRaw`
        WITH workflow AS (
          INSERT INTO workflows (id, label, "userId", "organizationId", "brandId", "currentVersionId", metadata, "updatedAt")
          VALUES (${named(name)}, ${`${name} workflow`}, ${named('owner')}, ${organizationId},
                  ${brand ? named(brand) : null}, ${named(`${name}-version`)},
                  ${JSON.stringify(isSystem ? { systemWorkflow: { kind: 'system-workflow' } } : {})}::jsonb, now())
          RETURNING id
        )
        INSERT INTO workflow_versions (id, "workflowId", "organizationId", "userId", version, graph, "contentHash")
        SELECT ${named(`${name}-version`)}, id, ${organizationId}, ${named('owner')}, 1,
               '{"nodes":[],"edges":[]}'::jsonb, ${named(name)}
        FROM workflow`;
    }

    /** Each run is a minute newer than the one before it. */
    async function addRun(
      name: string,
      workflow: string,
      {
        charge,
        chargeBrand,
        metadata = {},
        status = WorkflowExecutionStatus.COMPLETED,
        trigger = 'manual',
        user = 'owner',
        ...columns
      }: {
        charge?: number;
        chargeBrand?: string;
        metadata?: Record<string, unknown>;
        organizationId?: string;
        status?: WorkflowExecutionStatus;
        trigger?: string;
        user?: string;
      } = {},
    ): Promise<void> {
      minute += 1;
      const createdAt = new Date(Date.UTC(2026, 11, 10, 0, minute));
      await database().workflowExecution.create({
        data: {
          id: named(name),
          organizationId,
          result: { metadata } as never,
          status,
          trigger,
          userId: named(user),
          workflowId: named(workflow),
          workflowVersionId: named(`${workflow}-version`),
          createdAt,
          ...columns,
        },
      });
      if (charge !== undefined) {
        await database().creditTransaction.create({
          data: {
            amount: charge,
            brandId: chargeBrand ? named(chargeBrand) : null,
            category: CreditTransactionCategory.DEDUCT,
            createdAt,
            organizationId,
            workflowExecutionId: named(name),
            workflowNodeId: 'step',
          },
        });
      }
    }

    const names = (runs: { id: string }[]) =>
      runs.map(({ id }) => id.replace(`-${suffix}`, ''));

    beforeEach(async () => {
      suffix = randomUUID();
      organizationId = named('org');
      minute = 0;
      for (const [id, firstName] of [
        ['owner', 'Ada'],
        ['colleague', 'Grace'],
      ]) {
        await database().user.create({
          data: { firstName, handle: named(id), id: named(id) },
        });
      }
      await database().organization.create({
        data: {
          id: organizationId,
          label: 'Org',
          slug: organizationId,
          userId: named('owner'),
        },
      });
      for (const brand of ['brand-a', 'brand-b']) {
        await database().brand.create({
          data: {
            id: named(brand),
            label: brand,
            organizationId,
            slug: named(brand),
            userId: named('owner'),
          } as never,
        });
      }
      await addWorkflow('in-a', { brand: 'brand-a' });
      await addWorkflow('in-b', { brand: 'brand-b' });
      await addWorkflow('no-brand');
      await addWorkflow('internal', { isSystem: true });
    });

    afterEach(async () => {
      const db = database();
      const own = { organizationId };
      await db.creditTransaction.deleteMany({ where: own });
      await db.workflowExecution.deleteMany({ where: own });
      await db.$executeRaw`
        WITH versions AS (
          DELETE FROM workflow_versions WHERE "organizationId" = ${organizationId}
        )
        DELETE FROM workflows WHERE "organizationId" = ${organizationId}`;
      await db.agentStrategy.deleteMany({ where: own });
      await db.brand.deleteMany({ where: own });
      await db.organization.delete({ where: { id: organizationId } });
      await db.user.deleteMany({
        where: { id: { in: [named('owner'), named('colleague')] } },
      });
    });

    afterAll(async () => {
      await prisma?.$disconnect();
    });

    const read = (query: Record<string, unknown> = {}, user = 'owner') =>
      service().getWorkflowRuns(organizationId, named(user), {
        ...RANGE,
        ...query,
      });

    it('pages every run in the period, newest first, with the real total', async () => {
      for (let index = 0; index < 7; index += 1) {
        await addRun(`run-${index}`, 'in-a');
      }

      const first = await read({ limit: 3, skip: 0 });
      const last = await read({ limit: 3, skip: 6 });
      const past = await read({ limit: 3, skip: 9 });

      expect(names(first.docs)).toEqual(['run-6', 'run-5', 'run-4']);
      expect(names(last.docs)).toEqual(['run-0']);
      expect([first.total, last.total, past.total]).toEqual([7, 7, 7]);
    });

    it('leaves out free background runs and keeps charged ones, which cannot be opened', async () => {
      await addRun('mine', 'no-brand');
      await addRun('free-system', 'internal', {
        metadata: { isSystemAction: true },
        trigger: 'scheduled',
      });
      await addRun('charged-system', 'internal', {
        charge: 5,
        chargeBrand: 'brand-b',
        metadata: { isSystemAction: true },
        trigger: 'api',
      });

      const { docs, total } = await read();

      expect(total).toBe(2);
      expect(docs).toEqual([
        expect.objectContaining({
          brandLabel: 'brand-b',
          canOpen: false,
          id: named('charged-system'),
          startedBy: 'system',
          workflowLabel: 'internal workflow',
        }),
        expect.objectContaining({
          brandId: null,
          brandLabel: null,
          canOpen: true,
          id: named('mine'),
          startedBy: 'member',
          startedByName: 'Ada',
        }),
      ]);
    });

    it('says who or what started each run', async () => {
      await addRun('person', 'in-a', { user: 'colleague' });
      await addRun('schedule', 'in-a', { trigger: 'scheduled' });
      await addRun('event', 'in-a', { trigger: 'event' });
      await addRun('webhook', 'in-a', { trigger: 'api' });
      await addRun('agent', 'in-a', { metadata: { agentScope: {} } });
      await addRun('strategy', 'in-a', {
        metadata: { strategyId: 'strategy' },
      });

      const { docs } = await read();

      expect(
        docs.map(({ startedBy, startedByName }) => [startedBy, startedByName]),
      ).toEqual([
        ['agent', null],
        ['agent', null],
        ['api', null],
        ['event', null],
        ['schedule', null],
        ['member', 'Grace'],
      ]);
    });

    it('tells a run waiting for approval from one that is running', async () => {
      const status = WorkflowExecutionStatus.RUNNING;
      await addRun('running', 'in-a', { status });
      await addRun('waiting', 'in-a', {
        metadata: { pendingApproval: { nodeId: 'review' } },
        status,
      });

      expect(
        (await read()).docs.map(({ isAwaitingApproval }) => isAwaitingApproval),
      ).toEqual([true, false]);
    });

    it('holds a brand filter to that brand', async () => {
      await addRun('a', 'in-a');
      await addRun('b', 'in-b');
      await addRun('none', 'no-brand');
      await addRun('charged-to-a', 'internal', {
        charge: 1,
        chargeBrand: 'brand-a',
      });

      const { docs, total } = await read({ brandId: named('brand-a') });

      expect(names(docs)).toEqual(['charged-to-a', 'a']);
      expect(total).toBe(2);
    });

    it('never shows another organization', async () => {
      await addRun('a', 'in-a', { charge: 1 });

      const other = await service().getWorkflowRuns(
        named('other-org'),
        named('owner'),
        RANGE,
      );

      expect(other).toMatchObject({ docs: [], total: 0 });
    });

    it('shows a member limited to one brand only what that brand allows', async () => {
      await addRun('a', 'in-a');
      await addRun('b', 'in-b', { charge: 9, chargeBrand: 'brand-b' });
      await addRun('none', 'no-brand');
      await addRun('charged-to-a', 'internal', {
        charge: 1,
        chargeBrand: 'brand-a',
      });
      await addRun('charged-to-b', 'internal', {
        charge: 1,
        chargeBrand: 'brand-b',
      });
      await addRun('own-internal', 'internal', {
        charge: 1,
        user: 'colleague',
      });
      await addRun('internal-of-someone-else', 'internal', { charge: 1 });
      await database().agentStrategy.create({
        data: {
          brandId: named('brand-b'),
          id: named('strategy-b'),
          label: 'Strategy',
          organizationId,
          userId: named('owner'),
        } as never,
      });
      await addRun('strategy-of-b', 'no-brand', {
        metadata: { strategyId: named('strategy-b') },
      });

      const asLimitedMember = <T>(work: () => Promise<T>) =>
        runWithBrandLimit([named('brand-a')], work);
      const page = await asLimitedMember(() => read({}, 'colleague'));
      const exported = await asLimitedMember(() =>
        service().getExportWorkflowRuns(
          organizationId,
          named('colleague'),
          RANGE,
        ),
      );

      const visible = ['own-internal', 'charged-to-a', 'none', 'a'];
      expect(names(page.docs)).toEqual(visible);
      expect(page.total).toBe(visible.length);
      expect(names(exported)).toEqual(visible);
      expect((await read()).total).toBe(8);
    });

    it('exports the whole period, not one page', async () => {
      for (let index = 0; index < 60; index += 1) {
        await addRun(`run-${index}`, 'in-a');
      }

      expect((await read()).docs).toHaveLength(50);
      expect(
        await service().getExportWorkflowRuns(
          organizationId,
          named('owner'),
          RANGE,
        ),
      ).toHaveLength(60);
    });

    it('reports what was charged and never shows an unknown as zero', async () => {
      await addRun('charged', 'in-a', { charge: 12.5 });
      await addRun('running', 'in-a', {
        status: WorkflowExecutionStatus.RUNNING,
      });
      await addRun('running-charged', 'in-a', {
        charge: 3,
        status: WorkflowExecutionStatus.RUNNING,
      });
      await addRun('no-record', 'in-a');

      const { docs } = await read();

      expect(
        docs.map(({ credits, creditState }) => [credits, creditState]),
      ).toEqual([
        [null, 'unknown'],
        [3, 'partial'],
        [null, 'pending'],
        [12.5, 'final'],
      ]);
    });
  },
);
