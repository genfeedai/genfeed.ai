'use client';

import { InlineMessage } from '@ui/primitives/inline-message';
import { OptionSelect } from '@ui/primitives/option-select';
import { useTranslations } from 'next-intl';
import {
  AD_MULTIPLIER_MODELS,
  getAdMultiplierModelName,
} from '@/features/ad-multiplier/ad-multiplier.util';
import type { AdMultiplierModelFieldProps } from '@/features/ad-multiplier/props/ad-multiplier.props';

const AUTOMATIC = 'automatic';

/** The model of the edits: the original's by default, with the reason. */
export default function AdMultiplierModelField({
  modelKey,
  onChange,
  quote,
}: AdMultiplierModelFieldProps) {
  const translate = useTranslations('pages.adMultiplier');
  const model = quote?.model;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{translate('model')}</p>
        {model ? (
          <InlineMessage size="xs" tone="muted">
            {translate(`modelReasons.${model.reason}`, {
              model: getAdMultiplierModelName(model.modelKey),
              resolution: model.resolution,
            })}
          </InlineMessage>
        ) : null}
      </div>
      <OptionSelect
        ariaLabel={translate('model')}
        className="w-48"
        onValueChange={(value) =>
          onChange(value === AUTOMATIC ? undefined : value)
        }
        options={[
          { label: translate('automaticModel'), value: AUTOMATIC },
          ...AD_MULTIPLIER_MODELS.map(({ key, label }) => ({
            isLiteral: true,
            label,
            value: key,
          })),
        ]}
        value={modelKey ?? AUTOMATIC}
      />
    </div>
  );
}
