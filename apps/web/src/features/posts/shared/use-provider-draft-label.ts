'use client';

import { CredentialPlatform, formatPlatformLabel } from '@genfeedai/contracts';
import { useTranslations } from 'next-intl';

/**
 * Words for a target the provider holds as a draft: delivered, but not public
 * until the person publishes it there. TikTok calls that its Inbox. Pass no
 * platform when the targets are on different ones.
 */
export function useProviderDraftLabel(): (platform?: string | null) => string {
  const translate = useTranslations('ui.postDetailInspector');

  return (platform) => {
    if (platform === CredentialPlatform.TIKTOK) {
      return translate('tiktokInboxDelivered');
    }
    const platformLabel = formatPlatformLabel(platform);
    return platformLabel
      ? translate('providerDraft', { platform: platformLabel })
      : translate('providerDraftGeneric');
  };
}
