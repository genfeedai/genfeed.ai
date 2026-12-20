import { useAgentModelChoices } from '@genfeedai/agent/hooks/use-agent-model-choices';
import type { AgentThreadUpdateFailure } from '@genfeedai/agent/hooks/use-agent-thread-update';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import {
  type GenerationModelChoice,
  NO_MODEL_CHOICE,
  resolveGenerationModelStart,
} from '@genfeedai/agent/utils/generation-model-choice.util';
import { useIsChoosingModels } from '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models';
import type {
  GenerationChoiceType,
  ModelChoiceSelection,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useCallback, useState } from 'react';

interface UseGenerationModelChoiceParams {
  apiService: AgentApiService;
  generationType: GenerationChoiceType;
  /** Off once the card has started: the full run has to match its pilot. */
  isFollowingConversation: boolean;
  requestedModel: string | undefined;
}

export interface GenerationModelChoiceState {
  clearModelChoice: () => void;
  modelChoice: GenerationModelChoice;
  modelChoiceFailure: AgentThreadUpdateFailure | null;
  pickModelChoice: (selection: ModelChoiceSelection) => void;
  /** Runs this card on a result; the conversation keeps its own choice. */
  setCardChoice: (choiceId: string) => void;
}

/**
 * What a generation card runs on. It follows the conversation's choice for its
 * type until it starts; a pick made on the card is saved to the conversation.
 */
export function useGenerationModelChoice({
  apiService,
  generationType,
  isFollowingConversation,
  requestedModel,
}: UseGenerationModelChoiceParams): GenerationModelChoiceState {
  const { modelChoices, onModelChoiceChange, updateFailure } =
    useAgentModelChoices({ apiService });
  const isChoosingModels = useIsChoosingModels();
  // A choice nobody can see or change any more must not decide the model.
  const conversationChoice = isChoosingModels
    ? modelChoices[generationType]
    : undefined;
  const [hasPickedAuto, setHasPickedAuto] = useState(false);
  const [modelChoice, setModelChoice] = useState(() =>
    resolveGenerationModelStart({ conversationChoice, requestedModel }),
  );

  useResetOnChange(
    [
      conversationChoice,
      hasPickedAuto,
      requestedModel,
      isFollowingConversation,
    ],
    () => {
      if (isFollowingConversation) {
        setModelChoice(
          resolveGenerationModelStart({
            conversationChoice,
            hasPickedAuto,
            requestedModel,
          }),
        );
      }
    },
  );

  const clearModelChoice = useCallback(
    () => setModelChoice(NO_MODEL_CHOICE),
    [],
  );

  const pickModelChoice = useCallback(
    (selection: ModelChoiceSelection) => {
      const isAuto = !selection.choiceId && !selection.modelKey;
      setHasPickedAuto(isAuto);
      setModelChoice(
        resolveGenerationModelStart({
          conversationChoice: selection,
          hasPickedAuto: isAuto,
          requestedModel: undefined,
        }),
      );
      onModelChoiceChange(generationType, selection);
    },
    [generationType, onModelChoiceChange],
  );

  const setCardChoice = useCallback(
    (choiceId: string) =>
      setModelChoice(
        resolveGenerationModelStart({
          conversationChoice: { choiceId, modelKey: '' },
          requestedModel: undefined,
        }),
      ),
    [],
  );

  return {
    clearModelChoice,
    modelChoice,
    modelChoiceFailure: updateFailure,
    pickModelChoice,
    setCardChoice,
  };
}
