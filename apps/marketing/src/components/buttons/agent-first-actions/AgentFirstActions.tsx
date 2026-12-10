'use client';

import { getAppSignUpUrl, SIGN_UP_LABEL } from '@data/app-links';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { AgentFirstActionsProps } from '@props/website/agent-first-actions.props';
import ConnectAgentButton from '@web-components/buttons/connect-agent/ConnectAgentButton';
import ButtonTracked from '@web-components/buttons/tracked/ButtonTracked';

/*
  The product pages sell one path: point the agent you already use at Genfeed,
  then open the app for the review and publishing side. The app is the
  quieter path, so it is a link beside the button, not a second button. Sales demos are not a
  path; a call exists only for done-with-you work, on the services pages.
*/
export default function AgentFirstActions({
  connectAgentLabel = 'Connect Agent',
  signUpHref = getAppSignUpUrl(),
  signUpLabel = SIGN_UP_LABEL,
  trackingName,
}: AgentFirstActionsProps): React.ReactElement {
  return (
    <>
      <ConnectAgentButton
        hasAgentLogos
        label={connectAgentLabel}
        trackingName={trackingName}
      />
      <ButtonTracked
        asChild
        size={ButtonSize.PUBLIC}
        trackingData={{ action: 'start_signup' }}
        trackingName={trackingName}
        variant={ButtonVariant.LINK}
      >
        <a href={signUpHref}>{signUpLabel}</a>
      </ButtonTracked>
    </>
  );
}
