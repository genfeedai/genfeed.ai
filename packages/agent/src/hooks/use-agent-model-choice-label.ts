import type { AgentChoiceModels } from '@genfeedai/agent/hooks/use-agent-choice-models';
import type {
  GenerationChoiceType,
  ModelChoiceSelection,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import { useModelChoiceLabel } from '@ui/dropdowns/model-selector/useModelChoiceLabel';
import { useTranslations } from 'next-intl';

export const AUTO_SELECTION: ModelChoiceSelection = {
  choiceId: '',
  modelKey: '',
};

/** How one type's pick reads in a row. An exact model has no name until its list loads. */
export function useAgentModelChoiceLabel({
  choiceModels,
  selection,
  type,
}: {
  choiceModels: AgentChoiceModels;
  selection: ModelChoiceSelection;
  type: GenerationChoiceType;
}): { isAuto: boolean; label: string } {
  const translate = useTranslations('ui.modelChoice');
  const { isAuto, label } = useModelChoiceLabel({
    models: choiceModels.models,
    selection,
    type,
  });
  const isUnnamedModel =
    Boolean(selection.modelKey) &&
    (choiceModels.isLoading || choiceModels.hasError);

  return {
    isAuto,
    label: isUnnamedModel ? translate('specificModelShort') : label,
  };
}
