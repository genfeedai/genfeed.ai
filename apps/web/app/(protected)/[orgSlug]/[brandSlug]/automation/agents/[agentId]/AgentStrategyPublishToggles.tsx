'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import { Switch } from '@ui/primitives/switch';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import type {
  AgentStrategyPublishPolicyUpdate,
  AgentStrategyPublishTogglesProps,
} from '@/features/automation/props/agent-strategy-publish-toggles.props';
import {
  approvalsToGraduateChoices,
  buildPlatformApprovalProgress,
  readApprovalsToGraduate,
} from './agent-publish-progress.helper';
import { useSaveAgentSettings } from './use-save-agent-settings';

/**
 * Earned auto-publish (#7338): the member opts the agent in and picks how many
 * pristine approvals a platform needs. Each platform then graduates on its own
 * streak; the server records graduation, these rows only show it.
 */
export default function AgentStrategyPublishToggles({
  agentId,
  onSaved,
  strategy,
}: AgentStrategyPublishTogglesProps) {
  const translate = useTranslations('pages.automation.agentDetail.publishing');
  const { isSaving, pending, save } =
    useSaveAgentSettings<AgentStrategyPublishPolicyUpdate>({
      agentId,
      errorMessage: translate('saveError'),
      onSaved,
      savedMessage: translate('saved'),
      toInput: (publishPolicy) => ({ publishPolicy }),
    });
  const policy = { ...strategy.publishPolicy, ...pending };
  const isAutoPublishEnabled = policy.autoPublishEnabled === true;
  const requiredApprovals = readApprovalsToGraduate(
    policy.autoPublishAfterApprovals,
  );
  const progress = buildPlatformApprovalProgress(
    strategy.platforms ?? [],
    strategy.publishPolicy?.platformStates,
  );

  return (
    <SettingsSection title={translate('title')}>
      <SettingsRow
        description={translate('enableHelp')}
        label={translate('enable')}
      >
        <Switch
          aria-label={translate('enable')}
          data-agent-confirm={translate('confirm')}
          isChecked={isAutoPublishEnabled}
          isDisabled={isSaving}
          onCheckedChange={(checked) =>
            void save({ autoPublishEnabled: checked })
          }
        />
      </SettingsRow>
      <SettingsRow
        description={translate('thresholdHelp')}
        htmlFor="agent-approvals-needed"
        label={translate('threshold')}
      >
        <Select
          disabled={isSaving}
          onValueChange={(value) =>
            void save({ autoPublishAfterApprovals: Number(value) })
          }
          value={String(requiredApprovals)}
        >
          <SelectTrigger className="w-full" id="agent-approvals-needed">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {approvalsToGraduateChoices(requiredApprovals).map((choice) => (
              <SelectItem key={choice} value={String(choice)}>
                {choice}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      {progress.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {translate('choosePlatform')}
        </p>
      ) : (
        progress.map((row) => (
          <SettingsRow
            description={translate(
              isAutoPublishEnabled && row.isGraduated
                ? 'graduated'
                : 'reviewRequired',
            )}
            key={row.platform}
            label={row.label}
          >
            <span className="text-sm text-muted-foreground tabular-nums">
              {translate('approvalStreak', {
                count: row.approvalStreak,
                requiredApprovals,
              })}
            </span>
          </SettingsRow>
        ))
      )}
    </SettingsSection>
  );
}
