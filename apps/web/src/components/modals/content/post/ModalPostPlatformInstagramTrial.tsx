'use client';

import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import { Label } from '@ui/primitives/label';
import { RadioGroup, RadioGroupItem } from '@ui/primitives/radio-group';
import { useTranslations } from 'next-intl';

type Props = {
  config: IPostPlatformConfig;
  isEnabled: boolean;
  isLoading: boolean;
  updatePlatformConfig: (
    credentialId: string,
    updates: Partial<IPostPlatformConfig>,
  ) => void;
};

const TRIAL_OPTIONS = ['off', 'manual', 'auto'] as const;

/**
 * Publishes a Reel as a Trial Reel: shown to people who do not follow the
 * account until it graduates, by hand in the Instagram app or automatically
 * when it performs well.
 */
export default function ModalPostPlatformInstagramTrial({
  config,
  isEnabled,
  isLoading,
  updatePlatformConfig,
}: Props) {
  const translate = useTranslations('ui.instagramTrialReel');

  function handleChange(value: string) {
    updatePlatformConfig(config.credentialId, {
      trialReel: value === 'manual' || value === 'auto' ? value : undefined,
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{translate('heading')}</p>

      <RadioGroup
        className="space-y-2"
        disabled={!isEnabled || isLoading}
        value={config.trialReel ?? 'off'}
        onValueChange={handleChange}
      >
        {TRIAL_OPTIONS.map((option) => (
          <Label
            className="flex items-center gap-2 cursor-pointer font-normal leading-normal"
            htmlFor={`${config.credentialId}-instagram-trial-${option}`}
            key={option}
          >
            <RadioGroupItem
              id={`${config.credentialId}-instagram-trial-${option}`}
              value={option}
            />
            <span className="text-sm">{translate(option)}</span>
          </Label>
        ))}
      </RadioGroup>
    </div>
  );
}
