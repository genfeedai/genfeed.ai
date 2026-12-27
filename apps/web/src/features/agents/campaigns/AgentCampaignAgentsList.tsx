'use client';

import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentStrategy } from '@services/automation/agent-strategies.service';
import { ListRow } from '@ui/lists/list-row/ListRow';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

type Props = {
  agentIds: string[];
  isLoading?: boolean;
  strategies: AgentStrategy[];
};

export default function AgentCampaignAgentsList({
  agentIds,
  isLoading = false,
  strategies,
}: Props) {
  const translate = useTranslations('common.agentCampaign');
  const { href } = useOrgUrl();
  const strategiesById = new Map(
    strategies.map((strategy) => [strategy.id, strategy]),
  );

  return (
    <div className="bg-card p-4 shadow-border">
      <h3 className="mb-4 text-lg font-semibold">
        {translate('agents.title', { count: agentIds.length })}
      </h3>
      {agentIds.length === 0 ? (
        <p className="text-foreground/50">{translate('agents.noneAssigned')}</p>
      ) : isLoading ? (
        <p className="text-sm text-muted-foreground">
          {translate('agents.loadingDetails')}
        </p>
      ) : (
        <div className="space-y-2">
          {agentIds.map((agentId) => {
            const strategy = strategiesById.get(agentId);

            return (
              <ListRow
                key={agentId}
                density="compact"
                title={
                  strategy ? (
                    <Link
                      className="hover:underline"
                      href={href(
                        `${APP_ROUTES.AUTOMATION.AGENTS}/${strategy.id}`,
                      )}
                    >
                      {strategy.label}
                    </Link>
                  ) : (
                    translate('agents.unavailable')
                  )
                }
                meta={
                  strategy?.agentType ?? translate('agents.unavailableRole')
                }
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
