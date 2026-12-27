import { randomUUID } from 'node:crypto';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import { WorkflowEngineAdapterService } from '@api/collections/workflows/services/workflow-engine-adapter.service';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { WorkflowExecutorService } from '@api/collections/workflows/services/workflow-executor.service';
import {
  type RunSystemWorkflowInput,
  type SystemWorkflowGraphDefinition,
  SystemWorkflowRunnerService,
} from '@api/collections/workflows/system-workflow-runner.service';
import {
  resolveScheduledRunActors,
  ScheduledRunActorUnavailableError,
} from '@api/collections/workflows/utils/scheduled-run-actor.util';
import { SystemWorkflowRetention } from '@api/collections/workflows/workflow-execution-retention.contract';
import {
  WORKFLOW_ENGINE_ADAPTER,
  WORKFLOW_EXECUTOR,
} from '@api/collections/workflows/workflows.tokens';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { createGenfeedActionNode } from '@genfeedai/actions';
import { MemberRole, WorkflowExecutionStatus } from '@genfeedai/contracts';
import { SystemWorkflowDispatchClass } from '@genfeedai/contracts/queue';
import { PrismaClient } from '@genfeedai/prisma';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

vi.unmock('@genfeedai/prisma');
vi.unmock('@prisma/adapter-pg');
vi.unmock('pg');

// Explicit opt-in only: an isolated, fully migrated database, never
// DATABASE_URL. Every test uses fresh ids and rows are not cleaned up.
const connectionString = process.env.AGENT_MASTER_THREAD_TEST_DATABASE_URL;

const FAILING_ACTION_ID = 'article.review.load-context';

const workflow = (
  canonicalId: string,
  node: Parameters<typeof createGenfeedActionNode>[0],
): SystemWorkflowGraphDefinition => ({
  canonicalId,
  definition: { edges: [], nodes: [createGenfeedActionNode(node)] },
  description: canonicalId,
  label: canonicalId,
  resultNodeId: node.id,
  retention: SystemWorkflowRetention.BACKGROUND,
});

/**
 * #14652: who a scheduled job runs as while the recorded owner is not an
 * active member, and whose name its failure carries. The runner, executor,
 * engine, run rows and activity recording are the real ones; the queue only
 * holds what it was given and the one action always fails.
 */
describe.skipIf(!connectionString)(
  'scheduled runs of a workspace without an active owner (PostgreSQL)',
  () => {
    const prisma = connectionString
      ? new PrismaClient({ adapter: new PrismaPg({ connectionString }) })
      : null;
    const database = () => {
      if (!prisma) {
        throw new Error('AGENT_MASTER_THREAD_TEST_DATABASE_URL is required');
      }
      return prisma;
    };

    const suite = randomUUID().slice(0, 8);
    const LEAF = `stand-in-leaf-${suite}`;
    const FAN_OUT = `stand-in-fan-out-${suite}`;
    const RUN_CHILD = `stand-in-run-child-${suite}`;

    let organizationId: string;
    let ownerId: string;
    let adminId: string;
    /** The people the failing step ran as. */
    let ranAs: string[];
    let runner: SystemWorkflowRunnerService;
    let executor: WorkflowExecutorService;

    const boot = () => {
      const db = asPrismaService(database());
      const logger = createMockLogger();
      const executions = new WorkflowExecutionsService(
        db,
        logger,
        { emitExecutionOutcome: async () => undefined } as never,
        new ActivityRecorderService(
          db,
          { enqueue: async () => undefined } as never,
          {} as never,
          logger,
        ),
        {} as never,
        {} as never,
      );
      const adapter = new WorkflowEngineAdapterService(
        logger,
        { register: () => undefined } as never,
        {} as never,
      );
      const queue = { queueSystemWorkflow: async () => 'job' };
      executor = new WorkflowExecutorService(
        db,
        logger,
        adapter,
        executions,
        queue as never,
      );
      const services = new Map<unknown, unknown>([
        [WORKFLOW_ENGINE_ADAPTER, adapter],
        [WORKFLOW_EXECUTOR, executor],
        [WorkflowExecutionQueueService, queue],
        [WorkflowExecutionsService, executions],
      ]);
      runner = new SystemWorkflowRunnerService(db, {
        get: (token: unknown) => services.get(token),
      } as never);
      runner.onModuleInit();
      runner.registerAction(FAILING_ACTION_ID, ({ context }) => {
        ranAs.push(context.userId);
        throw new Error('The platform refused');
      });
      runner.registerWorkflow(
        workflow(LEAF, {
          actionId: FAILING_ACTION_ID,
          id: 'leaf',
          parameters: { articleId: 'article-1' },
        }),
      );
      runner.registerWorkflow(
        workflow(FAN_OUT, {
          actionId: 'workflow.for-each',
          id: 'each',
          parameters: {
            childWorkflowId: LEAF,
            failureMode: 'collect',
            itemInputKey: 'item',
            items: [{ id: 'post-1' }],
            mode: 'await',
          },
        }),
      );
      runner.registerWorkflow(
        workflow(RUN_CHILD, {
          actionId: 'workflow.run-child',
          id: 'child',
          parameters: { childWorkflowId: LEAF },
        }),
      );
    };

    const roleIds = new Map<MemberRole, string>();
    const roleId = (role: MemberRole): string => {
      const id = roleIds.get(role);
      if (!id) throw new Error(`Role ${role} is not seeded`);
      return id;
    };

    const seedMember = (userId: string, role: MemberRole, isActive = true) =>
      database().member.create({
        data: {
          currentBrandId: `${organizationId}-brand`,
          isActive,
          organizationId,
          roleId: roleId(role),
          userId,
        },
      });

    const request = (
      canonicalId: string,
      input: Partial<RunSystemWorkflowInput> = {},
    ) => ({
      actionType: canonicalId,
      canonicalId,
      organizationId,
      source: 'scheduled-run-actor-spec',
      ...input,
    });
    const demoteAdmin = () =>
      database().member.updateMany({
        data: { roleId: roleId(MemberRole.CREATOR) },
        where: { organizationId, userId: adminId },
      });

    /** Queues a run the way a sweep does. */
    const queueAsSweep = async (canonicalId: string) => {
      const actors = await resolveScheduledRunActors(database() as never, [
        { id: organizationId, userId: ownerId },
      ]);
      const { executionId } = await runner.enqueueWorkflow(
        request(canonicalId, actors.get(organizationId)),
        { dispatchClass: SystemWorkflowDispatchClass.BACKGROUND },
      );
      return executionId;
    };
    /** A worker picks the queued run up. */
    const pickUp = (executionId: string) =>
      executor.continueExistingExecution(executionId, {
        data: {},
        organizationId,
        platform: 'manual',
        type: 'manual',
        userId: ownerId,
      });

    const runs = () =>
      database().workflowExecution.findMany({
        select: { id: true, status: true, userId: true },
        where: { isDeleted: false, organizationId },
      });
    /** Everybody a failure in this workspace is shown as or sent to. */
    const failuresShownAs = async () => {
      const activities = await database().activity.findMany({
        where: { isDeleted: false, organizationId },
      });
      const stored = JSON.stringify(activities);
      expect(stored).not.toContain(adminId);
      return activities.map(({ userId }) => userId);
    };

    beforeAll(async () => {
      boot();
      // Role keys are unique and other suites share this database, so a role may
      // already exist under another id.
      for (const key of Object.values(MemberRole)) {
        const role = await database().role.upsert({
          create: { key, label: key },
          update: {},
          where: { key },
        });
        roleIds.set(key, role.id);
      }
    });

    beforeEach(async () => {
      const id = randomUUID();
      organizationId = `org-${id}`;
      ownerId = `owner-${id}`;
      adminId = `admin-${id}`;
      ranAs = [];
      await database().user.createMany({
        data: [ownerId, adminId].map((userId) => ({
          handle: userId,
          id: userId,
        })),
      });
      await database().organization.create({
        data: {
          id: organizationId,
          label: 'Prepared workspace',
          slug: organizationId,
          userId: ownerId,
        },
      });
      await database().brand.create({
        data: {
          id: `${organizationId}-brand`,
          label: 'Brand',
          organizationId,
          slug: `${organizationId}-brand`,
          userId: ownerId,
        },
      });
      await seedMember(ownerId, MemberRole.OWNER, false);
      await seedMember(adminId, MemberRole.ADMIN);
    });

    afterAll(() => prisma?.$disconnect());

    it.each([
      ['itself', () => LEAF, 1],
      ['in a for-each child', () => FAN_OUT, 1],
      ['in a run-child child and its parent', () => RUN_CHILD, 2],
    ])('shows a run that fails %s as the owner’s', async (_, id, failures) => {
      await pickUp(await queueAsSweep(id()));

      expect(ranAs).toEqual([adminId]);
      const people = new Set((await runs()).map(({ userId }) => userId));
      expect([...people]).toEqual([adminId]);
      expect(await failuresShownAs()).toEqual(Array(failures).fill(ownerId));
    });

    it('does not run a queued job whose admin lost the role meanwhile', async () => {
      const executionId = await queueAsSweep(LEAF);
      await demoteAdmin();

      const { status } = await pickUp(executionId);

      expect(status).toBe(WorkflowExecutionStatus.FAILED);
      expect(ranAs).toEqual([]);
      expect(await failuresShownAs()).toEqual([ownerId]);
    });

    it('lets an active owner without a manager role run their own job', async () => {
      await database().member.updateMany({
        data: { isActive: true, roleId: roleId(MemberRole.CREATOR) },
        where: { organizationId, userId: ownerId },
      });

      await pickUp(await queueAsSweep(LEAF));

      expect(ranAs).toEqual([ownerId]);
    });

    describe('a follow-up job queued without a person', () => {
      const start = (input: Partial<RunSystemWorkflowInput> = {}) =>
        runner.startWorkflow(request(LEAF, input));

      it('picks the person when it starts and shows a failure as the owner’s', async () => {
        const { userId } = await start({ canStandInForOwner: true });

        expect(userId).toBe(adminId);
        expect(ranAs).toEqual([adminId]);
        expect(await failuresShownAs()).toEqual([ownerId]);
      });

      it('does not start once nobody may run it', async () => {
        await demoteAdmin();

        await expect(start({ canStandInForOwner: true })).rejects.toThrow(
          ScheduledRunActorUnavailableError,
        );
        expect(ranAs).toEqual([]);
        expect(await runs()).toEqual([]);
      });

      it('lets nobody stand in unless the job asks for it', async () => {
        const { userId } = await start();

        expect(userId).toBe(ownerId);
      });
    });

    it('keeps the name of a person who started the run themselves', async () => {
      await runner.startWorkflow(request(LEAF, { userId: adminId }));

      const activities = await database().activity.findMany({
        where: { isDeleted: false, organizationId },
      });
      expect(activities.map(({ userId }) => userId)).toEqual([adminId]);
    });
  },
);
