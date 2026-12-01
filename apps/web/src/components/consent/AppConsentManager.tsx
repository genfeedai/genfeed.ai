'use client';

import ConsentManager from '@ui/shell/ConsentManager';
import { useTranslations } from 'next-intl';

const PRIVACY_URL = 'https://genfeed.ai/privacy';

/** The consent banner with the app's translated copy. */
export default function AppConsentManager() {
  const translate = useTranslations('ui.consentBanner');

  return (
    <ConsentManager
      acceptLabel={translate('acceptLabel')}
      declineLabel={translate('declineLabel')}
      description={translate('description')}
      privacyHref={PRIVACY_URL}
      privacyLabel={translate('privacyLabel')}
      title={translate('title')}
    />
  );
}
