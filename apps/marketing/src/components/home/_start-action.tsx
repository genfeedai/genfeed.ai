'use client';

import { getAppSignUpUrl } from '@data/app-links';
import { FIRST_PAYMENT_PRICE } from '@data/first-payment';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';

/**
 * The homepage's one call to action: sign up, with the price of the first
 * payment in the label so the click is never a surprise at checkout. The agent
 * connection happens after sign-up, so there is no second button to choose.
 */
export default function HomeStartAction({
  locale = DEFAULT_MARKETING_LOCALE,
  trackingName,
}: {
  locale?: MarketingLocale;
  trackingName: string;
}): React.ReactElement {
  const { hero } = getHomeCopy(locale);

  return (
    <ButtonTracked
      asChild
      size={ButtonSize.PUBLIC}
      trackingData={{ action: 'start_signup' }}
      trackingName={trackingName}
      variant={ButtonVariant.DEFAULT}
    >
      <a href={getAppSignUpUrl()}>{hero.start(FIRST_PAYMENT_PRICE)}</a>
    </ButtonTracked>
  );
}
