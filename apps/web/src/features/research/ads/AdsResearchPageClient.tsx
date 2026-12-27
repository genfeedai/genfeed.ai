'use client';

import { ContextSidebarPanel } from '@contexts/ui/context-sidebar-context';
import { ButtonSize, ButtonVariant, ViewType } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { AdsChannel, AdsPlatform } from '@genfeedai/contracts/interfaces';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import { getJsonApiErrorMessage } from '@services/core/json-api-error-message';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import SearchField from '@ui/content/search-field/SearchField';
import Masonry from '@ui/display/masonry/Masonry';
import Container from '@ui/layout/container/Container';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import ViewMenu from '@ui/navigation/view-menu/ViewMenu';
import { Alert } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import { Columns2, Eye, Megaphone, Table } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import ResearchScanBadge from '@/features/research/scans/ResearchScanBadge';
import ResearchScanLimitAlert from '@/features/research/scans/ResearchScanLimitAlert';
import { useResearchPagination } from '@/features/research/work-surface/ResearchWorkSurfaceProvider';
import AdsCompetitorSuggestions from './AdsCompetitorSuggestions';
import { AdsResearchAdGrid, AdsResearchAdTable } from './AdsResearchAdCards';
import { DetailSidebar } from './AdsResearchDetailSidebar';
import {
  AdsResearchFilterMenu,
  AdsResearchTextFilters,
} from './AdsResearchFilterMenu';
import { AdsResearchWatchlistModal } from './AdsResearchWatchlistModal';
import { describeAdsBlocker } from './ads-blocker-labels';
import { type AdsDiscoveryStatus, useAdsDiscovery } from './useAdsDiscovery';
import { useAdsDiscoveryTiles } from './useAdsDiscoveryTiles';
import { useAdsResearchPageClient } from './useAdsResearchPageClient';
import { useAdsResearchWatchlist } from './useAdsResearchWatchlist';
import XAdsDsaNotice from './XAdsDsaNotice';

// Suggestions come from the brand's saved competitors, so the agent saves its
// findings there and they return here as one-click picks.
const FIND_COMPETITORS_PROMPT =
  "Search the web for the current brand's 5 to 8 closest direct competitors that run paid social ads. Base the search on the brand profile: product, audience and market. For each one give the name, website and one line on why it competes. Show me the list to confirm. Once I confirm, save the names I keep as the brand's strategy competitors with save_brand_voice_profile, keeping any competitors already saved and leaving every other field unchanged. Do not watch competitors or spend ad scans.";

/** What the saved-ads search says about its own result, above the wall. */
function AdsDiscoveryNotes({
  brandSelected,
  isTiktok,
  sampleCount,
  status,
  watchError,
}: {
  brandSelected: boolean;
  isTiktok: boolean;
  sampleCount: number;
  status: AdsDiscoveryStatus;
  watchError?: string;
}) {
  const translate = useTranslations('pages.adsResearch.discovery');
  const note = (): string | null => {
    switch (status) {
      case 'ready':
        return translate('sampleNotice', { count: sampleCount });
      case 'loading':
        return translate('searching');
      case 'empty':
        return translate('empty');
      case 'failed':
        return translate('failed');
      case 'pending':
        return translate('pending');
      case 'unavailable':
        return translate('unavailable');
      case 'unsupported':
        return translate('unsupported');
      default:
        return null;
    }
  };
  const message = note();

  if (!message && !isTiktok && !watchError) {
    return null;
  }

  return (
    <div className="mb-4 space-y-1 text-xs text-foreground/60">
      {message ? (
        <InlineMessage size="xs" tone="muted">
          {message}
        </InlineMessage>
      ) : null}
      {isTiktok ? <p>{translate('tiktokCoverage')}</p> : null}
      {status === 'ready' && !brandSelected ? (
        <p>{translate('selectBrandToRemix')}</p>
      ) : null}
      {watchError ? (
        <InlineMessage size="xs" tone="error">
          {watchError}
        </InlineMessage>
      ) : null}
    </div>
  );
}

export default function AdsResearchPageClient() {
  const translateText = useTranslations('pages.adsResearch');

  const translate = useTranslations('pages.adsResearch');
  const translateScans = useTranslations('pages.adsResearch.scans');
  const {
    adAccounts,
    adPackResult,
    actionError,
    allAds,
    busyAction,
    credentialOptions,
    credentialsError,
    isConnectionStateReady,
    detail,
    detailError,
    detailLoading,
    effectivePlatform,
    handleCloseDetail,
    handleSelectAd,
    selectedAdOrigin,
    href,
    availableIndustries,
    isLoading,
    launchPrepResult,
    metric,
    openBrandRemix,
    refetch,
    results,
    resultsError,
    savedError,
    savedMutating,
    accountsError,
    runAction,
    search,
    selectedAd,
    selectedKey,
    setAdAccountId,
    setChannel,
    setCredentialId,
    setIndustry,
    setLoginCustomerId,
    setMetric,
    setPlatform,
    setSearch,
    setSource,
    setSortKey,
    setTimeframe,
    showChannelFilter,
    sortKey,
    source,
    adAccountId,
    channel,
    credentialId,
    industry,
    loginCustomerId,
    timeframe,
    toggleSaved,
    updateSavedNote,
    brandLabel,
    workflowResult,
    viewType,
    setViewType,
  } = useAdsResearchPageClient();
  const settingsModalHref = useSettingsModalHref();
  const isAgentAvailable = useIsAppAvailable('agent');
  // Called after the research hook so the ads queries keep their identity;
  // the watchlist is an independent concern layered on the same page.
  const watchlist = useAdsResearchWatchlist(refetch);
  const [isWatchlistOpen, setIsWatchlistOpen] = useState(false);
  const { currentPage, pageItems, pagination } = useResearchPagination(allAds);
  const isSourceIncluded = source === 'all' || source === 'public';
  const discovery = useAdsDiscovery({
    channel,
    isSourceIncluded,
    keyword: search,
    platform: effectivePlatform,
  });
  const discoveryWall = useAdsDiscoveryTiles({
    brandId: discovery.brandId,
    isWatching: watchlist.isAdding,
    onWatch: watchlist.addAdvertiser,
    tiles: discovery.tiles,
  });
  const loadedIndustries = useMemo(
    () =>
      [...results.publicAds, ...results.connectedAds].flatMap((ad) =>
        ad.industry ? [ad.industry] : [],
      ),
    [results.publicAds, results.connectedAds],
  );
  // The corpus lists the niches; the ones seen on loaded ads are remembered
  // too, so a connected account's niche stays one pick away.
  const [knownIndustries, setKnownIndustries] = useState<string[]>([]);
  if (loadedIndustries.some((value) => !knownIndustries.includes(value))) {
    setKnownIndustries([...new Set([...knownIndustries, ...loadedIndustries])]);
  }
  const industries = useMemo(
    () => [...new Set([...availableIndustries, ...knownIndustries])],
    [availableIndustries, knownIndustries],
  );
  // Saved creatives lead the first page; later pages are the page's own ads.
  const discoveryTiles = currentPage === 1 ? discoveryWall.tiles : [];

  const hasCredentials = credentialOptions.length > 0;
  const credentialsHref = settingsModalHref('brand/accounts');
  const showConnectStrip =
    source === 'my_accounts' &&
    !isLoading &&
    isConnectionStateReady &&
    !hasCredentials &&
    !resultsError &&
    !accountsError;
  const connectionError =
    source === 'my_accounts' && !hasCredentials ? credentialsError : null;
  const showFirstVisit =
    !watchlist.isLoading &&
    watchlist.advertisers.length === 0 &&
    watchlist.suggestions.length > 0 &&
    watchlist.scanStatus?.remaining !== 0;
  const hasActiveFilters = Boolean(
    search.trim() ||
      effectivePlatform !== 'all' ||
      industry ||
      credentialId ||
      adAccountId ||
      channel !== AdsChannel.ALL ||
      timeframe !== 'last_30_days' ||
      discovery.country !== 'all' ||
      discovery.format !== 'visual',
  );
  const clearFilters = () => {
    setSearch('');
    setPlatform('all');
    setIndustry('');
    setCredentialId('');
    setAdAccountId('');
    setChannel(AdsChannel.ALL);
    setTimeframe('last_30_days');
    discovery.setCountry('all');
    discovery.setFormat('visual');
  };
  const isEmpty =
    !isLoading &&
    discovery.status !== 'loading' &&
    allAds.length === 0 &&
    discoveryTiles.length === 0;
  const hasLoadFailure = Boolean(
    resultsError ||
      accountsError ||
      connectionError ||
      watchlist.loadError ||
      discovery.status === 'failed',
  );
  const hasSourceFailure = watchlist.advertisers.some(
    (advertiser) =>
      advertiser.freshnessState === 'unavailable' ||
      advertiser.lastIngestionStatus === 'error',
  );
  const emptyTitle = hasLoadFailure
    ? translate('overview.failedTitle')
    : hasActiveFilters
      ? translate('overview.filteredTitle')
      : source === 'saved'
        ? translate('overview.savedTitle')
        : source === 'my_accounts'
          ? translate('overview.ownedTitle')
          : watchlist.advertisers.length === 0
            ? translate('overview.competitorsTitle')
            : hasSourceFailure
              ? translate('overview.unavailableTitle')
              : translate('overview.emptyTitle');
  // Competitors are already watched when their coverage fails, so the empty
  // state asks to review them instead of choosing new ones.
  const isCoverageFailure =
    watchlist.advertisers.length > 0 && hasSourceFailure;
  // A brand with no saved competitors has nothing to pick from, so the agent
  // researches them instead of the user typing names from memory.
  const findCompetitorsHref =
    isAgentAvailable &&
    !hasLoadFailure &&
    !hasActiveFilters &&
    source !== 'saved' &&
    source !== 'my_accounts' &&
    !watchlist.isLoading &&
    watchlist.advertisers.length === 0 &&
    watchlist.suggestions.length === 0
      ? href(
          `${APP_ROUTES.AGENT.NEW}?agentMode=manual&prompt=${encodeURIComponent(FIND_COMPETITORS_PROMPT)}`,
        )
      : undefined;
  const headerRight = (
    <SubbarControls
      secondaryActions={
        <>
          <ResearchScanBadge status={watchlist.scanStatus} />
          <Button
            variant={ButtonVariant.GHOST}
            size={ButtonSize.SM}
            icon={<Eye className="size-4" />}
            onClick={() => setIsWatchlistOpen(true)}
          >
            {translate('actions.watchCompetitors')}
          </Button>
        </>
      }
      views={
        <ViewMenu
          options={[
            {
              icon: <Columns2 className="size-4" />,
              label: translateText('gridView'),
              type: ViewType.GRID,
            },
            {
              icon: <Table className="size-4" />,
              label: translateText('tableView'),
              type: ViewType.TABLE,
            },
          ]}
          activeView={viewType}
          onChange={setViewType}
        />
      }
    />
  );

  const adsSearch = (
    <SearchField
      onSearch={setSearch}
      placeholder={translateText('searchAds')}
      value={search}
    >
      <AdsResearchFilterMenu
        isAttached
        adAccountId={adAccountId}
        adAccounts={adAccounts}
        channel={channel}
        connectedCount={results.summary.connectedCount}
        credentialId={credentialId}
        credentialOptions={credentialOptions}
        discovery={
          discovery.provider && isSourceIncluded
            ? {
                countries: discovery.countries,
                country: discovery.country,
                format: discovery.format,
                onCountryChange: discovery.setCountry,
                onFormatChange: discovery.setFormat,
              }
            : null
        }
        industries={industries}
        industry={industry}
        metric={metric}
        onAdAccountChange={setAdAccountId}
        onChannelChange={setChannel}
        onClear={() => {
          setPlatform('all');
          setSource('all');
          setSortKey('score');
          setMetric('performanceScore');
          setTimeframe('last_30_days');
          setChannel(AdsChannel.ALL);
          setCredentialId('');
          setAdAccountId('');
          setIndustry('');
          discovery.setFormat('visual');
          discovery.setCountry('all');
        }}
        onCredentialChange={setCredentialId}
        onIndustryChange={setIndustry}
        onMetricChange={setMetric}
        onPlatformChange={setPlatform}
        onSortChange={setSortKey}
        onSourceChange={setSource}
        onTimeframeChange={setTimeframe}
        platform={effectivePlatform}
        publicCount={results.summary.publicCount}
        showChannelFilter={showChannelFilter}
        sortKey={sortKey}
        source={source}
        timeframe={timeframe}
      />
    </SearchField>
  );

  const headerRefresh = (
    <ButtonRefresh
      isRefreshing={isLoading || discovery.status === 'loading'}
      onClick={() => {
        refetch();
        if (discovery.isActive) {
          void discovery.refetch();
        }
      }}
    />
  );

  return (
    <Container
      label={translateText('ads')}
      leading={adsSearch}
      icon={Megaphone}
      refresh={headerRefresh}
      right={headerRight}
    >
      {(resultsError ||
        accountsError ||
        connectionError ||
        detailError ||
        savedError) && (
        <Alert variant="destructive" className="mb-4">
          <div className="space-y-1">
            <div className="font-medium">{translate('errors.title')}</div>
            <div className="text-xs text-foreground/70">
              {getJsonApiErrorMessage(
                detailError ??
                  savedError ??
                  accountsError ??
                  connectionError ??
                  resultsError,
                'Try refreshing the page.',
              )}
            </div>
          </div>
        </Alert>
      )}

      {actionError && !selectedAd ? (
        <Alert variant="destructive" className="mb-4">
          <div className="text-xs">{actionError}</div>
        </Alert>
      ) : null}

      <ResearchScanLimitAlert status={watchlist.scanStatus} />
      {watchlist.loadError ? (
        <Alert variant="destructive" className="mb-4">
          {translate('overview.watchlistError')}
        </Alert>
      ) : null}
      {watchlist.advertisers.length > 0 ? (
        <div
          className="mb-4 space-y-1 text-xs text-muted-foreground"
          role="region"
          aria-label={translate('overview.coverageLabel')}
        >
          {watchlist.advertisers.map((advertiser) => (
            <MetaLine
              as="p"
              key={advertiser.id}
              isInline
              items={[
                advertiser.advertiserName || advertiser.advertiserHandle,
                advertiser.platform,
                translate(`overview.freshness.${advertiser.freshnessState}`),
                <>
                  {translate('overview.lastScan')}{' '}
                  <DateText
                    value={advertiser.lastSuccessfulAt}
                    emptyLabel={translate('overview.notRecorded')}
                  />
                </>,
                advertiser.lastIngestionErrorCode
                  ? describeAdsBlocker(advertiser.lastIngestionErrorCode)
                  : null,
              ]}
            />
          ))}
        </div>
      ) : null}

      {showFirstVisit ? (
        <Card className="mb-4" data-testid="ads-first-visit">
          <div className="mb-1 text-sm font-medium">
            {translateScans('ads.firstVisit.title')}
          </div>
          <p className="mb-3 text-xs text-foreground/60">
            {translateScans('ads.firstVisit.description')}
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

      <AdsResearchTextFilters
        effectivePlatform={effectivePlatform}
        loginCustomerId={loginCustomerId}
        onLoginCustomerIdChange={setLoginCustomerId}
      />

      <AdsDiscoveryNotes
        brandSelected={Boolean(discovery.brandId)}
        isTiktok={
          discovery.isActive && discovery.provider === AdsPlatform.TIKTOK
        }
        sampleCount={discovery.sampleCount}
        status={discovery.status}
        watchError={watchlist.addError}
      />

      <AdsResearchWatchlistModal
        advertisers={watchlist.advertisers}
        isAdding={watchlist.isAdding}
        isLoading={watchlist.isLoading}
        isOpen={isWatchlistOpen}
        readiness={watchlist.readiness}
        scansLeft={watchlist.scanStatus?.remaining ?? null}
        suggestions={watchlist.suggestions}
        onAdd={watchlist.addAdvertiser}
        onOpenChange={setIsWatchlistOpen}
        onPoll={watchlist.pollAdvertiser}
        onRemove={watchlist.removeAdvertiser}
        {...(watchlist.addError ? { addError: watchlist.addError } : {})}
        {...(watchlist.busyId ? { busyId: watchlist.busyId } : {})}
        {...(watchlist.loadError ? { loadError: watchlist.loadError } : {})}
      />

      {effectivePlatform === AdsPlatform.X ? <XAdsDsaNotice /> : null}

      {showConnectStrip ? (
        <Alert variant="info" className="mb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="font-medium">{translate('connection.title')}</div>
              <div className="text-xs text-foreground/70">
                {translate('connection.description')}
              </div>
            </div>
            <Button
              asChild
              variant={ButtonVariant.SECONDARY}
              size={ButtonSize.SM}
              className="shrink-0"
            >
              <Link href={credentialsHref}>
                {translate('actions.manageConnections')}
              </Link>
            </Button>
          </div>
        </Alert>
      ) : null}

      {hasCredentials && results.summary.reviewPolicy ? (
        <p className="mb-4 text-xs text-muted-foreground">
          {translate('reviewPolicy')}
        </p>
      ) : null}

      {isEmpty ? (
        <EmptyState
          icon={Megaphone}
          title={emptyTitle}
          actions={
            findCompetitorsHref ? (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button asChild size={ButtonSize.SM}>
                  <Link href={findCompetitorsHref}>
                    {translate('overview.findCompetitors')}
                  </Link>
                </Button>
                <Button
                  variant={ButtonVariant.GHOST}
                  size={ButtonSize.SM}
                  onClick={() => setIsWatchlistOpen(true)}
                >
                  {translate('overview.addCompetitor')}
                </Button>
              </div>
            ) : !hasLoadFailure &&
              !hasActiveFilters &&
              source === 'my_accounts' ? (
              <Button asChild size={ButtonSize.SM}>
                <Link href={credentialsHref}>
                  {translate('overview.manageConnections')}
                </Link>
              </Button>
            ) : undefined
          }
          description={
            hasLoadFailure
              ? translate('overview.failedDescription')
              : hasActiveFilters
                ? translate('overview.filteredDescription')
                : source === 'saved'
                  ? translate('overview.savedDescription')
                  : source === 'my_accounts'
                    ? translate('overview.ownedDescription')
                    : isCoverageFailure
                      ? translate('overview.unavailableDescription')
                      : findCompetitorsHref
                        ? translate('overview.findCompetitorsDescription')
                        : watchlist.advertisers.length === 0
                          ? undefined
                          : translate('overview.archiveDescription')
          }
          action={{
            label: hasLoadFailure
              ? translate('overview.refresh')
              : hasActiveFilters
                ? translate('overview.clearFilters')
                : source === 'my_accounts'
                  ? translate('overview.manageConnections')
                  : source === 'saved'
                    ? translate('overview.browseAds')
                    : isCoverageFailure
                      ? translate('overview.reviewCompetitors')
                      : translate('overview.chooseCompetitors'),
            variant: ButtonVariant.DEFAULT,
            onClick: () => {
              if (hasLoadFailure) {
                refetch();
                if (discovery.isActive) void discovery.refetch();
              } else if (hasActiveFilters) clearFilters();
              else if (source === 'saved') setSource('public');
              else setIsWatchlistOpen(true);
            },
          }}
        />
      ) : viewType === ViewType.GRID ? (
        <AdsResearchAdGrid
          ads={[...pageItems]}
          discoveryTiles={discoveryTiles}
          isSavedView={source === 'saved'}
          isLoading={isLoading || discovery.status === 'loading'}
          metric={metric}
          search={search}
          selectedKey={selectedKey}
          onSelect={handleSelectAd}
          onToggleSaved={toggleSaved}
          savedMutating={savedMutating}
        />
      ) : (
        <>
          {discoveryTiles.length > 0 ? (
            <div className="mb-4">
              <Masonry>{discoveryTiles}</Masonry>
            </div>
          ) : null}
          <AdsResearchAdTable
            ads={[...pageItems]}
            isSavedView={source === 'saved'}
            metric={metric}
            search={search}
            selectedKey={selectedKey}
            onSelect={handleSelectAd}
            onToggleSaved={toggleSaved}
            savedMutating={savedMutating}
          />
        </>
      )}
      {discoveryWall.dialog}
      {pagination ? <div className="mt-5">{pagination}</div> : null}
      <ContextSidebarPanel
        onClose={handleCloseDetail}
        selection={
          selectedAd && selectedKey
            ? {
                id: selectedKey,
                kind: 'finding',
                origin: selectedAdOrigin,
                subtitle: detail?.title,
                title: translate('detail.title'),
              }
            : null
        }
      >
        {selectedAd ? (
          <DetailSidebar
            detail={detail ?? null}
            detailLoading={detailLoading}
            href={href}
            selectedAd={selectedAd}
            onOpenRemix={openBrandRemix}
            onToggleSaved={toggleSaved}
            onUpdateSavedNote={updateSavedNote}
            savedMutating={savedMutating}
            onRunAction={runAction}
            busyAction={busyAction}
            actionError={actionError}
            adPackResult={adPackResult}
            launchPrepResult={launchPrepResult}
            workflowResult={workflowResult}
            brandLabel={brandLabel}
          />
        ) : null}
      </ContextSidebarPanel>
    </Container>
  );
}
