'use client';

import type { IPostPlatformConfig } from '@genfeedai/contracts/interfaces';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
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

      <OptionTileGroup
        ariaLabel={translate('heading')}
        columns={1}
        isDisabled={!isEnabled || isLoading}
        onValueChange={handleChange}
        value={config.trialReel ?? 'off'}
      >
        {TRIAL_OPTIONS.map((option) => (
          <OptionTile
            key={option}
            size="sm"
            title={translate(option)}
            value={option}
          />
        ))}
      </OptionTileGroup>
    </div>
  );
}
