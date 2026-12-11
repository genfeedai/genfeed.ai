import {
  MODEL_STRENGTHS,
  type ModelStrength,
} from '@genfeedai/contracts/constants';
import { Checkbox } from '@ui/primitives/checkbox';
import { useTranslations } from 'next-intl';

interface ModelStrengthsFieldProps {
  isDisabled?: boolean;
  onToggle: (strength: ModelStrength, isSelected: boolean) => void;
  /** Strengths the model has now, from the provider or an earlier edit. */
  selected: readonly string[];
}

/** What a model is best at; Auto routing matches prompts against this list. */
export default function ModelStrengthsField({
  isDisabled = false,
  onToggle,
  selected,
}: ModelStrengthsFieldProps) {
  const translate = useTranslations('ui.modelForm.strengths');

  return (
    <fieldset className="flex flex-col gap-2" disabled={isDisabled}>
      <legend className="text-sm font-medium">{translate('label')}</legend>
      <div className="grid grid-cols-2 gap-2">
        {MODEL_STRENGTHS.map((strength) => (
          <Checkbox
            key={strength}
            name={`strength-${strength}`}
            label={translate(`options.${strength}`)}
            isChecked={selected.includes(strength)}
            onChange={(event) => onToggle(strength, event.target.checked)}
            isDisabled={isDisabled}
          />
        ))}
      </div>
      <p className="text-xs text-foreground/70">{translate('help')}</p>
    </fieldset>
  );
}
