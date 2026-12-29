import type { AgentClientCommandBlock } from '@data/agent-clients.data';

/** One app of an agent family, cut down to what the picker shows. */
export interface McpConnectClient {
  block?: AgentClientCommandBlock;
  destination?: string;
  destinationLabel?: string;
  instruction: string;
  name: string;
  slug: string;
}

export interface McpConnectFamily {
  clients: readonly McpConnectClient[];
  logo: string;
  name: string;
}

export interface McpConnectProps {
  families: readonly McpConnectFamily[];
}
