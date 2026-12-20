import {
  isGenerationChoiceId,
  isGenerationChoiceType,
  isModelChoiceType,
  resolveGenerationChoice,
} from '@genfeedai/contracts/constants';
import type { IModel } from '@genfeedai/contracts/interfaces';
import type { ModelChoiceDialogProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import {
  findModelByKey,
  isTextChoiceType,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import { useTranslations } from 'next-intl';

/** How the current selection reads on a control, and the model it runs today. */
export function useModelChoiceLabel({
  hasImageInput = false,
  models,
  selection,
  type,
}: Pick<
  ModelChoiceDialogProps,
  'hasImageInput' | 'models' | 'selection' | 'type'
>): { costModel?: IModel; isAuto: boolean; label: string } {
  const translate = useTranslations('ui.modelChoice');
  const { choiceId, modelKey } = selection;

  if (isGenerationChoiceType(type) && isGenerationChoiceId(type, choiceId)) {
    return {
      costModel:
        isModelChoiceType(type) && !isTextChoiceType(type)
          ? resolveGenerationChoice(type, choiceId, models, { hasImageInput })
          : undefined,
      isAuto: false,
      label: translate(`names.${choiceId}`),
    };
  }

  const model = findModelByKey(models, modelKey);
  return model
    ? { costModel: model, isAuto: false, label: model.label }
    : {
        isAuto: !modelKey,
        label: modelKey ? translate('choose') : translate('auto'),
      };
}
