import {
  DEFAULT_MODEL_CHOICE_TYPES,
  type GenerationChoiceType,
  isWritingChoiceType,
  readSavedChoice,
  resolveWritingChoiceModelKey,
  toSavedChoice,
} from '@genfeedai/contracts/constants';
import type { IFieldOption } from '@genfeedai/contracts/interfaces';
import { getModelChoiceRows } from '@ui/dropdowns/model-selector/model-selector.utils';
import { useTranslations } from 'next-intl';
import type { DefaultModelChoiceScope } from '@/features/models/props/default-model-choices.props';

function getChoiceType(field: string): GenerationChoiceType | undefined {
  return Object.entries(DEFAULT_MODEL_CHOICE_TYPES).find(
    ([choiceField]) => choiceField === field,
  )?.[1];
}

/** The results a default-model setting can be saved as, named for its menu. */
export function useDefaultModelChoices(): {
  getChoiceOptions: (scope: DefaultModelChoiceScope) => IFieldOption[];
  getSavedLabel: (
    scope: DefaultModelChoiceScope,
    savedKey: string,
  ) => string | undefined;
} {
  const translate = useTranslations('ui.modelChoice');

  const getChoiceOptions = ({
    field,
    models = [],
    options,
  }: DefaultModelChoiceScope): IFieldOption[] => {
    const type = getChoiceType(field);
    if (!type) {
      return [];
    }
    return getModelChoiceRows({
      creditsAvailable: null,
      hasImageInput: field === 'defaultImageToVideoModel',
      models,
      type,
    })
      .filter(
        ({ id }) =>
          !isWritingChoiceType(type) ||
          options.some(
            ({ value }) => value === resolveWritingChoiceModelKey(id),
          ),
      )
      .map(({ id, modelLabel }) => ({
        label: translate('savedChoice', {
          choice: translate(`names.${id}`),
          model: modelLabel,
        }),
        value: toSavedChoice(id),
      }));
  };

  /** A result no model serves here still reads as its name, never as a key. */
  const getSavedLabel = (
    scope: DefaultModelChoiceScope,
    savedKey: string,
  ): string | undefined => {
    const listed = [...getChoiceOptions(scope), ...scope.options].find(
      ({ value }) => value === savedKey,
    );
    const type = getChoiceType(scope.field);
    const choiceId = type ? readSavedChoice(type, savedKey) : undefined;
    return listed?.label ?? (choiceId && translate(`names.${choiceId}`));
  };

  return { getChoiceOptions, getSavedLabel };
}
