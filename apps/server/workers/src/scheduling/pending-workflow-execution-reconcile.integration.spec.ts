import net from 'node:net';
import { WorkflowExecutionQueueService } from '@api/collections/workflows/services/workflow-execution-queue.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { PendingWorkflowExecutionReconcileService } from '@workers/scheduling/pending-workflow-execution-reconcile.service';
import { Queue } from 'bullmq';
import { afterAll, describe, expect, it } from 'vitest';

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

type Cohort = 'ancient' | 'ancientUser' | 'recent' | 'recentUser';
type ClosedRun = { error?: string; status: 'CANCELLED' | 'FAILED' };

/**
 * In-memory stand-in for the Postgres side: `pending` seeds each cohort, and
 * `runs` holds the state every run ends up in, so the specs assert outcomes.
 */
function createExecutionStore(pending: Partial<Record<Cohort, string[]>>) {
  const runs = new Map<string, ClosedRun | { status: 'PENDING' }>(
    Object.values(pending)
      .flat()
      .map((id) => [id, { status: 'PENDING' }]),
  );
  const page = (cohort: Cohort) => async () =>
    (pending[cohort] ?? []).map((id) => ({ id, organizationId: 'org-1' }));
  const boundary = (cohort: Cohort) => async () => {
    const id = pending[cohort]?.at(-1);
    return id ? { createdAt: new Date(), id } : undefined;
  };

  return {
    executions: {
      cancelExecution: async (id: string) => {
        runs.set(id, { status: 'CANCELLED' });
      },
      completeExecution: async (id: string, _org: string, error: string) => {
        runs.set(id, { error, status: 'FAILED' });
      },
    },
    finder: {
      findMany: page('recent'),
      findManyAncient: page('ancient'),
      findManyAncientUser: page('ancientUser'),
      findManyUser: page('recentUser'),
      findUpperBoundary: boundary('recent'),
      findUpperBoundaryAncient: boundary('ancient'),
      findUpperBoundaryAncientUser: boundary('ancientUser'),
      findUpperBoundaryUser: boundary('recentUser'),
    },
    runs,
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

    async function addLiveJob(executionId: string) {
      await queue.add(
        'system-run',
        { type: 'system-run' },
        { jobId: `system-workflow-${executionId}` },
      );
    }

    async function reconcile(pending: Partial<Record<Cohort, string[]>>) {
      const store = createExecutionStore(pending);
      await new PendingWorkflowExecutionReconcileService(
        store.executions as never,
        store.finder as never,
        queueService,
        createMockLogger() as never,
      ).reconcile();
      return store.runs;
    }

    afterAll(async () => {
      await queue.obliterate({ force: true });
      await queue.close();
    });

    it('does not fail a stale-pending execution whose job is still waiting', async () => {
      const executionId = 'execution-still-waiting';
      await addLiveJob(executionId);

      const runs = await reconcile({ recent: [executionId] });

      expect(runs.get(executionId)).toEqual({ status: 'PENDING' });
    });

    it('fails a stale-pending execution whose job is gone entirely', async () => {
      const executionId = 'execution-never-queued';

      const runs = await reconcile({ recent: [executionId] });

      expect(runs.get(executionId)).toEqual({
        error: expect.stringContaining('no worker ever picked it up'),
        status: 'FAILED',
      });
    });

    it('silently cancels an ancient (>24h) stale-pending execution — no loud failure', async () => {
      const executionId = 'execution-ancient-never-queued';

      const runs = await reconcile({ ancient: [executionId] });

      expect(runs.get(executionId)).toEqual({ status: 'CANCELLED' });
    });

    it('fails a stale-pending user run that never got a job and leaves one with a live job', async () => {
      const orphanId = 'user-run-never-dispatched';
      const liveId = 'user-run-live-job';
      await addLiveJob(liveId);

      const runs = await reconcile({ recentUser: [orphanId, liveId] });

      expect(runs.get(orphanId)).toEqual({
        error: expect.stringContaining('never started'),
        status: 'FAILED',
      });
      expect(runs.get(liveId)).toEqual({ status: 'PENDING' });
    });

    it('silently cancels an ancient user run that never started', async () => {
      const executionId = 'user-run-ancient';

      const runs = await reconcile({ ancientUser: [executionId] });

      expect(runs.get(executionId)).toEqual({ status: 'CANCELLED' });
    });
  },
);
