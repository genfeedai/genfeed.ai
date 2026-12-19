'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { APP_ROUTES, ITEMS_PER_PAGE } from '@genfeedai/contracts/constants';
import type { SurfaceSummaryItem } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { DATE_FORMATS } from '@helpers/formatting/date/date.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { AgentCampaign } from '@services/automation/agent-campaigns.service';
import { logger } from '@services/core/logger.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import CardIcon from '@ui/card/icon/CardIcon';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import CollectionList from '@ui/collection/CollectionList';
import CollectionSection from '@ui/collection/CollectionSection';
import CollectionView from '@ui/collection/CollectionView';
import SearchField from '@ui/content/search-field/SearchField';
import { SurfaceSummaryStrip } from '@ui/dashboard/SurfaceSummaryStrip';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import { ListRow } from '@ui/lists/list-row/ListRow';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { Progress } from '@ui/primitives/progress';
import { MetaLine } from '@ui/typography/meta-line';
import { format } from 'date-fns';
import {
  CirclePlay,
  Clock,
  DollarSign,
  LayoutDashboard,
  Plus,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useAgentCampaigns } from '@/features/agents/hooks/agent-campaigns/use-agent-campaigns';
import type {
  AgentCampaignItemProps,
  AgentCampaignProgressProps,
  AgentCampaignRelativeTimeTranslate,
} from '@/features/agents/props/agent-campaigns-page.props';

function formatDate(dateStr: string | undefined): string {
  if (!dateStr) return '—';
  try {
    return format(new Date(dateStr), DATE_FORMATS.DISPLAY_DATE);
  } catch {
    logger.warn('Invalid date in AgentCampaignsPage', { date: dateStr });
    return '—';
  }
}

/** Past times read "3h ago", scheduled ones "in 3h". Pass a
 * `common.agentCampaign.relativeTime`-scoped translate. */
function formatRelativeTime(
  dateStr: string,
  translate: AgentCampaignRelativeTimeTranslate,
): string {
  const time = new Date(dateStr).getTime();
  if (Number.isNaN(time)) {
    logger.warn('Invalid date in AgentCampaignsPage', { date: dateStr });
    return '—';
  }

  const deltaMinutes = Math.floor(Math.abs(Date.now() - time) / 60_000);
  const isFuture = time > Date.now();

  if (deltaMinutes < 1) {
    return translate(isFuture ? 'dueNow' : 'justNow');
  }
  if (deltaMinutes < 60) {
    return translate(isFuture ? 'inMinutes' : 'minutesAgo', {
      minutes: deltaMinutes,
    });
  }

  const hours = Math.floor(deltaMinutes / 60);
  if (hours < 24) {
    return translate(isFuture ? 'inHours' : 'hoursAgo', { hours });
  }

  return translate(isFuture ? 'inDays' : 'daysAgo', {
    days: Math.floor(hours / 24),
  });
}

function getCreditsPercent(allocated: number, used: number): number {
  return allocated > 0
    ? Math.min(100, Math.round((used / allocated) * 100))
    : 0;
}

/**
 * A Program needs the operator when it is paused, or when it is still active
 * but has spent its whole credit allocation. Programs carry no failure state,
 * so those are the only attention signals the list data has.
 */
function isCampaignNeedingAttention(campaign: AgentCampaign): boolean {
  if (campaign.status === 'paused') {
    return true;
  }

  return (
    campaign.status === 'active' &&
    campaign.creditsAllocated > 0 &&
    campaign.creditsUsed >= campaign.creditsAllocated
  );
}

/* ------------------------------------------------------------------ */
/*  KPI Stats Strip                                                    */
/* ------------------------------------------------------------------ */

function CampaignStatsStrip({ campaigns }: { campaigns: AgentCampaign[] }) {
  const translate = useTranslations('pages.agentCampaigns.list');

  const translateTime = useTranslations('common.agentCampaign.relativeTime');
  const items: SurfaceSummaryItem[] = useMemo(() => {
    const activeCampaigns = campaigns.filter((c) => c.status === 'active');
    const totalCreditsUsed = campaigns.reduce(
      (sum, c) => sum + c.creditsUsed,
      0,
    );
    const totalCreditsAllocated = campaigns.reduce(
      (sum, c) => sum + c.creditsAllocated,
      0,
    );

    const nextOrchestration = activeCampaigns
      .flatMap((c) => (c.nextOrchestratedAt ? [c.nextOrchestratedAt] : []))
      .sort()
      .at(0);

    return [
      {
        accent: `${campaigns.length} total`,
        icon: <CirclePlay className="size-4 text-muted-foreground" />,
        label: translate('activePrograms'),
        value: String(activeCampaigns.length),
      },
      {
        accent: `of ${totalCreditsAllocated.toLocaleString()} allocated`,
        icon: <DollarSign className="size-4 text-muted-foreground" />,
        label: translate('totalCreditsUsed'),
        value: totalCreditsUsed.toLocaleString(),
      },
      {
        accent: `${Math.round(totalCreditsAllocated > 0 ? (totalCreditsUsed / totalCreditsAllocated) * 100 : 0)}% utilization`,
        icon: <Zap className="size-4 text-muted-foreground" />,
        label: translate('creditsAllocated'),
        value: totalCreditsAllocated.toLocaleString(),
      },
      {
        accent: nextOrchestration
          ? formatRelativeTime(nextOrchestration, translateTime)
          : 'no scheduled runs',
        icon: <Clock className="size-4 text-muted-foreground" />,
        label: translate('nextOrchestration'),
        value: nextOrchestration ? formatDate(nextOrchestration) : '—',
      },
    ];
  }, [campaigns, translateTime, translate]);

  return <SurfaceSummaryStrip items={items} testId="campaign-stats-strip" />;
}

/* ------------------------------------------------------------------ */
/*  Program anatomy: status, progress, one fact line, one action       */
/* ------------------------------------------------------------------ */

function CampaignProgress({
  allocated,
  used,
  className,
}: AgentCampaignProgressProps) {
  const translate = useTranslations('common.agentCampaign.collection');
  const percent = getCreditsPercent(allocated, used);

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <Progress
        aria-label={translate('creditsProgress', { percent })}
        className="w-full min-w-16"
        size="sm"
        tone="neutral"
        value={percent}
      />
      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
        {percent}%
      </span>
    </div>
  );
}

function useCampaignFacts(campaign: AgentCampaign): (string | null)[] {
  const translate = useTranslations('common.agentCampaign.collection');
  const translateTime = useTranslations('common.agentCampaign.relativeTime');
  const facts = [
    translate('credits', {
      allocated: campaign.creditsAllocated.toLocaleString(),
      used: campaign.creditsUsed.toLocaleString(),
    }),
    translate('agents', { count: campaign.agents.length }),
    campaign.lastOrchestratedAt
      ? translate('lastRun', {
          time: formatRelativeTime(campaign.lastOrchestratedAt, translateTime),
        })
      : null,
  ];

  return facts;
}

function CampaignStatusBadge({ campaign }: AgentCampaignItemProps) {
  const translate = useTranslations('common.agentCampaign.status');

  return <Badge status={campaign.status}>{translate(campaign.status)}</Badge>;
}

function CampaignActions({
  campaign,
  isNeedsYou = false,
}: AgentCampaignItemProps) {
  const translate = useTranslations('common.agentCampaign.collection');
  const { href } = useOrgUrl();

  return (
    <CollectionItemActions
      primary={
        <Button
          asChild
          size={ButtonSize.XS}
          variant={isNeedsYou ? ButtonVariant.DEFAULT : ButtonVariant.SECONDARY}
        >
          <Link
            aria-label={translate(isNeedsYou ? 'reviewLabel' : 'openLabel', {
              label: campaign.label,
            })}
            href={href(`${APP_ROUTES.AUTOMATION.CAMPAIGNS}/${campaign.id}`)}
          >
            {translate(isNeedsYou ? 'review' : 'open')}
          </Link>
        </Button>
      }
    />
  );
}

function CampaignRow({ campaign, isNeedsYou = false }: AgentCampaignItemProps) {
  const facts = useCampaignFacts(campaign);

  return (
    <ListRow
      data-testid="campaign-row"
      density="compact"
      meta={
        <>
          <CampaignStatusBadge campaign={campaign} />
          <MetaLine isInline isTruncated items={facts} />
        </>
      }
      title={campaign.label}
      trailing={
        <div className="flex items-center gap-4">
          <CampaignProgress
            allocated={campaign.creditsAllocated}
            className="hidden w-32 sm:flex"
            used={campaign.creditsUsed}
          />
          <CampaignActions campaign={campaign} isNeedsYou={isNeedsYou} />
        </div>
      }
    />
  );
}

function renderCampaignRow(campaign: AgentCampaign) {
  return <CampaignRow campaign={campaign} />;
}

function getCampaignKey(campaign: AgentCampaign): string {
  return campaign.id;
}

/* ------------------------------------------------------------------ */
/*  Main Page                                                          */
/* ------------------------------------------------------------------ */

function matchesSearch(campaign: AgentCampaign, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || campaign.label.toLowerCase().includes(needle);
}

export default function AgentCampaignsPage() {
  const translateText = useTranslations('pages.agentCampaigns.list');

  const translate = useTranslations('common.agentCampaign.collection');
  const translateSearch = useTranslations('common.listSearch');
  const translateTotal = useTranslations('ui.listTotals');
  const searchParams = useSearchParams();
  const currentPage = Number(searchParams.get('page')) || 1;
  // The "All" collection is server-paged; the stats strip and "Needs you" are
  // derived from every campaign so a program on page 2 never goes unnoticed.
  const {
    campaigns: pagedCampaigns,
    pageTotals,
    error,
    isLoading: isPageLoading,
    refresh: refreshPage,
  } = useAgentCampaigns({ limit: ITEMS_PER_PAGE, page: currentPage });
  const {
    campaigns,
    isLoading: isAllLoading,
    refresh: refreshAll,
  } = useAgentCampaigns();
  // Both reads decide whether the list is empty, so both must have settled
  // before the empty state or the header action may show.
  const isLoading = isPageLoading || isAllLoading;
  const refresh = useCallback(async () => {
    await Promise.all([refreshPage(), refreshAll()]);
  }, [refreshAll, refreshPage]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    setIsRefreshing(true);
    try {
      await refresh();
    } finally {
      setIsRefreshing(false);
    }
  }, [refresh]);
  const { href } = useOrgUrl();

  // A search runs over every campaign, so "All" shows the matches unpaged.
  const [search, setSearch] = useState('');
  const isSearching = search.trim().length > 0;
  const matchingCampaigns = useMemo(
    () => campaigns.filter((campaign) => matchesSearch(campaign, search)),
    [campaigns, search],
  );
  const listedCampaigns = isSearching ? matchingCampaigns : pagedCampaigns;

  const needsYouCampaigns = useMemo(
    () => matchingCampaigns.filter(isCampaignNeedingAttention),
    [matchingCampaigns],
  );

  const hasCampaigns = pagedCampaigns.length > 0 || campaigns.length > 0;
  // A failed refetch keeps showing the Programs already loaded; only a
  // failure with nothing to show replaces the collection with the error.
  const hasLoadError = error !== null && !isLoading && !hasCampaigns;
  const isEmpty = !isLoading && !hasLoadError && !hasCampaigns;

  return (
    <Container
      label={translateText('programs')}
      icon={LayoutDashboard}
      leading={
        isEmpty ? undefined : (
          <SearchField
            ariaLabel={translateSearch('programs')}
            onSearch={setSearch}
            placeholder={translateSearch('programs')}
            value={search}
          />
        )
      }
      refresh={
        <ButtonRefresh
          isRefreshing={isRefreshing}
          onClick={() => void handleRefresh()}
        />
      }
      right={
        <SubbarControls
          primaryAction={
            isEmpty || isLoading ? undefined : (
              <div className="flex items-center gap-2">
                <Button
                  asChild
                  variant={ButtonVariant.DEFAULT}
                  size={ButtonSize.SM}
                >
                  <Link href={href(APP_ROUTES.AUTOMATION.CAMPAIGNS_NEW)}>
                    <Plus /> {translateText('newProgram')}
                  </Link>
                </Button>
              </div>
            )
          }
        />
      }
    >
      {isEmpty ? (
        <div className="flex flex-col items-center justify-center gap-4 py-20">
          <CardIcon
            tone="subtle"
            size="xl"
            shape="full"
            isBordered
            icon={<LayoutDashboard className="size-5 text-muted-foreground" />}
          />
          <div className="text-center">
            <p className="text-sm font-medium text-foreground/60">
              {translateText('noProgramsYet')}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {translateText('createYourFirstMultiAgent')}
            </p>
          </div>
          <Button asChild variant={ButtonVariant.DEFAULT} size={ButtonSize.SM}>
            <Link href={href(APP_ROUTES.AUTOMATION.CAMPAIGNS_NEW)}>
              <Plus /> {translateText('newProgram')}
            </Link>
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-8">
          {isLoading || hasLoadError ? null : (
            <CampaignStatsStrip campaigns={campaigns} />
          )}

          <CollectionSection
            data-testid="campaign-needs-you"
            description={translate('needsYouDescription')}
            isCountVisible
            itemCount={needsYouCampaigns.length}
            title={translate('needsYou')}
          >
            <CollectionList>
              {needsYouCampaigns.map((campaign) => (
                <CampaignRow campaign={campaign} isNeedsYou key={campaign.id} />
              ))}
            </CollectionList>
          </CollectionSection>

          <CollectionSection
            data-testid="campaign-all"
            error={
              hasLoadError ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span>{translate('loadError')}</span>
                  <Button
                    onClick={() => void refresh()}
                    size={ButtonSize.SM}
                    variant={ButtonVariant.SECONDARY}
                  >
                    {translate('retry')}
                  </Button>
                </div>
              ) : undefined
            }
            isCountVisible
            isLoading={isLoading}
            itemCount={listedCampaigns.length}
            title={translate('all')}
          >
            <CollectionView
              data-testid="campaign-collection"
              getItemKey={getCampaignKey}
              isLoading={isLoading}
              items={listedCampaigns}
              renderListItem={renderCampaignRow}
            />
          </CollectionSection>
          {/* CollectionSection hides itself with no items, so the no-match
              note sits outside it. */}
          {isSearching ? (
            listedCampaigns.length === 0 && !isLoading ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {translateText('noMatchingPrograms')}
              </p>
            ) : null
          ) : (
            <AutoPagination
              showTotal
              totalLabel={translateTotal('programs', {
                count: pageTotals.totalDocs,
              })}
              totals={pageTotals}
            />
          )}
        </div>
      )}
    </Container>
  );
}
