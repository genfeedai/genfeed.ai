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
import { ConnectorsModalTrail } from '@/features/connectors/modal/connectors-modal-trail.context';
import ConnectorsAgentList from './agent-list';
import { CONNECTORS_AGENT_PARAM } from './connectors-agent.constants';

/**
 * The agents Genfeed connects to as a list; picking one opens its setup
 * steps in place, named in the modal's breadcrumb. The steps are the ones the
 * MCP setup page shows for the same agent: both read `CONNECT_CLIENTS` and
 * `buildConnectSetupGuide`, so they never differ. The pick lives in
 * `?client=<id>` so a link opens on the same agent.
 */
export default function ConnectorsAgentsContent() {
  const pathname = usePathname();
  const { replace } = useRouter();
  const searchParams = useSearchParams();
  const requested = searchParams.get(CONNECTORS_AGENT_PARAM);
  const client = CONNECT_CLIENTS.find((entry) => entry.id === requested);

  const setClient = (id: ConnectClientTabId | null) => {
    const params = new URLSearchParams(searchParams.toString());
    if (id) {
      params.set(CONNECTORS_AGENT_PARAM, id);
    } else {
      params.delete(CONNECTORS_AGENT_PARAM);
    }
    const query = params.toString();
    replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };

  if (!client) {
    return <ConnectorsAgentList onSelect={setClient} />;
  }

  const guide = buildConnectSetupGuide(client.id, {
    connectUrl: `${EnvironmentService.apps.app}${getConnectorsLandingPath('agents')}`,
    mcpUrl: EnvironmentService.mcpEndpoint,
  });

  return (
    <>
      <ConnectorsModalTrail
        onBack={() => setClient(null)}
        trail={[{ label: client.label }]}
      />
      <Card padding={CardPadding.LG}>
        <ConnectSetupGuide guide={guide} />
      </Card>
    </>
  );
}
