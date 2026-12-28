'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { DISCOVERY_TOPICS_HREF } from '@genfeedai/contracts/constants';
import {
  CAPTION_OPENING_MIN_CREATORS,
  type CaptionOpeningGroup,
  OUTLIER_ACCOUNT_SIZES,
  OUTLIER_FORMAT_MIN_CREATORS,
  OUTLIER_LIBRARY_LISTED_PLATFORMS,
  OUTLIER_NICHES,
  OUTLIER_POST_TYPES,
  OUTLIER_POSTED_BY,
  OUTLIER_VIDEO_FORMATS,
  type OutlierFormatGroup,
  type OutlierLibraryPostResponse,
  type OutlierLibraryTier,
} from '@genfeedai/contracts/interfaces';
import {
  multipleBadge,
  tierVariant,
  viewsBadge,
} from '@genfeedai/helpers/analytics/outlier-badges.helper';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { TableColumn } from '@props/ui/display/table.props';
import { OutlierLibraryService } from '@services/analytics/outlier-library.service';
import { logger } from '@services/core/logger.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import SearchField from '@ui/content/search-field/SearchField';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import Table from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import Container from '@ui/layout/container/Container';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import Pagination from '@ui/navigation/pagination/Pagination';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { ExternalLink, TrendingUp } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import {
  useResearchQueryState,
  useResearchSearchParamState,
} from '@/features/research/work-surface/ResearchWorkSurfaceProvider';
import OutlierPostPlayer from '@/features/trends/outliers/outlier-post-player';
import { useBrandOutlierNiche } from '@/features/trends/outliers/use-brand-outlier-niche';
import type { TrendsOutliersProps } from '@/features/trends/props/trends-outliers.props';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';

const PAGE_SIZE = 100;
const TIERS: readonly OutlierLibraryTier[] = ['outlier', 'breakout'];
/** The niche param when a person cleared the niche the brand starts on. */
const NICHE_CLEARED = 'all';
const GROUP_VALUES = ['none', 'creator'] as const;

type OutlierGroup = (typeof GROUP_VALUES)[number];

function readList<Value extends string>(
  raw: string,
  allowed: readonly Value[],
): Value[] {
  return raw
    .split(',')
    .filter((value): value is Value =>
      (allowed as readonly string[]).includes(value),
    );
}

/** Both choices selected is no choice at all, so the server gets no filter. */
function onlyOne<Value extends string>(
  values: readonly Value[],
  all: readonly Value[],
): Value | undefined {
  return values.length === 1 && all.length > 1 ? values[0] : undefined;
}

/**
 * The outliers view of Trends (#11643): public posts that beat their own
 * creator's typical post, with post evidence and recent reads first. A row
 * opens the platform's player or shows the caption where it has none.
 */
export default function TrendsOutliers({
  sourceFacet,
  title,
}: TrendsOutliersProps) {
  const translate = useTranslations('pages.discoveryTrends.outliers');
  const translateDesk = useTranslations('pages.discoveryTrends.desk');
  const translateTotal = useTranslations('ui.listTotals');

  const { href } = useOrgUrl();
  const isDesktop = useIsDesktopNavigation();
  const remix = useOptionalDiscoveryRemix();
  const [search, setSearch] = useResearchQueryState();
  const [platformParam, setPlatformParam] = useResearchSearchParamState<string>(
    { defaultValue: '', key: 'platform', maxLength: 400 },
  );
  const [tierParam, setTierParam] = useResearchSearchParamState<string>({
    defaultValue: '',
    key: 'tier',
    maxLength: 400,
  });
  const [nicheParam, setNicheParam] = useResearchSearchParamState<string>({
    defaultValue: '',
    key: 'niche',
    maxLength: 400,
  });
  const [typeParam, setTypeParam] = useResearchSearchParamState<string>({
    defaultValue: '',
    key: 'type',
    maxLength: 400,
  });
  const [videoFormatParam, setVideoFormatParam] =
    useResearchSearchParamState<string>({
      defaultValue: '',
      key: 'videoFormat',
      maxLength: 400,
    });
  const [sizeParam, setSizeParam] = useResearchSearchParamState<string>({
    defaultValue: '',
    key: 'size',
    maxLength: 400,
  });
  const [postedByParam, setPostedByParam] = useResearchSearchParamState<string>(
    { defaultValue: '', key: 'postedBy', maxLength: 400 },
  );
  const brandNiche = useBrandOutlierNiche();
  const [group, setGroup] = useResearchSearchParamState<OutlierGroup>({
    allowedValues: GROUP_VALUES,
    defaultValue: 'none',
    key: 'group',
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [pageState, setPageState] = useState({ filterKey: '', page: 1 });

  const platforms = readList(platformParam, OUTLIER_LIBRARY_LISTED_PLATFORMS);
  const tiers = readList(tierParam, TIERS);
  const platform = onlyOne(platforms, OUTLIER_LIBRARY_LISTED_PLATFORMS);
  const tier = onlyOne(tiers, TIERS);
  // Starts on the brand's own niche; clearing it is remembered in the URL, so
  // the start never comes back over the person's choice.
  const niches =
    nicheParam === NICHE_CLEARED
      ? []
      : nicheParam
        ? readList(nicheParam, OUTLIER_NICHES)
        : brandNiche
          ? [brandNiche]
          : [];
  const types = readList(typeParam, OUTLIER_POST_TYPES);
  const videoFormats = readList(videoFormatParam, OUTLIER_VIDEO_FORMATS);
  const sizes = readList(sizeParam, OUTLIER_ACCOUNT_SIZES);
  const postedByValues = readList(postedByParam, OUTLIER_POSTED_BY);
  const postedBy = onlyOne(postedByValues, OUTLIER_POSTED_BY);
  const query = search.trim();
  const filterKey = [
    platform ?? '',
    tier ?? '',
    niches.join(','),
    types.join(','),
    videoFormats.join(','),
    sizes.join(','),
    postedBy ?? '',
    query,
  ].join('|');
  const page = pageState.filterKey === filterKey ? pageState.page : 1;

  const postsQuery = useAuthedQuery({
    queryFn: async (service, signal) => {
      try {
        return await service.listPosts(
          {
            limit: PAGE_SIZE,
            page,
            ...(platform ? { platform } : {}),
            ...(query ? { search: query } : {}),
            ...(tier ? { tier } : {}),
            ...(niches.length > 0 ? { niche: niches } : {}),
            ...(types.length > 0 ? { type: types } : {}),
            ...(videoFormats.length > 0 ? { videoFormat: videoFormats } : {}),
            ...(sizes.length > 0 ? { accountSize: sizes } : {}),
            ...(postedBy ? { postedBy } : {}),
          },
          signal,
        );
      } catch (error) {
        logger.error('GET /outlier-library failed', error);
        throw error;
      }
    },
    queryKey: [
      'outlier-library',
      platform ?? null,
      tier ?? null,
      niches.join(','),
      types.join(','),
      videoFormats.join(','),
      sizes.join(','),
      postedBy ?? null,
      query,
      page,
    ],
    service: (token: string) => OutlierLibraryService.getInstance(token),
  });

  const posts = useMemo(() => {
    const rows = postsQuery.data?.docs ?? [];
    return group === 'creator'
      ? [...rows].sort((left, right) =>
          left.creator.handle.localeCompare(right.creator.handle),
        )
      : rows;
  }, [group, postsQuery.data?.docs]);
  const total = postsQuery.data?.total ?? 0;
  const isEmpty = Boolean(
    postsQuery.data && !postsQuery.isFetching && total === 0,
  );

  const facets: FilterMenuFacet[] = [
    sourceFacet,
    {
      key: 'platform',
      label: translate('filters.platform'),
      onChange: (values) => setPlatformParam(values.join(',')),
      options: OUTLIER_LIBRARY_LISTED_PLATFORMS.map((value) => ({
        icon: getPlatformIcon(value, 'size-4'),
        label: translate(`platforms.${value}`),
        value,
      })),
      selection: 'multiple',
      values: platforms,
    },
    {
      key: 'niche',
      label: translate('filters.niche'),
      onChange: (values) =>
        setNicheParam(
          values.length === 0 && brandNiche ? NICHE_CLEARED : values.join(','),
        ),
      options: OUTLIER_NICHES.map((value) => ({
        label: translate(`niches.${value}`),
        value,
      })),
      selection: 'multiple',
      values: niches,
    },
    {
      key: 'type',
      label: translate('filters.type'),
      onChange: (values) => setTypeParam(values.join(',')),
      options: OUTLIER_POST_TYPES.map((value) => ({
        label: translate(`types.${value}`),
        value,
      })),
      selection: 'multiple',
      values: types,
    },
    {
      key: 'videoFormat',
      label: translate('formats.format'),
      onChange: (values) => setVideoFormatParam(values.join(',')),
      options: OUTLIER_VIDEO_FORMATS.map((value) => ({
        label: translate(`formats.types.${value}.name`),
        value,
      })),
      selection: 'multiple',
      values: videoFormats,
    },
    {
      key: 'size',
      label: translate('filters.size'),
      onChange: (values) => setSizeParam(values.join(',')),
      options: OUTLIER_ACCOUNT_SIZES.map((value) => ({
        label: translate(`sizes.${value}`),
        value,
      })),
      selection: 'multiple',
      values: sizes,
    },
    {
      key: 'postedBy',
      label: translate('filters.postedBy'),
      onChange: (values) => setPostedByParam(values.join(',')),
      options: OUTLIER_POSTED_BY.map((value) => ({
        label: translate(`postedBy.${value}`),
        value,
      })),
      selection: 'multiple',
      values: postedByValues,
    },
    {
      key: 'tier',
      label: translate('filters.tier'),
      onChange: (values) => setTierParam(values.join(',')),
      options: TIERS.map((value) => ({
        label: translate(`tiers.${value}`),
        value,
      })),
      selection: 'multiple',
      values: tiers,
    },
    {
      defaultValue: 'none',
      isCounted: false,
      key: 'group',
      label: translate('filters.group'),
      onChange: (value) => setGroup(value as OutlierGroup),
      options: GROUP_VALUES.map((value) => ({
        label: translate(`groups.${value}`),
        value,
      })),
      selection: 'single',
      value: group,
    },
  ];

  const selectedNiche = niches.length === 1 ? niches[0] : null;
  const openings = postsQuery.data?.captionOpenings;
  const groups =
    openings && openings.niche === selectedNiche ? openings.groups : [];
  const formats = postsQuery.data?.formats;
  const renderReadDates = (group: CaptionOpeningGroup) => (
    <div className="whitespace-nowrap">
      <TableDateCell hasTime={false} value={group.oldestCountsReadAt} />
      {group.oldestCountsReadAt !== group.newestCountsReadAt && (
        <>
          {' '}
          – <TableDateCell hasTime={false} value={group.newestCountsReadAt} />
        </>
      )}
    </div>
  );
  const renderExamples = (group: Pick<CaptionOpeningGroup, 'examples'>) => (
    <div className="flex flex-wrap gap-2 md:min-w-56">
      {group.examples.map((example) => {
        const url = getSafeExternalUrl(example.url);
        return url ? (
          <Button
            asChild
            key={example.id}
            tooltip={example.caption}
            size={ButtonSize.SM}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <a href={url} rel="noopener noreferrer" target="_blank">
              @{example.creator}{' '}
              <ExternalLink aria-hidden="true" className="size-3.5" />
            </a>
          </Button>
        ) : null;
      })}
    </div>
  );
  const formatColumns: TableColumn<OutlierFormatGroup>[] = [
    {
      className: 'min-w-44 max-w-96 whitespace-normal',
      header: translate('formats.format'),
      key: 'format',
      render: (group) => (
        <>
          <Text as="div" size="sm" weight="medium">
            {translate(`formats.types.${group.format}.name`)}
          </Text>
          <MetaLine
            as="div"
            items={[translate(`formats.types.${group.format}.description`)]}
          />
          {!isDesktop && (
            <div className="mt-2 space-y-1">
              <MetaLine
                as="div"
                items={[
                  translate('openings.creators'),
                  group.creatorCount.toString(),
                  translate('openings.median'),
                  <Badge
                    key="median"
                    {...multipleBadge(group.medianMultiple)}
                  />,
                ]}
              />
              {renderExamples(group)}
            </div>
          )}
        </>
      ),
      sortable: false,
    },
    {
      header: translate('openings.creators'),
      key: 'creatorCount',
      render: (group) => group.creatorCount,
    },
    {
      header: translate('openings.median'),
      key: 'medianMultiple',
      render: (group) => <Badge {...multipleBadge(group.medianMultiple)} />,
    },
    {
      header: translate('openings.examples'),
      key: 'examples',
      render: renderExamples,
      sortable: false,
    },
  ];
  const openingColumns: TableColumn<CaptionOpeningGroup>[] = [
    {
      className: 'min-w-44',
      header: translate('openings.opening'),
      key: 'type',
      render: (group) => (
        <>
          <Text as="div" size="sm" weight="medium">
            {translate(`openings.types.${group.type}`)}
          </Text>
          <MetaLine as="div" items={[group.formula]} />
          {!isDesktop && (
            <div className="mt-2 space-y-1">
              <MetaLine
                as="div"
                items={[
                  translate('openings.creators'),
                  group.creatorCount.toString(),
                  translate('openings.median'),
                  <Badge
                    key="median"
                    {...multipleBadge(group.medianMultiple)}
                  />,
                ]}
              />
              <div className="flex flex-wrap gap-2 text-xs text-muted-foreground">
                {translate('columns.countsReadAt')}
                {renderReadDates(group)}
              </div>
              {renderExamples(group)}
            </div>
          )}
        </>
      ),
      sortable: false,
    },
    {
      header: translate('openings.creators'),
      key: 'creatorCount',
      render: (group) => group.creatorCount,
    },
    {
      header: translate('openings.median'),
      key: 'medianMultiple',
      render: (group) => <Badge {...multipleBadge(group.medianMultiple)} />,
    },
    {
      header: translate('columns.countsReadAt'),
      key: 'oldestCountsReadAt',
      render: renderReadDates,
      sortable: false,
    },
    {
      header: translate('openings.examples'),
      key: 'examples',
      render: renderExamples,
      sortable: false,
    },
  ];

  const formatLabel = useCallback(
    (post: OutlierLibraryPostResponse) =>
      post.breakdown?.format
        ? translate(`formats.types.${post.breakdown.format}.name`)
        : post.breakdown
          ? translate('formats.notAnalysed')
          : null,
    [translate],
  );

  const columns = useMemo<TableColumn<OutlierLibraryPostResponse>[]>(
    () => [
      {
        className:
          'min-w-[calc(100vw-2.5rem)] max-w-[calc(100vw-2.5rem)] md:w-80 md:min-w-0 md:max-w-80',
        header: translate('columns.post'),
        key: 'caption',
        render: (post) => (
          <div className="flex items-center gap-3">
            <div
              aria-hidden="true"
              className="flex h-12 w-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
            >
              {getPlatformIcon(post.platform, 'size-4')}
            </div>
            <div className="min-w-0">
              <div className="truncate font-medium">
                {post.captionExcerpt ||
                  translate('postBy', { handle: post.creator.handle })}
              </div>
              <MetaLine
                as="div"
                isTruncated
                items={[`@${post.creator.handle}`, post.format]}
              />
              {!isDesktop && (
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {formatLabel(post) && (
                    <Text size="xs">{formatLabel(post)}</Text>
                  )}
                  <Badge {...viewsBadge(post.views)} />
                  <Text size="xs" color="muted">
                    {translate('columns.views')}
                  </Text>
                  <Badge {...multipleBadge(post.outlierRatio)} />
                  <Badge
                    value={post.outlierTier}
                    variant={tierVariant(post.outlierTier)}
                  />
                  <MetaLine
                    as="div"
                    items={[
                      translate('columns.countsReadAt'),
                      <TableDateCell
                        key="read"
                        hasTime={false}
                        value={post.countsReadAt}
                      />,
                    ]}
                  />
                </div>
              )}
            </div>
          </div>
        ),
        sortable: false,
      },
      {
        className: 'hidden whitespace-nowrap md:table-cell',
        header: translate('columns.format'),
        key: 'breakdown',
        render: (post) => formatLabel(post) ?? '–',
        sortable: false,
      },
      {
        header: translate('columns.niche'),
        key: 'niche',
        render: (post) => {
          const niche =
            post.matchedNiche ??
            readList(post.creator.nicheTags.join(','), OUTLIER_NICHES)[0];
          return niche ? (
            <>
              <Text as="div" size="sm">
                {translate(`niches.${niche}`)}
              </Text>
              {post.nicheMatch && (
                <MetaLine
                  as="div"
                  items={[translate(`match.${post.nicheMatch}`)]}
                />
              )}
            </>
          ) : (
            '–'
          );
        },
        sortable: false,
      },
      {
        header: translate('columns.platform'),
        key: 'platform',
        render: (post) => <PlatformBadge platform={post.platform} />,
      },
      {
        header: translate('columns.views'),
        className: 'hidden text-right tabular-nums md:table-cell',
        key: 'views',
        render: (post) => <Badge {...viewsBadge(post.views)} />,
        sortValue: (post) => post.views,
      },
      {
        header: translate('columns.typical'),
        className: 'text-right tabular-nums',
        key: 'medianViews',
        render: (post) =>
          `${formatCompactNumber(post.medianViews)} (${post.sampleSize})`,
        sortValue: (post) => post.medianViews,
      },
      {
        header: translate('columns.multiple'),
        className: 'hidden text-right tabular-nums md:table-cell',
        key: 'outlierRatio',
        render: (post) => <Badge {...multipleBadge(post.outlierRatio)} />,
        sortValue: (post) => post.outlierRatio,
      },
      {
        className: 'hidden md:table-cell',
        header: translate('columns.tier'),
        key: 'outlierTier',
        render: (post) => (
          <Badge
            value={post.outlierTier}
            variant={tierVariant(post.outlierTier)}
          />
        ),
        sortable: false,
      },
      {
        className: 'hidden md:table-cell',
        header: translate('columns.countsReadAt'),
        key: 'countsReadAt',
        render: (post) => (
          <TableDateCell hasTime={false} value={post.countsReadAt} />
        ),
        sortValue: (post) => post.countsReadAt,
      },
      {
        className: 'whitespace-nowrap',
        header: translate('columns.posted'),
        key: 'publishedAt',
        render: (post) => (
          <TableDateCell hasTime={false} value={post.publishedAt} />
        ),
        sortValue: (post) => post.publishedAt,
      },
    ],
    [formatLabel, isDesktop, translate],
  );

  const handleRemix = (post: OutlierLibraryPostResponse) => {
    remix
      ?.openRemix({ kind: 'outlier_post', outlierPostId: post.id })
      .catch(() => {
        /* surfaced via provider status */
      });
  };

  return (
    <Container
      bodyClassName="space-y-6"
      icon={TrendingUp}
      label={title}
      refresh={
        <ButtonRefresh
          isRefreshing={postsQuery.isFetching}
          onClick={() => void postsQuery.refetch()}
        />
      }
      leading={
        <SearchField
          ariaLabel={translate('searchLabel')}
          onSearch={setSearch}
          placeholder={translate('searchPlaceholder')}
          value={search}
        >
          <FilterMenu
            align="start"
            allLabel={translateDesk('filters.all')}
            clearLabel={translateDesk('filters.clear')}
            facets={facets}
            getActiveCountLabel={(count) =>
              translateDesk('filters.activeCount', { count })
            }
            isAttached
            label={translateDesk('filters.menu')}
            onClear={() => {
              setPlatformParam('');
              setTierParam('');
              setNicheParam(brandNiche ? NICHE_CLEARED : '');
              setTypeParam('');
              setVideoFormatParam('');
              setSizeParam('');
              setPostedByParam('');
              setGroup('none');
            }}
          />
        </SearchField>
      }
    >
      <section className="space-y-2">
        <Text as="h2" size="base" weight="semibold">
          <MetaLine
            isInline
            items={[
              translate('formats.title'),
              selectedNiche && translate(`niches.${selectedNiche}`),
            ]}
          />
        </Text>
        {formats && (
          <Text as="p" color="muted" size="sm">
            {formats.groups.length
              ? translate('formats.intro', { count: formats.analysedCount })
              : translate('formats.sparse', {
                  count: OUTLIER_FORMAT_MIN_CREATORS,
                })}
          </Text>
        )}
        {formats && formats.groups.length > 0 && (
          <Table<OutlierFormatGroup>
            enableDragScroll
            ariaLabel={translate('formats.title')}
            columns={isDesktop ? formatColumns : formatColumns.slice(0, 1)}
            getRowKey={(group) => group.format}
            items={formats.groups}
          />
        )}
      </section>
      <section className="space-y-2">
        <Text as="h2" size="base" weight="semibold">
          <MetaLine
            isInline
            items={[
              translate('openings.title'),
              selectedNiche && translate(`niches.${selectedNiche}`),
            ]}
          />
        </Text>
        {!selectedNiche ? (
          <Text as="p" color="muted" size="sm">
            {translate('openings.choose')}
          </Text>
        ) : groups.length ? (
          <>
            <Text as="p" color="muted" size="sm">
              {translate('openings.intro', {
                niche: translate(`niches.${selectedNiche}`),
              })}
            </Text>
            <Table<CaptionOpeningGroup>
              enableDragScroll
              ariaLabel={translate('openings.title')}
              columns={isDesktop ? openingColumns : openingColumns.slice(0, 1)}
              getRowKey={(group) => group.type}
              items={groups}
            />
          </>
        ) : postsQuery.data && !postsQuery.isFetching ? (
          <Text as="p" color="muted" size="sm">
            {isEmpty
              ? translate('openings.noPosts', {
                  niche: translate(`niches.${selectedNiche}`),
                })
              : translate('openings.sparse', {
                  count: CAPTION_OPENING_MIN_CREATORS,
                })}
          </Text>
        ) : null}
        {(!selectedNiche || isEmpty) && (
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.LINK}
            withWrapper={false}
          >
            <Link href={href(DISCOVERY_TOPICS_HREF)}>
              {translate('openings.browseTopics')}
            </Link>
          </Button>
        )}
      </section>
      <section className="space-y-2">
        <Text as="h2" size="base" weight="semibold">
          {translateDesk('sourceTabs.outliers')}
        </Text>
        <Text as="p" color="muted" size="sm">
          {translate(
            niches.length && group === 'none' ? 'rankedIntro' : 'intro',
          )}
        </Text>
        <Table<OutlierLibraryPostResponse>
          enableDragScroll
          isPaginated
          activeRowId={openId}
          ariaLabel={translate('tableLabel')}
          columns={columns}
          emptyLabel={translate('empty')}
          error={
            postsQuery.isError && !postsQuery.data
              ? {
                  onRetry: () => void postsQuery.refetch(),
                  title: translate('loadError'),
                }
              : undefined
          }
          getGroupHeading={
            group === 'creator'
              ? (post) => ({
                  content: (
                    <div className="px-4 py-2 text-xs font-medium text-muted-foreground">
                      @{post.creator.handle}
                    </div>
                  ),
                  key: post.creator.id,
                })
              : undefined
          }
          getItemId={(post) => post.id}
          getRowKey={(post) => post.id}
          isLoading={postsQuery.isLoading}
          items={posts}
          onRowClick={(post) =>
            setOpenId((current) => (current === post.id ? null : post.id))
          }
          renderExpandedRow={(post) =>
            post.id === openId ? (
              <div className="sticky left-0 w-[calc(100vw-4.75rem)] whitespace-normal py-4 md:p-4 md:static md:w-auto md:max-w-4xl">
                <OutlierPostPlayer
                  isRemixAvailable={Boolean(remix)}
                  onRemix={handleRemix}
                  post={post}
                />
              </div>
            ) : undefined
          }
        />
        <Pagination
          currentPage={page}
          onPageChange={(nextPage) =>
            setPageState({ filterKey, page: nextPage })
          }
          totalItems={total}
          totalLabel={translateTotal('outliers', { count: total })}
          totalPages={Math.max(1, Math.ceil(total / PAGE_SIZE))}
        />
        <p className="text-xs text-muted-foreground">{translate('footnote')}</p>
      </section>
    </Container>
  );
}
