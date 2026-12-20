import { ContentPlanStatus } from '@genfeedai/contracts';
import type { IContentPlan } from '@genfeedai/contracts/interfaces';
import { parsePlanSeedSummary } from '@helpers/content/content-plan-seed.helper';
import type { TableColumn } from '@props/ui/display/table.props';
import { Badge } from '@ui/primitives/badge';
import { MetaLine } from '@ui/typography/meta-line';
import { format } from 'date-fns';
import { useTranslations } from 'next-intl';
import { type ReactNode, useMemo } from 'react';

function formatPeriod(plan: IContentPlan): string {
  try {
    return `${format(new Date(plan.periodStart), 'MMM d')} – ${format(
      new Date(plan.periodEnd),
      'MMM d',
    )}`;
  } catch {
    return '—';
  }
}

/**
 * Prefers the plan's structured `seeds` (#4511 Lane G) over the
 * description-parsed summary, which stays as a fallback for plans generated
 * before that field existed.
 */
function resolveSeedSummary(
  plan: IContentPlan,
  translate: ReturnType<typeof useTranslations>,
): { kind: 'cold-start' | 'grounded' | 'unknown'; seedSummary?: ReactNode } {
  const { seeds } = plan;
  if (!seeds) {
    return parsePlanSeedSummary(plan.description);
  }

  const parts: string[] = [];
  if (seeds.advertiserIds.length > 0) {
    parts.push(
      translate('seedSummaryAdvertisers', {
        count: seeds.advertiserIds.length,
      }),
    );
  }
  if (seeds.sourceIds.length > 0) {
    parts.push(
      translate('seedSummaryCreators', { count: seeds.sourceIds.length }),
    );
  }
  if (seeds.isPatternsIncluded) {
    parts.push(translate('seedSummaryPatterns'));
  }
  if (seeds.isImportedHistoryIncluded) {
    parts.push(translate('seedSummaryOwnHistory'));
  }

  return {
    kind: seeds.isColdStart ? 'cold-start' : 'grounded',
    seedSummary:
      parts.length > 0 ? <MetaLine isInline items={parts} /> : undefined,
  };
}

export function useContentPlansColumns() {
  const translate = useTranslations('common.automation.contentPlans');

  const columns = useMemo<TableColumn<IContentPlan>[]>(
    () => [
      {
        header: translate('columnName'),
        key: 'name',
        render: (plan) => {
          const { kind, seedSummary } = resolveSeedSummary(plan, translate);

          return (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-2">
                <span className="font-medium">{plan.name}</span>
                {kind === 'cold-start' ? (
                  <Badge variant="warning">{translate('badgeColdStart')}</Badge>
                ) : null}
                {kind === 'grounded' ? (
                  <Badge variant="success">{translate('badgeGrounded')}</Badge>
                ) : null}
              </div>
              {seedSummary ? (
                <span className="text-xs text-foreground/50">
                  {seedSummary}
                </span>
              ) : null}
            </div>
          );
        },
      },
      {
        header: translate('columnPeriod'),
        key: 'periodStart',
        render: (plan) => <span className="text-sm">{formatPeriod(plan)}</span>,
      },
      {
        header: translate('columnItems'),
        key: 'itemCount',
        render: (plan) => (
          <span className="text-sm">
            {plan.executedCount} / {plan.itemCount}
          </span>
        ),
      },
      {
        header: translate('columnStatus'),
        key: 'status',
        render: (plan) => (
          <div className="flex flex-col gap-1">
            <Badge status={plan.status} />
            {plan.status === ContentPlanStatus.PAUSED ? (
              <span className="text-xs text-foreground/50">
                {translate('pausedNoUsage')}
              </span>
            ) : null}
          </div>
        ),
      },
    ],
    [translate],
  );

  return { columns };
}
