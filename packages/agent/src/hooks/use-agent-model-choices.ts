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

/** Undefined until the conversation's saved choices have been read. */
function readThreadChoices(threadId: string): ModelChoices | undefined {
  return useAgentChatStore
    .getState()
    .threads.find((item) => item.id === threadId)?.modelChoices;
}

/** Auto is the absence of a choice, so it leaves no entry behind. */
function withPicks(choices: ModelChoices, picks: ModelChoices): ModelChoices {
  return Object.fromEntries(
    Object.entries({ ...choices, ...picks }).filter(
      ([, selection]) => selection.choiceId || selection.modelKey,
    ),
  );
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

  // Picks made before the conversation's saved choices were read. A save
  // replaces them all, so these wait to be added to the saved ones.
  const waiting = useRef(new Map<string, ModelChoices>());

  const onModelChoiceChange = useCallback(
    (type: GenerationChoiceType, selection: ModelChoiceSelection) => {
      const state = useAgentChatStore.getState();
      if (!activeThreadId) {
        state.setDraftModelChoices(
          withPicks(state.draftModelChoices, { [type]: selection }),
        );
        return;
      }

      const picks = {
        ...waiting.current.get(activeThreadId),
        [type]: selection,
      };
      const previous = readThreadChoices(activeThreadId);
      if (!previous) {
        waiting.current.set(activeThreadId, picks);
        void runUpdate(activeThreadId, async (signal) => {
          const saved = await apiService.getThread(activeThreadId, signal);
          return apiService.updateThread(
            activeThreadId,
            { modelChoices: withPicks(saved.modelChoices ?? {}, picks) },
            signal,
          );
        }).then((updated) => {
          if (waiting.current.get(activeThreadId) !== picks) {
            return;
          }
          waiting.current.delete(activeThreadId);
          if (updated) {
            useAgentChatStore.getState().upsertThread(updated);
          }
        });
        return;
      }

      waiting.current.delete(activeThreadId);
      const next = withPicks(previous, picks);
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
