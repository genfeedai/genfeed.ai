'use client';

import { CardPadding } from '@genfeedai/contracts';
import {
  CONNECTORS_AGENT_PARAM,
  getSettingsLandingPath,
} from '@genfeedai/contracts/constants';
import {
  CONNECT_CLIENTS,
  type ConnectClientTabId,
} from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import { buildConnectSetupGuide } from '@genfeedai/helpers/integrations/connect-genfeed-setup-guide.helper';
import { EnvironmentService } from '@services/core/environment.service';
import Card from '@ui/card/Card';
import ConnectSetupGuide from '@ui/feedback/connect-setup-guide/ConnectSetupGuide';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { SettingsModalTrail } from '@/features/settings/modal/settings-modal-trail.context';
import ConnectorsAgentList from './agent-list';
import AgentWakeSection from './agent-wake-section';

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
    return (
      <div className="flex flex-col gap-6">
        <ConnectorsAgentList onSelect={setClient} />
        <AgentWakeSection />
      </div>
    );
  }

  const guide = buildConnectSetupGuide(client.id, {
    connectUrl: `${EnvironmentService.apps.app}${getSettingsLandingPath('organization/agent-connections')}`,
    mcpUrl: EnvironmentService.mcpEndpoint,
  });

  return (
    <>
      <SettingsModalTrail
        onBack={() => setClient(null)}
        trail={[{ label: client.label }]}
      />
      <Card padding={CardPadding.LG}>
        <ConnectSetupGuide guide={guide} />
      </Card>
    </>
  );
}
