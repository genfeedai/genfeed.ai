import {
  DEFAULT_MODEL_CHOICE_TYPES,
  type GenerationChoiceType,
  isSavedChoice,
  isWritingChoiceType,
  readSavedChoice,
  resolveWritingChoiceModelKey,
  toSavedChoice,
} from '@genfeedai/contracts/constants';
import { getModelChoiceRows } from '@ui/dropdowns/model-selector/model-selector.utils';
import { useTranslations } from 'next-intl';
import type {
  DefaultModelChoiceOption,
  DefaultModelChoiceScope,
} from '@/features/models/props/default-model-choices.props';

function getChoiceType(field: string): GenerationChoiceType | undefined {
  return Object.entries(DEFAULT_MODEL_CHOICE_TYPES).find(
    ([choiceField]) => choiceField === field,
  )?.[1];
}

/** The results a default-model setting can be saved as, named for its menu. */
export function useDefaultModelChoices(): {
  getChoiceOptions: (
    scope: DefaultModelChoiceScope,
  ) => DefaultModelChoiceOption[];
  getSavedLabel: (
    scope: DefaultModelChoiceScope,
    savedKey: string,
  ) => string | undefined;
  getSavedModelKey: (
    scope: DefaultModelChoiceScope,
    savedKey: string,
  ) => string | undefined;
} {
  const translate = useTranslations('ui.modelChoice');

  const getChoiceOptions = ({
    field,
    models = [],
    options,
  }: DefaultModelChoiceScope): DefaultModelChoiceOption[] => {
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
      .map(({ id, modelKey, modelLabel }) => ({
        label: translate('savedChoice', {
          choice: translate(`names.${id}`),
          model: modelLabel,
        }),
        modelKey,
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

  /** The model behind a saved result, or the saved model itself. */
  const getSavedModelKey = (
    scope: DefaultModelChoiceScope,
    savedKey: string,
  ): string | undefined =>
    isSavedChoice(savedKey)
      ? getChoiceOptions(scope).find(({ value }) => value === savedKey)
          ?.modelKey
      : savedKey || undefined;

  return { getChoiceOptions, getSavedLabel, getSavedModelKey };
}
