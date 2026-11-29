import type { ConnectClientTabId } from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';

/** The query parameter that picks the agent on the Agents page. */
export const CONNECTORS_AGENT_PARAM = 'client';

/** The agent the Agents page opens on, as the MCP setup page does. */
export const DEFAULT_CONNECTORS_AGENT: ConnectClientTabId = 'claude';
