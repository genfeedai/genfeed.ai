'use client';

import ConsentManager from '@ui/shell/ConsentManager';
import { useTranslations } from 'next-intl';

const PRIVACY_URL = 'https://genfeed.ai/privacy';

/**
 * Beside the sidebar, the card fits its width and sits above its footer, so it
 * covers neither the account buttons there nor the message box in the page.
 */
const SIDEBAR_PLACEMENT = 'md:bottom-36 md:left-5 md:w-64';

/** The consent banner with the app's translated copy. */
export default function AppConsentManager() {
  const translate = useTranslations('ui.consentBanner');

  return (
    <ConsentManager
      className={SIDEBAR_PLACEMENT}
      acceptLabel={translate('acceptLabel')}
      declineLabel={translate('declineLabel')}
      description={translate('description')}
      privacyHref={PRIVACY_URL}
      privacyLabel={translate('privacyLabel')}
      title={translate('title')}
    />
  );
}
