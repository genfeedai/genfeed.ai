'use client';

import {
  useAnalyticsContext,
  useAnalyticsToolbar,
} from '@genfeedai/contexts/analytics/analytics-context';
import { ButtonSize } from '@genfeedai/contracts';
import type { TrackedLink } from '@genfeedai/contracts/interfaces';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { getPublishingPostHref } from '@helpers/content/posts.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { getDateRangeKeys } from '@helpers/utils/date-range.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isCollectionFetchReady,
  toBrandListParams,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableAction, TableColumn } from '@props/ui/display/table.props';
import { TrackedLinksService } from '@services/analytics/tracked-links.service';
import { ClipboardService } from '@services/core/clipboard.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Table from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Copy, ExternalLink, FileText, Pause, Play, Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { getPlatformLabel } from '@/features/posts/components/posts/post-detail-sidebar/PostSidebarDestination';
import CreateLinkModal from './create-link-modal';
import LinkResultsPanel from './link-results-panel';
import LinkTrackingSetting from './link-tracking-setting';

const PAGE_SIZE = 20;
const QUERY_KEY = 'tracked-links';
const PLATFORM_VALUES = [
  'twitter',
  'linkedin',
  'instagram',
  'tiktok',
  'youtube',
  'facebook',
  'threads',
] as const;

const createService = (token: string) => TrackedLinksService.getInstance(token);

export default function LinksContent() {
  const translate = useTranslations('pages.analytics.links');
  const translateTotal = useTranslations('ui.listTotals');
  const { dateRange, filters, refreshTrigger, setFilter } =
    useAnalyticsContext();
  const scope = useCollectionScope();
  const { brandId, organizationId } = scope;
  const { href } = useOrgUrl();
  const queryClient = useQueryClient();
  const getService = useAuthedService(createService);
  const platform = filters.platform;
  const { endDateKey, startDateKey } = getDateRangeKeys(dateRange);
  const filterKey = [brandId, platform].join('|');
  const [pageState, setPageState] = useState({ filterKey, page: 1 });
  const page = pageState.filterKey === filterKey ? pageState.page : 1;
  const [isCreating, setIsCreating] = useState(false);
  const isFetchReady = isCollectionFetchReady(scope);

  const toolbar = useMemo(() => {
    const facets: FilterMenuFacet[] = [
      {
        defaultValue: '',
        key: 'platform',
        label: translate('platformFilter'),
        onChange: (value) => setFilter('platform', value || undefined),
        options: PLATFORM_VALUES.map((value) => ({
          label: getPlatformLabel(value, value),
          value,
        })),
        selection: 'single',
        value: platform ?? '',
      },
    ];
    return <FilterMenu facets={facets} onClear={() => setFilter('platform')} />;
  }, [platform, setFilter, translate]);
  useAnalyticsToolbar(toolbar);

  const scopeParams = {
    ...toBrandListParams({ brandId }),
    ...(platform ? { platform } : {}),
  };

  const resultsQuery = useAuthedQuery({
    enabled: isFetchReady,
    queryFn: (service, signal) =>
      service.getResults(
        {
          ...scopeParams,
          ...(startDateKey ? { startDate: startDateKey } : {}),
          ...(endDateKey ? { endDate: endDateKey } : {}),
        },
        signal,
      ),
    queryKey: [
      QUERY_KEY,
      'results',
      organizationId,
      brandId ?? null,
      platform ?? null,
      startDateKey,
      endDateKey,
    ],
    refreshKey: refreshTrigger,
    service: createService,
  });

  const linksQuery = useAuthedQuery({
    enabled: isFetchReady,
    queryFn: (service, signal) =>
      service.listLinks({ ...scopeParams, limit: PAGE_SIZE, page }, signal),
    queryKey: [
      QUERY_KEY,
      'list',
      organizationId,
      brandId ?? null,
      platform ?? null,
      page,
    ],
    refreshKey: refreshTrigger,
    service: createService,
  });
  const links = linksQuery.data?.links;

  const refreshLinks = useCallback(
    () => queryClient.invalidateQueries({ queryKey: [QUERY_KEY] }),
    [queryClient],
  );

  const handleSetActive = useCallback(
    async (link: TrackedLink, isActive: boolean) => {
      try {
        const service = await getService();
        await service.setLinkActive(link.id, isActive);
        await refreshLinks();
      } catch (error) {
        logger.error('PATCH /tracking/links failed', error);
        NotificationsService.getInstance().error(translate('updateError'));
      }
    },
    [getService, refreshLinks, translate],
  );

  const columns = useMemo<TableColumn<TrackedLink>[]>(
    () => [
      {
        className: 'min-w-48',
        header: translate('shortUrl'),
        key: 'shortUrl',
        render: (link) => (
          <span className="font-semibold">{link.shortUrl}</span>
        ),
        sortable: false,
      },
      {
        className: 'min-w-48 max-w-80',
        header: translate('destination'),
        key: 'originalUrl',
        render: (link) => (
          <SimpleTooltip label={link.originalUrl}>
            <span className="block truncate">
              {link.title || link.originalUrl}
            </span>
          </SimpleTooltip>
        ),
        sortable: false,
      },
      {
        header: translate('platform'),
        key: 'platform',
        render: (link) =>
          link.platform ? <PlatformBadge platform={link.platform} /> : '-',
        sortable: false,
      },
      {
        header: translate('campaign'),
        key: 'campaignName',
        render: (link) => link.campaignName || '-',
        sortable: false,
      },
      {
        header: translate('clicks'),
        key: 'clicks',
        render: (link) => formatCompactNumber(link.stats?.totalClicks ?? 0),
        sortable: false,
      },
      {
        header: translate('uniqueClicks'),
        key: 'uniqueClicks',
        render: (link) => formatCompactNumber(link.stats?.uniqueClicks ?? 0),
        sortable: false,
      },
      {
        header: translate('status'),
        key: 'isActive',
        render: (link) => translate(link.isActive ? 'active' : 'paused'),
        sortable: false,
      },
      {
        header: translate('created'),
        key: 'createdAt',
        render: (link) => <TableDateCell value={link.createdAt} />,
        sortable: false,
      },
    ],
    [translate],
  );

  const actions = useMemo<TableAction<TrackedLink>[]>(
    () => [
      {
        icon: <Copy aria-hidden="true" />,
        onClick: (link) =>
          void ClipboardService.getInstance().copyToClipboard(link.shortUrl),
        tooltip: translate('copy'),
      },
      {
        href: (link) =>
          link.postId ? href(getPublishingPostHref(link.postId)) : undefined,
        icon: <FileText aria-hidden="true" />,
        isVisible: (link) => Boolean(link.postId),
        tooltip: translate('viewPost'),
      },
      {
        href: (link) => link.originalUrl,
        icon: <ExternalLink aria-hidden="true" />,
        tooltip: translate('openLink'),
      },
      {
        icon: <Pause aria-hidden="true" />,
        isVisible: (link) => link.isActive,
        onClick: (link) => void handleSetActive(link, false),
        tooltip: translate('pause'),
      },
      {
        icon: <Play aria-hidden="true" />,
        isVisible: (link) => !link.isActive,
        onClick: (link) => void handleSetActive(link, true),
        tooltip: translate('resume'),
      },
    ],
    [handleSetActive, href, translate],
  );

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">{translate('title')}</h1>
          <p className="text-sm text-muted-foreground">
            {translate('description')}
          </p>
        </div>
        <Button
          icon={<Plus aria-hidden="true" />}
          label={translate('newLink')}
          onClick={() => setIsCreating(true)}
          size={ButtonSize.SM}
        />
      </div>
      <LinkTrackingSetting />
      {resultsQuery.isError && !resultsQuery.data ? (
        <InlineMessage tone="error">
          {translate('loadError')}{' '}
          <Button
            label={translate('retry')}
            onClick={() => void resultsQuery.refetch()}
            size={ButtonSize.SM}
          />
        </InlineMessage>
      ) : (
        <LinkResultsPanel
          endDate={endDateKey}
          isLoading={!isFetchReady || resultsQuery.isLoading}
          linkCount={linksQuery.data?.total ?? 0}
          results={resultsQuery.data}
          startDate={startDateKey}
        />
      )}
      <Table<TrackedLink>
        label={translate('links')}
        items={links ?? []}
        isLoading={!isFetchReady || linksQuery.isLoading}
        actions={actions}
        columns={columns}
        emptyLabel={translate('linksEmpty')}
        error={
          linksQuery.isError && !links
            ? {
                onRetry: () => void linksQuery.refetch(),
                title: translate('loadError'),
              }
            : undefined
        }
        getRowKey={(link) => link.id}
      />
      <Pagination
        currentPage={page}
        onPageChange={(nextPage) => setPageState({ filterKey, page: nextPage })}
        totalItems={linksQuery.data?.total ?? 0}
        totalLabel={translateTotal('links', {
          count: linksQuery.data?.total ?? 0,
        })}
        totalPages={linksQuery.data?.totalPages ?? 1}
      />
      {isCreating ? (
        <CreateLinkModal
          brandId={brandId}
          onClose={() => setIsCreating(false)}
          onCreated={(link) => {
            void refreshLinks();
            void ClipboardService.getInstance().copyToClipboard(link.shortUrl);
          }}
        />
      ) : null}
    </div>
  );
}
