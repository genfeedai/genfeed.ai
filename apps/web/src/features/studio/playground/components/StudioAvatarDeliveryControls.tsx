'use client';

import {
  AVATAR_DELIVERIES,
  AVATAR_VIDEO_ASPECT_RATIOS,
  DEFAULT_AVATAR_DELIVERY,
  HEYGEN_AVATAR_6_DEFAULT_RESOLUTION,
  isAvatarDelivery,
  resolveAvatarVideoAspectRatio,
} from '@genfeedai/contracts/constants';
import { InlineMessage } from '@ui/primitives/inline-message';
import PromptBarCompactSelect from '@ui/prompt-bars/components/toolbar/PromptBarCompactSelect';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { hasStudioAvatar6Controls } from '@/features/studio/playground/utils/studio-avatar-request';
import { getStudioResolutions } from '@/features/studio/playground/utils/studio-playground-settings';
import type { StudioAvatarDeliveryControlsProps } from '@/features/studio/props/studio-playground-composer.props';

/** How the avatar speaks, and the size and shape of the finished video. */
export default function StudioAvatarDeliveryControls({
  modelKey,
  onSettingsChange,
  settings,
}: StudioAvatarDeliveryControlsProps): ReactElement {
  const translate = useTranslations('pages.studioPlayground.avatarDelivery');
  const hasAvatar6Controls = hasStudioAvatar6Controls(settings, modelKey);

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <PromptBarCompactSelect
        ariaLabel={translate('delivery')}
        icon="intent"
        isDisabled={!hasAvatar6Controls}
        onChange={(value) => {
          if (isAvatarDelivery(value))
            onSettingsChange({ avatarDelivery: value });
        }}
        options={AVATAR_DELIVERIES.map((value) => ({
          label: translate(`options.${value}`),
          value,
        }))}
        value={
          hasAvatar6Controls
            ? (settings.avatarDelivery ?? DEFAULT_AVATAR_DELIVERY)
            : DEFAULT_AVATAR_DELIVERY
        }
      />
      <PromptBarCompactSelect
        ariaLabel={translate('resolution')}
        icon="output"
        isDisabled={!hasAvatar6Controls}
        onChange={(resolution) => onSettingsChange({ resolution })}
        options={getStudioResolutions('avatar').map(({ label, value }) => ({
          label,
          value,
        }))}
        value={
          hasAvatar6Controls && settings.resolution === '2k'
            ? '2k'
            : HEYGEN_AVATAR_6_DEFAULT_RESOLUTION
        }
      />
      <PromptBarCompactSelect
        ariaLabel={translate('aspectRatio')}
        icon="aspectRatio"
        onChange={(aspectRatio) => onSettingsChange({ aspectRatio })}
        options={AVATAR_VIDEO_ASPECT_RATIOS.map((value) => ({
          label: value,
          value,
        }))}
        value={resolveAvatarVideoAspectRatio({
          aspectRatio: settings.aspectRatio,
        })}
      />
      {hasAvatar6Controls ? null : (
        <InlineMessage size="xs" tone="muted">
          {translate('needsAvatar6')}
        </InlineMessage>
      )}
    </div>
  );
}
