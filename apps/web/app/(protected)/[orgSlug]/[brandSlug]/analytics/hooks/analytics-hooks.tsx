'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  useAnalyticsContext,
  useAnalyticsToolbar,
} from '@genfeedai/contexts/analytics/analytics-context';
import { formatPlatformLabel } from '@genfeedai/contracts';
import type {
  IQueryParams,
  IViralHookAnalysis,
  IViralHookVideo,
} from '@genfeedai/contracts/interfaces';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { AnalyticsService } from '@services/analytics/analytics.service';
import { logger } from '@services/core/logger.service';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import Table from '@ui/display/table/Table';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import Pagination from '@ui/navigation/pagination/Pagination';
import { format } from 'date-fns';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import type { AnalyticsHooksProps } from '@/features/analytics/props/analytics-hooks.props';
import { useClientPagination } from '@/hooks/data/pagination/use-client-pagination/use-client-pagination';

import HookAnalysisSection from './HookAnalysisSection';
import HookLibrary from './HookLibrary';
import HookStatCards from './HookStatCards';
import PlatformPerformanceSection from './PlatformPerformanceSection';

const PAGE_SIZE = 10;
const EMPTY_VIDEOS: IViralHookVideo[] = [];
const OUTLIER_TIERS = ['outlier', 'breakout'] as const;

const createDefaultAnalysis = (): IViralHookAnalysis => ({
  hookEffectiveness: [],
  topHooks: [],
  topPlatforms: [],
  totalVideos: 0,
});
const DEFAULT_ANALYSIS = createDefaultAnalysis();

export default function AnalyticsHooks({
  brandId: propBrandId,
}: AnalyticsHooksProps) {
  const translate = useTranslations('pages.analytics.hooks');

  const {
    brandId: contextBrandId,
    organizationId,
    selectedBrand,
    credentials = [],
  } = useBrand();
  const { dateRange, filters, refreshTrigger, setFilter } =
    useAnalyticsContext();
  const searchParams = useSearchParams();
  const translateFilter = useTranslations('pages.analytics.hooksOutlierFilter');
  const translateTotal = useTranslations('ui.listTotals');
  const brandId = propBrandId || contextBrandId;
  const postId = searchParams.get('postId')?.trim() || undefined;
  const minOutlierTier = OUTLIER_TIERS.find((tier) => tier === filters.tier);

  const endDate = dateRange.endDate
    ? format(dateRange.endDate, 'yyyy-MM-dd')
    : undefined;
  const startDate = dateRange.startDate
    ? format(dateRange.startDate, 'yyyy-MM-dd')
    : undefined;

  const hooksQuery = useAuthedQuery({
    enabled: Boolean(organizationId),
    queryFn: async (service) => {
      const url = 'GET /analytics/hooks';
      const query: IQueryParams = { endDate, startDate };
      if (brandId) {
        query.brand = brandId;
        query.brandId = brandId;
      }
      if (minOutlierTier) {
        query.minOutlierTier = minOutlierTier;
      }
      if (postId) {
        query.postId = postId;
      }

      try {
        const response = await service.getViralHooks(query);
        logger.info(`${url} success`, response);
        return {
          analysis: response.analysis ?? createDefaultAnalysis(),
          videos: response.videos ?? [],
        };
      } catch (error) {
        // The page reads a failed analysis as an empty one.
        logger.error(`${url} failed`, error);
        return { analysis: createDefaultAnalysis(), videos: [] };
      }
    },
    queryKey: [
      'analytics',
      'hooks',
      organizationId,
      brandId ?? null,
      startDate ?? null,
      endDate ?? null,
      minOutlierTier ?? null,
      postId ?? null,
    ],
    refreshKey: refreshTrigger,
    service: (token: string) => AnalyticsService.getInstance(token),
  });
  const videos: IViralHookVideo[] | null = hooksQuery.data?.videos ?? null;
  const analysisData: IViralHookAnalysis =
    hooksQuery.data?.analysis ?? DEFAULT_ANALYSIS;
  // Skeleton only while nothing is cached for this scope and filter.
  const isLoading = videos === null;

  const toolbar = useMemo(() => {
    const facets: FilterMenuFacet[] = [
      {
        defaultValue: '',
        key: 'tier',
        label: translateFilter('label'),
        onChange: (value) => setFilter('tier', value || undefined),
        options: [
          { label: translateFilter('outliersFirst'), value: 'outlier' },
          { label: translateFilter('breakoutsOnly'), value: 'breakout' },
        ],
        selection: 'single',
        value: minOutlierTier ?? '',
      },
    ];
    return <FilterMenu facets={facets} onClear={() => setFilter('tier')} />;
  }, [minOutlierTier, setFilter, translateFilter]);

  useAnalyticsToolbar(toolbar);

  const { currentPage, goToPage, pageItems, totalPages } = useClientPagination(
    videos ?? EMPTY_VIDEOS,
    { pageSize: PAGE_SIZE, resetKey: minOutlierTier ?? '' },
  );

  return (
    <div>
      <div className="space-y-8 pb-12">
        <HookStatCards analysisData={analysisData} isLoading={isLoading} />

        <PlatformPerformanceSection topPlatforms={analysisData.topPlatforms} />

        <section className="space-y-4">
          <Table<IViralHookVideo>
            isPaginated
            label={translate('postHookBreakdown')}
            items={pageItems}
            isLoading={isLoading}
            columns={[
              {
                className: 'min-w-48',
                header: translate('post'),
                key: 'title',
                render: (video) => (
                  <p className="font-semibold line-clamp-1">
                    {stripHtmlToPlainText(video.title)}
                  </p>
                ),
              },
              {
                className: 'min-w-64',
                header: translate('hook'),
                key: 'hook',
                render: (video) =>
                  video.hook ? (
                    <p className="text-sm line-clamp-2">
                      {stripHtmlToPlainText(video.hook)}
                    </p>
                  ) : (
                    <p className="text-xs text-foreground/60">
                      {translate('noHookDetected')}
                    </p>
                  ),
              },
              {
                className: 'w-32',
                header: translate('platforms'),
                key: 'platforms',
                render: (video) => (
                  <div className="flex gap-2">
                    {video.platforms.map((platform) => {
                      const accounts = credentials.filter(
                        (account) =>
                          account.brandId === brandId &&
                          account.platform === platform &&
                          account.isConnected,
                      );
                      const account =
                        accounts.length === 1 ? accounts[0] : undefined;
                      const brand =
                        brandId === contextBrandId ? selectedBrand : undefined;
                      return (
                        <span
                          key={platform}
                          role="img"
                          aria-label={formatPlatformLabel(platform) ?? platform}
                        >
                          <ConnectedAccountAvatar
                            isDecorative
                            account={{
                              platform,
                              name: account?.externalName || brand?.label,
                              avatarUrl:
                                account?.externalAvatar || brand?.logoUrl,
                            }}
                          />
                        </span>
                      );
                    })}
                  </div>
                ),
              },
              {
                className: 'w-28',
                header: (
                  <AnalyticsMetricLabel metric="views">
                    {translate('views')}
                  </AnalyticsMetricLabel>
                ),
                key: 'totalViews',
                render: (video) => (
                  <span className="text-sm font-medium">
                    {formatCompactNumber(video.totalViews)}
                  </span>
                ),
              },
              {
                className: 'w-28',
                header: (
                  <AnalyticsMetricLabel metric="engagement">
                    {translate('engagement')}
                  </AnalyticsMetricLabel>
                ),
                key: 'totalEngagement',
                render: (video) => (
                  <span className="text-sm font-medium">
                    {formatCompactNumber(video.totalEngagement)}
                  </span>
                ),
              },
            ]}
            getRowKey={(video) => video.id}
          />
          <Pagination
            currentPage={currentPage}
            onPageChange={goToPage}
            totalItems={videos?.length ?? 0}
            totalLabel={translateTotal('posts', { count: videos?.length ?? 0 })}
            totalPages={totalPages}
          />
        </section>

        <HookLibrary
          key={brandId}
          hooks={analysisData.hookEffectiveness}
          videos={videos ?? EMPTY_VIDEOS}
        />
        <HookAnalysisSection analysisData={analysisData} />
      </div>
    </div>
  );
}
