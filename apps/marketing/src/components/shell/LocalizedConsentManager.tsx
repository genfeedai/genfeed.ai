'use client';

import ConsentManager from '@ui/shell/ConsentManager';
import { CONSENT_COPY } from '@website-src/i18n/copy/consent';
import { useMarketingLocale } from '@website-src/i18n/locale-context';

/** The consent banner, in the language of the page it appears on. */
export default function LocalizedConsentManager() {
  const copy = CONSENT_COPY[useMarketingLocale()];

  return <ConsentManager {...copy} privacyHref="/privacy" />;
}
