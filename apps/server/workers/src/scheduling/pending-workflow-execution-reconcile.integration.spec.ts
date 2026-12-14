import net from 'node:net';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { PendingWorkflowExecutionReconcileService } from '@workers/scheduling/pending-workflow-execution-reconcile.service';
import { Queue } from 'bullmq';
import { afterAll, describe, expect, it, vi } from 'vitest';

/**
 * Real-Redis regression coverage for the #5252 independent review of #5162:
 * the reconciler must NOT fail a `WorkflowExecution` whose BullMQ job is
 * still genuinely claimable — only `staleExecutionFinder`/`completeExecution`
 * (the Postgres side) are mocked here; the claimability check runs against a
 * real Redis queue through the real `WorkflowExecutionQueueService`.
 *
 * Requires a reachable Redis (localhost:6379 or REDIS_URL). Skipped when
 * unavailable (e.g. unit-test CI runners without a Redis service).
 */

const redisUrl = process.env.REDIS_URL ?? 'redis://127.0.0.1:6379';

function isRedisAvailable(): Promise<boolean> {
  const parsed = new URL(redisUrl);

  return new Promise((resolve) => {
    const socket = net.connect({
      host: parsed.hostname,
      port: Number(parsed.port || 6379),
      timeout: 500,
    });

    const finish = (isUp: boolean) => {
      socket.destroy();
      resolve(isUp);
    };

    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
    socket.once('timeout', () => finish(false));
  });
}

const redisAvailable = await isRedisAvailable();

// #5252 final review: `describe.skipIf` silently green-checks this suite if
// CI's Redis service is ever misconfigured or drops — the exact failure mode
// the CI workflow change in this PR is meant to close off. In CI, a missing
// Redis is a broken pipeline, not an environment this suite should tolerate.
if (!redisAvailable && process.env.CI) {
  throw new Error(
    `Redis is required for this integration spec in CI (checked ${redisUrl}) but was unreachable — the CI workflow's redis service is misconfigured or down.`,
  );
}

function createMockLogger() {
  return {
    debug: vi.fn(),
    error: vi.fn(),
    log: vi.fn(),
    warn: vi.fn(),
  };
}

/** No user-scope (`isSystemAction: false`) candidates: these suites cover system runs. */
function emptyUserCohorts() {
  return {
    findManyAncientUser: vi.fn().mockResolvedValue([]),
    findManyUser: vi.fn().mockResolvedValue([]),
    findUpperBoundaryAncientUser: vi.fn().mockResolvedValue(undefined),
    findUpperBoundaryUser: vi.fn().mockResolvedValue(undefined),
  };
}

describe.skipIf(!redisAvailable)(
  'PendingWorkflowExecutionReconcileService (BullMQ + Redis, #5252 review)',
  () => {
    const runId = `${process.pid}-${Date.now()}`;
    const queueName = `workflow-execution-reconcile-test-${runId}`;
    const queue = new Queue(queueName, { connection: { url: redisUrl } });
    const queueService = new (
      WorkflowExecutionQueueService as unknown as new (
        ...args: unknown[]
      ) => WorkflowExecutionQueueService
    )(queue, queue, queue, queue, queue, createMockLogger());

    afterAll(async () => {
      await queue.obliterate({ force: true });
      await queue.close();
    });

    it('does not fail a stale-pending execution whose job is still waiting', async () => {
      const executionId = 'execution-still-waiting';
      await queue.add(
        'system-run',
        { type: 'system-run' },
        { jobId: `system-workflow-${executionId}` },
      );

      const workflowExecutions = { completeExecution: vi.fn() };
      const staleExecutionFinder = {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: executionId, organizationId: 'org-1' }]),
        findManyAncient: vi.fn().mockResolvedValue([]),
        findUpperBoundary: vi
          .fn()
          .mockResolvedValue({ createdAt: new Date(), id: executionId }),
        findUpperBoundaryAncient: vi.fn().mockResolvedValue(undefined),
        ...emptyUserCohorts(),
      };
      const logger = createMockLogger();
      const service = new PendingWorkflowExecutionReconcileService(
        workflowExecutions as never,
        staleExecutionFinder as never,
        queueService,
        logger as never,
      );

      await service.reconcile();

      expect(workflowExecutions.completeExecution).not.toHaveBeenCalled();
    });

    it('fails a stale-pending execution whose job is gone entirely', async () => {
      const executionId = 'execution-never-queued';
      // Deliberately no job added under `system-workflow-${executionId}`.

      const workflowExecutions = {
        completeExecution: vi.fn().mockResolvedValue({ status: 'FAILED' }),
      };
      const staleExecutionFinder = {
        findMany: vi
          .fn()
          .mockResolvedValue([{ id: executionId, organizationId: 'org-1' }]),
        findManyAncient: vi.fn().mockResolvedValue([]),
        findUpperBoundary: vi
          .fn()
          .mockResolvedValue({ createdAt: new Date(), id: executionId }),
        findUpperBoundaryAncient: vi.fn().mockResolvedValue(undefined),
        ...emptyUserCohorts(),
      };
      const logger = createMockLogger();
      const service = new PendingWorkflowExecutionReconcileService(
        workflowExecutions as never,
        staleExecutionFinder as never,
        queueService,
        logger as never,
      );

      await service.reconcile();

      expect(workflowExecutions.completeExecution).toHaveBeenCalledWith(
        executionId,
        'org-1',
        expect.stringContaining('no worker ever picked it up'),
      );
    });

    it('silently cancels an ancient (>24h) stale-pending execution — no loud failure', async () => {
      const executionId = 'execution-ancient-never-queued';
      // Deliberately no job added under `system-workflow-${executionId}`.

      const workflowExecutions = {
        cancelExecution: vi.fn().mockResolvedValue({ status: 'CANCELLED' }),
        completeExecution: vi.fn(),
      };
      const staleExecutionFinder = {
        findMany: vi.fn().mockResolvedValue([]),
        findManyAncient: vi
          .fn()
          .mockResolvedValue([{ id: executionId, organizationId: 'org-1' }]),
        findUpperBoundary: vi.fn().mockResolvedValue(undefined),
        findUpperBoundaryAncient: vi
          .fn()
          .mockResolvedValue({ createdAt: new Date(), id: executionId }),
        ...emptyUserCohorts(),
      };
      const logger = createMockLogger();
      const service = new PendingWorkflowExecutionReconcileService(
        workflowExecutions as never,
        staleExecutionFinder as never,
        queueService,
        logger as never,
      );

      await service.reconcile();

      expect(workflowExecutions.cancelExecution).toHaveBeenCalledWith(
        executionId,
        'org-1',
      );
      expect(workflowExecutions.completeExecution).not.toHaveBeenCalled();
    });

    it('fails a stale-pending user run that never got a job and leaves one with a live job', async () => {
      const orphanId = 'user-run-never-dispatched';
      const liveId = 'user-run-live-job';
      await queue.add(
        'system-run',
        { type: 'system-run' },
        { jobId: `system-workflow-${liveId}` },
      );

      const workflowExecutions = {
        completeExecution: vi.fn().mockResolvedValue({ status: 'FAILED' }),
      };
      const staleExecutionFinder = {
        findMany: vi.fn().mockResolvedValue([]),
        findManyAncient: vi.fn().mockResolvedValue([]),
        findManyAncientUser: vi.fn().mockResolvedValue([]),
        findManyUser: vi.fn().mockResolvedValue([
          { id: orphanId, organizationId: 'org-1' },
          { id: liveId, organizationId: 'org-1' },
        ]),
        findUpperBoundary: vi.fn().mockResolvedValue(undefined),
        findUpperBoundaryAncient: vi.fn().mockResolvedValue(undefined),
        findUpperBoundaryAncientUser: vi.fn().mockResolvedValue(undefined),
        findUpperBoundaryUser: vi
          .fn()
          .mockResolvedValue({ createdAt: new Date(), id: liveId }),
      };
      const service = new PendingWorkflowExecutionReconcileService(
        workflowExecutions as never,
        staleExecutionFinder as never,
        queueService,
        createMockLogger() as never,
      );

      await service.reconcile();

      expect(workflowExecutions.completeExecution).toHaveBeenCalledTimes(1);
      expect(workflowExecutions.completeExecution).toHaveBeenCalledWith(
        orphanId,
        'org-1',
        expect.stringContaining('never started'),
      );
    });
  },
);
