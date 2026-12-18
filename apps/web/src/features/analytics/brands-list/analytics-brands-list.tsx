'use client';

import {
  useAnalyticsContext,
  useAnalyticsSearch,
} from '@contexts/analytics/analytics-context';
import { AnalyticsMetric } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  EMPTY_PAGE_TOTALS,
  ITEMS_PER_PAGE,
} from '@genfeedai/contracts/constants';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import {
  formatCompactNumberIntl,
  formatPercentageSimple,
} from '@helpers/formatting/format/format.helper';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useAuthIdentity } from '@hooks/auth/use-auth-identity/use-auth-identity';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import {
  isCollectionFetchReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import {
  AnalyticsService,
  type IPaginatedBrandsResponse,
} from '@services/analytics/analytics.service';
import { logger } from '@services/core/logger.service';
import { AnalyticsMetricLabel } from '@ui/analytics/metric-definition/AnalyticsMetricInfo';
import SearchField from '@ui/content/search-field/SearchField';
import Table from '@ui/display/table/Table';
import KPISection from '@ui/kpi/kpi-section/KPISection';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo } from 'react';
import AnalyticsBrandSummary from '@/features/analytics/brands-list/analytics-brand-summary';
import { useDebounce } from '@/hooks/utils/use-debounce/use-debounce';

export interface AnalyticsBrandsListProps {
  basePath?: string;
  /**
   * Narrow the list to the brand in the URL (`/:org/:brand/...`); the org
   * route (`/:org/~/...`) still lists every brand. Platform admin pages have
   * no brand of their own and turn this off.
   */
  isBrandScoped?: boolean;
}

const SEARCH_DEBOUNCE_MS = 300;

const SORT_OPTIONS = [
  { labelKey: 'engagement', value: AnalyticsMetric.ENGAGEMENT },
  { labelKey: 'views', value: AnalyticsMetric.VIEWS },
  { labelKey: 'posts', value: AnalyticsMetric.POSTS },
] as const;

export default function AnalyticsBrandsList({
  basePath = APP_ROUTES.ANALYTICS.ROOT,
  isBrandScoped = true,
}: AnalyticsBrandsListProps) {
  const translate = useTranslations('pages.analytics.brandsList');

  const kpiT = useTranslations('pages.analytics.brandsList.kpi');
  const metricT = useTranslations('pages.analytics.metricLabels');
  const { isSignedIn } = useAuthIdentity();
  const scope = useCollectionScope();
  const scopedBrandId = isBrandScoped ? scope.brandId : undefined;
  const isScopeReady = !isBrandScoped || isCollectionFetchReady(scope);
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { replace } = useRouter();
  const currentPage = Number(searchParams.get('page')) || 1;
  const { dateRange, filters, refreshTrigger, setFilter, triggerRefresh } =
    useAnalyticsContext();
  const searchTerm = filters.query ?? '';
  // The API searches, so a keystroke must not cost a request.
  const debouncedSearchTerm = useDebounce(searchTerm, SEARCH_DEBOUNCE_MS);
  const sortBy = (filters.sort ?? AnalyticsMetric.ENGAGEMENT) as
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.POSTS;
  const buildDetailHref = (brandId: string): string => {
    const detailParams = new URLSearchParams(searchParams.toString());
    detailParams.delete('page');
    const query = detailParams.toString();
    return query
      ? `${basePath}/brands/${brandId}?${query}`
      : `${basePath}/brands/${brandId}`;
  };

  const { startDate, endDate } = getDateRangeWithDefaults(
    dateRange?.startDate ?? undefined,
    dateRange?.endDate ?? undefined,
  );
  const hasDateRange = Boolean(dateRange.startDate && dateRange.endDate);
  const listScopeKey = [
    'analytics-brands-list',
    scope.organizationId ?? null,
    scopedBrandId ?? null,
  ];

  // Coming back to the list paints the cached page; the subbar Refresh
  // re-reads in the background and keeps the rows on screen.
  const brandsQuery = useAuthedQuery({
    enabled: isSignedIn === true && isScopeReady && hasDateRange,
    keepPreviousDataWithin: listScopeKey,
    queryFn: async (service: AnalyticsService, signal) => {
      try {
        return await service.getBrandsWithStats(
          {
            ...(scopedBrandId ? { brandId: scopedBrandId } : {}),
            endDate,
            limit: ITEMS_PER_PAGE,
            page: currentPage,
            ...(debouncedSearchTerm ? { search: debouncedSearchTerm } : {}),
            sort: sortBy,
            startDate,
          },
          signal,
        );
      } catch (error) {
        logger.error('Failed to fetch brand analytics list', error);
        throw error;
      }
    },
    queryKey: [
      ...listScopeKey,
      {
        endDate,
        page: currentPage,
        search: debouncedSearchTerm,
        sort: sortBy,
        startDate,
      },
    ],
    refreshKey: refreshTrigger,
    service: (token: string) => AnalyticsService.getInstance(token),
  });
  const brandsResponse: IPaginatedBrandsResponse | null =
    brandsQuery.data ?? null;
  const brandsData = brandsResponse?.data ?? [];
  const totals = brandsResponse?.totals;
  const totalBrands = brandsResponse?.pagination?.total ?? brandsData.length;
  // Pending until the first read lands, so the first paint is a skeleton,
  // not an empty table and zeros.
  const isLoading = brandsQuery.isPending;
  const isError = brandsQuery.isError;
  const isShowingPreviousPage = brandsQuery.isPlaceholderData;
  const resolvedTotalPages = brandsResponse?.pagination?.totalPages;

  // A new search, sort or date range can leave the URL page past the last
  // page of the new result set: start over at page 1.
  // use-effect-audit: ignore moves the URL back to the last page that exists
  useEffect(() => {
    if (
      isShowingPreviousPage ||
      resolvedTotalPages === undefined ||
      currentPage <= Math.max(1, resolvedTotalPages)
    ) {
      return;
    }
    const params = new URLSearchParams(searchParams.toString());
    params.delete('page');
    const query = params.toString();
    replace(query ? `${pathname}?${query}` : pathname, {
      scroll: false,
    });
  }, [
    currentPage,
    isShowingPreviousPage,
    pathname,
    replace,
    resolvedTotalPages,
    searchParams,
  ]);

  const filterMenu = useMemo(() => {
    const facets: FilterMenuFacet[] = [
      {
        defaultValue: AnalyticsMetric.ENGAGEMENT,
        // Sort orders the list, it does not narrow it.
        isCounted: false,
        key: 'sort',
        label: translate('sortBy'),
        onChange: (value) => setFilter('sort', value),
        options: SORT_OPTIONS.map(({ labelKey, value }) => ({
          label: metricT(labelKey),
          value,
        })),
        selection: 'single',
        value: sortBy,
      },
    ];

    return (
      <FilterMenu
        facets={facets}
        isAttached
        onClear={() => setFilter('sort', undefined)}
      />
    );
  }, [metricT, sortBy, setFilter, translate]);

  const search = useMemo(
    () => (
      <SearchField
        ariaLabel={translate('searchBrands')}
        onChange={(e) => setFilter('query', e.target.value)}
        placeholder={translate('searchBrands2')}
        value={searchTerm}
      >
        {filterMenu}
      </SearchField>
    ),
    [filterMenu, searchTerm, setFilter, translate],
  );

  useAnalyticsSearch(search);

  return (
    <>
      <KPISection
        size="sm"
        gridCols={{ desktop: 4, mobile: 1 }}
        isLoading={isLoading && !totals}
        items={[
          {
            label: kpiT('brands'),
            value: formatCompactNumberIntl(totalBrands),
          },
          {
            analyticsMetric: 'posts',
            label: metricT('posts'),
            value: formatCompactNumberIntl(totals?.totalPosts ?? 0),
          },
          {
            analyticsMetric: 'views',
            label: metricT('views'),
            value: formatCompactNumberIntl(totals?.totalViews ?? 0),
          },
          {
            analyticsMetric: 'engagement',
            label: metricT('engagement'),
            trend: totals?.growth,
            trendLabel: kpiT('vsLastPeriod'),
            value: formatCompactNumberIntl(totals?.totalEngagement ?? 0),
          },
        ]}
      />
      <Table
        isPaginated
        ariaLabel={translate('brands')}
        items={brandsData}
        isLoading={isLoading}
        error={
          isError
            ? {
                title: translate('brandAnalyticsCouldNotBe'),
                onRetry: triggerRefresh,
              }
            : undefined
        }
        emptyLabel={
          searchTerm ? 'No brands match your search' : 'No brands found'
        }
        getRowKey={(brand) => brand.id}
        getRowLink={(brand) => ({
          href: buildDetailHref(brand.id),
          label: `Open ${brand.name} analytics`,
        })}
        columns={[
          {
            header: translate('brand'),
            key: 'name',
            render: (brand) => (
              <div className="flex items-center gap-3">
                <BrandAvatar
                  alt={brand.name}
                  name={brand.name}
                  size="lg"
                  src={brand.logo}
                />
                <div>
                  <div className="font-medium">{brand.name}</div>
                  <div className="text-xs text-foreground/60">
                    {brand.organizationName}
                  </div>
                  <div className="text-xs text-foreground/50 mt-0.5">
                    {translate('platformCount', {
                      count: brand.activePlatforms.length,
                    })}
                  </div>
                </div>
              </div>
            ),
          },
          {
            header: (
              <AnalyticsMetricLabel metric="posts">
                {translate('posts')}
              </AnalyticsMetricLabel>
            ),
            key: 'totalPosts',
            render: (brand) => (
              <div className="text-center">
                <div className="font-mono font-semibold">
                  {formatCompactNumberIntl(brand.totalPosts)}
                </div>
                <div className="text-xs text-foreground/50">
                  {translate('published')}
                </div>
              </div>
            ),
          },
          {
            header: (
              <AnalyticsMetricLabel metric="views">
                {translate('views')}
              </AnalyticsMetricLabel>
            ),
            key: 'totalViews',
            render: (brand) => (
              <div className="text-center">
                <div className="font-mono font-semibold">
                  {formatCompactNumberIntl(brand.totalViews)}
                </div>
                <div className="text-xs text-foreground/50">
                  {translate('total')}
                </div>
              </div>
            ),
          },
          {
            header: (
              <AnalyticsMetricLabel metric="engagement">
                {translate('engagement')}
              </AnalyticsMetricLabel>
            ),
            key: 'totalEngagement',
            render: (brand) => (
              <div className="text-center">
                <div className="font-mono font-semibold">
                  {formatCompactNumberIntl(brand.totalEngagement)}
                </div>
                <div className="text-xs text-foreground/50">
                  {translate('interactions')}
                </div>
              </div>
            ),
          },
          {
            header: (
              <AnalyticsMetricLabel metric="engagementRate">
                {translate('engRate')}
              </AnalyticsMetricLabel>
            ),
            key: 'avgEngagementRate',
            render: (brand) => (
              <div className="text-center">
                <div className="font-mono font-semibold">
                  {formatPercentageSimple(brand.avgEngagementRate, 2)}
                </div>
                <div className="text-xs text-foreground/50">
                  {translate('average')}
                </div>
              </div>
            ),
          },
          {
            header: translate('growth'),
            key: 'growth',
            render: (brand) => (
              <div className="text-center">
                <div
                  className={`font-mono font-semibold ${
                    brand.growth > 0
                      ? 'text-success'
                      : brand.growth < 0
                        ? 'text-destructive'
                        : ''
                  }`}
                >
                  {brand.growth > 0 ? '+' : ''}
                  {formatPercentageSimple(brand.growth, 2)}
                </div>
                <div className="text-xs text-foreground/50">
                  {translate('vsLastPeriod')}
                </div>
              </div>
            ),
          },
        ]}
        actions={[]}
        rowSidebar={{
          getId: (brand) => brand.id,
          getSubtitle: (brand) => brand.organizationName,
          getTitle: (brand) => brand.name,
          kind: 'brand',
          render: (brand) => (
            <AnalyticsBrandSummary
              brand={brand}
              openHref={buildDetailHref(brand.id)}
            />
          ),
        }}
      />
      <div className="mt-4">
        <AutoPagination
          showTotal
          totalLabel={
            totalBrands === 1 ? translate('brand') : translate('brands')
          }
          totals={
            brandsResponse
              ? {
                  totalDocs: totalBrands,
                  totalPages: brandsResponse.pagination?.totalPages ?? 1,
                }
              : EMPTY_PAGE_TOTALS
          }
        />
      </div>
    </>
  );
}
