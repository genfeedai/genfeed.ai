'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { useBrandId } from '@contexts/user/brand-context/brand-context';
import { ButtonVariant, ViewType } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  DISCOVERY_MARKET_TRENDS_HREF,
  DISCOVERY_TOPICS_HREF,
} from '@genfeedai/contracts/constants';
import { AdsPlatform } from '@genfeedai/contracts/interfaces';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import type { ViewOption } from '@props/ui/navigation/view-option.props';
import { NotificationsService } from '@services/core/notifications.service';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import CollectionView from '@ui/collection/CollectionView';
import SearchField from '@ui/content/search-field/SearchField';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { MetaLine } from '@ui/typography/meta-line';
import { LayoutGrid, TableProperties, TrendingUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useReducer, useState } from 'react';
import AdsCompetitorSuggestions from '@/features/research/ads/AdsCompetitorSuggestions';
import { DetailSidebar } from '@/features/research/ads/AdsResearchDetailSidebar';
import { useAdsResearchWatchlist } from '@/features/research/ads/useAdsResearchWatchlist';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import ResearchScanBadge from '@/features/research/scans/ResearchScanBadge';
import ResearchScanButton from '@/features/research/scans/ResearchScanButton';
import ResearchScanLimitAlert from '@/features/research/scans/ResearchScanLimitAlert';
import {
  useOptionalResearchWorkSurface,
  useResearchQueryState,
  useResearchSearchParamState,
  useRestoreResearchFinding,
} from '@/features/research/work-surface/ResearchWorkSurfaceProvider';
import {
  type AuthorizedResearchFinding,
  toAdsResearchFinding,
  toSourcePostFinding,
  toTrendContentFinding,
  toTrendVideoFinding,
} from '@/features/research/work-surface/research-work-surface.types';
import {
  DeskEmptyState,
  DiscoveryReadinessCards,
} from '@/features/trends/desk/desk-empty-states';
import DeskFilterRail from '@/features/trends/desk/desk-filter-rail';
import DeskLightTableView from '@/features/trends/desk/desk-light-table-view';
import DeskSelectionBar from '@/features/trends/desk/desk-selection-bar';
import DeskSourcesMenu from '@/features/trends/desk/desk-sources-menu';
import {
  createInitialDeskState,
  type DiscoveryDeskContentTypeFilter,
  discoveryDeskReducer,
  selectVisibleItems,
} from '@/features/trends/desk/desk-state';
import DeskTableView from '@/features/trends/desk/desk-table-view';
import { useDeskAdDetail } from '@/features/trends/desk/use-desk-ad-detail';
import { useDeskKeyboard } from '@/features/trends/desk/use-desk-keyboard';
import { useDiscoveryDeskItems } from '@/features/trends/desk/use-discovery-desk-items';
import { useNicheScan } from '@/features/trends/desk/use-niche-scan';
import FollowSourceModal from '@/features/trends/following/FollowSourceModal';
import TrendsOutliers from '@/features/trends/outliers/trends-outliers';
import type {
  DiscoveryDeskItem,
  DiscoveryDeskOriginFilter,
  DiscoveryDeskSort,
  DiscoveryDeskSource,
} from '@/features/trends/props/discovery-desk.props';

function buildFinding(item: DiscoveryDeskItem): AuthorizedResearchFinding {
  switch (item.raw.kind) {
    case 'trend':
      return toTrendContentFinding(item.raw.item);
    case 'source_post':
      return toSourcePostFinding(item.raw.post);
    case 'viral_video':
      return toTrendVideoFinding(item.raw.video);
    case 'ad':
      return toAdsResearchFinding(item.raw.ad);
    default:
      return item.raw satisfies never;
  }
}

const LEADING_AT_PATTERN = /^@/;

const SOURCE_VALUES: readonly DiscoveryDeskSource[] = [
  'trends',
  'following',
  'imported',
  'ads',
];

const ORIGIN_VALUES: readonly DiscoveryDeskOriginFilter[] = [
  'all',
  'organic',
  'paid',
];

/** `outliers` swaps the signal desk for the outlier library view. */
const DESK_SOURCE_TABS = [
  'all',
  'trends',
  'imported',
  'following',
  'ads',
  'outliers',
] as const;

type DeskSourceParam = DiscoveryDeskSource | 'all' | 'outliers';

function isDeskSourceTab(
  value: string,
): value is (typeof DESK_SOURCE_TABS)[number] {
  return (DESK_SOURCE_TABS as readonly string[]).includes(value);
}

const SORT_VALUES: readonly DiscoveryDeskSort[] = [
  'velocity',
  'virality',
  'recency',
  'engagement',
  'days_running',
];

type DeskProvenParam = 'all' | 'proven';
const PROVEN_VALUES: readonly DeskProvenParam[] = ['all', 'proven'];
/**
 * Discovery "Signal Desk" — the composed replacement for the retired
 * `trends-list.tsx` (public trends) and `following-page.tsx` (creators the
 * brand follows). One item model (`DiscoveryDeskItem`), one filter rail, and
 * two shareable-URL views: the operator Desk table and the media-first
 * "Light table" grid.
 */
function SignalDesk() {
  const translateDesk = useTranslations('pages.discoveryTrends.desk');
  const translateAds = useTranslations('pages.adsResearch');
  const brandId = useBrandId();
  const [isFollowOpen, setIsFollowOpen] = useState(false);
  const { brandSlug, href } = useOrgUrl();
  const settingsHref = useSettingsHref();
  const settingsModalHref = useSettingsModalHref();
  const surface = useOptionalResearchWorkSurface();
  const [search, setSearch] = useResearchQueryState();
  const [view, setView] = useResearchSearchParamState<
    ViewType.TABLE | ViewType.GRID
  >({
    allowedValues: [ViewType.TABLE, ViewType.GRID],
    defaultValue: ViewType.GRID,
    key: 'view',
  });
  const [sourceParam, setSourceParam] =
    useResearchSearchParamState<DeskSourceParam>({
      allowedValues: [...SOURCE_VALUES, 'all', 'outliers'],
      defaultValue: 'all',
      key: 'source',
    });
  // `outliers` unmounts this desk, so its filters keep reading as "all".
  const deskSource = sourceParam === 'outliers' ? 'all' : sourceParam;
  const [originParam, setOriginParam] =
    useResearchSearchParamState<DiscoveryDeskOriginFilter>({
      allowedValues: ORIGIN_VALUES,
      defaultValue: 'all',
      key: 'origin',
    });
  const [provenParam, setProvenParam] =
    useResearchSearchParamState<DeskProvenParam>({
      allowedValues: PROVEN_VALUES,
      defaultValue: 'all',
      key: 'proven',
    });
  const [sortParam, setSortParam] =
    useResearchSearchParamState<DiscoveryDeskSort>({
      allowedValues: SORT_VALUES,
      defaultValue: 'velocity',
      key: 'sort',
    });
  const [platformParam, setPlatformParam] = useResearchSearchParamState<string>(
    {
      defaultValue: '',
      key: 'platform',
      maxLength: 400,
    },
  );

  const [state, dispatch] = useReducer(
    discoveryDeskReducer,
    undefined,
    createInitialDeskState,
  );

  // URL params are the source of truth for filters/sort/view; reconcile the
  // reducer state on every param change (back/forward nav, shared links,
  // the source filter).
  if (state.filters.origin !== originParam) {
    dispatch({ origin: originParam, type: 'SET_ORIGIN' });
  }

  const provenOnly = provenParam === 'proven';
  if (state.filters.provenOnly !== provenOnly) {
    dispatch({ provenOnly, type: 'SET_PROVEN_ONLY' });
  }

  if (state.filters.source !== deskSource) {
    dispatch({ source: deskSource, type: 'SET_SOURCE' });
  }

  if (state.sort !== sortParam) {
    dispatch({ sort: sortParam, type: 'SET_SORT' });
  }

  const nextPlatforms = new Set(
    platformParam ? platformParam.split(',').filter(Boolean) : [],
  );
  const currentPlatforms = state.filters.platforms;
  const isSamePlatforms =
    currentPlatforms.size === nextPlatforms.size &&
    Array.from(currentPlatforms).every((platform) =>
      nextPlatforms.has(platform),
    );
  if (!isSamePlatforms) {
    dispatch({ platforms: nextPlatforms, type: 'SET_PLATFORMS' });
  }

  const {
    error,
    isLoading,
    isRefreshing,
    items: rawItems,
    refresh,
    sources,
    summary,
  } = useDiscoveryDeskItems();
  const adDetail = useDeskAdDetail();
  const { annotateSavedAd } = adDetail;
  const items = useMemo<DiscoveryDeskItem[]>(
    () =>
      rawItems.map((item) => {
        if (item.raw.kind !== 'ad') return item;
        const ad = annotateSavedAd(item.raw.ad);
        return ad === item.raw.ad
          ? item
          : { ...item, raw: { ad, kind: 'ad' as const } };
      }),
    [annotateSavedAd, rawItems],
  );
  const {
    isScanning,
    scan: scanNiche,
    status: trendsScanStatus,
  } = useNicheScan(refresh);
  const watchlist = useAdsResearchWatchlist(() => {
    void refresh();
  });
  const isPaidFocus = originParam === 'paid' || sourceParam === 'ads';
  const showCompetitorFirstVisit =
    isPaidFocus &&
    !watchlist.isLoading &&
    watchlist.advertisers.length === 0 &&
    watchlist.suggestions.length > 0 &&
    watchlist.scanStatus?.remaining !== 0;

  const visibleItems = useMemo(
    () => selectVisibleItems(items, state),
    [items, state],
  );

  const filteredBySearch = useMemo(() => {
    if (!search.trim()) {
      return visibleItems;
    }

    const query = search.toLowerCase();
    return visibleItems.filter((item) =>
      [
        item.authorHandle,
        item.authorName,
        item.platform,
        item.text,
        item.title,
        item.trendTopic,
        ...item.matchedTrends,
      ]
        .filter(Boolean)
        .some((value) => value?.toLowerCase().includes(query)),
    );
  }, [search, visibleItems]);

  const findings = useMemo(
    () => filteredBySearch.map(buildFinding),
    [filteredBySearch],
  );
  const currentError = error;
  useRestoreResearchFinding(findings, isLoading || Boolean(currentError));

  const visibleKeys = useMemo(
    () => filteredBySearch.map((item) => item.key),
    [filteredBySearch],
  );

  const handleTogglePlatform = useCallback(
    (platform: string) => {
      const next = new Set(state.filters.platforms);
      if (next.has(platform)) {
        next.delete(platform);
      } else {
        next.add(platform);
      }
      dispatch({ platforms: next, type: 'SET_PLATFORMS' });
      setPlatformParam(Array.from(next).join(','));
    },
    [setPlatformParam, state.filters.platforms],
  );

  const handleClearPlatforms = useCallback(() => {
    dispatch({ platforms: new Set(), type: 'SET_PLATFORMS' });
    setPlatformParam('');
  }, [setPlatformParam]);

  const handleOriginChange = useCallback(
    (value: DiscoveryDeskOriginFilter) => {
      dispatch({ origin: value, type: 'SET_ORIGIN' });
      setOriginParam(value);
    },
    [setOriginParam],
  );

  const handleProvenOnlyChange = useCallback(
    (value: boolean) => {
      dispatch({ provenOnly: value, type: 'SET_PROVEN_ONLY' });
      setProvenParam(value ? 'proven' : 'all');
    },
    [setProvenParam],
  );

  const handleSourceChange = useCallback(
    (value: DeskSourceParam) => {
      dispatch({
        source: value === 'outliers' ? 'all' : value,
        type: 'SET_SOURCE',
      });
      setSourceParam(value);
    },
    [setSourceParam],
  );

  const handleSourceTabChange = useCallback(
    (value: string) => {
      if (isDeskSourceTab(value)) {
        handleSourceChange(value);
      }
    },
    [handleSourceChange],
  );

  const handleContentTypeChange = useCallback(
    (value: DiscoveryDeskContentTypeFilter) => {
      dispatch({ contentType: value, type: 'SET_CONTENT_TYPE' });
    },
    [],
  );

  const handleSort = useCallback(
    (value: DiscoveryDeskSort) => {
      dispatch({ sort: value, type: 'SET_SORT' });
      setSortParam(value);
    },
    [setSortParam],
  );

  const handleCursor = useCallback((key: string) => {
    dispatch({ key, type: 'SET_CURSOR' });
  }, []);

  const handleToggleSelect = useCallback((key: string) => {
    dispatch({ key, type: 'TOGGLE_SELECT' });
  }, []);

  const handleClearSelection = useCallback(() => {
    dispatch({ type: 'CLEAR_SELECTION' });
  }, []);

  const handleSelectFinding = useCallback(
    (item: DiscoveryDeskItem) => {
      surface?.selectFinding(buildFinding(item));
    },
    [surface],
  );

  const remix = useOptionalDiscoveryRemix();

  const handleRemixFocused = useCallback(
    (item: DiscoveryDeskItem) => {
      if (!item.remixSelector) {
        NotificationsService.getInstance().error(
          translateDesk('errors.remixUnavailable'),
        );
        return;
      }

      if (!remix) {
        return;
      }

      remix.openRemix(item.remixSelector).catch(() => {
        /* surfaced via provider status */
      });
    },
    [remix, translateDesk],
  );

  useDeskKeyboard({
    cursorKey: state.cursorKey,
    onClearSelection: handleClearSelection,
    onMoveCursor: (direction) => {
      dispatch({ direction, type: 'MOVE_CURSOR', visibleKeys });
    },
    onRemix: handleRemixFocused,
    onToggleSelect: handleToggleSelect,
    selectedItem:
      filteredBySearch.find((item) => item.key === state.cursorKey) ?? null,
  });

  const publishingHref = brandSlug
    ? settingsModalHref('brand/accounts')
    : settingsHref(APP_ROUTES.SETTINGS.BRANDS);
  const sourceHealthHref = href(DISCOVERY_TOPICS_HREF);

  const handleRefresh = useCallback(() => {
    refresh().catch(() => {
      /* surfaced via hook */
    });
  }, [refresh]);

  const selectedItems = useMemo(
    () => filteredBySearch.filter((item) => state.selection.has(item.key)),
    [filteredBySearch, state.selection],
  );

  const viewOptions = useMemo<ViewOption<ViewType.TABLE | ViewType.GRID>[]>(
    () => [
      {
        ariaLabel: translateDesk('viewToggle.desk'),
        icon: <TableProperties className="size-4" />,
        label: translateDesk('viewToggle.desk'),
        type: ViewType.TABLE,
      },
      {
        ariaLabel: translateDesk('viewToggle.lightTable'),
        icon: <LayoutGrid className="size-4" />,
        label: translateDesk('viewToggle.lightTable'),
        type: ViewType.GRID,
      },
    ],
    [translateDesk],
  );

  const hasDeskItems = !isLoading && items.length > 0;
  const failedSources = sources.filter(
    (source) => source.lastSyncStatus === 'failed',
  );

  return (
    <>
      <Container
        bodyClassName="space-y-4"
        icon={TrendingUp}
        label={translateDesk('forYou')}
        leading={
          <SearchField
            onSearch={setSearch}
            placeholder={translateDesk('searchPlaceholder')}
            value={search}
          >
            <DeskFilterRail
              activePlatforms={state.filters.platforms}
              contentType={state.filters.contentType}
              isAttached
              items={items}
              onContentTypeChange={handleContentTypeChange}
              onOriginChange={handleOriginChange}
              onProvenOnlyChange={handleProvenOnlyChange}
              onSort={handleSort}
              onSourceChange={handleSourceTabChange}
              onTogglePlatform={handleTogglePlatform}
              onClearPlatforms={handleClearPlatforms}
              origin={originParam}
              provenOnly={provenOnly}
              sort={state.sort}
              source={sourceParam}
              summary={summary}
            />
          </SearchField>
        }
        refresh={
          <ButtonRefresh isRefreshing={isRefreshing} onClick={handleRefresh} />
        }
        right={
          <SubbarControls
            primaryAction={
              <>
                <ResearchScanBadge status={trendsScanStatus} />
                <ResearchScanButton
                  isScanning={isScanning}
                  onScan={() => {
                    scanNiche().catch(() => {
                      /* surfaced as a notification */
                    });
                  }}
                  status={trendsScanStatus}
                />
              </>
            }
            secondaryActions={
              <DeskSourcesMenu
                brandId={brandId}
                onSourcesChanged={refresh}
                sources={sources}
                watchlist={watchlist}
              />
            }
            views={
              <ViewMenu
                activeView={view}
                onChange={setView}
                options={viewOptions}
              />
            }
          />
        }
      >
        <MetaLine
          as="p"
          size="sm"
          items={[
            <span className="tabular-nums" key="count">
              {isLoading
                ? translateDesk('signalsLoading')
                : translateDesk('signalsCount', {
                    count: filteredBySearch.length,
                  })}
            </span>,
            <span key="description">
              {translateDesk('overviewDescription')}{' '}
              <a
                className="underline"
                href={href(DISCOVERY_MARKET_TRENDS_HREF)}
              >
                {translateDesk('browseMarket')}
              </a>
            </span>,
            <a
              className="underline"
              href={settingsHref(APP_ROUTES.SETTINGS.PROFILE)}
              key="context"
            >
              {translateDesk('editContext')}
            </a>,
          ]}
        />
        <ResearchScanLimitAlert status={trendsScanStatus} />
        {isPaidFocus ? (
          <ResearchScanLimitAlert status={watchlist.scanStatus} />
        ) : null}
        {showCompetitorFirstVisit ? (
          <Card data-testid="ads-first-visit">
            <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-medium">
                {translateAds('scans.ads.firstVisit.title')}
              </div>
              <ResearchScanBadge status={watchlist.scanStatus} />
            </div>
            <p className="mb-3 text-xs text-foreground/60">
              {translateAds('scans.ads.firstVisit.description')}
            </p>
            <AdsCompetitorSuggestions
              isAdding={watchlist.isAdding}
              platform={AdsPlatform.META}
              scansLeft={watchlist.scanStatus?.remaining ?? null}
              suggestions={watchlist.suggestions}
              onAdd={watchlist.addAdvertiser}
            />
          </Card>
        ) : null}

        {failedSources.length > 0 ? (
          <Alert variant="warning">
            <AlertTitle>
              {translateDesk('sourceFailureTitle', {
                count: failedSources.length,
              })}
            </AlertTitle>
            <AlertDescription>
              {translateDesk('sourceFailureDescription', {
                sources: failedSources
                  .map((source) =>
                    source.handle
                      ? `@${source.handle.replace(LEADING_AT_PATTERN, '')}`
                      : source.displayName || source.platform,
                  )
                  .join(', '),
              })}
            </AlertDescription>
          </Alert>
        ) : null}
        {currentError && !isLoading ? (
          <Alert variant="destructive">
            <AlertTitle>{translateDesk('errors.loadTitle')}</AlertTitle>
            <AlertDescription>
              {translateDesk('errors.loadDescription')}
            </AlertDescription>
            <AlertActions>
              <Button
                label={translateDesk('errors.retry')}
                onClick={handleRefresh}
                variant={ButtonVariant.SECONDARY}
              />
            </AlertActions>
          </Alert>
        ) : null}

        {isLoading && view === ViewType.GRID ? (
          // The light-table skeleton mirrors the grid it is waiting for.
          <CollectionView
            data-testid="desk-light-table-skeleton"
            getItemKey={(item) => item.key}
            isLoading
            items={items}
            maxColumns={4}
            renderGridItem={() => null}
            renderListItem={() => null}
            view={ViewType.GRID}
          />
        ) : isLoading ? (
          <div className="py-8 text-sm text-muted-foreground">
            {translateDesk('loading')}
          </div>
        ) : null}

        {!isLoading && !currentError && items.length === 0 ? (
          <>
            <DiscoveryReadinessCards summary={summary} />
            <DeskEmptyState
              hasSources={sources.length > 0 || summary.totalTrends > 0}
              onFollowCreators={() => setIsFollowOpen(true)}
              hasSearch={false}
              isRefreshing={isRefreshing}
              onClearSearch={() => {
                setSearch('');
                handleClearPlatforms();
                handleOriginChange('all');
                handleProvenOnlyChange(false);
                handleSourceChange('all');
                handleContentTypeChange('all');
              }}
              onRefresh={handleRefresh}
              publishingHref={publishingHref}
              sourceHealthHref={sourceHealthHref}
            />
          </>
        ) : null}

        {hasDeskItems ? (
          filteredBySearch.length === 0 ? (
            <DeskEmptyState
              hasSources={sources.length > 0 || summary.totalTrends > 0}
              onFollowCreators={() => setIsFollowOpen(true)}
              hasSearch
              isRefreshing={isRefreshing}
              onClearSearch={() => {
                setSearch('');
                handleClearPlatforms();
                handleOriginChange('all');
                handleProvenOnlyChange(false);
                handleSourceChange('all');
                handleContentTypeChange('all');
              }}
              onRefresh={handleRefresh}
              publishingHref={publishingHref}
              sourceHealthHref={sourceHealthHref}
            />
          ) : view === ViewType.GRID ? (
            <DeskLightTableView
              cursorKey={state.cursorKey}
              href={href}
              items={filteredBySearch}
              onCursor={handleCursor}
              onSelectAd={adDetail.selectAd}
              onSelectFinding={
                surface?.isEmbedded ? handleSelectFinding : undefined
              }
              onToggleSaveAd={adDetail.toggleSaved}
              onToggleSelect={handleToggleSelect}
              savedMutating={adDetail.savedMutating}
              selection={state.selection}
            />
          ) : (
            <DeskTableView
              cursorKey={state.cursorKey}
              href={href}
              items={filteredBySearch}
              onCursor={handleCursor}
              onSelectAd={adDetail.selectAd}
              onSelectFinding={
                surface?.isEmbedded ? handleSelectFinding : undefined
              }
              onToggleSelect={handleToggleSelect}
              selection={state.selection}
            />
          )
        ) : null}
      </Container>

      <DeskSelectionBar items={selectedItems} onClear={handleClearSelection} />

      <FollowSourceModal
        brandId={brandId}
        existingSources={sources}
        open={isFollowOpen}
        onFollowed={refresh}
        onOpenChange={setIsFollowOpen}
      />

      <ContextSidebarPanel
        onClose={adDetail.closeDetail}
        selection={
          adDetail.selectedAd && adDetail.selectedKey
            ? {
                id: adDetail.selectedKey,
                kind: 'finding',
                origin: adDetail.selectedAdOrigin,
                subtitle: adDetail.detail?.title,
                title: translateAds('detail.title'),
              }
            : null
        }
      >
        {adDetail.selectedAd ? (
          <DetailSidebar
            actionError={adDetail.actionError}
            adPackResult={adDetail.adPackResult}
            brandLabel={adDetail.brandLabel}
            busyAction={adDetail.busyAction}
            detail={adDetail.detail}
            detailLoading={adDetail.detailLoading}
            href={href}
            isLaunchPlanAvailable={false}
            launchPrepResult={null}
            onOpenRemix={adDetail.openRemix}
            onRunAction={(action) => {
              if (action !== 'launch_prep') void adDetail.runAdAction(action);
            }}
            onToggleSaved={adDetail.toggleSaved}
            onUpdateSavedNote={adDetail.updateSavedNote}
            savedMutating={adDetail.savedMutating}
            selectedAd={adDetail.selectedAd}
            workflowResult={adDetail.workflowResult}
          />
        ) : null}
      </ContextSidebarPanel>
    </>
  );
}

/**
 * Discovery. The Source facet picks the signal desk or the outlier library
 * (#11643); both live at the same address and share the URL's search, platform
 * and source.
 */
export default function DiscoveryDesk() {
  const translateDesk = useTranslations('pages.discoveryTrends.desk');
  const [source, setSource] = useResearchSearchParamState<DeskSourceParam>({
    allowedValues: [...SOURCE_VALUES, 'all', 'outliers'],
    defaultValue: 'all',
    key: 'source',
  });
  const handleSourceChange = useCallback(
    (value: string) => {
      if (isDeskSourceTab(value)) {
        setSource(value);
      }
    },
    [setSource],
  );

  return source === 'outliers' ? (
    <TrendsOutliers
      title={translateDesk('title')}
      sourceFacet={{
        defaultValue: 'all',
        key: 'source',
        label: translateDesk('filters.source'),
        onChange: handleSourceChange,
        options: [
          { label: translateDesk('sourceTabs.all'), value: 'all' },
          ...[...SOURCE_VALUES, 'outliers' as const].map((option) => ({
            label:
              option === 'following'
                ? translateDesk('following.title')
                : translateDesk(`sourceTabs.${option}`),
            value: option,
          })),
        ],
        selection: 'single',
        value: source,
      }}
    />
  ) : (
    <SignalDesk />
  );
}
