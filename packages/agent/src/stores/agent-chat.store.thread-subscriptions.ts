import { resolveRunSummaryPatch } from '@genfeedai/agent/utils/agent-thread-run-summary.util';
import {
  hasPendingGeneration,
  resolveThreadActivity,
} from '@genfeedai/agent/utils/thread-activity.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import type { StoreApi } from 'zustand';
import type { AgentChatStore } from './agent-chat.store';
import { selectActiveRun } from './agent-chat.store.run';

export function watchSnoozedThreads(store: StoreApi<AgentChatStore>) {
  // Keep watching when the operator closes the panel or switches threads.
  // A reply may finish before the media runs it started.
  store.subscribe((next, previous) => {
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
      if (
        thread.status !== AgentThreadStatus.ARCHIVED &&
        activity === 'working'
      )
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
      store.setState({ snoozedThreadIds: remaining, threads });
    }
  });
}

export function mirrorActiveThreadStatus(store: StoreApi<AgentChatStore>) {
  // Mirror the open thread's run status into its thread summary at one choke
  // point. The sidebar reads only the summary; without this a run that ends (or
  // starts) on the open thread would leave its row stale. Skipped while the open
  // thread itself changes: the switch resets the status to `idle`, which says
  // nothing about the run (see `resolveRunSummaryPatch`).
  store.subscribe((next, previous) => {
    if (
      !next.activeThreadId ||
      next.activeThreadId !== previous.activeThreadId
    ) {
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

    store.setState((state) => ({
      threads: state.threads.map((item) =>
        item.id === activeThreadId ? { ...item, ...patch } : item,
      ),
    }));
  });
}
