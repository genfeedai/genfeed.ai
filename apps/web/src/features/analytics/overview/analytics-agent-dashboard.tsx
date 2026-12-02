'use client';

import { DashboardOpenUIRenderer } from '@genfeedai/agent/components/blocks';
import { useAgentDashboardPersistence } from '@genfeedai/agent/hooks/use-agent-dashboard-persistence';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type {
  AgentUIBlock,
  DashboardPreferenceScope,
  DashboardScopePreferences,
  IUser,
} from '@genfeedai/contracts/interfaces';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';

interface AnalyticsAgentDashboardProps {
  agentBlocks: AgentUIBlock[];
  currentUser: IUser | null;
  disabled?: boolean;
  getLocalSnapshot: () => {
    blocks: AgentUIBlock[];
    isAgentModified: boolean;
  };
  hydrateState: (state: {
    blocks: AgentUIBlock[];
    isAgentModified: boolean;
  }) => void;
  isAgentModified: boolean;
  onResetToDefaults: () => void;
  persistState: (
    userId: string,
    patch: {
      dashboardPreferences: {
        scopes: Record<string, DashboardScopePreferences>;
      };
    },
  ) => Promise<void>;
  scope?: DashboardPreferenceScope;
  updateLocalUser?: (nextScopeState: DashboardScopePreferences) => void;
}

export default function AnalyticsAgentDashboard({
  agentBlocks,
  currentUser,
  disabled = false,
  getLocalSnapshot,
  hydrateState,
  isAgentModified,
  onResetToDefaults,
  persistState,
  scope = 'organization',
  updateLocalUser,
}: AnalyticsAgentDashboardProps) {
  const translate = useTranslations('pages.analytics.overview');

  useAgentDashboardPersistence({
    blocks: agentBlocks,
    currentUser,
    disabled,
    getLocalSnapshot,
    hydrateState,
    isAgentModified,
    persistState,
    scope,
    updateLocalUser,
  });

  if (!isAgentModified || agentBlocks.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="text-sm text-foreground/60">
          {translate('agentCustomizedView')}
        </span>
        <Button
          withWrapper={false}
          size={ButtonSize.XS}
          variant={ButtonVariant.SECONDARY}
          onClick={onResetToDefaults}
        >
          {translate('resetToDefaults')}
        </Button>
      </div>
      <DashboardOpenUIRenderer blocks={agentBlocks} />
    </div>
  );
}
