import {
  findRecoveredAssistantMessage,
  readRecordedRunFailure,
} from '@genfeedai/agent/hooks/agent-chat-stream.helpers';
import {
  MAX_MISSING_EXECUTION_POLLS,
  type PendingStreamCompletion,
  STREAM_COMPLETION_GRACE_PERIOD_MS,
} from '@genfeedai/agent/hooks/agent-chat-stream.types';
import type {
  AgentChatMessage,
  AgentThread,
} from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  AgentApiDecodeError,
  AgentApiRequestError,
} from '@genfeedai/agent/services/agent-api-error';
import {
  type MappedSnapshotRunStatus,
  readSnapshotRunError,
} from '@genfeedai/agent/utils/agent-thread-snapshot.util';
import { extractLastGeneratedAssetFromMetadata } from '@genfeedai/agent/utils/extract-last-generated-asset.util';
import { serializeAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import { WorkflowExecutionStatus } from '@genfeedai/contracts';
import { readAgentLocalTurnId } from '@genfeedai/contracts/constants';
import type { IWorkflowExecution } from '@genfeedai/contracts/interfaces';
import { getJsonApiErrorMessage } from '@genfeedai/services/core/json-api-error-message';

export type ResolveStreamFromMessagesDeps = {
  apiService: AgentApiService;
  onRecoveredReply?: (
    message: AgentChatMessage,
    threadId: string,
  ) => Promise<void>;
  cleanupSubscriptions: () => void;
  clearCompletionWatchdog: () => void;
  clearPendingInputRequest: () => void;
  clearPendingCompletion: (pending: PendingStreamCompletion) => void;
  /**
   * Whether `pending` is still the completion the stream tracks. A newer send,
   * handoff, or adoption replaces it, and a recovery started for the old one
   * must not complete or tear down the run that replaced it.
   */
  isCurrentPending: (pending: PendingStreamCompletion) => boolean;
  isThreadVisible: (threadId: string) => boolean;
  /**
   * The execution lookup kept returning 404 while the thread still reports the
   * run as live. Polling has stopped; the UI offers to keep waiting or retry.
   */
  markRunStalled?: (pending: PendingStreamCompletion) => void;
  resetStreamState: () => void;
  scheduleCompletionWatchdog: () => void;
  setActiveRun: (
    runId: string | null,
    meta?: {
      startedAt?: string | null;
      status?: MappedSnapshotRunStatus;
    },
  ) => void;
  setActiveRunStatus: (status: MappedSnapshotRunStatus) => void;
  setError: (error: string | null) => void;
  setMessages: (
    messages: import('@genfeedai/agent/models/agent-chat.model').AgentChatMessage[],
  ) => void;
  /** Settle the ui-action state of the run this recovery resolved. */
  settleUiActionRun?: (
    threadId: string,
    runId: string,
    outcome: { error?: string; status: 'completed' | 'failed' },
  ) => void;
  updateThreadSummary: (threadId: string, patch: Partial<AgentThread>) => void;
  /**
   * Adopt the thread scope a recovered reply was written under (a brand
   * confirmation moves it), when it is newer than the one the client has.
   */
  adoptThreadScope?: (
    threadId: string,
    scope: { brandId: string | null; contextVersion: number },
  ) => void;
};

function readReplyScope(
  metadata: AgentChatMessage['metadata'],
): { brandId: string | null; contextVersion: number } | null {
  const scope = metadata?.agentScope;
  if (typeof scope?.contextVersion !== 'number') {
    return null;
  }
  return {
    brandId: typeof scope.brandId === 'string' ? scope.brandId : null,
    contextVersion: scope.contextVersion,
  };
}

const LOCAL_RUN_EXECUTION_STATUS: Partial<
  Record<string, WorkflowExecutionStatus>
> = {
  cancelled: WorkflowExecutionStatus.CANCELLED,
  completed: WorkflowExecutionStatus.COMPLETED,
  failed: WorkflowExecutionStatus.FAILED,
  running: WorkflowExecutionStatus.RUNNING,
};

async function readPersistedRun(
  pending: PendingStreamCompletion,
  apiService: AgentApiService,
): Promise<Pick<IWorkflowExecution, 'status' | 'error'> | null> {
  if (!pending.runId) return null;
  // A run on a member's computer has no execution. The server says it is
  // running only while that computer reports in, so a quiet one is not stalled.
  if (readAgentLocalTurnId(pending.runId)) {
    const { activeRun } = await apiService.getThreadSnapshot(pending.threadId);
    if (activeRun?.runId !== pending.runId) return null;
    const status = LOCAL_RUN_EXECUTION_STATUS[activeRun.status ?? ''];
    return status ? { error: activeRun.error, status } : null;
  }
  try {
    const execution = await apiService.getWorkflowExecution(pending.runId);
    pending.missingExecutionPolls = 0;
    return execution;
  } catch (error) {
    // Interactive agent workflows are hidden from the customer execution
    // endpoint. Older servers serialize that absence as data:null; newer
    // servers return 404. Neither response proves that the agent run failed.
    const isMissingResource =
      (error instanceof AgentApiRequestError && error.status === 404) ||
      (error instanceof AgentApiDecodeError &&
        error.reason === 'missing-resource');
    if (!isMissingResource) throw error;
    pending.missingExecutionPolls = (pending.missingExecutionPolls ?? 0) + 1;

    // This fresh request independently authorizes access to the thread. Never
    // infer completion from another run, cached UI state or a denied snapshot.
    const snapshot = await apiService.getThreadSnapshot(pending.threadId);
    if (snapshot?.threadId !== pending.threadId) throw error;
    const actionRun = snapshot.uiActionRuns?.find(
      (run) => run.runId === pending.runId,
    );
    const activeRun =
      snapshot.activeRun?.runId === pending.runId ? snapshot.activeRun : null;
    const status = activeRun?.status ?? actionRun?.status;
    switch (status) {
      case 'queued':
      case 'pending':
        return { status: WorkflowExecutionStatus.PENDING };
      case 'running':
      case 'awaiting_input':
      case 'waiting_input':
      case 'awaiting_confirmation':
        return { status: WorkflowExecutionStatus.RUNNING };
      case 'completed':
        return { status: WorkflowExecutionStatus.COMPLETED };
      case 'failed':
        return {
          error:
            actionRun?.error ?? readSnapshotRunError(snapshot) ?? undefined,
          status: WorkflowExecutionStatus.FAILED,
        };
      case 'cancelled':
        return { status: WorkflowExecutionStatus.CANCELLED };
      default:
        throw error;
    }
  }
}

/**
 * Recovery path when the stream socket dies mid-run: poll messages until a
 * new assistant reply appears or the grace period expires.
 */
export async function resolveStreamFromMessages(
  pending: PendingStreamCompletion,
  deps: ResolveStreamFromMessagesDeps,
): Promise<void> {
  const isLocalRun = readAgentLocalTurnId(pending.runId) !== null;
  const hasExceededGracePeriod =
    Date.now() - pending.initiatedAt >= STREAM_COMPLETION_GRACE_PERIOD_MS;
  // The server knows at once when a computer went quiet: no need to wait.
  let isOver = hasExceededGracePeriod;
  let localRunError: string | undefined;
  let settled = false;

  try {
    const messages = await deps.apiService.getMessages(pending.threadId, {
      limit: 100,
    });
    if (!deps.isCurrentPending(pending)) {
      return;
    }

    const recoveredAssistantMessage = findRecoveredAssistantMessage(
      messages,
      pending.preAssistantIds,
      pending.runId,
      {
        notBefore: pending.startedAt,
        requireRunId: isLocalRun || pending.requireRunId === true,
      },
    );

    // A ui-action run can complete without a reply of its own (an idempotent
    // replay of an earlier confirmation): its execution is the evidence.
    const completedExecution =
      !recoveredAssistantMessage &&
      pending.requireRunId &&
      pending.runId &&
      hasExceededGracePeriod
        ? await readPersistedRun(pending, deps.apiService)
        : null;
    if (!deps.isCurrentPending(pending)) {
      return;
    }
    const isCompletedWithoutReply =
      completedExecution?.status === WorkflowExecutionStatus.COMPLETED;

    if (!recoveredAssistantMessage && !isCompletedWithoutReply) {
      if (!hasExceededGracePeriod && !isLocalRun) {
        deps.scheduleCompletionWatchdog();
        return;
      }

      const persistedExecution =
        completedExecution ??
        (await readPersistedRun(pending, deps.apiService));
      if (!deps.isCurrentPending(pending)) {
        return;
      }
      if (
        persistedExecution?.status === WorkflowExecutionStatus.PENDING ||
        persistedExecution?.status === WorkflowExecutionStatus.RUNNING
      ) {
        // The lookup 404s while the snapshot keeps saying "running": the job
        // is gone. Polling forever only repeats the 404, so stop and surface
        // the stall to the user.
        if (
          (pending.missingExecutionPolls ?? 0) >= MAX_MISSING_EXECUTION_POLLS
        ) {
          deps.markRunStalled?.(pending);
          return;
        }
        deps.updateThreadSummary(pending.threadId, {
          runStatus:
            persistedExecution.status === WorkflowExecutionStatus.PENDING
              ? 'queued'
              : 'running',
        });
        deps.scheduleCompletionWatchdog();
        return;
      }

      if (isLocalRun && persistedExecution) {
        isOver = true;
        localRunError = persistedExecution.error;
      }
      throw new Error(
        persistedExecution?.error ||
          'Agent run did not finish before the recovery timeout.',
      );
    }

    settled = true;
    // A run that failed without throwing still persisted its reply; the
    // reply records the failure, so recovery settles it the same way the
    // live `agent:done` would.
    const failure = readRecordedRunFailure(recoveredAssistantMessage?.metadata);
    if (pending.runId) {
      deps.settleUiActionRun?.(
        pending.threadId,
        pending.runId,
        failure
          ? { error: failure, status: 'failed' }
          : { status: 'completed' },
      );
    }
    if (deps.isThreadVisible(pending.threadId)) {
      deps.resetStreamState();
      deps.setMessages(messages);
    }
    const lastGeneratedAsset = extractLastGeneratedAssetFromMetadata(
      recoveredAssistantMessage?.metadata,
    );
    deps.updateThreadSummary(pending.threadId, {
      attentionState: deps.isThreadVisible(pending.threadId) ? null : 'updated',
      lastActivityAt:
        recoveredAssistantMessage?.createdAt ?? new Date().toISOString(),
      ...(recoveredAssistantMessage
        ? {
            lastAssistantPreview: recoveredAssistantMessage.content.slice(
              0,
              280,
            ),
          }
        : {}),
      ...(lastGeneratedAsset
        ? { lastGeneratedAssetUrl: lastGeneratedAsset.url }
        : {}),
      pendingInputCount: 0,
      runStatus: failure ? 'failed' : 'completed',
    });
    const replyScope = readReplyScope(recoveredAssistantMessage?.metadata);
    if (replyScope) {
      deps.adoptThreadScope?.(pending.threadId, replyScope);
    }
    if (deps.isThreadVisible(pending.threadId)) {
      deps.setError(failure);
      deps.clearPendingInputRequest();
      deps.setActiveRun(pending.runId, {
        startedAt: pending.startedAt,
        status: failure ? 'failed' : 'completed',
      });
    }
    if (
      recoveredAssistantMessage &&
      !failure &&
      deps.isCurrentPending(pending)
    ) {
      await deps.onRecoveredReply?.(
        recoveredAssistantMessage,
        pending.threadId,
      );
    }
  } catch (error) {
    if (!deps.isCurrentPending(pending)) {
      return;
    }
    if (!isOver) {
      deps.scheduleCompletionWatchdog();
      return;
    }

    settled = true;
    const failure = getJsonApiErrorMessage(
      error,
      'Agent run did not finish before the recovery timeout.',
    );
    if (pending.runId) {
      deps.settleUiActionRun?.(pending.threadId, pending.runId, {
        error: failure,
        status: 'failed',
      });
    }
    deps.updateThreadSummary(pending.threadId, {
      attentionState: deps.isThreadVisible(pending.threadId) ? null : 'updated',
      lastActivityAt: new Date().toISOString(),
      runStatus: 'failed',
    });
    if (deps.isThreadVisible(pending.threadId)) {
      deps.setError(
        localRunError ??
          serializeAgentError({
            detail: failure,
            message: 'Agent run recovery timed out',
            source: 'stream_recovery',
            status: 408,
          }),
      );
      deps.setActiveRunStatus('failed');
      deps.resetStreamState();
    }
  } finally {
    if (deps.isCurrentPending(pending) && settled) {
      deps.clearPendingCompletion(pending);
      deps.clearCompletionWatchdog();
      deps.cleanupSubscriptions();
    }
  }
}
