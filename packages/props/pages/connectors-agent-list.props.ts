import type { ConnectClientTabId } from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';

export interface ConnectorsAgentListProps {
  /** Called with the agent the person picked. */
  onSelect: (id: ConnectClientTabId) => void;
  /** The agent whose steps the page shows. */
  selected: ConnectClientTabId;
}
