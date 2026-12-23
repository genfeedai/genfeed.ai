import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  AgentRuntimeState,
  isAgentRuntimeTerminalState,
  resolveAgentRuntimeState,
} from '@genfeedai/contracts';
import { readAgentLocalTurnId } from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';

export interface LocalRunExecution {
  completedAt: Date | null;
  createdAt: Date;
  error: string | null;
  id: string;
  startedAt: Date;
  status: 'CANCELLED' | 'COMPLETED' | 'FAILED' | 'RUNNING';
}

export interface HeldLocalTurn {
  liveText: string;
  turnId: string;
}

type RunSnapshot = Pick<AgentThreadSnapshotDocument, 'activeRun'>;

/** The turn id of a snapshot's local run that has not recorded its end. */
function readOpenLocalTurnId(
  snapshot: RunSnapshot | null | undefined,
): string | null {
  const run = snapshot?.activeRun;
  const turnId = readAgentLocalTurnId(run?.runId);
  return turnId && !isAgentRuntimeTerminalState(readState(run?.status))
    ? turnId
    : null;
}

function readState(status: string | undefined): AgentRuntimeState {
  return resolveAgentRuntimeState({ snapshotStatus: status });
}

/**
 * The turns computers still hold, by thread. Threads whose snapshot shows no
 * open local run are not looked up, so most reads ask the database nothing.
 */
export const readHeldLocalTurns = traced(
  'readHeldLocalTurns',
  async (
    prisma: Pick<PrismaService, 'agentTurnClaim'>,
    organizationId: string,
    snapshots: ReadonlyMap<string, RunSnapshot>,
  ): Promise<Map<string, HeldLocalTurn>> => {
    const threadIds = [...snapshots]
      .filter(([, snapshot]) => readOpenLocalTurnId(snapshot))
      .map(([threadId]) => threadId);
    if (threadIds.length === 0) return new Map();
    const rows = await prisma.agentTurnClaim.findMany({
      select: { liveText: true, threadId: true, turnId: true },
      // One row per thread.
      take: threadIds.length,
      where: {
        deviceId: { not: null },
        expiresAt: { gt: new Date() },
        organizationId,
        threadId: { in: threadIds },
      },
    });
    return new Map(
      rows.flatMap(({ liveText, threadId, turnId }) =>
        turnId ? [[threadId, { liveText, turnId }] as const] : [],
      ),
    );
  },
);

/**
 * The thread's newest run. A local run has no workflow execution, so it is
 * read from the snapshot and stands in for one: it is running only while its
 * computer holds the thread, and a computer that went quiet failed it.
 */
export function resolveLatestRun<T extends { createdAt?: Date }>(
  snapshot: RunSnapshot | null | undefined,
  latest: T | null | undefined,
  heldTurnId: string | null | undefined,
): T | LocalRunExecution | null {
  const run = snapshot?.activeRun;
  const turnId = readAgentLocalTurnId(run?.runId);
  if (!run || !turnId) return latest ?? null;
  const createdAt = new Date(run.startedAt ?? 0);
  if (latest?.createdAt && latest.createdAt > createdAt) return latest;

  const completedAt = run.completedAt ? new Date(run.completedAt) : null;
  const base = { completedAt, createdAt, id: run.runId, startedAt: createdAt };
  switch (readState(run.status)) {
    case AgentRuntimeState.COMPLETED:
      return { ...base, error: null, status: 'COMPLETED' };
    case AgentRuntimeState.CANCELLED:
    case AgentRuntimeState.INTERRUPTED:
      return { ...base, error: null, status: 'CANCELLED' };
    case AgentRuntimeState.FAILED:
      return { ...base, error: null, status: 'FAILED' };
    default:
      return heldTurnId === turnId
        ? { ...base, error: null, status: 'RUNNING' }
        : {
            ...base,
            error:
              'The computer running this turn stopped answering. Check that Genfeed Desktop is open there.',
            status: 'FAILED',
          };
  }
}
