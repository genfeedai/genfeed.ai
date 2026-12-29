import { getConnectAccountLandingPath } from '@genfeedai/contracts/constants';
import type { AgentUiAction } from '@genfeedai/contracts/interfaces';

/** The card that lets the person pick any channel to connect. */
export function buildConnectChannelCard(returnTo: string): AgentUiAction {
  return {
    ctas: [
      { href: getConnectAccountLandingPath(), label: 'Open integrations' },
    ],
    data: { isGenericIntegrationPicker: true, returnTo },
    id: `oauth-connect-integrations-${Date.now()}`,
    title: 'Choose an integration',
    type: 'oauth_connect_card',
  };
}
