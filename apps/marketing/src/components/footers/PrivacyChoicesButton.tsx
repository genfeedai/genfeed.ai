'use client';

import { isSaaS } from '@genfeedai/config/deployment';
import { ButtonVariant } from '@genfeedai/contracts';
import { Button } from '@ui/primitives/button';
import { CONSENT_REOPEN_EVENT } from '@ui/shell/consent';
import { getChromeCopy } from '@website-src/i18n/copy/chrome';
import { useMarketingLocale } from '@website-src/i18n/locale-context';
import { useSyncExternalStore } from 'react';

interface PrivacyChoicesButtonProps {
  className?: string;
}

const subscribe = () => () => {};
const getServerSnapshot = () => false;

/** Opens the consent banner again so a visitor can change their answer. */
export default function PrivacyChoicesButton({
  className,
}: PrivacyChoicesButtonProps) {
  const isCloud = useSyncExternalStore(subscribe, isSaaS, getServerSnapshot);
  const copy = getChromeCopy(useMarketingLocale()).footer;

  if (!isCloud) {
    return null;
  }

  return (
    <Button
      className={className}
      onClick={() => window.dispatchEvent(new Event(CONSENT_REOPEN_EVENT))}
      type="button"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      {copy.privacyChoices}
    </Button>
  );
}
