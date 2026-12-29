import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { ModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';
import { logger } from '@genfeedai/services/core/logger.service';

export type DraftModelChoicesSaver = Pick<AgentApiService, 'updateThread'>;

/** The picks one send creates its conversation with. */
export interface SentModelChoices {
  /** Undefined when all are Auto, or when the conversation already exists. */
  choices: ModelChoices | undefined;
  /** The user moved on: drops the sent picks, unless they changed since. */
  drop: () => void;
  /**
   * Shows the created conversation with the picks it has, and saves any that
   * changed while it was being created.
   */
  settle: (threadId: string) => void;
}

function settleDraftModelChoices(
  apiService: DraftModelChoicesSaver,
  threadId: string,
  sent: ModelChoices | undefined,
): void {
  const state = useAgentChatStore.getState();
  const latest = state.draftModelChoices;
  const hasChanged = sent ? latest !== sent : Object.keys(latest).length > 0;

  state.setDraftModelChoices({});
  state.updateThread(threadId, {
    modelChoices: hasChanged ? latest : (sent ?? {}),
  });
  if (!hasChanged) {
    return;
  }

  void apiService
    .updateThread(threadId, { modelChoices: latest })
    .catch((error: unknown) => {
      const { threads, updateThread } = useAgentChatStore.getState();
      const thread = threads.find((item) => item.id === threadId);
      if (thread?.modelChoices === latest) {
        updateThread(threadId, { modelChoices: sent ?? {} });
      }
      logger.error('Failed to save the model choices', error);
    });
}

/**
 * Reads the picks made before the first message, once per send, so a retry
 * creates the conversation with the same ones.
 */
export function takeDraftModelChoices(
  apiService: DraftModelChoicesSaver,
  openThreadId: string | null | undefined,
): SentModelChoices {
  if (openThreadId) {
    return { choices: undefined, drop: () => {}, settle: () => {} };
  }

  const { draftModelChoices } = useAgentChatStore.getState();
  const choices =
    Object.keys(draftModelChoices).length > 0 ? draftModelChoices : undefined;

  return {
    choices,
    drop: () => {
      const state = useAgentChatStore.getState();
      if (choices && state.draftModelChoices === choices) {
        state.setDraftModelChoices({});
      }
    },
    settle: (threadId) =>
      settleDraftModelChoices(apiService, threadId, choices),
  };
}
