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
  const translate = useTranslations('pages.discoveryTrends.desk.readiness');
  return (
    <MetricCardGrid className="mb-5" columns={3}>
      <MetricCard
        label={translate('coverage')}
        value={summary.connectedPlatforms.length}
        size="sm"
      />
      <MetricCard
        label={translate('locked')}
        value={summary.lockedPlatforms.length}
        size="sm"
      />
      <MetricCard
        label={translate('state')}
        value={summary.totalItems ? translate('ready') : translate('waiting')}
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
  const translateDesk = useTranslations('pages.discoveryTrends.desk');

  if (hasSearch) {
    return (
      <EmptyState
        surface="card"
        icon={TrendingUp}
        title={translateDesk('emptyState.filteredTitle')}
        description={translateDesk('emptyState.filteredDescription')}
        action={{
          label: translateDesk('emptyState.clearFilters'),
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
            label={translateDesk('refresh')}
            onClick={onRefresh}
            size={ButtonSize.SM}
            variant={ButtonVariant.GHOST}
          />
        </div>
      }
      icon={TrendingUp}
      title={
        hasSources
          ? translateDesk('emptyState.collectedTitle')
          : translateDesk('emptyState.setupTitle')
      }
      description={
        hasSources
          ? translateDesk('emptyState.collectedDescription')
          : translateDesk('emptyState.setupDescription')
      }
    />
  );
}
