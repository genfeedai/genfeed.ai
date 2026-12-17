import type { AgentThreadUiActionRun } from '@genfeedai/agent/models/agent-chat.model';
import { resolveRunSummaryPatch } from '@genfeedai/agent/utils/agent-thread-run-summary.util';
import {
  hasPendingGeneration,
  resolveThreadActivity,
} from '@genfeedai/agent/utils/thread-activity.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { type RunStateSlice, selectActiveRun } from './agent-chat.store.run';

export interface ThreadWaitState {
  snoozedThreadIds: ReadonlySet<string>;
  threadUiBusyById: Record<string, boolean>;
  /**
   * Ui-action runs per thread, by run id. Written only from the thread's
   * projection (snapshot hydration) and each run's own events (its ack,
   * `agent:done` / `agent:error`, or the completion watchdog settling it), so
   * cards derive the same state after a remount or a thread switch.
   */
  uiActionRunsByThread: Record<string, Record<string, AgentThreadUiActionRun>>;
}

type ThreadState = ThreadWaitState & Pick<RunStateSlice, 'threads'>;

export function resolveSnoozePatch(next: ThreadState, previous: ThreadState) {
  // Keep watching when the operator closes the panel or switches threads.
  // A reply may finish before the media runs it started.

  if (
    !next.snoozedThreadIds.size ||
    (next.threads === previous.threads &&
      next.threadUiBusyById === previous.threadUiBusyById &&
      next.uiActionRunsByThread === previous.uiActionRunsByThread)
  )
    return;
  const remaining = new Set(next.snoozedThreadIds);
  const threads = next.threads.map((thread) => {
    if (!remaining.has(thread.id)) return thread;
    const activity = resolveThreadActivity(thread, {
      isLocallyBusy:
        next.threadUiBusyById[thread.id] ||
        hasPendingGeneration(next.uiActionRunsByThread[thread.id]),
    });
    if (thread.status !== AgentThreadStatus.ARCHIVED && activity === 'working')
      return thread;
    remaining.delete(thread.id);
    if (
      thread.status === AgentThreadStatus.ARCHIVED ||
      activity === 'needs-you'
    )
      return thread;
    return { ...thread, attentionState: 'updated' as const };
  });
  if (remaining.size !== next.snoozedThreadIds.size) {
    return { snoozedThreadIds: remaining, threads };
  }
}

export function resolveActiveThreadPatch(
  next: RunStateSlice,
  previous: RunStateSlice,
) {
  // Mirror the open thread's run status into its thread summary at one choke
  // point. The sidebar reads only the summary; without this a run that ends (or
  // starts) on the open thread would leave its row stale. Skipped while the open
  // thread itself changes: the switch resets the status to `idle`, which says
  // nothing about the run (see `resolveRunSummaryPatch`).

  if (!next.activeThreadId || next.activeThreadId !== previous.activeThreadId) {
    return;
  }

  const record = selectActiveRun(next);
  if (record.status === selectActiveRun(previous).status) {
    return;
  }

  const activeThreadId = next.activeThreadId;
  const thread = next.threads.find((item) => item.id === activeThreadId);
  const patch = thread && resolveRunSummaryPatch(record.status, thread);
  if (!patch) {
    return;
  }

  return {
    threads: next.threads.map((item) =>
      item.id === activeThreadId ? { ...item, ...patch } : item,
    ),
  };
}
