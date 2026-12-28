import {
  AGENT_CLIENT_FAMILIES,
  type AgentClient,
  getAgentClient,
} from '@data/agent-clients.data';
import type { McpConnectFamily } from '@props/website/mcp-connect.props';

/** The one thing to paste or run, when the client has one beside the address. */
function commandBlock(client: AgentClient) {
  if (client.installation.command) {
    return {
      label: client.installation.method,
      value: client.installation.command,
    };
  }
  if (client.chatPrompt) {
    return { label: `Paste into ${client.name}`, value: client.chatPrompt };
  }
  if (client.slug === 'claude-code' && client.oauth.primaryCommand) {
    return {
      label: client.installation.method,
      value: client.oauth.primaryCommand,
    };
  }
  return undefined;
}

/**
 * The picker's data, built on the server: importing the agent clients in the
 * browser would ship every language's copy with the page.
 */
export function getMcpConnectFamilies(): McpConnectFamily[] {
  return AGENT_CLIENT_FAMILIES.map((family) => ({
    clients: family.slugs.map((slug) => {
      const client = getAgentClient(slug);
      return {
        block: commandBlock(client),
        destination: client.installation.destination,
        destinationLabel: client.installation.destinationLabel,
        // The page shows the address above the steps, not under them.
        instruction: client.connectInstruction
          .replaceAll('URL below', 'URL above')
          .replaceAll('`', ''),
        name: client.name,
        slug,
      };
    }),
    logo: getAgentClient(family.slugs[0]).logo,
    name: family.name,
  }));
}
