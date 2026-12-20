import type { AgentThreadUpdateFailure } from '@genfeedai/agent/hooks/use-agent-thread-update';
import { useAgentThreadUpdate } from '@genfeedai/agent/hooks/use-agent-thread-update';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type {
  GenerationChoiceType,
  ModelChoiceSelection,
  ModelChoices,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import { useCallback, useRef } from 'react';

const NO_CHOICES: ModelChoices = {};

export type AgentModelChoices = {
  modelChoices: ModelChoices;
  onModelChoiceChange: (
    type: GenerationChoiceType,
    selection: ModelChoiceSelection,
  ) => void;
  updateFailure: AgentThreadUpdateFailure | null;
};

function readThreadChoices(threadId: string): ModelChoices {
  return (
    useAgentChatStore.getState().threads.find((item) => item.id === threadId)
      ?.modelChoices ?? NO_CHOICES
  );
}

/** Auto is the absence of a choice, so it leaves no entry behind. */
function withChoice(
  choices: ModelChoices,
  type: GenerationChoiceType,
  selection: ModelChoiceSelection,
): ModelChoices {
  const { [type]: _replaced, ...others } = choices;
  return selection.choiceId || selection.modelKey
    ? { ...others, [type]: selection }
    : others;
}

/**
 * What the open conversation makes each type of content with. Before the first
 * message there is no conversation to save to, so the picks wait in the draft
 * and the conversation is created with them.
 */
export function useAgentModelChoices({
  apiService,
}: {
  apiService: AgentApiService;
}): AgentModelChoices {
  const activeThreadId = useAgentChatStore((state) => state.activeThreadId);
  const modelChoices = useAgentChatStore((state) =>
    state.activeThreadId
      ? (state.threads.find((item) => item.id === state.activeThreadId)
          ?.modelChoices ?? NO_CHOICES)
      : state.draftModelChoices,
  );
  const { failure, runUpdate } = useAgentThreadUpdate();
  // What the server last confirmed, kept while picks are still being saved.
  const confirmed = useRef(new Map<string, ModelChoices>());

  const onModelChoiceChange = useCallback(
    (type: GenerationChoiceType, selection: ModelChoiceSelection) => {
      const state = useAgentChatStore.getState();
      if (!activeThreadId) {
        state.setDraftModelChoices(
          withChoice(state.draftModelChoices, type, selection),
        );
        return;
      }

      const previous = readThreadChoices(activeThreadId);
      const next = withChoice(previous, type, selection);
      const restored = confirmed.current.get(activeThreadId) ?? previous;
      confirmed.current.set(activeThreadId, restored);
      state.updateThread(activeThreadId, { modelChoices: next });
      void runUpdate(activeThreadId, (signal) =>
        apiService.updateThread(activeThreadId, { modelChoices: next }, signal),
      ).then((updated) => {
        // A later pick owns the conversation's choices by now.
        if (readThreadChoices(activeThreadId) !== next) {
          return;
        }
        confirmed.current.delete(activeThreadId);
        useAgentChatStore.getState().updateThread(activeThreadId, {
          modelChoices: updated ? (updated.modelChoices ?? next) : restored,
        });
      });
    },
    [activeThreadId, apiService, runUpdate],
  );

  return { modelChoices, onModelChoiceChange, updateFailure: failure };
}
