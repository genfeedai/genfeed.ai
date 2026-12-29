import type { AgentThreadSnapshotDocument } from '@api/services/agent-threading/schemas/agent-thread-snapshot.schema';
import {
  AGENT_RUNTIME_STATE_THREAD_RUN_STATUS,
  AgentRuntimeState,
  resolveAgentRuntimeState,
} from '@genfeedai/contracts';
import type { AgentThreadRunState } from '@genfeedai/contracts/interfaces';
import {
  readNonBlankString,
  readRecordOrUndefined,
} from '@genfeedai/utils/data/extract.util';

export type WorkflowExecutionRecord = {
  createdAt?: Date;
  id: string;
  status: string;
};

/** A run in one of these states is listed while its activity is recent. */
export const AGENT_RUN_STOPPED_STATES: ReadonlySet<AgentRuntimeState> = new Set(
  [
    AgentRuntimeState.FAILED,
    AgentRuntimeState.INTERRUPTED,
    AgentRuntimeState.CANCELLED,
  ],
);

export function readStringField(
  value: Record<string, unknown> | undefined,
  key: string,
): string | undefined {
  return readNonBlankString(value?.[key]);
}

/**
 * The one place a thread's run state is derived from its projected snapshot
 * and latest execution. The thread list (`buildThreadSummary`) and the
 * status push (`AgentThreadStatusPublisherService`) both call it, so a
 * pushed status can never disagree with the list.
 */
export function resolveRunState(
  snapshot: AgentThreadSnapshotDocument | null | undefined,
  latestExecution?: WorkflowExecutionRecord | null,
): AgentThreadRunState & {
  activeRun: Record<string, unknown> | undefined;
  hasPendingConfirmation: boolean;
  isLatestRun: boolean;
  pendingInputRequests: unknown[];
} {
  if (!snapshot) {
    const runtimeState = resolveAgentRuntimeState({
      workflowStatus: latestExecution?.status,
    });
    return {
      activeRun: undefined,
      hasPendingConfirmation: false,
      isLatestRun: true,
      pendingInputCount: 0,
      pendingInputRequests: [],
      runStatus: AGENT_RUNTIME_STATE_THREAD_RUN_STATUS[runtimeState],
      runtimeState,
    };
  }

  const activeRun = readRecordOrUndefined(snapshot.activeRun);
  const isLatestRun =
    !latestExecution ||
    readStringField(activeRun, 'runId') === latestExecution.id;
  const decisionsAllowed =
    isLatestRun &&
    !['FAILED', 'CANCELLED'].includes(latestExecution?.status ?? '') &&
    !['failed', 'cancelled', 'interrupted'].includes(
      readStringField(activeRun, 'status') ?? '',
    );
  const pendingInputRequests =
    decisionsAllowed && Array.isArray(snapshot.pendingInputRequests)
      ? snapshot.pendingInputRequests
      : [];
  const pendingInputCount = pendingInputRequests.length;
  const pendingApprovals =
    decisionsAllowed && Array.isArray(snapshot.pendingApprovals)
      ? snapshot.pendingApprovals.length
      : 0;
  const hasPendingConfirmation =
    decisionsAllowed &&
    (pendingApprovals > 0 ||
      Boolean(
        readRecordOrUndefined(snapshot.latestProposedPlan)?.awaitingApproval,
      ));
  const rawRunStatus = isLatestRun
    ? readStringField(activeRun, 'status')
    : undefined;
  const runtimeState = resolveAgentRuntimeState({
    hasPendingConfirmation,
    pendingInputCount,
    snapshotStatus: rawRunStatus,
    workflowStatus: latestExecution?.status,
  });

  return {
    activeRun,
    hasPendingConfirmation,
    isLatestRun,
    pendingInputCount,
    pendingInputRequests,
    runStatus: AGENT_RUNTIME_STATE_THREAD_RUN_STATUS[runtimeState],
    runtimeState,
  };
}
