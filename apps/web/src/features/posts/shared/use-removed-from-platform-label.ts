'use client';

import { formatPlatformLabel } from '@genfeedai/contracts';
import { useTranslations } from 'next-intl';

/**
 * Words for a post its network no longer has. Pass no platform when the
 * channels it is gone from are on different ones.
 */
export function useRemovedFromPlatformLabel(): (
  platform?: string | null,
) => string {
  const translate = useTranslations('ui.postDetailInspector');

  return (platform) => {
    const platformLabel = formatPlatformLabel(platform);
    return platformLabel
      ? translate('removed.title', { platform: platformLabel })
      : translate('removed.titleGeneric');
  };
}
