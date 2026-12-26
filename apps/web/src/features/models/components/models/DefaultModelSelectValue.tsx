import ModelSelectValue from '@ui/models/ModelSelectValue';
import { useDefaultModelChoices } from '@/features/models/hooks/useDefaultModelChoices';
import type { DefaultModelSelectValueProps } from '@/features/models/props/default-model-choices.props';

/** What a default-model setting is saved as, with the logo of its model. */
export default function DefaultModelSelectValue({
  placeholder,
  savedKey,
  ...scope
}: DefaultModelSelectValueProps) {
  const { getSavedLabel, getSavedModelKey } = useDefaultModelChoices();

  return (
    <ModelSelectValue
      modelKey={getSavedModelKey(scope, savedKey)}
      placeholder={placeholder}
    >
      {getSavedLabel(scope, savedKey)}
    </ModelSelectValue>
  );
}
