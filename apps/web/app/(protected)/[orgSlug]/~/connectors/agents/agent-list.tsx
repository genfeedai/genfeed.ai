'use client';

import {
  CONNECT_CLIENTS,
  type ConnectClientTabId,
} from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import type { ConnectorsAgentListProps } from '@genfeedai/props/pages/connectors-agent-list.props';
import ConnectClientMarks from '@ui/feedback/connect-client-marks/ConnectClientMarks';
import { ListRow, ListRowFrame } from '@ui/lists/list-row/ListRow';
import { Bot, SquareTerminal } from 'lucide-react';
import type { ReactElement } from 'react';

/** Clients without an application mark get a generic icon. */
const FALLBACK_ICONS: Partial<
  Record<ConnectClientTabId, typeof Bot | typeof SquareTerminal>
> = {
  'agent-prompt': SquareTerminal,
  'other-clients': Bot,
};

function ConnectorsAgentMark({
  id,
}: {
  id: ConnectClientTabId;
}): ReactElement | null {
  const client = CONNECT_CLIENTS.find((entry) => entry.id === id);
  const Fallback = FALLBACK_ICONS[id];

  if (client && client.marks.length > 0) {
    return <ConnectClientMarks marks={client.marks} />;
  }
  return Fallback ? (
    <Fallback aria-hidden="true" className="size-5 text-muted-foreground" />
  ) : null;
}

/**
 * Every agent Genfeed connects to, as a bordered list: an agent is something
 * you can set up, not a record, so it is never a table. A row opens that
 * agent's setup steps in place. The list is the same `CONNECT_CLIENTS` the
 * MCP setup page reads.
 */
export default function ConnectorsAgentList({
  onSelect,
}: ConnectorsAgentListProps) {
  return (
    <ListRowFrame data-testid="connectors-agent-list">
      {CONNECT_CLIENTS.map((client) => (
        <ListRow
          ariaLabel={client.label}
          density="compact"
          description={client.summary}
          key={client.id}
          leading={
            <span className="mt-0.5">
              <ConnectorsAgentMark id={client.id} />
            </span>
          }
          onClick={() => onSelect(client.id)}
          title={client.label}
        />
      ))}
    </ListRowFrame>
  );
}
