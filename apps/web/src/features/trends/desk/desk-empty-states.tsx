'use client';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import type { TrendsSummary } from '@props/trends/trends-page.props';
import MetricCard from '@ui/card/metric-card/MetricCard';
import { MetricCardGrid } from '@ui/dashboard/MetricCardGrid';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { Activity, AtSign, Link2, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

/**
 * Readiness metrics shown while the Desk has zero items — ported verbatim
 * from the retired trends-list.tsx (`DiscoveryReadinessCards`).
 */
export function DiscoveryReadinessCards({
  summary,
}: {
  summary: TrendsSummary;
}) {
  return (
    <MetricCardGrid className="mb-5" columns={3}>
      <MetricCard
        label="Source coverage"
        value={summary.connectedPlatforms.length}
        size="sm"
      />
      <MetricCard
        label="Locked sources"
        value={summary.lockedPlatforms.length}
        size="sm"
      />
      <MetricCard
        label="Feed state"
        value={summary.totalItems ? 'Ready' : 'Waiting'}
        size="sm"
      />
    </MetricCardGrid>
  );
}

/**
 * The Desk's "nothing here" state. Mirrors the retired
 * `TrendContentEmptyState`; following creators opens the follow dialog.
 */
export function DeskEmptyState({
  onFollowCreators,
  hasSearch,
  isRefreshing,
  onClearSearch,
  onRefresh,
  publishingHref,
  sourceHealthHref,
  hasSources = false,
}: {
  onFollowCreators: () => void;
  hasSearch: boolean;
  isRefreshing: boolean;
  onClearSearch: () => void;
  onRefresh: () => void;
  publishingHref: string;
  sourceHealthHref: string;
  hasSources?: boolean;
}) {
  const translateDesk = useTranslations('common.trends.desk');

  if (hasSearch) {
    return (
      <EmptyState
        surface="card"
        icon={TrendingUp}
        title="No matching signals"
        description="No loaded signals match these filters. Clear filters to return to the collected feed."
        action={{
          label: 'Clear filters',
          onClick: onClearSearch,
        }}
      />
    );
  }

  return (
    <EmptyState
      surface="card"
      actions={
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
          >
            <Link href={publishingHref}>
              <Link2 className="size-3.5" />
              {translateDesk('emptyState.connectAccounts')}
            </Link>
          </Button>
          <Button
            icon={<AtSign className="size-3.5" />}
            label={translateDesk('emptyState.followCreators')}
            onClick={onFollowCreators}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
          <Button asChild size={ButtonSize.SM} variant={ButtonVariant.GHOST}>
            <Link href={sourceHealthHref}>
              <Activity className="size-3.5" />
              {translateDesk('emptyState.checkSourceHealth')}
            </Link>
          </Button>
          <Button
            isLoading={isRefreshing}
            label="Refresh"
            onClick={onRefresh}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
        </div>
      }
      icon={TrendingUp}
      title={
        hasSources
          ? 'No collected brand signals yet'
          : 'Personalize your discovery feed'
      }
      description={
        hasSources
          ? 'Your configured sources have no matching observations in this collection. Check source health and last sync before running another scan.'
          : 'Follow a source or configure brand topics to collect relevant observations. Refresh reads existing results; it does not run a scan.'
      }
    />
  );
}
