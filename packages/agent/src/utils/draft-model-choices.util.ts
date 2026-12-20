import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { ModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';

/** Picks to create the next conversation with, or undefined when all are Auto. */
export function readDraftModelChoices(): ModelChoices | undefined {
  const { draftModelChoices } = useAgentChatStore.getState();
  return Object.keys(draftModelChoices).length > 0
    ? draftModelChoices
    : undefined;
}

/** Drops the picks a conversation was created with, unless they changed since. */
export function clearSentDraftModelChoices(
  sent: ModelChoices | undefined,
): void {
  const state = useAgentChatStore.getState();
  if (sent && state.draftModelChoices === sent) {
    state.setDraftModelChoices({});
  }
}

/**
 * Shows the conversation with the picks it was created with and clears the
 * draft. Returns picks changed while it was being created: the server does not
 * have those.
 */
export function settleDraftModelChoices(
  threadId: string,
  sent: ModelChoices | undefined,
): ModelChoices | null {
  const state = useAgentChatStore.getState();
  const latest = state.draftModelChoices;
  const hasChanged = sent ? latest !== sent : Object.keys(latest).length > 0;

  state.setDraftModelChoices({});
  state.updateThread(threadId, { modelChoices: sent ?? {} });
  return hasChanged ? latest : null;
}
