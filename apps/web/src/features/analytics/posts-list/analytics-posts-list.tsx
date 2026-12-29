'use client';

import {
  useAnalyticsContext,
  useAnalyticsSearch,
  useAnalyticsToolbar,
} from '@contexts/analytics/analytics-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  AnalyticsMetric,
  ButtonSize,
  ButtonVariant,
  PageScope,
} from '@genfeedai/contracts';
import { WHAT_WORKED_FORMATS } from '@genfeedai/contracts/constants';
import type { ExtensionPublicationCaptureResult } from '@genfeedai/contracts/interfaces/content/extension-publication.interface';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { stripHtmlToPlainText } from '@helpers/security/strip-html.helper';
import { getDateRangeWithDefaults } from '@helpers/utils/date-range.util';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useSyncedState } from '@hooks/utils/use-synced-state/use-synced-state';
import SearchField from '@ui/content/search-field/SearchField';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import AnalyticsReportingFilters from '@/features/analytics/components/AnalyticsReportingFilters';
import { useWinnerPosts } from '@/features/analytics/hooks/use-winner-posts/use-winner-posts';
import AnalyticsPostsGrid from '@/features/analytics/posts-list/analytics-posts-grid';
import AnalyticsWinnersTable from '@/features/analytics/posts-list/analytics-winners-table';
import TrackPostLinkModal from '@/features/analytics/posts-list/track-post-link-modal';
import type { AnalyticsPostGridItem } from '@/features/analytics/props/analytics-posts-grid.props';
import { buildAnalyticsPerformanceQuery } from '@/features/analytics/reporting-selection';
import PostDetailPanel from '@/features/posts/detail/PostDetailPanel';
import {
  POSTS_SOURCE_EXTENSION,
  parsePostsSource,
} from '@/features/posts/list/posts-list-query';
import { useTopPosts } from '@/hooks/data/analytics/use-top-posts/use-top-posts';

const METRIC_OPTIONS: Array<{
  labelKey: string;
  value:
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.LIKES;
}> = [
  { labelKey: 'views', value: AnalyticsMetric.VIEWS },
  { labelKey: 'engagement', value: AnalyticsMetric.ENGAGEMENT },
  { labelKey: 'likes', value: AnalyticsMetric.LIKES },
];

const SHOW_ALL = 'all';
const SHOW_WINNERS = 'winners';
const FORMAT_ALL = 'all';
const SOURCE_ALL = 'all';
const POSTS_PAGE_SIZE = 12;

export default function AnalyticsPostsList() {
  const translate = useTranslations('pages.analytics.postsList');
  const translateTotal = useTranslations('ui.listTotals');
  const metricT = useTranslations('pages.analytics.metricLabels');

  const { replace } = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const urlFocusedPostId = searchParams.get('postId')?.trim() || '';
  const [localFocusedPostId, setLocalFocusedPostId] = useSyncedState<
    string | null
  >(urlFocusedPostId || null);
  const { filters, setFilter, brandId, dateRange } = useAnalyticsContext();
  const { startDate, endDate } = getDateRangeWithDefaults(
    dateRange.startDate ?? undefined,
    dateRange.endDate ?? undefined,
  );
  const performanceQuery = buildAnalyticsPerformanceQuery({
    startDate,
    endDate,
    platform: filters.platform,
    credentialId: filters.credentialId,
  });
  const trackTriggerRef = useRef<HTMLButtonElement>(null);
  const [isTrackModalOpen, setIsTrackModalOpen] = useState(false);
  const [trackingResult, setTrackingResult] =
    useState<ExtensionPublicationCaptureResult | null>(null);
  const translateTrack = useTranslations('pages.analytics.trackPost');
  const focusedPostId = localFocusedPostId ?? '';
  const search = filters.query ?? focusedPostId;
  const metric = (filters.metric ?? AnalyticsMetric.VIEWS) as
    | AnalyticsMetric.VIEWS
    | AnalyticsMetric.ENGAGEMENT
    | AnalyticsMetric.LIKES;
  const platform = filters.platform ?? 'all';
  const isWinnersView = filters.show === SHOW_WINNERS && !filters.credentialId;
  const winnerFormat = WHAT_WORKED_FORMATS.find(
    (value) => value === filters.format,
  );
  // Winners have no source scope, so the filter only applies to all posts.
  const source = isWinnersView ? undefined : parsePostsSource(filters.source);
  const translateWinners = useTranslations('pages.analytics.winners');
  const reporting = useTranslations('pages.analytics.reporting');
  const translateSource = useTranslations('pages.analytics.sourceFilter');

  const setFocusedPost = useCallback(
    (postId?: string) => {
      setLocalFocusedPostId(postId ?? null);
      const nextSearchParams = new URLSearchParams(queryString);
      if (postId) {
        nextSearchParams.set('postId', postId);
      } else {
        nextSearchParams.delete('postId');
      }
      const query = nextSearchParams.toString();
      replace(query ? `${pathname}?${query}` : pathname);
    },
    [pathname, replace, queryString, setLocalFocusedPostId],
  );

  const [page, setPage] = useState(1);
  useResetOnChange(
    [
      brandId,
      performanceQuery,
      metric,
      source,
      search,
      focusedPostId,
      isWinnersView,
    ],
    () => setPage(1),
  );
  const { isLoading, topPosts, error, refetch } = useTopPosts({
    brandId,
    limit: POSTS_PAGE_SIZE,
    page,
    query: filters.query?.trim() || undefined,
    postId: focusedPostId || undefined,
    metric,
    platform: platform === 'all' ? undefined : platform,
    source,
  });

  const winnerPosts = useWinnerPosts({
    brandId,
    format: winnerFormat,
    isEnabled: isWinnersView && !filters.credentialId,
    limit: 50,
    platform: platform === 'all' ? undefined : platform,
  });

  const { credentials, selectedBrand } = useBrand();
  const rankedItems: AnalyticsPostGridItem[] = useMemo(() => {
    return topPosts.map((post, index) => {
      const content = stripHtmlToPlainText(post.description);
      const label = stripHtmlToPlainText(post.label) || content;
      return {
        avatarUrl:
          (post.credentialId
            ? credentials?.find((account) => account.id === post.credentialId)
                ?.externalAvatar
            : undefined) ||
          post.brandLogo ||
          (brandId && selectedBrand?.id === brandId
            ? selectedBrand.logoUrl
            : undefined),
        content,
        brandName: post.brandName || 'Unknown brand',
        engagementRate: post.engagementRate || 0,
        ingredientUrl: post.ingredientUrl,
        isVideo: post.isVideo,
        label: label || 'Untitled Post',
        platform: post.platform,
        postId: post.postId,
        credentialId: post.credentialId,
        performanceQuery,
        // Rank is the post's place in the sorted response, not in the search.
        rank: post.rank ?? (page - 1) * POSTS_PAGE_SIZE + index + 1,
        thumbnailUrl: post.thumbnailUrl,
        totalEngagement: post.totalEngagement || 0,
        totalViews: post.totalViews,
        totalImpressions: post.totalImpressions,
        measuredAt: post.measuredAt,
        measurementBasis: post.measurementBasis,
        visibility: post.visibility,
        source: post.source,
        metricsStatus: post.metricsStatus,
      };
    });
  }, [brandId, credentials, selectedBrand, performanceQuery, page, topPosts]);
  const total = topPosts[0]?.matchCount ?? topPosts.length;
  const totalPages = Math.max(1, Math.ceil(total / POSTS_PAGE_SIZE));
  if (!isLoading && !error && page > totalPages) setPage(1);

  const filterMenu = useMemo(() => {
    const facets: FilterMenuFacet[] = [
      {
        defaultValue: SHOW_ALL,
        key: 'show',
        label: translateWinners('showLabel'),
        onChange: (value) => {
          setFilter('show', value === SHOW_WINNERS ? value : undefined);
          if (value === SHOW_WINNERS) {
            setFilter('source', undefined);
          }
        },
        options: [
          { label: translateWinners('allPosts'), value: SHOW_ALL },
          ...(filters.credentialId
            ? []
            : [{ label: translateWinners('winners'), value: SHOW_WINNERS }]),
        ],
        selection: 'single',
        value: isWinnersView ? SHOW_WINNERS : SHOW_ALL,
      },
      ...(isWinnersView
        ? ([
            {
              defaultValue: FORMAT_ALL,
              key: 'format',
              label: translateWinners('format.label'),
              onChange: (value) =>
                setFilter('format', value === FORMAT_ALL ? undefined : value),
              options: [
                { label: translateWinners('format.all'), value: FORMAT_ALL },
                ...WHAT_WORKED_FORMATS.map((value) => ({
                  label: translateWinners(`format.${value}`),
                  value,
                })),
              ],
              selection: 'single',
              value: winnerFormat ?? FORMAT_ALL,
            },
          ] satisfies FilterMenuFacet[])
        : ([
            {
              defaultValue: AnalyticsMetric.VIEWS,
              // Rank by orders the posts, it does not narrow them.
              isCounted: false,
              key: 'metric',
              label: translate('rankBy'),
              onChange: (value) => setFilter('metric', value),
              options: METRIC_OPTIONS.map(({ labelKey, value }) => ({
                label: metricT(labelKey),
                value,
              })),
              selection: 'single',
              value: metric,
            },
          ] satisfies FilterMenuFacet[])),
      ...(isWinnersView
        ? []
        : ([
            {
              defaultValue: SOURCE_ALL,
              key: 'source',
              label: translateSource('menuLabel'),
              onChange: (value) => setFilter('source', parsePostsSource(value)),
              options: [
                { label: translateSource('all'), value: SOURCE_ALL },
                {
                  label: translateSource('extension'),
                  value: POSTS_SOURCE_EXTENSION,
                },
              ],
              selection: 'single',
              value: source ?? SOURCE_ALL,
            },
          ] satisfies FilterMenuFacet[])),
    ];

    return (
      <AnalyticsReportingFilters
        facets={facets}
        onClear={() => {
          setFilter('show', undefined);
          setFilter('metric', undefined);
          setFilter('format', undefined);
          setFilter('source', undefined);
        }}
      />
    );
  }, [
    isWinnersView,
    metric,
    metricT,
    filters.credentialId,
    setFilter,
    source,
    translate,
    translateSource,
    translateWinners,
    winnerFormat,
  ]);

  const toolbar = useMemo(() => {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {focusedPostId ? (
          <Button
            label={translate('clearFocus')}
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            onClick={() => setFocusedPost()}
          />
        ) : null}
        <Button
          ref={trackTriggerRef}
          label={translateTrack('title')}
          size={ButtonSize.SM}
          variant={ButtonVariant.SECONDARY}
          isDisabled={!brandId}
          tooltip={!brandId ? translateTrack('selectBrand') : undefined}
          onClick={() => setIsTrackModalOpen(true)}
        />
      </div>
    );
  }, [brandId, translateTrack, focusedPostId, setFocusedPost, translate]);

  const searchNode = useMemo(
    () => (
      <SearchField
        ariaLabel={translate('searchPosts')}
        onSearch={(value) => setFilter('query', value)}
        placeholder={translate('searchPosts2')}
        value={search}
      >
        {filterMenu}
      </SearchField>
    ),
    [filterMenu, search, setFilter, translate],
  );

  useAnalyticsToolbar(toolbar);
  useAnalyticsSearch(searchNode);

  return (
    <>
      <p className="text-xs text-muted-foreground">{reporting('postPeriod')}</p>
      {isTrackModalOpen && brandId ? (
        <TrackPostLinkModal
          key={brandId}
          brandId={brandId}
          triggerRef={trackTriggerRef}
          onClose={() => setIsTrackModalOpen(false)}
          onTracked={(result) => {
            setTrackingResult(result);
            setFilter('query', undefined);
            setFilter('show', undefined);
            // A reply is a comment, so the posts list has nothing to focus.
            const postId = result.isComment ? undefined : result.postId;
            setFilter('postId', postId);
            setFocusedPost(postId);
            void refetch();
          }}
        />
      ) : null}
      {trackingResult ? (
        <InlineMessage tone="muted">
          <MetaLine
            isInline
            items={[
              !trackingResult.created
                ? translateTrack('alreadyImported')
                : translateTrack('imported'),
              translateTrack(
                trackingResult.analyticsAvailability === 'eligible'
                  ? 'tracking'
                  : trackingResult.analyticsAvailability ===
                      'api-access-required'
                    ? 'linkedInNotice'
                    : trackingResult.analyticsAvailability ===
                        'missing-credential'
                      ? 'connectAccount'
                      : 'unavailable',
              ),
            ]}
          />
        </InlineMessage>
      ) : null}
      {isWinnersView ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <InlineMessage tone="muted">
              {translateWinners('rankingScope')}
            </InlineMessage>
            <Button
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              label={translateWinners('searchAllPosts')}
              onClick={() => setFilter('show', undefined)}
            />
          </div>
          <AnalyticsWinnersTable
            winners={winnerPosts.winners}
            search={search}
            isLoading={winnerPosts.isLoading}
            hasError={Boolean(winnerPosts.error)}
            onRetry={() => winnerPosts.refetch()}
            onSelectPost={setFocusedPost}
          />
        </>
      ) : (
        <div className="flex flex-col gap-4">
          <AnalyticsPostsGrid
            items={rankedItems}
            isLoading={isLoading}
            error={
              error
                ? {
                    title: translate('postAnalyticsCouldNotBe'),
                    onRetry: () => refetch(),
                  }
                : undefined
            }
            emptyLabel={translate('noPostsFoundForThis')}
            hasAudience={Boolean(source)}
            onSelectPost={setFocusedPost}
          />
          <Pagination
            currentPage={page}
            totalPages={totalPages}
            totalItems={isLoading ? undefined : total}
            totalLabel={translateTotal('posts', {
              count: total,
            })}
            onPageChange={setPage}
          />
        </div>
      )}

      <PostDetailPanel
        postId={focusedPostId || null}
        scope={PageScope.ANALYTICS}
        onClose={() => setFocusedPost()}
      />
    </>
  );
}
