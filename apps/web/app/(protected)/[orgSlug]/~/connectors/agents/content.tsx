'use client';

import { CardPadding } from '@genfeedai/contracts';
import { getConnectorsLandingPath } from '@genfeedai/contracts/constants';
import {
  CONNECT_CLIENTS,
  type ConnectClientTabId,
} from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import { buildConnectSetupGuide } from '@genfeedai/helpers/integrations/connect-genfeed-setup-guide.helper';
import { EnvironmentService } from '@services/core/environment.service';
import Card from '@ui/card/Card';
import ConnectSetupGuide from '@ui/feedback/connect-setup-guide/ConnectSetupGuide';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import ConnectorsAgentList from './agent-list';
import {
  CONNECTORS_AGENT_PARAM,
  DEFAULT_CONNECTORS_AGENT,
} from './connectors-agent.constants';

/**
 * One agent's setup steps, picked from the agent list beside them. The steps
 * are the ones the MCP setup page shows for the same agent: both read
 * `CONNECT_CLIENTS` and `buildConnectSetupGuide`, so they never differ. The
 * pick lives in `?client=<id>` so a link opens on the same agent.
 */
export default function ConnectorsAgentsContent() {
  const pathname = usePathname();
  const { replace } = useRouter();
  const searchParams = useSearchParams();
  const requested = searchParams.get(CONNECTORS_AGENT_PARAM);
  const client: ConnectClientTabId =
    CONNECT_CLIENTS.find((entry) => entry.id === requested)?.id ??
    DEFAULT_CONNECTORS_AGENT;
  const guide = buildConnectSetupGuide(client, {
    connectUrl: `${EnvironmentService.apps.app}${getConnectorsLandingPath('agents')}`,
    mcpUrl: EnvironmentService.mcpEndpoint,
  });

  const selectClient = (id: ConnectClientTabId) => {
    const params = new URLSearchParams(searchParams.toString());
    if (id === DEFAULT_CONNECTORS_AGENT) {
      params.delete(CONNECTORS_AGENT_PARAM);
    } else {
      params.set(CONNECTORS_AGENT_PARAM, id);
    }
    const query = params.toString();
    replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  return (
    <div className="flex flex-col items-start gap-4 md:flex-row">
      <ConnectorsAgentList onSelect={selectClient} selected={client} />
      <Card className="min-w-0 flex-1" padding={CardPadding.LG}>
        <ConnectSetupGuide guide={guide} />
      </Card>
    </div>
  );
}
