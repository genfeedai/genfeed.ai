import { randomUUID } from 'node:crypto';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { AgentStrategiesService } from '@api/collections/agent-strategies/services/agent-strategies.service';
import type { AgentStrategySpendService } from '@api/collections/agent-strategies/services/agent-strategy-spend.service';
import { BillingAccountsService } from '@api/collections/billing-accounts/services/billing-accounts.service';
import { CreditBalanceService } from '@api/collections/credits/services/credit-balance.service';
import { CreditReservationService } from '@api/collections/credits/services/credit-reservation.service';
import { AGENT_LLM_ROUND_WORKLOAD_TYPE } from '@api/collections/credits/services/credit-transaction-options';
import { CreditTransactionsService } from '@api/collections/credits/services/credit-transactions.service';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import type { WorkflowGenerationBillingService } from '@api/collections/credits/services/workflow-generation-billing.service';
import type { IngredientGenerationCancellationService } from '@api/collections/ingredients/services/ingredient-generation-cancellation.service';
import type { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import {
  acceptanceDatabaseUrl,
  must,
  openAcceptanceDatabase,
  silentLogger,
} from '@api/collections/outliers/services/breakout-acceptance.world.fixture';
import { WORKFLOW_EXECUTION_TERMINAL_EVENT } from '@api/collections/workflow-executions/constants/workflow-execution-events.constants';
import { retryLostKeyedInsert } from '@api/collections/workflow-executions/services/persist-created-workflow-execution.util';
import { runWithWorkflowAccounting } from '@api/collections/workflow-executions/services/workflow-accounting.context';
import { WorkflowExecutionsService } from '@api/collections/workflow-executions/services/workflow-executions.service';
import {
  buildHiddenSystemWorkflowMetadata,
  HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
} from '@api/collections/workflows/system-workflow.contract';
import { createVersionedWorkflow } from '@api/collections/workflows/workflow-version-definition';
import type { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { TransactionUtil } from '@api/helpers/utils/transaction/transaction.util';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import type { NotificationsPublisherService } from '@api/services/notifications/publisher/notifications-publisher.service';
import type { WorkflowNotificationQueueService } from '@api/services/notifications/workflow-notifications/workflow-notification-queue.service';
import type { WorkflowEventWebhookService } from '@api/services/webhook-client/workflow-event-webhook.service';
import {
  ActionOrigin,
  ActivityKey,
  AgentFailureReason,
  WorkflowExecutionStatus as ApiStatus,
  PostVisibility,
  TargetExecutionState,
  WORKFLOW_NODE_RESULT_SKIPPED,
  WorkflowExecutionTrigger,
} from '@genfeedai/contracts';
import { type Prisma, WorkflowExecutionStatus } from '@genfeedai/prisma';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { EventEmitter2 } from '@nestjs/event-emitter';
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
// Retries wait seconds for a busy pool; the tests count the attempts instead.
vi.mock('@genfeedai/helpers/async/sleep', () => ({ sleep: async () => {} }));
vi.setConfig({ testTimeout: 60_000 });

const connectionString = acceptanceDatabaseUrl();
const { CANCELLED, COMPLETED, FAILED, PENDING, RUNNING } =
  WorkflowExecutionStatus;
const HOUR_MS = 60 * 60 * 1000;

type Owner = { brandId: string; organizationId: string; userId: string };
type Workflow = { id: string; versionId: string };
type RunSeed = Partial<Prisma.WorkflowExecutionUncheckedCreateInput>;
type Outcome = Parameters<
  WorkflowEventWebhookService['emitExecutionOutcome']
>[0];

/** What a workflow run leaves in PostgreSQL, and what it tells the outside. */
describe.skipIf(!connectionString)(
  'WorkflowExecutionsService (PostgreSQL)',
  () => {
    const { close, db, prisma } = openAcceptanceDatabase(
      connectionString ?? '',
    );
    afterAll(close);

    let owner: Owner;
    let otherOwner: Owner;
    let workflow: Workflow;

    /** What left the service, in order. */
    let webhooks: Outcome[];
    let terminalEvents: unknown[];
    let queuedDeliveries: string[];
    let refreshedInboxes: Array<{
      organizationId: string;
      userIds: readonly string[];
    }>;
    let balances: unknown[];
    let billingCloses: string[];
    let billingError: Error | undefined;
    let cancelledFor: unknown[];
    let cancellationError: Error | undefined;

    const events = new EventEmitter2();
    events.on(WORKFLOW_EXECUTION_TERMINAL_EVENT, (event: unknown) => {
      terminalEvents.push(event);
    });
    const publisher = {
      emit: async (_path: string, data: unknown) => {
        balances.push(data);
      },
      publishInboxUpdate: async (
        organizationId: string,
        userIds: readonly string[],
      ) => {
        refreshedInboxes.push({ organizationId, userIds });
      },
    } as unknown as NotificationsPublisherService;
    const recorder = new ActivityRecorderService(
      prisma,
      {
        enqueue: async (id: string) => {
          queuedDeliveries.push(id);
        },
      } as unknown as WorkflowNotificationQueueService,
      publisher,
      silentLogger,
    );
    const transactions = new TransactionUtil(prisma, silentLogger);
    const creditBalances = new CreditBalanceService(prisma, silentLogger);
    const ledger = new CreditTransactionsService(
      prisma,
      silentLogger,
      creditBalances,
      { invalidate: async () => {} } as never,
    );
    const reservations = new CreditReservationService(
      prisma,
      silentLogger,
      creditBalances,
      ledger,
      transactions,
    );
    const credits = new CreditsUtilsService(
      silentLogger,
      prisma,
      new BillingAccountsService(prisma, silentLogger),
      creditBalances,
      reservations,
      ledger,
      {} as OrganizationSettingsService,
      publisher,
      {} as AccessBootstrapCacheService,
      transactions,
    );

    const serviceOn = (database: typeof prisma) =>
      new WorkflowExecutionsService(
        database,
        silentLogger,
        {
          emitExecutionOutcome: async (outcome: Outcome) => {
            webhooks.push(outcome);
          },
        } as unknown as WorkflowEventWebhookService,
        recorder,
        new AgentStrategiesService(database, silentLogger),
        {} as AgentStrategySpendService,
        {
          closeTerminal: async (executionId: string) => {
            if (billingError) throw billingError;
            billingCloses.push(executionId);
          },
        } as unknown as WorkflowGenerationBillingService,
        events,
        {
          cancelProcessingForExecution: async (input: unknown) => {
            if (cancellationError) throw cancellationError;
            cancelledFor.push(input);
          },
        } as unknown as IngredientGenerationCancellationService,
        credits,
      );
    const service = serviceOn(prisma);

    type Transact = typeof db.$transaction;
    /** The service on a database whose transactions go through `transact`. */
    const serviceWithTransactions = (
      transact: (...args: Parameters<Transact>) => unknown,
    ) =>
      serviceOn(
        asPrismaService(
          new Proxy(db, {
            get: (target, property) =>
              property === '$transaction'
                ? transact
                : Reflect.get(target, property),
          }),
        ),
      );

    async function seedOwner(): Promise<Owner> {
      const userId = `Runner_${randomUUID()}`;
      await db.user.create({ data: { handle: userId, id: userId } });
      const { id: organizationId } = await db.organization.create({
        data: {
          billingAccount: { create: {} },
          label: 'Workflow org',
          slug: `org-${randomUUID()}`,
          user: { connect: { id: userId } },
        },
      });
      const { id: brandId } = await db.brand.create({
        data: {
          label: 'Workflow brand',
          organizationId,
          slug: `brand-${randomUUID()}`,
          userId,
        },
      });
      const seeded = { brandId, organizationId, userId };
      await seedMember(seeded, userId);
      return seeded;
    }

    async function seedMember(
      { brandId, organizationId }: Owner,
      userId = `Member_${randomUUID()}`,
    ): Promise<string> {
      await db.user.upsert({
        create: { handle: userId, id: userId },
        update: {},
        where: { id: userId },
      });
      const role = await db.role.upsert({
        create: { key: 'owner', label: 'owner' },
        update: {},
        where: { key: 'owner' },
      });
      await db.member.create({
        data: {
          currentBrandId: brandId,
          organizationId,
          roleId: role.id,
          userId,
        },
      });
      return userId;
    }

    async function seedWorkflow(
      data: { label?: string; metadata?: Prisma.InputJsonObject } = {},
      { organizationId, userId }: Owner = owner,
    ): Promise<Workflow> {
      const created = await db.$transaction((transaction) =>
        createVersionedWorkflow(
          transaction,
          { label: 'Daily posts', ...data, organizationId, userId },
          { nodes: [] },
        ),
      );
      return { id: created.id, versionId: created.currentVersionId };
    }

    /** A platform workflow the customer never sees, owned by the platform. */
    const seedHiddenWorkflow = (canonicalId: string) =>
      seedWorkflow(
        {
          label: 'Internal',
          metadata: {
            sourceType: HIDDEN_SYSTEM_WORKFLOW_SOURCE_TYPE,
            systemWorkflow: {
              ...buildHiddenSystemWorkflowMetadata({ canonicalId }),
            },
          },
        },
        otherOwner,
      );

    async function seedRun(
      data: RunSeed = {},
      of: Workflow = workflow,
    ): Promise<string> {
      const run = await db.workflowExecution.create({
        data: {
          organizationId: owner.organizationId,
          result: {},
          startedAt: new Date(Date.now() - 5_000),
          status: RUNNING,
          trigger: 'manual',
          userId: owner.userId,
          workflowId: of.id,
          workflowVersionId: of.versionId,
          ...data,
        },
      });
      return run.id;
    }

    const charge = (
      workflowExecutionId: string,
      amount: number,
      category = 'deduct',
      workflowNodeId?: string,
    ) =>
      db.creditTransaction.create({
        data: {
          amount,
          category,
          organizationId: owner.organizationId,
          workflowExecutionId,
          workflowNodeId,
        },
      });

    const read = (id: string) =>
      db.workflowExecution.findUniqueOrThrow({
        include: { nodeResults: { orderBy: { nodeId: 'asc' } } },
        where: { id },
      });

    const create = (
      data: Partial<
        Parameters<WorkflowExecutionsService['createExecution']>[2]
      > = {},
    ) =>
      service.createExecution(owner.userId, owner.organizationId, {
        workflowId: workflow.id,
        workflowVersionId: workflow.versionId,
        ...data,
      });
    const complete = (
      id: string,
      error?: string,
      completion?: Parameters<
        WorkflowExecutionsService['completeExecution']
      >[3],
    ) => service.completeExecution(id, owner.organizationId, error, completion);
    const cancel = (id: string) =>
      service.cancelExecution(id, owner.organizationId);

    /** The notices a run raised, with who gets each delivery. */
    async function noticesOf(executionId: string) {
      const notices = await db.notificationEvent.findMany({
        include: { activity: true, deliveries: true },
        where: { sourceId: executionId },
      });
      return notices.map(({ activity, deliveries, ...notice }) => ({
        activityUserId: activity?.userId,
        actorUserId: notice.actorUserId,
        deliveries: deliveries
          .map(({ channel, userId }) => `${channel}:${userId}`)
          .sort(),
        key: notice.eventKey,
        payload: notice.payload,
      }));
    }

    beforeEach(async () => {
      webhooks = [];
      terminalEvents = [];
      queuedDeliveries = [];
      refreshedInboxes = [];
      balances = [];
      billingCloses = [];
      billingError = undefined;
      cancelledFor = [];
      cancellationError = undefined;
      owner = await seedOwner();
      otherOwner = await seedOwner();
      workflow = await seedWorkflow();
    });
    afterEach(() => {
      vi.restoreAllMocks();
    });

    describe('create', () => {
      it('stores a run that waits to start, with what it was asked to do', async () => {
        const { id } = await create({
          estimatedDurationMs: 90_000,
          etaConfidence: 'high',
          etaCurrentPhase: 'Queued',
          inputValues: { prompt: 'Launch' },
          remainingDurationMs: 90_000,
          totalNodes: 3,
          trigger: WorkflowExecutionTrigger.SCHEDULED,
        });

        expect(await read(id)).toMatchObject({
          completedAt: null,
          creditsUsed: 0,
          estimatedDurationMs: 90_000,
          etaConfidence: 'high',
          etaCurrentPhase: 'Queued',
          etaUpdatedAt: expect.any(Date),
          organizationId: owner.organizationId,
          progress: 0,
          remainingDurationMs: 90_000,
          result: { inputValues: { prompt: 'Launch' } },
          startedAt: null,
          status: PENDING,
          totalNodes: 3,
          trigger: 'scheduled',
          userId: owner.userId,
          workflowId: workflow.id,
          workflowVersionId: workflow.versionId,
        });
      });

      it('gives simultaneous creates of one key the same run, per organization', async () => {
        const idempotencyKey = 'workflow-for-each:stable-key';
        const runs = await Promise.all(
          Array.from({ length: 4 }, () => create({ idempotencyKey })),
        );
        const foreignWorkflow = await seedWorkflow({}, otherOwner);
        const foreign = await service.createExecution(
          otherOwner.userId,
          otherOwner.organizationId,
          {
            idempotencyKey,
            workflowId: foreignWorkflow.id,
            workflowVersionId: foreignWorkflow.versionId,
          },
        );

        expect(new Set(runs.map(({ id }) => id)).size).toBe(1);
        expect(foreign.id).not.toBe(runs[0]?.id);
        await expect(
          db.workflowExecution.count({
            where: { idempotencyKey, organizationId: owner.organizationId },
          }),
        ).resolves.toBe(1);
      });

      it('surfaces a duplicate the key does not explain', async () => {
        const id = await seedRun();

        await expect(
          retryLostKeyedInsert(() => seedRun({ id })),
        ).rejects.toMatchObject({ code: 'P2002' });
      });

      it('saves an admitted run although reading its version took over five seconds', async () => {
        const slow = serviceWithTransactions((run, options) =>
          db.$transaction(async (transaction) => {
            await transaction.$executeRaw`SELECT pg_sleep(5.2)`;
            return (run as (client: unknown) => Promise<unknown>)(transaction);
          }, options as never),
        );

        const { id } = await slow.createExecution(
          owner.userId,
          owner.organizationId,
          {
            admission: {
              selection: { mode: 'full', respectLocks: false },
              trigger: { data: {}, platform: 'twitter', type: 'mention' },
            },
            workflowId: workflow.id,
            workflowVersionId: workflow.versionId,
          },
        );

        expect((await read(id)).status).toBe(PENDING);
      });

      it('stores who really started the run, not what the caller claims', async () => {
        const { id } = await runWithActionOrigin(
          {
            actorUserId: owner.userId,
            apiKeyId: 'key-1',
            origin: ActionOrigin.MCP,
          },
          () =>
            create({
              metadata: { origin: ActionOrigin.UI, surface: 'mcp-tool' },
            }),
        );

        expect((await read(id)).result).toMatchObject({
          metadata: {
            actorUserId: owner.userId,
            apiKeyId: 'key-1',
            origin: ActionOrigin.MCP,
            surface: 'mcp-tool',
          },
        });
      });

      it('counts a run started inside a strategy run toward that strategy', async () => {
        const { id: strategyId } = await db.agentStrategy.create({
          data: { ...owner, label: 'Daily agent' },
        });
        const parent = await seedRun({ result: { metadata: { strategyId } } });

        const { id } = await runWithWorkflowAccounting(
          {
            organizationId: owner.organizationId,
            workflowExecutionId: parent,
            workflowNodeId: 'node',
            workflowOperationId: 'operation',
          },
          () => create({ idempotencyKey: 'child-run' }),
        );

        expect((await read(id)).result).toMatchObject({
          metadata: { spendStrategyId: strategyId },
        });
      });

      it.each([
        {
          metadata: {
            executionRetention: {
              purgeAfterHours: 24,
              scrubNodePayloads: 'all',
            },
            runRetention: 'background',
          },
          stored: {
            purgeAfterHours: 24,
            retentionPolicy: null,
            scrubAllNodePayloads: true,
          },
        },
        {
          metadata: { executionRetention: { scrubNodePayloads: ['step-1'] } },
          stored: { scrubAllNodePayloads: false, scrubNodeIds: ['step-1'] },
        },
        {
          metadata: { runRetention: 'background' },
          stored: { purgeAfterHours: null, retentionPolicy: 'background' },
        },
        {
          metadata: { runRetention: 'kept' },
          stored: { purgeAfterHours: null, retentionPolicy: 'kept' },
        },
      ])(
        'stores how long the run is kept: $metadata',
        async ({ metadata, stored }) => {
          const { id } = await create({ metadata });

          expect(await read(id)).toMatchObject(stored);
        },
      );

      it('fails a shared run only once no submit could queue it', async () => {
        const submit = () =>
          create({ idempotencyKey: 'x', isEnqueueing: true });
        const { id } = await submit();
        await submit();
        const giveUp = () =>
          service.failUnqueuedExecution(
            id,
            owner.organizationId,
            'Queue is down',
          );

        await expect(giveUp()).resolves.toBeNull();
        expect((await read(id)).status).toBe(PENDING);

        await giveUp();
        expect(await read(id)).toMatchObject({
          error: 'Queue is down',
          status: FAILED,
        });
      });
    });

    describe('start', () => {
      it.each([
        [PENDING, true],
        [RUNNING, true],
        [FAILED, true],
        [COMPLETED, false],
        [CANCELLED, false],
      ])('starts a %s run: %s', async (status, isStarted) => {
        const id = await seedRun({
          completedAt: new Date(),
          durationMs: 900,
          error: 'Provider failed',
          failedNodeId: 'node-1',
          failure: { reason: 'RATE_LIMITED' },
          failureReason: 'RATE_LIMITED',
          status,
        });
        const before = await read(id);

        const started = await service.startExecution(id, owner.organizationId);

        if (!isStarted) {
          expect(started).toBeNull();
          expect(await read(id)).toEqual(before);
          return;
        }
        expect(started).toMatchObject({ id, status: RUNNING });
        expect(await read(id)).toMatchObject({
          completedAt: null,
          durationMs: null,
          error: null,
          failedNodeId: null,
          failure: null,
          failureReason: null,
          // The duration covers the wait and any earlier attempt.
          startedAt: before.startedAt,
          status: RUNNING,
        });
      });

      it('stamps the first start', async () => {
        const id = await seedRun({ startedAt: null, status: PENDING });

        await service.startExecution(id, owner.organizationId);

        expect((await read(id)).startedAt).toEqual(expect.any(Date));
      });

      it("leaves another organization's run alone", async () => {
        const id = await seedRun({ status: PENDING });

        await expect(
          service.startExecution(id, otherOwner.organizationId),
        ).resolves.toBeNull();
        expect((await read(id)).status).toBe(PENDING);
      });
    });

    describe('complete', () => {
      it('settles a finished run and tells the outside about it', async () => {
        const result = { metadata: { phase: 'render' }, output: 'kept' };
        const id = await seedRun({
          etaCurrentPhase: 'Rendering',
          remainingDurationMs: 4_000,
          result,
        });
        const { startedAt } = await read(id);

        const document = await complete(id, undefined, { creditsUsed: 7 });

        const stored = await read(id);
        expect(stored).toMatchObject({
          creditsUsed: 7,
          error: null,
          etaCurrentPhase: 'Completed',
          failure: null,
          failureReason: null,
          progress: 100,
          purgeAt: null,
          remainingDurationMs: 0,
          result,
          status: COMPLETED,
        });
        const completedAt = must(stored.completedAt);
        const durationMs = completedAt.getTime() - must(startedAt).getTime();
        expect(stored.durationMs).toBe(durationMs);
        expect(document).toMatchObject({ creditsUsed: 7, id, progress: 100 });
        expect(webhooks).toEqual([
          {
            completedAt,
            creditsUsed: 7,
            durationMs,
            errorMessage: null,
            executionId: id,
            failedNodeId: null,
            occurredAt: completedAt,
            organizationId: owner.organizationId,
            progress: 100,
            startedAt,
            status: ApiStatus.COMPLETED,
            trigger: 'manual',
            workflowId: workflow.id,
          },
        ]);
        expect(terminalEvents).toEqual([
          {
            executionId: id,
            organizationId: owner.organizationId,
            status: 'completed',
          },
        ]);
        expect(billingCloses).toEqual([id]);
      });

      it('settles a failed run with why and where it failed', async () => {
        const id = await seedRun();

        await complete(id, 'HTTP 429 too many requests', {
          failedNodeId: 'node-2',
        });

        expect(await read(id)).toMatchObject({
          error: 'HTTP 429 too many requests',
          etaCurrentPhase: 'Failed',
          failedNodeId: 'node-2',
          failure: {
            detail: null,
            reason: 'RATE_LIMITED',
            recovery: expect.any(String),
            title: 'Provider rate limited',
          },
          failureReason: 'RATE_LIMITED',
          progress: 100,
          status: FAILED,
        });
        expect(webhooks).toMatchObject([
          {
            errorMessage: 'HTTP 429 too many requests',
            failedNodeId: 'node-2',
            status: ApiStatus.FAILED,
          },
        ]);
        expect(terminalEvents).toMatchObject([{ status: 'failed' }]);
      });

      it('keeps the credits and failed step that were stored during the run', async () => {
        const id = await seedRun();
        await service.setCreditsUsed(id, owner.organizationId, 12);
        await service.setFailedNodeId(id, owner.organizationId, 'node-3');

        await complete(id, 'Provider timed out');

        const kept = { creditsUsed: 12, failedNodeId: 'node-3' };
        expect(await read(id)).toMatchObject(kept);
        expect(webhooks).toMatchObject([kept]);
      });

      it.each([COMPLETED, FAILED, CANCELLED])(
        'leaves a run that is already %s as it is',
        async (status) => {
          const id = await seedRun({ status });
          const before = await read(id);

          await expect(complete(id, 'Too late')).resolves.toBeNull();

          expect(await read(id)).toEqual(before);
          expect(await noticesOf(id)).toEqual([]);
          expect([webhooks, terminalEvents, billingCloses]).toEqual([
            [],
            [],
            [],
          ]);
        },
      );

      it('settles a run once when it is completed several times at once', async () => {
        const id = await seedRun();

        const settled = await Promise.all([
          complete(id),
          complete(id),
          complete(id, 'Provider failed'),
        ]);

        expect(settled.filter(Boolean)).toHaveLength(1);
        expect(webhooks).toHaveLength(1);
        expect(terminalEvents).toHaveLength(1);
        expect(await noticesOf(id)).toHaveLength(1);
      });

      it.each([
        { days: 1, error: undefined, retentionPolicy: 'background' },
        { days: 14, error: 'Failed', retentionPolicy: 'background' },
        { days: undefined, error: 'Failed', retentionPolicy: 'kept' },
        { days: undefined, error: undefined, retentionPolicy: null },
      ])(
        'deletes a $retentionPolicy run (error: $error) after $days days',
        async ({ days, error, retentionPolicy }) => {
          const id = await seedRun({ retentionPolicy });

          await complete(id, error);

          const { completedAt, purgeAt } = await read(id);
          expect(purgeAt).toEqual(
            days
              ? new Date(must(completedAt).getTime() + days * 24 * HOUR_MS)
              : null,
          );
        },
      );

      it('keeps the run open when its notice cannot be saved', async () => {
        const id = await seedRun();
        const record = recorder.recordInTransaction.bind(recorder);
        vi.spyOn(recorder, 'recordInTransaction').mockImplementation(
          async (transaction, input) => {
            await record(transaction, input);
            throw new Error('Notice was not saved');
          },
        );

        await expect(complete(id)).rejects.toThrow('Notice was not saved');

        expect((await read(id)).status).toBe(RUNNING);
        expect(await noticesOf(id)).toEqual([]);
        expect([webhooks, terminalEvents]).toEqual([[], []]);
      });

      it.each([
        ['complete', 'completed', COMPLETED],
        ['cancel', 'cancelled', CANCELLED],
      ] as const)(
        'announces the end although billing cannot close, on %s',
        async (action, status, stored) => {
          const id = await seedRun();
          billingError = new Error('Billing is down');

          await expect({ cancel, complete }[action](id)).rejects.toThrow(
            'Billing is down',
          );

          expect(terminalEvents).toMatchObject([{ executionId: id, status }]);
          expect((await read(id)).status).toBe(stored);
        },
      );

      it.each([
        {
          attempts: 2,
          failures: 1,
          message: 'Unable to start a transaction in the given time',
          status: COMPLETED,
        },
        {
          attempts: 5,
          failures: 9,
          message: 'Unable to start a transaction in the given time',
          status: RUNNING,
        },
        {
          attempts: 1,
          failures: 9,
          message: 'Transaction already closed',
          status: RUNNING,
        },
      ])(
        'tries $attempts times when the database answers "$message" $failures times',
        async ({ attempts, failures, message, status }) => {
          const id = await seedRun();
          let tried = 0;
          const busy = serviceWithTransactions((...args) => {
            tried += 1;
            return tried > failures
              ? Reflect.apply(db.$transaction, db, args)
              : Promise.reject(
                  Object.assign(new Error(message), { code: 'P2028' }),
                );
          });
          const settled = busy.completeExecution(id, owner.organizationId);

          if (status === RUNNING)
            await expect(settled).rejects.toThrow(message);
          else await settled;

          expect(tried).toBe(attempts);
          expect((await read(id)).status).toBe(status);
          expect(webhooks).toHaveLength(status === RUNNING ? 0 : 1);
          expect(terminalEvents).toHaveLength(status === RUNNING ? 0 : 1);
        },
      );
    });

    describe('notices', () => {
      it.each([
        [undefined, ActivityKey.WORKFLOW_EXECUTION_COMPLETED],
        ['HTTP 429 too many requests', ActivityKey.WORKFLOW_EXECUTION_FAILED],
      ])(
        "tells a workflow's owner how a colleague's run ended (error: %s)",
        async (error, key) => {
          const colleague = await seedMember(owner);
          const id = await seedRun({ userId: colleague });

          await complete(id, error);

          expect(await noticesOf(id)).toEqual([
            {
              activityUserId: owner.userId,
              actorUserId: colleague,
              deliveries: [`in_app:${owner.userId}`],
              key,
              payload: expect.objectContaining({
                error: error ?? null,
                executionId: id,
                failure: null,
                status: error ? 'failed' : 'completed',
                workflowId: workflow.id,
                workflowLabel: 'Daily posts',
              }),
            },
          ]);
          expect(refreshedInboxes).toEqual([
            { organizationId: owner.organizationId, userIds: [owner.userId] },
          ]);
        },
      );

      it('queues an email for an owner who asked for them', async () => {
        await db.notificationPreference.create({
          data: {
            channel: 'email',
            isEnabled: true,
            topic: 'workflow.status',
            userId: owner.userId,
          },
        });
        const id = await seedRun();

        await complete(id);

        const emails = await db.notificationDelivery.findMany({
          where: { channel: 'email', event: { sourceId: id } },
        });
        expect(emails).toHaveLength(1);
        expect(queuedDeliveries).toEqual(emails.map((email) => email.id));
      });

      it('tells the person who ran a hidden workflow that it failed', async () => {
        const hidden = await seedHiddenWorkflow('knowledge.source.ingest');
        const id = await seedRun({}, hidden);

        await complete(id, 'Provider failed');

        expect(await noticesOf(id)).toMatchObject([
          {
            deliveries: [`in_app:${owner.userId}`],
            key: ActivityKey.WORKFLOW_EXECUTION_FAILED,
          },
        ]);
      });

      it.each([
        'agent.turn.execute',
        'agent.thread.ui-action',
        'agent.thread.input-response',
      ])('reports a failed %s as a failed agent run', async (canonicalId) => {
        const id = await seedRun({}, await seedHiddenWorkflow(canonicalId));

        await complete(id, 'HTTP 429');

        expect(await noticesOf(id)).toMatchObject([
          {
            activityUserId: owner.userId,
            key: ActivityKey.AGENT_RUN_FAILED,
            payload: { error: null, failure: { reason: 'RATE_LIMITED' } },
          },
        ]);
      });

      it.each([
        ['agent.turn.execute', undefined],
        ['agent.thread.ui-action', undefined],
        ['agent.thread.input-response', undefined],
        ['knowledge.source.ingest', undefined],
        ['knowledge.source.backfill', undefined],
        // An email about a failed email would never stop.
        ['lifecycle-email.delivery', undefined],
        ['lifecycle-email.delivery', 'Email provider is down'],
        ['lifecycle-email.sweep', 'Email provider is down'],
      ])(
        'settles %s without a notice (error: %s)',
        async (canonicalId, error) => {
          const id = await seedRun({}, await seedHiddenWorkflow(canonicalId));

          await complete(id, error);

          expect(await noticesOf(id)).toEqual([]);
          expect((await read(id)).status).toBe(error ? FAILED : COMPLETED);
          expect(webhooks).toMatchObject([{ executionId: id }]);
        },
      );

      it.each([undefined, 'Provider timed out'])(
        "still reports a customer's own workflow with an email-like id (error: %s)",
        async (error) => {
          const own = await seedWorkflow({
            metadata: {
              systemWorkflow: {
                ...buildHiddenSystemWorkflowMetadata({
                  canonicalId: 'lifecycle-email.delivery',
                }),
              },
            },
          });
          const id = await seedRun({}, own);

          await complete(id, error);

          expect(await noticesOf(id)).toHaveLength(1);
        },
      );

      it("reports what an agent's own run made and spent, once", async () => {
        const { id: strategyId } = await db.agentStrategy.create({
          data: { ...owner, label: 'Daily agent' },
        });
        const id = await seedRun(
          {
            result: {
              metadata: {
                canonicalId: 'agent.turn.execute',
                source: 'proactive',
                strategyId,
              },
            },
          },
          await seedHiddenWorkflow('agent.turn.execute'),
        );
        await charge(id, 3);
        await charge(id, 1, 'refund');
        for (const state of [
          { targetExecutionState: TargetExecutionState.DRAFT },
          {
            publishedAt: new Date(),
            targetExecutionState: TargetExecutionState.PUBLISHED,
          },
        ])
          await db.post.create({
            data: {
              ...owner,
              ...state,
              agentStrategyId: strategyId,
              description: 'Made by the agent',
              label: 'Agent post',
              visibility: PostVisibility.PUBLIC,
              workflowExecutionId: id,
            },
          });

        await complete(id);
        await complete(id);

        const summary =
          '2 posts created; 1 published; 1 waiting for review. 2 credits used.';
        await expect(
          db.agentStrategyReport.findMany({ where: { strategyId } }),
        ).resolves.toMatchObject([
          {
            data: {
              creditsSpent: 2,
              generatedCount: 2,
              publishedCount: 1,
              summary,
            },
            id: `agent-run:${id}`,
          },
        ]);
        expect(await noticesOf(id)).toMatchObject([
          {
            activityUserId: owner.userId,
            key: ActivityKey.AGENT_RUN_COMPLETED,
            payload: { strategyId, summary, workflowLabel: 'Daily agent' },
          },
        ]);
      });
    });

    describe('spend of an agent strategy', () => {
      it.each([
        ['completes', (id: string) => complete(id)],
        ['fails', (id: string) => complete(id, 'Provider failed')],
        ['is cancelled', (id: string) => cancel(id)],
      ])('is read from the ledger once a run %s', async (_outcome, finish) => {
        const { id: strategyId } = await db.agentStrategy.create({
          data: { ...owner, config: { dailyCreditsUsed: 40, tone: 'dry' } },
        });
        const id = await seedRun({ result: { metadata: { strategyId } } });
        await charge(id, 5);
        await charge(id, 2, 'refund');

        await finish(id);
        await finish(id);

        const strategy = await db.agentStrategy.findUniqueOrThrow({
          where: { id: strategyId },
        });
        expect(strategy.config).toMatchObject({
          creditsUsedThisWeek: 3,
          creditsUsedToday: 3,
          dailyCreditsUsed: 3,
          monthToDateCreditsUsed: 3,
          tone: 'dry',
        });
      });
    });

    describe('cancel', () => {
      it.each([PENDING, RUNNING])(
        'stops a %s run and its generations',
        async (status) => {
          const id = await seedRun({ retentionPolicy: 'background', status });

          await expect(cancel(id)).resolves.toMatchObject({
            id,
            status: CANCELLED,
          });

          const { completedAt, purgeAt } = await read(id);
          expect(purgeAt).toEqual(
            new Date(must(completedAt).getTime() + 14 * 24 * HOUR_MS),
          );
          expect(cancelledFor).toEqual([
            {
              executionId: id,
              organizationId: owner.organizationId,
              userId: owner.userId,
            },
          ]);
          expect(terminalEvents).toEqual([
            {
              executionId: id,
              organizationId: owner.organizationId,
              status: 'cancelled',
            },
          ]);
          expect(billingCloses).toEqual([id]);
        },
      );

      it('keeps why a run was stopped', async () => {
        const id = await seedRun();

        await service.cancelExecution(
          id,
          owner.organizationId,
          AgentFailureReason.TIMEOUT,
        );

        expect((await read(id)).failureReason).toBe(AgentFailureReason.TIMEOUT);
      });

      it('stops a run whose generations cannot be cancelled', async () => {
        const id = await seedRun();
        cancellationError = new Error('Provider is down');

        await expect(cancel(id)).resolves.toMatchObject({ status: CANCELLED });
      });

      it.each([COMPLETED, FAILED, CANCELLED])(
        'leaves a run that is already %s as it is',
        async (status) => {
          const id = await seedRun({ status });
          const before = await read(id);

          await expect(cancel(id)).resolves.toMatchObject({ id, status });

          expect(await read(id)).toEqual(before);
          expect([cancelledFor, terminalEvents, billingCloses]).toEqual([
            [],
            [],
            [],
          ]);
        },
      );

      it("does not find another organization's run", async () => {
        const id = await seedRun();

        await expect(
          service.cancelExecution(id, otherOwner.organizationId),
        ).resolves.toBeNull();
        expect((await read(id)).status).toBe(RUNNING);
      });

      describe('with credits held for the agent', () => {
        let id: string;
        let holdId: string;

        beforeEach(async () => {
          const { organizationId } = owner;
          const { billingAccountId } = await db.organization.findUniqueOrThrow({
            where: { id: organizationId },
          });
          await db.creditBalance.create({
            data: {
              balance: 5_000,
              billingAccountId,
              heldAmount: 100,
              organizationId,
            },
          });
          id = await seedRun();
          const hold = await db.creditReservation.create({
            data: {
              amount: 100,
              billingAccountId: must(billingAccountId),
              expiresAt: new Date(Date.now() + HOUR_MS),
              idempotencyKey: `round:${id}`,
              organizationId,
              workloadId: id,
              workloadType: AGENT_LLM_ROUND_WORKLOAD_TYPE,
            },
          });
          holdId = hold.id;
        });
        const holdStatus = async () =>
          (
            await db.creditReservation.findUniqueOrThrow({
              where: { id: holdId },
            })
          ).status;

        it('returns them and shows the new balance once', async () => {
          await cancel(id);
          await cancel(id);

          expect(await holdStatus()).toBe('RELEASED');
          await expect(
            db.creditBalance.findFirstOrThrow({
              where: { organizationId: owner.organizationId },
            }),
          ).resolves.toMatchObject({ balance: 5_000, heldAmount: 0 });
          expect(balances).toEqual([{ balance: 5_000 }]);
        });

        it('keeps the run going when they cannot be returned', async () => {
          const release = reservations.releaseInTransaction.bind(reservations);
          vi.spyOn(reservations, 'releaseInTransaction').mockImplementation(
            async (input, transaction) => {
              await release(input, transaction);
              throw new Error('Hold was not released');
            },
          );

          await expect(cancel(id)).rejects.toThrow('Hold was not released');

          expect((await read(id)).status).toBe(RUNNING);
          expect(await holdStatus()).toBe('RESERVED');
          expect([balances, terminalEvents]).toEqual([[], []]);
        });
      });
    });

    describe('progress', () => {
      it('adds up the steps of a run, keeping what an earlier update stored', async () => {
        const id = await seedRun();
        const startedAt = new Date('2026-06-29T10:00:00.000Z');
        const completedAt = new Date('2026-06-29T10:00:05.000Z');
        const step = { nodeId: 'step-1', nodeType: 'generate' };

        await expect(
          service.updateNodeResult(
            id,
            {
              ...step,
              input: { prompt: 'Launch' },
              startedAt,
              status: ApiStatus.RUNNING,
            },
            4,
          ),
        ).resolves.toEqual({ id, metadata: {}, progress: 0 });
        await expect(
          service.updateNodeResult(
            id,
            {
              ...step,
              completedAt,
              creditsUsed: 3,
              output: { url: 'image.png' },
              startedAt: completedAt,
              status: ApiStatus.COMPLETED,
            },
            4,
          ),
        ).resolves.toMatchObject({ progress: 25 });
        for (const [nodeId, status] of [
          ['step-2', ApiStatus.FAILED],
          ['step-3', WORKFLOW_NODE_RESULT_SKIPPED],
          ['step-4', ApiStatus.RUNNING],
        ] as const)
          await service.updateNodeResult(
            id,
            { nodeId, nodeType: 'generate', status },
            4,
          );

        const stored = await read(id);
        expect(stored).toMatchObject({
          progress: 75,
          result: {},
          totalNodes: 4,
        });
        expect(stored.nodeResults).toHaveLength(4);
        expect(stored.nodeResults[0]).toMatchObject({
          ...step,
          completedAt,
          creditsUsed: 3,
          error: null,
          input: { prompt: 'Launch' },
          organizationId: owner.organizationId,
          output: { url: 'image.png' },
          startedAt,
          status: ApiStatus.COMPLETED,
        });
      });

      it('drops the error of a step that succeeds after a resume, and keeps it until then', async () => {
        const id = await seedRun();
        const step = { nodeId: 'lips', nodeType: 'lipSync' };
        const refused = 'Insufficient organization credits';
        const storedError = async () => (await read(id)).nodeResults[0]?.error;

        await service.updateNodeResult(id, {
          ...step,
          error: refused,
          status: ApiStatus.FAILED,
        });
        await service.updateNodeResult(id, {
          ...step,
          status: ApiStatus.RUNNING,
        });
        expect(await storedError()).toBe(refused);

        await service.updateNodeResult(id, {
          ...step,
          output: { videoUrl: 'lips.mp4' },
          status: ApiStatus.COMPLETED,
        });
        expect(await storedError()).toBeNull();
      });

      it('stores a new time estimate with the step', async () => {
        const id = await seedRun({ estimatedDurationMs: 60_000 });

        await service.updateNodeResult(
          id,
          { nodeId: 'step-1', nodeType: 'generate', status: ApiStatus.RUNNING },
          2,
          {
            currentPhase: 'Rendering',
            etaConfidence: 'medium',
            lastEtaUpdateAt: '2026-06-29T10:00:00.000Z',
            remainingDurationMs: 30_000,
          },
        );

        expect(await read(id)).toMatchObject({
          estimatedDurationMs: 60_000,
          etaConfidence: 'medium',
          etaCurrentPhase: 'Rendering',
          etaUpdatedAt: new Date('2026-06-29T10:00:00.000Z'),
          remainingDurationMs: 30_000,
        });
      });

      it('stores no step for a run that does not exist', async () => {
        await expect(
          service.updateNodeResult('missing', {
            nodeId: 'step-1',
            nodeType: 'generate',
            status: ApiStatus.RUNNING,
          }),
        ).resolves.toBeNull();
      });

      it('changes the estimate and leaves the progress when none is given', async () => {
        const id = await seedRun({ progress: 40 });
        const eta = { currentPhase: 'Waiting', remainingDurationMs: 9_000 };

        await expect(
          service.updateExecutionProgress(id, owner.organizationId, { eta }),
        ).resolves.toEqual({ id, metadata: { eta }, progress: 40 });

        expect(await read(id)).toMatchObject({
          etaCurrentPhase: 'Waiting',
          etaUpdatedAt: expect.any(Date),
          progress: 40,
          remainingDurationMs: 9_000,
        });
      });

      it('reads the state a delayed run resumes from', async () => {
        const id = await seedRun({
          estimatedDurationMs: 60_000,
          etaCurrentPhase: 'Waiting',
          etaUpdatedAt: new Date('2026-06-29T10:00:00.000Z'),
          progress: 40,
          result: { metadata: { eta: { currentPhase: 'Old' }, phase: 'wait' } },
        });
        const { startedAt } = await read(id);

        await expect(
          service.getRuntimeState(id, owner.organizationId),
        ).resolves.toEqual({
          metadata: {
            eta: {
              currentPhase: 'Waiting',
              estimatedDurationMs: 60_000,
              lastEtaUpdateAt: '2026-06-29T10:00:00.000Z',
            },
            phase: 'wait',
          },
          progress: 40,
          startedAt,
        });
        await expect(
          service.getRuntimeState(id, otherOwner.organizationId),
        ).resolves.toBeNull();
        await expect(
          service.getRuntimeState(
            await seedRun({ isDeleted: true }),
            owner.organizationId,
          ),
        ).resolves.toBeNull();
      });

      it.each([
        [{ metadata: { a: 1, b: 1 }, output: 'kept' }, 'kept'],
        [undefined, undefined],
      ])('merges metadata into the result %j', async (result, output) => {
        const id = await seedRun({ progress: 40, result });

        await expect(
          service.updateExecutionMetadata(id, { b: 2, c: 3 }),
        ).resolves.toEqual({ id, metadata: { b: 2, c: 3 }, progress: 40 });

        expect((await read(id)).result).toEqual({
          metadata: { ...(result && { a: 1 }), b: 2, c: 3 },
          ...(output && { output }),
        });
        await expect(
          service.updateExecutionMetadata('missing', { b: 2 }),
        ).resolves.toBeNull();
      });
    });

    describe('review gates', () => {
      const gate = {
        nodeId: 'review',
        requestedAt: '2026-06-29T10:00:00.000Z',
      };
      const seedGate = (data: RunSeed = {}, pendingApproval: object = gate) =>
        seedRun({ result: { metadata: { pendingApproval } }, ...data });
      const pendingApproval = async (id: string) =>
        (
          (await read(id)).result as {
            metadata: { pendingApproval: unknown };
          }
        ).metadata.pendingApproval;

      it('lets one resolver at a time answer a gate', async () => {
        const id = await seedGate();
        const claim = (token: string) =>
          service.claimPendingReviewGate(id, 'review', token);

        expect(
          (await Promise.all([claim('a'), claim('b')])).filter(Boolean),
        ).toHaveLength(1);
        const { resolutionClaim } = (await pendingApproval(id)) as {
          resolutionClaim: { claimToken: string };
        };
        const winner = resolutionClaim.claimToken;
        const loser = winner === 'a' ? 'b' : 'a';

        await expect(
          service.releasePendingReviewGateClaim(id, 'review', loser),
        ).resolves.toBe(false);
        await expect(
          service.completePendingReviewGateClaim(id, 'review', loser),
        ).resolves.toBe(false);
        await expect(
          service.releasePendingReviewGateClaim(id, 'review', winner),
        ).resolves.toBe(true);
        expect(await pendingApproval(id)).toEqual(gate);

        await expect(claim(loser)).resolves.toBe(true);
        await expect(
          service.completePendingReviewGateClaim(id, 'review', loser),
        ).resolves.toBe(true);
        expect(await pendingApproval(id)).toBeNull();
        await expect(claim(winner)).resolves.toBe(false);
      });

      it.each([
        ['an abandoned claim', -1, RUNNING, 'review', true],
        ['a live claim', 60_000, RUNNING, 'review', false],
        ['another step', -1, RUNNING, 'other', false],
        ['a settled run', -1, CANCELLED, 'review', false],
      ] as const)(
        'answers a gate with %s',
        async (_case, expiresIn, status, nodeId, isClaimed) => {
          const id = await seedGate(
            { status },
            {
              ...gate,
              resolutionClaim: {
                claimToken: 'old',
                expiresAtMs: Date.now() + expiresIn,
              },
            },
          );

          await expect(
            service.claimPendingReviewGate(id, nodeId, 'new'),
          ).resolves.toBe(isClaimed);
        },
      );

      it('finds the gates behind a large backlog of running runs', async () => {
        const createdAt = new Date('2026-06-29T10:00:00.000Z');
        const first = await seedGate(
          { createdAt: new Date(createdAt.getTime() - 1) },
          { ...gate, autoApproveIfNoResponse: true, timeoutHours: 2 },
        );
        // One timestamp for all, so a page can end between equal ones.
        await db.workflowExecution.createMany({
          data: Array.from({ length: 1_203 }, () => ({
            createdAt,
            organizationId: owner.organizationId,
            result: {},
            status: RUNNING,
            userId: owner.userId,
            workflowId: workflow.id,
            workflowVersionId: workflow.versionId,
          })),
        });
        const tied = await seedGate({ createdAt, id: `zz-${randomUUID()}` });
        const last = await seedGate();
        await seedGate({ status: COMPLETED });
        await seedGate({ isDeleted: true });

        const found = (await service.findPendingReviewGateExecutions()).filter(
          ({ organizationId }) => organizationId === owner.organizationId,
        );

        expect(found).toEqual(
          [first, tied, last].map((executionId) => ({
            ...gate,
            autoApproveIfNoResponse: executionId === first,
            executionId,
            organizationId: owner.organizationId,
            timeoutHours: executionId === first ? 2 : 24,
            workflowId: workflow.id,
          })),
        );

        // A deleted organization has no tenant to resolve its gates as.
        const organization = { id: owner.organizationId };
        await db.organization.update({
          data: { isDeleted: true },
          where: organization,
        });
        try {
          expect(
            (await service.findPendingReviewGateExecutions()).filter(
              ({ organizationId }) => organizationId === owner.organizationId,
            ),
          ).toEqual([]);
        } finally {
          await db.organization.update({
            data: { isDeleted: false },
            where: organization,
          });
        }
      });
    });

    describe('reads', () => {
      const seedStep = (executionId: string) =>
        db.workflowExecutionNodeResult.create({
          data: {
            executionId,
            input: { prompt: 'Launch' },
            nodeId: 'step-1',
            nodeType: 'generate',
            organizationId: owner.organizationId,
            output: { url: 'image.png' },
            status: ApiStatus.FAILED,
          },
        });

      it('returns a run with its steps, its inputs and its workflow', async () => {
        const id = await seedRun({
          creditsUsed: 7,
          durationMs: 1_200,
          failedNodeId: 'step-1',
          progress: 50,
          result: {
            inputValues: { prompt: 'Launch' },
            metadata: { phase: 'failed' },
          },
        });
        await seedStep(id);

        await expect(
          service.findOne({ id, organizationId: owner.organizationId }),
        ).resolves.toMatchObject({
          creditsUsed: 7,
          durationMs: 1_200,
          failedNodeId: 'step-1',
          inputValues: { prompt: 'Launch' },
          // Nothing recorded who started it, and the run says so.
          metadata: { origin: ActionOrigin.UNKNOWN, phase: 'failed' },
          nodeResults: [{ nodeId: 'step-1', status: ApiStatus.FAILED }],
          progress: 50,
          trigger: 'manual',
          workflow: { id: workflow.id, label: 'Daily posts' },
        });
      });

      it('lists runs with their steps, without step data when asked', async () => {
        await seedStep(await seedRun());
        const list = async (include: Record<string, unknown>) =>
          (
            await service.findAll(
              {
                include,
                where: { organizationId: owner.organizationId },
              },
              {},
              false,
            )
          ).docs[0]?.nodeResults[0];

        const step = { nodeId: 'step-1', nodeType: 'generate' };
        const data = {
          input: { prompt: 'Launch' },
          output: { url: 'image.png' },
        };
        expect(await list({})).toMatchObject({ ...step, ...data });
        const slim = await list({
          nodeResults: { omit: { input: true, output: true } },
        });
        expect(slim).toMatchObject(step);
        expect(slim).not.toHaveProperty('input');
        expect(slim).not.toHaveProperty('output');
      });

      it('lists each run with what the ledger charged for it', async () => {
        const charged = await seedRun({ creditsUsed: 0 });
        const refunded = await seedRun({ creditsUsed: 9 });
        await charge(charged, 65);
        await charge(refunded, 9);
        await charge(refunded, 9, 'refund');

        const page = await service.findCustomerPage(
          owner.organizationId,
          { where: { organizationId: owner.organizationId } },
          {},
        );

        expect(page.totalDocs).toBe(2);
        expect(
          new Map(page.docs.map((run) => [run.id, run.creditsUsed])),
        ).toEqual(
          new Map([
            [charged, 65],
            [refunded, 0],
          ]),
        );
      });

      it('shows what a step was charged, not its catalog price', async () => {
        const id = await seedRun({ creditsUsed: 10 });
        await db.workflowExecutionNodeResult.createMany({
          data: ['clip', 'title'].map((nodeId) => ({
            creditsUsed: 10,
            executionId: id,
            nodeId,
            nodeType: 'videoGen',
            organizationId: owner.organizationId,
            status: ApiStatus.COMPLETED,
          })),
        });
        await charge(id, 225, 'deduct', 'clip');

        const page = await service.findCustomerPage(
          owner.organizationId,
          { where: { id, organizationId: owner.organizationId } },
          {},
        );
        const opened = await service.findOneWithAccounting({
          id,
          organizationId: owner.organizationId,
        });

        for (const run of [page.docs[0], opened]) {
          expect(run?.creditsUsed).toBe(225);
          expect(
            new Map(
              run?.nodeResults.map((step) => [step.nodeId, step.creditsUsed]),
            ),
          ).toEqual(
            new Map([
              ['clip', 225],
              ['title', 0],
            ]),
          );
        }
      });

      it('averages only the runs that took time', async () => {
        const stats = () =>
          service.getExecutionStats(workflow.id, owner.organizationId);
        await seedRun();
        await expect(stats()).resolves.toEqual({
          avgDurationMs: 0,
          completed: 0,
          failed: 0,
          total: 1,
        });

        await seedRun({ durationMs: 1_000, status: COMPLETED });
        await seedRun({ durationMs: 3_000, status: COMPLETED });
        await seedRun({ durationMs: 0, status: FAILED });
        await seedRun({
          durationMs: 9_000,
          isDeleted: true,
          status: COMPLETED,
        });
        await seedRun(
          { durationMs: 9_000, status: COMPLETED },
          await seedWorkflow(),
        );

        await expect(stats()).resolves.toEqual({
          avgDurationMs: 2_000,
          completed: 2,
          failed: 1,
          total: 4,
        });
      });

      it('reads the named runs of one organization that still exist', async () => {
        const first = await seedRun({ progress: 40, status: FAILED });
        const second = await seedRun({ result: { metadata: { phase: 'x' } } });
        const third = await seedRun({ status: PENDING });
        const deleted = await seedRun({ isDeleted: true });
        const foreign = await seedRun(
          {
            organizationId: otherOwner.organizationId,
            userId: otherOwner.userId,
          },
          await seedWorkflow({}, otherOwner),
        );
        const ids = [second, deleted, third, foreign, first];

        const snapshots = await service.findRollupSnapshots(
          ids,
          owner.organizationId,
        );
        expect(snapshots).toMatchObject([
          {
            id: second,
            metadata: { phase: 'x' },
            status: RUNNING,
            workflow: { label: 'Daily posts' },
          },
          { id: third, status: PENDING },
          { id: first, progress: 40, status: FAILED },
        ]);
        expect(snapshots).toHaveLength(3);

        const statuses = await service.findStatusesByIds(
          ids,
          owner.organizationId,
        );
        expect(new Map(statuses.map((run) => [run.id, run.status]))).toEqual(
          new Map([
            [first, FAILED],
            [second, RUNNING],
            [third, PENDING],
          ]),
        );
      });
    });
  },
);
