import type {
  AgentThread,
  AgentThreadUiActionRun,
} from '@genfeedai/agent/models/agent-chat.model';

export function hasPendingGeneration(
  runs?: Record<string, AgentThreadUiActionRun>,
): boolean {
  return Object.values(runs ?? {}).some(
    (run) =>
      run.action === 'confirm_generate_media' && run.status === 'pending',
  );
}

export interface ThreadActivityContext {
  /** A ui-action on this thread is in flight (`threadUiBusyById`). */
  isLocallyBusy?: boolean;
}

export type ThreadActivity = 'needs-you' | 'working' | 'idle';

function isThreadNeedsYou(thread: AgentThread): boolean {
  return (
    thread.attentionState === 'needs-input' ||
    (thread.pendingInputCount ?? 0) > 0 ||
    thread.runStatus === 'waiting_input'
  );
}

/**
 * The one place that decides "working / needs you / idle" for a thread, behind
 * both the sidebar groups and the row glyph. It reads only the thread's own
 * summary (`runStatus`, `attentionState`, `pendingInputCount`), which stream
 * events, snapshots and the store's open-thread mirror keep current. It never
 * consults the open thread's local run status: that resets to `idle` on every
 * switch and would demote a running thread. Waiting on the user outranks
 * working.
 */
export function resolveThreadActivity(
  thread: AgentThread,
  context?: ThreadActivityContext,
): ThreadActivity {
  if (isThreadNeedsYou(thread)) {
    return 'needs-you';
  }

  if (
    context?.isLocallyBusy === true ||
    thread.runStatus === 'queued' ||
    thread.runStatus === 'running'
  ) {
    return 'working';
  }

  return 'idle';
}
