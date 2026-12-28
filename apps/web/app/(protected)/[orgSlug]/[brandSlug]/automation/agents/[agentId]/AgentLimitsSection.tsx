import { resolveAgentPostsPerDay } from '@genfeedai/contracts/constants';
import Card from '@ui/card/Card';
import { useTranslations } from 'next-intl';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import { formatCreditsAsDollars } from '@/features/agents/limit-share.helper';
import type { AgentLimitsSectionProps } from '@/features/automation/props/agent-limits-section.props';
import { describeRunFrequency } from '../../scheduled/scheduled-presentation';

/**
 * Every limit the server holds this agent to. An agent with its own publishing
 * ceiling, reserve or daily videos has no share for the day.
 */
export default function AgentLimitsSection({
  hasOwnCadence,
  strategy,
}: AgentLimitsSectionProps) {
  const translate = useTranslations('pages.automation.agentDetail.limits');
  const schedule = useTranslations('pages.automation.scheduled');
  const {
    dailyCreditBudget,
    postsPerWeek,
    publishingCeilingPerWeek,
    readyDraftReserve,
    runFrequency,
    videosPerDay,
    weeklyCreditBudget,
  } = strategy;
  const hasPostNumber = typeof postsPerWeek === 'number';
  // A limit the agent does not have stays off the line.
  const facts = [
    {
      id: 'runs',
      label: translate('runs'),
      value: describeRunFrequency(runFrequency, schedule),
    },
    { id: 'week', label: translate('postsPerWeek'), value: postsPerWeek },
    {
      id: 'day',
      label: translate('postsPerDay'),
      value:
        hasPostNumber && !hasOwnCadence
          ? resolveAgentPostsPerDay(postsPerWeek)
          : undefined,
    },
    {
      id: 'published',
      label: translate('publishedPerWeek'),
      value: publishingCeilingPerWeek,
    },
    { id: 'ready', label: translate('draftsReady'), value: readyDraftReserve },
    {
      id: 'videos',
      label: translate('videosPerDay'),
      value: videosPerDay || undefined,
    },
    {
      id: 'spendDay',
      label: translate('spendPerDay'),
      value: formatCreditsAsDollars(dailyCreditBudget),
    },
    {
      id: 'spendWeek',
      label: translate('spendPerWeek'),
      value: formatCreditsAsDollars(weeklyCreditBudget),
    },
  ];

  return (
    <Card label={translate('title')} labelAs="h3">
      <RecordFactLine
        data-testid="agent-limits"
        facts={facts}
        maxVisible={facts.length}
      />
    </Card>
  );
}
