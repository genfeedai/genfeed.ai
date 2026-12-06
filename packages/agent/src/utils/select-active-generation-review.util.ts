import { findUiActionState } from '@genfeedai/agent/hooks/agent-chat-container.ui-actions';
import type {
  AgentThreadUiActionState,
  AgentUiAction,
} from '@genfeedai/agent/models/agent-chat.model';

type UiActionStates = Record<string, AgentThreadUiActionState> | undefined;

interface TimelineEntryWithActions {
  kind: string;
  message?: { metadata?: { uiActions?: readonly AgentUiAction[] } };
}

/**
 * The generation review that waits on the prompt bar: the thread's latest
 * generation card, when nothing has acted on it yet. A review that was
 * generated or declined (a saved decision, or a run of either action) stays in
 * the conversation, and so does every card that is not the latest one.
 */
export function selectActiveGenerationReviewId({
  pendingUiActions,
  timeline,
  uiActionStates,
}: {
  pendingUiActions: readonly AgentUiAction[];
  timeline: readonly TimelineEntryWithActions[];
  uiActionStates: UiActionStates;
}): string | null {
  const actions: AgentUiAction[] = [];
  for (const entry of timeline) {
    if (entry.kind === 'assistant-message') {
      actions.push(...(entry.message?.metadata?.uiActions ?? []));
    }
  }
  actions.push(...pendingUiActions);

  const latest = actions.findLast(
    (action) => action.type === 'generation_action_card',
  );
  if (latest?.type !== 'generation_action_card' || !latest.id) {
    return null;
  }
  if (latest.data?.decision) {
    return null;
  }
  const payload = { sourceActionId: latest.id };
  const hasRun =
    findUiActionState(uiActionStates, 'confirm_generate_media', payload) ||
    findUiActionState(uiActionStates, 'decline_generate_media', payload);
  return hasRun ? null : latest.id;
}
