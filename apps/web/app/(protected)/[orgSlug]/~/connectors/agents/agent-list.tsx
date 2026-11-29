'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import {
  CONNECT_CLIENTS,
  type ConnectClientTabId,
} from '@genfeedai/helpers/integrations/connect-genfeed-clients.helper';
import {
  ConversationSidebarSearch,
  ConversationSidebarSection,
  conversationSidebarRowClassName,
} from '@genfeedai/ui';
import { cn } from '@helpers/formatting/cn/cn.util';
import ConnectClientMarks from '@ui/feedback/connect-client-marks/ConnectClientMarks';
import { Button } from '@ui/primitives/button';
import { Bot, SquareTerminal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

/** Clients without an application mark get a generic icon. */
const FALLBACK_ICONS: Partial<
  Record<ConnectClientTabId, typeof Bot | typeof SquareTerminal>
> = {
  'agent-prompt': SquareTerminal,
  'other-clients': Bot,
};

interface ConnectorsAgentListProps {
  selected: ConnectClientTabId;
  onSelect: (id: ConnectClientTabId) => void;
}

/**
 * The second column of the Agents page, built like the Messages inbox list: a
 * search field, then one row per agent. The list is the same
 * `CONNECT_CLIENTS` the MCP setup page tabs read.
 */
export default function ConnectorsAgentList({
  selected,
  onSelect,
}: ConnectorsAgentListProps) {
  const translate = useTranslations('pages.connectors');
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const rows = CONNECT_CLIENTS.filter(
    (client) =>
      query === '' ||
      `${client.label} ${client.summary}`.toLowerCase().includes(query),
  );

  return (
    <div className="flex w-full shrink-0 flex-col rounded border border-border py-3 md:w-[20rem]">
      <ConversationSidebarSearch
        ariaLabel={translate('agentsSearchLabel')}
        onChange={setSearch}
        placeholder={translate('agentsSearchPlaceholder')}
        value={search}
      />
      <ConversationSidebarSection
        count={rows.length}
        label={translate('agentsSectionLabel')}
      >
        {rows.map((client) => {
          const Fallback = FALLBACK_ICONS[client.id];
          const isSelected = client.id === selected;

          return (
            <Button
              aria-pressed={isSelected}
              ariaLabel={client.label}
              className={cn(
                conversationSidebarRowClassName({ isSelected }),
                'flex items-start gap-2.5 px-2.5 py-2 text-left normal-case',
              )}
              key={client.id}
              onClick={() => onSelect(client.id)}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              <span className="mt-0.5">
                {client.marks.length > 0 ? (
                  <ConnectClientMarks marks={client.marks} />
                ) : Fallback ? (
                  <Fallback
                    aria-hidden="true"
                    className="size-5 text-muted-foreground"
                  />
                ) : null}
              </span>
              <span className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{client.label}</span>
                <span className="text-xs text-muted-foreground">
                  {client.summary}
                </span>
              </span>
            </Button>
          );
        })}
        {rows.length === 0 ? (
          <p className="px-2.5 py-4 text-sm text-muted-foreground">
            {translate('agentsNoMatch', { search })}
          </p>
        ) : null}
      </ConversationSidebarSection>
    </div>
  );
}
