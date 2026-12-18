'use client';

import { isModelStrength } from '@genfeedai/contracts/constants/model-strengths.constant';
import type { AutoModelNoteProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import { useFormatter, useTranslations } from 'next-intl';

/** Why Auto picked the model over the next best one, strongest reason first. */
export default function AutoModelNote({ choice }: AutoModelNoteProps) {
  const translate = useTranslations('ui.generationHarness.autoModel');
  const translateStrength = useTranslations('ui.modelForm.strengths.options');
  const format = useFormatter();
  const strengths = format.list(
    (choice.strengths ?? []).map((strength) =>
      isModelStrength(strength) ? translateStrength(strength) : strength,
    ),
  );

  return (
    <div className="space-y-1">
      <p className="text-xs font-medium text-muted-foreground">
        {translate('title')}
      </p>
      <ul className="space-y-1 text-xs text-muted-foreground">
        {choice.reasons.map((reason) => (
          <li key={reason}>
            {reason === 'priority'
              ? translate(`reasons.priority.${choice.prioritize}`)
              : reason === 'prompt_strength'
                ? translate('reasons.prompt_strength', { strengths })
                : translate(`reasons.${reason}`)}
          </li>
        ))}
      </ul>
    </div>
  );
}
