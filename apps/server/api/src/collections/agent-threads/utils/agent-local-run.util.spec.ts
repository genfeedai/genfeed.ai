import {
  readHeldLocalTurns,
  resolveLatestRun,
} from '@api/collections/agent-threads/utils/agent-local-run.util';
import { resolveRunState } from '@api/collections/agent-threads/utils/agent-thread-run-state.util';
import { reconcileThreadWorkflowSnapshot } from '@api/collections/agent-threads/utils/reconcile-thread-workflow-snapshot';
import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import { describe, expect, it, vi } from 'vitest';

const STARTED_AT = '2026-12-23T10:00:00.000Z';
const snapshot = (status: string, runId = 'desktop-cli:turn-1') =>
  ({
    activeRun: { runId, startedAt: STARTED_AT, status },
    lastSequence: 3,
    memorySummaryRefs: [],
    pendingApprovals: [],
    pendingInputRequests: [],
    timeline: [],
  }) as unknown as AgentThreadSnapshotDocument;
const execution = (createdAt: string) => ({
  completedAt: null,
  createdAt: new Date(createdAt),
  id: 'cloud-1',
  startedAt: null,
  status: 'COMPLETED' as const,
});
const earlier = execution('2026-12-23T09:00:00.000Z');
const later = execution('2026-12-23T11:00:00.000Z');

describe('a local run as the latest run of its thread', () => {
  it('runs while its computer holds the thread, also after earlier cloud runs', () => {
    const latest = resolveLatestRun(snapshot('running'), earlier, 'turn-1');

    expect(resolveRunState(snapshot('running'), latest).runStatus).toBe(
      'running',
    );
    expect(
      reconcileThreadWorkflowSnapshot(snapshot('running'), latest).activeRun,
    ).toMatchObject({ runId: 'desktop-cli:turn-1', status: 'running' });
  });

  it.each([null, 'turn-2'])(
    'failed when its computer went quiet (held turn: %s)',
    (heldTurnId) => {
      const latest = resolveLatestRun<typeof earlier>(
        snapshot('running'),
        null,
        heldTurnId,
      );

      expect(resolveRunState(snapshot('running'), latest).runStatus).toBe(
        'failed',
      );
      expect(
        reconcileThreadWorkflowSnapshot(snapshot('running'), latest).activeRun,
      ).toMatchObject({
        error: expect.stringContaining('stopped answering'),
        status: 'failed',
      });
    },
  );

  it.each(['completed', 'cancelled', 'failed'])(
    'keeps the end it recorded: %s',
    (status) => {
      const latest = resolveLatestRun(snapshot(status), earlier, null);

      expect(resolveRunState(snapshot(status), latest).runStatus).toBe(status);
    },
  );

  it('gives way to a later cloud run', () => {
    expect(resolveLatestRun(snapshot('completed'), later, null)).toBe(later);
  });

  it('leaves a cloud run alone', () => {
    expect(
      resolveLatestRun(snapshot('running', 'cloud-1'), earlier, null),
    ).toBe(earlier);
  });
});

describe('readHeldLocalTurns', () => {
  it('asks only about threads with an open local run', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        { liveText: 'So far', threadId: 'open', turnId: 'turn-1' },
      ]);
    const prisma = { agentTurnClaim: { findMany } } as never;

    expect(
      await readHeldLocalTurns(
        prisma,
        'org-1',
        new Map([
          ['cloud', snapshot('running', 'cloud-1')],
          ['done', snapshot('completed')],
        ]),
      ),
    ).toEqual(new Map());
    expect(findMany).not.toHaveBeenCalled();

    expect(
      await readHeldLocalTurns(
        prisma,
        'org-1',
        new Map([
          ['open', snapshot('running')],
          ['done', snapshot('completed')],
        ]),
      ),
    ).toEqual(new Map([['open', { liveText: 'So far', turnId: 'turn-1' }]]));
    expect(findMany.mock.calls[0]?.[0].where).toMatchObject({
      organizationId: 'org-1',
      threadId: { in: ['open'] },
    });
  });
});
