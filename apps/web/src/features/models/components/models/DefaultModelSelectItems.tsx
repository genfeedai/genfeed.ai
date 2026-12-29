import ModelSelectItem from '@ui/models/ModelSelectItem';
import {
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
} from '@ui/primitives/select';
import { useTranslations } from 'next-intl';
import TextModelSelectItems from '@/features/models/components/models/TextModelSelectItems';
import { useDefaultModelChoices } from '@/features/models/hooks/useDefaultModelChoices';
import type { DefaultModelSelectItemsProps } from '@/features/models/props/default-model-choices.props';

/**
 * What a default-model setting can be saved as. The results come first: they
 * follow Genfeed's updates, while an exact model stays what it is.
 */
export default function DefaultModelSelectItems({
  savedKey,
  ...scope
}: DefaultModelSelectItemsProps) {
  const translate = useTranslations('ui.modelChoice');
  const { getChoiceOptions, getSavedLabel } = useDefaultModelChoices();
  const choices = getChoiceOptions(scope);
  const savedLabel = getSavedLabel(scope, savedKey);
  const isSavedListed = [...choices, ...scope.options].some(
    ({ value }) => value === savedKey,
  );
  if (savedLabel && !isSavedListed) {
    choices.push({ label: savedLabel, value: savedKey });
  }
  const exactModels = (
    <TextModelSelectItems
      options={scope.options}
      savedKey={savedLabel ? '' : savedKey}
    />
  );

  if (choices.length === 0) {
    return exactModels;
  }

  return (
    <>
      <SelectGroup>
        <SelectLabel>{translate('recommended')}</SelectLabel>
        {choices.map(({ label, modelKey, value }) =>
          modelKey ? (
            <ModelSelectItem key={value} modelKey={modelKey} value={value}>
              {label}
            </ModelSelectItem>
          ) : (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ),
        )}
      </SelectGroup>
      <SelectSeparator />
      <SelectGroup>
        <SelectLabel>{translate('specificModelShort')}</SelectLabel>
        {exactModels}
      </SelectGroup>
    </>
  );
}
