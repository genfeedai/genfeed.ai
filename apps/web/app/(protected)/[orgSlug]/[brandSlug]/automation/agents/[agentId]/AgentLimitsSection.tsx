import { useBrand } from '@contexts/user/brand-context/brand-context';
import { AgentRunFrequency } from '@genfeedai/contracts';
import {
  resolveAgentPublishingCeiling,
  resolveAgentSpendLimits,
} from '@genfeedai/contracts/constants';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { useTranslations } from 'next-intl';
import {
  dailySpendChoices,
  formatCreditsAsDollars,
  weeklySpendChoices,
} from '@/features/agents/limit-share.helper';
import type {
  AgentLimitsSectionProps,
  AgentLimitsUpdate,
} from '@/features/automation/props/agent-limits-section.props';
import { describeRunFrequency } from '../../scheduled/scheduled-presentation';
import AgentPostsPerWeekRow from './AgentPostsPerWeekRow';
import { useSaveAgentSettings } from './use-save-agent-settings';

/** The limits the server holds this agent to, each changed in place. */
export default function AgentLimitsSection({
  agentId,
  hasOwnCadence,
  onSaved,
  strategy,
}: AgentLimitsSectionProps) {
  const translate = useTranslations('pages.automation.agentDetail.limits');
  const schedule = useTranslations('pages.automation.scheduled');
  const { settings } = useBrand();
  const { isSaving, pending, save } = useSaveAgentSettings<AgentLimitsUpdate>({
    agentId,
    errorMessage: translate('saveError'),
    onSaved,
    savedMessage: translate('saved'),
    toInput: (update) => update,
  });
  const { postsPerWeek, publishingCeilingPerWeek, readyDraftReserve } =
    strategy;
  const videosPerDay = strategy.videosPerDay ?? 0;
  const runFrequency = pending?.runFrequency ?? strategy.runFrequency;
  const daily = pending?.dailyCreditBudget ?? strategy.dailyCreditBudget;
  const weekly = pending?.weeklyCreditBudget ?? strategy.weeklyCreditBudget;
  const agentCap =
    settings?.agentPolicy?.creditGovernance?.agentDailyCreditCap ?? null;
  const limits = resolveAgentSpendLimits({
    dailyCreditBudget: daily,
    organizationAgentDailyCap: agentCap,
    weeklyCreditBudget: weekly,
  });
  const isCapped = agentCap !== null && (daily <= 0 || agentCap < daily);
  const ceiling = resolveAgentPublishingCeiling(
    videosPerDay,
    publishingCeilingPerWeek,
  );
  const weeklyLabel = (credits: number): string =>
    credits === 0 && limits.weekly === null
      ? translate('noLimit')
      : formatCreditsAsDollars(credits);

  return (
    <SettingsSection data-testid="agent-limits" title={translate('title')}>
      <SettingsRow
        description={translate('runsHelp')}
        htmlFor="agent-run-frequency"
        label={translate('runs')}
      >
        <Select
          disabled={isSaving}
          onValueChange={(value) => void save({ runFrequency: value })}
          value={runFrequency}
        >
          <SelectTrigger className="w-full" id="agent-run-frequency">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.values(AgentRunFrequency).map((frequency) => (
              <SelectItem key={frequency} value={frequency}>
                {describeRunFrequency(frequency, schedule)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      {videosPerDay > 0 ? null : (
        <AgentPostsPerWeekRow
          hasOwnCadence={hasOwnCadence}
          isSaving={isSaving}
          onSave={save}
          postsPerWeek={postsPerWeek}
        />
      )}
      {ceiling === undefined ? null : (
        <SettingsRow
          description={translate('publishedPerWeekHelp')}
          label={translate('publishedPerWeek')}
        >
          <span className="text-sm tabular-nums">{ceiling}</span>
        </SettingsRow>
      )}
      {readyDraftReserve === undefined ? null : (
        <SettingsRow
          description={translate('draftsReadyHelp')}
          label={translate('draftsReady')}
        >
          <span className="text-sm tabular-nums">{readyDraftReserve}</span>
        </SettingsRow>
      )}
      <SettingsRow
        description={
          isCapped
            ? translate('spendPerDayCapped', {
                amount: formatCreditsAsDollars(agentCap),
              })
            : translate('spendPerDayHelp')
        }
        htmlFor="agent-daily-spending"
        label={translate('spendPerDay')}
      >
        <Select
          disabled={isSaving}
          onValueChange={(value) =>
            void save({ dailyCreditBudget: Number(value) })
          }
          value={String(daily)}
        >
          <SelectTrigger className="w-full" id="agent-daily-spending">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {dailySpendChoices(daily).map((credits) => (
              <SelectItem key={credits} value={String(credits)}>
                {credits === 0
                  ? translate('noLimit')
                  : formatCreditsAsDollars(credits)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow
        description={translate('spendPerWeekHelp')}
        htmlFor="agent-weekly-spending"
        label={translate('spendPerWeek')}
      >
        <Select
          disabled={isSaving}
          onValueChange={(value) =>
            void save({ weeklyCreditBudget: Number(value) })
          }
          value={String(weekly)}
        >
          <SelectTrigger className="w-full" id="agent-weekly-spending">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {weeklySpendChoices(daily, weekly).map((credits) => (
              <SelectItem key={credits} value={String(credits)}>
                {weeklyLabel(credits)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
    </SettingsSection>
  );
}
