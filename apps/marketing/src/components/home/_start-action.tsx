'use client';

import { getAppSignUpUrl } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';

/**
 * The homepage's one call to action: sign up, with the price of the first
 * payment in the label so the click is never a surprise at checkout. The agent
 * connection happens after sign-up, so there is no second button to choose.
 *
 * The label arrives as a string from the server page: a client component that
 * read the home copy itself would ship every language to the browser.
 */
export default function HomeStartAction({
  label,
  trackingName,
}: {
  label: string;
  trackingName: string;
}): React.ReactElement {
  return (
    <ButtonTracked
      asChild
      size={ButtonSize.PUBLIC}
      trackingData={{ action: 'start_signup' }}
      trackingName={trackingName}
      variant={ButtonVariant.DEFAULT}
    >
      <a href={getAppSignUpUrl()}>{label}</a>
    </ButtonTracked>
  );
}
