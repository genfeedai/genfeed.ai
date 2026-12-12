'use client';

import { CardGap, CardPadding } from '@genfeedai/contracts';
import Card from '@ui/card/Card';
import CollectionSection from '@ui/collection/CollectionSection';
import { InlineMessage } from '@ui/primitives/inline-message';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import { useTranslations } from 'next-intl';
import type { AgentLatestReportProps } from '@/features/automation/props/agent-latest-report.props';
import { useAgentPerformance } from './use-agent-performance';

/**
 * The newest report the agent wrote (one per proactive run, plus the
 * scheduled daily/weekly digests): its summary, the run's counts and the
 * allocation recommendations for the next run. Shares the report query with
 * the Activity feed, so it adds no request.
 */
export default function AgentLatestReport({ agentId }: AgentLatestReportProps) {
  const detail = useTranslations('common.automation.agentDetail');
  const { reports, isReportsLoading, isReportsError } =
    useAgentPerformance(agentId);
  const report = reports[0];
  // Report rows are stored JSON; older rows may omit the list fields.
  const topTopics = report?.topTopics ?? [];
  const topHooks = report?.topHooks ?? [];
  const recommendations = report?.allocationChanges ?? [];

  return (
    <CollectionSection
      data-testid="agent-latest-report"
      error={isReportsError ? detail('reportError') : undefined}
      isLoading={isReportsLoading}
      title={detail('latestReport')}
    >
      {isReportsLoading ? (
        <InlineMessage tone="muted">{detail('loadingReport')}</InlineMessage>
      ) : report ? (
        <Card padding={CardPadding.SM} gap={CardGap.SM}>
          <MetaLine
            as="p"
            items={[
              detail(
                report.reportType === 'daily'
                  ? 'activityDailyReport'
                  : 'activityWeeklyReport',
              ),
              <DateText key="period" value={report.periodEnd} />,
            ]}
          />
          {report.summary ? (
            <p className="text-foreground">{report.summary}</p>
          ) : null}
          <p className="text-muted-foreground">
            {detail('counts', {
              credits: report.creditsSpent,
              generated: report.generatedCount,
              published: report.publishedCount,
            })}
          </p>
          {topTopics.length > 0 ? (
            <p className="text-muted-foreground">
              {detail('topTopics', { topics: topTopics.join(', ') })}
            </p>
          ) : null}
          {topHooks.length > 0 ? (
            <p className="text-muted-foreground">
              {detail('topHooks', { hooks: topHooks.join(', ') })}
            </p>
          ) : null}
          <div className="flex flex-col gap-1">
            <p className="text-xs font-medium text-foreground">
              {detail('recommendations')}
            </p>
            {recommendations.length > 0 ? (
              <ul className="flex list-disc flex-col gap-1 pl-4 text-muted-foreground">
                {recommendations.map((change) => (
                  <li key={change}>{change}</li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">
                {detail('noRecommendations')}
              </p>
            )}
          </div>
        </Card>
      ) : (
        <p className="text-sm text-muted-foreground">{detail('noReport')}</p>
      )}
    </CollectionSection>
  );
}
