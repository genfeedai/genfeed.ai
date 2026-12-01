'use client';

import ConsentManager from '@ui/shell/ConsentManager';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import { useMarketingLocale } from '@website-src/i18n/locale-context';

/** The consent banner, in the language of the page it appears on. */
export default function LocalizedConsentManager() {
  const copy = getChromeCopy(useMarketingLocale()).consent;

  return <ConsentManager {...copy} privacyHref="/privacy" />;
}
