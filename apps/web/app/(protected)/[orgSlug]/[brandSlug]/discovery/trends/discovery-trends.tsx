'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  Timeframe,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { FilterMenuFacet } from '@genfeedai/props/ui/forms/filter-menu.props';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import {
  Alert,
  AlertActions,
  AlertDescription,
  AlertTitle,
} from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Flame } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import {
  TrendingHashtags,
  TrendingSounds,
} from '@/components/analytics/trends';
import TrendVideoGallery from '@/components/analytics/trends/trend-video-gallery';
import ResearchScanBadge from '@/features/research/scans/ResearchScanBadge';
import ResearchScanButton from '@/features/research/scans/ResearchScanButton';
import ResearchScanLimitAlert from '@/features/research/scans/ResearchScanLimitAlert';
import { useResearchSearchParamState } from '@/features/research/work-surface/ResearchWorkSurfaceProvider';
import { useNicheScan } from '@/features/trends/desk/use-niche-scan';
import HookRemixModal from '@/features/trends/list/components/HookRemixModal';
import TrendsOutliers from '@/features/trends/outliers/trends-outliers';
import CorpusHealthButton from '@/features/trends/shared/corpus-health-button';
import { useIsDesktopNavigation } from '@/hooks/ui/use-is-desktop-navigation/use-is-desktop-navigation';
import TrendingTopicsSection from './TrendingTopicsSection';
import { useDiscoveryTrends } from './useDiscoveryTrends';

const LEADING_HASH_PATTERN = /^#/;

export default function DiscoveryTrends() {
  const desk = useTranslations('pages.discoveryTrends.desk');
  const trends = useTranslations('pages.analytics.trends.page');
  const [source, setSource] = useResearchSearchParamState<
    'trends' | 'outliers'
  >({
    allowedValues: ['trends', 'outliers'],
    defaultValue: 'outliers',
    key: 'source',
  });
  const sourceFacet: FilterMenuFacet = {
    defaultValue: 'outliers',
    isCounted: false,
    key: 'source',
    label: desk('filters.source'),
    onChange: (value) => setSource(value === 'trends' ? 'trends' : 'outliers'),
    options: [
      { label: desk('sourceTabs.outliers'), value: 'outliers' },
      { label: desk('sourceTabs.trends'), value: 'trends' },
    ],
    selection: 'single',
    value: source,
  };
  return source === 'outliers' ? (
    <TrendsOutliers sourceFacet={sourceFacet} title={trends('heading')} />
  ) : (
    <PublicTrends sourceFacet={sourceFacet} />
  );
}

function PublicTrends({ sourceFacet }: { sourceFacet: FilterMenuFacet }) {
  const { href } = useOrgUrl();
  const settingsHref = useSettingsHref();
  const translate = useTranslations('pages.analytics.trends.page');
  // On a phone source health moves into a "..." menu unless it warns.
  const isDesktopNavigation = useIsDesktopNavigation();
  const discovery = useTranslations('ui.discovery');
  const {
    PLATFORM_CONFIG_LOOKUP,
    TRENDS_PLATFORMS,
    corpusHealth,
    hasNicheKeywords,
    isPreferencesResolved,
    isShowingSharedFallback,
    relevance,
    setRelevance,
    selectedHashtag,
    setSelectedHashtag,
    error,
    reload,
    handleRemixClose,
    handleVideoClick,
    hashtagPlatform,
    isCorpusHealthUnavailable,
    isLoadingHashtags,
    isLoadingSounds,
    isLoadingTrends,
    isLoadingVideos,
    remixVideo,
    setHashtagPlatform,
    setVideoTimeframe,
    trendingHashtags,
    trendingSounds,
    trendingTopics,
    videoTimeframe,
    viralVideos,
  } = useDiscoveryTrends();
  const {
    isScanning,
    scan: scanNiche,
    status: trendsScanStatus,
  } = useNicheScan(async () => {
    await reload();
  });
  const isMissingNicheKeywords = isPreferencesResolved && !hasNicheKeywords;
  const isScanLimitReached = trendsScanStatus?.remaining === 0;

  return (
    <>
      <SectionTopbar
        title={translate('heading')}
        icon={Flame}
        refresh={
          <ButtonRefresh
            onClick={() => {
              void reload();
            }}
          />
        }
        actions={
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
              <CorpusHealthButton
                health={corpusHealth}
                isInMenu={!isDesktopNavigation}
                isUnavailable={isCorpusHealthUnavailable}
                scope={relevance === 'market' ? 'global' : 'all'}
              />
            }
            filters={
              <FilterMenu
                facets={[
                  sourceFacet,
                  {
                    defaultValue: 'brand',
                    key: 'relevance',
                    label: discovery('relevance'),
                    onChange: (value) => {
                      if (value === 'brand' || value === 'market') {
                        setRelevance(value);
                      }
                    },
                    options: [
                      { label: discovery('brand'), value: 'brand' },
                      { label: discovery('market'), value: 'market' },
                    ],
                    selection: 'single',
                    value: relevance,
                  },
                  {
                    defaultValue: 'all',
                    key: 'platform',
                    label: discovery('platformFilter'),
                    onChange: (value) =>
                      setHashtagPlatform(value === 'all' ? '' : value),
                    options: [
                      { label: discovery('allPlatforms'), value: 'all' },
                      ...TRENDS_PLATFORMS.map(({ id, label }) => ({
                        label,
                        value: id,
                      })),
                    ],
                    selection: 'single',
                    value: hashtagPlatform || 'all',
                  },
                  {
                    defaultValue: Timeframe.H72,
                    key: 'timeframe',
                    label: discovery('timeframeFilter'),
                    onChange: (value) => {
                      if (
                        value === Timeframe.H24 ||
                        value === Timeframe.H72 ||
                        value === Timeframe.D7
                      ) {
                        setVideoTimeframe(value);
                      }
                    },
                    options: [
                      { label: discovery('hours24'), value: Timeframe.H24 },
                      { label: discovery('hours72'), value: Timeframe.H72 },
                      { label: discovery('days7'), value: Timeframe.D7 },
                    ],
                    selection: 'single',
                    value: videoTimeframe,
                  },
                ]}
                onClear={() => {
                  setRelevance('brand');
                  setHashtagPlatform('');
                  setVideoTimeframe(Timeframe.H72);
                }}
              />
            }
          />
        }
      />

      <Container bodyClassName="space-y-8" moduleChrome={false}>
        {error ? (
          <InlineMessage tone="error">{discovery('loadError')}</InlineMessage>
        ) : null}

        <ResearchScanLimitAlert status={trendsScanStatus} />

        {isShowingSharedFallback ? (
          <Alert variant="info" data-testid="shared-trends-fallback">
            <AlertTitle>{translate('sharedFallback.title')}</AlertTitle>
            <AlertDescription>
              {isMissingNicheKeywords
                ? translate('sharedFallback.noKeywordsDescription')
                : isScanLimitReached
                  ? translate('sharedFallback.limitReachedDescription')
                  : translate('sharedFallback.description')}
            </AlertDescription>
            {isMissingNicheKeywords ? (
              <AlertActions>
                <Button
                  asChild
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                >
                  <Link href={settingsHref(APP_ROUTES.SETTINGS.PROFILE)}>
                    {translate('sharedFallback.setKeywordsAction')}
                  </Link>
                </Button>
              </AlertActions>
            ) : null}
          </Alert>
        ) : null}

        <section>
          <Card
            gap={CardGap.LG}
            label={translate('trendingTopics')}
            icon={Flame}
          >
            <TrendingTopicsSection
              isLoadingTrends={isLoadingTrends}
              relevance={isShowingSharedFallback ? 'market' : relevance}
              trendingTopics={trendingTopics}
              platformConfigLookup={PLATFORM_CONFIG_LOOKUP}
              getRowLink={(item) => ({
                href: href(`${APP_ROUTES.DISCOVERY.TRENDS}/${item.id}`),
                label: `Open ${item.topic}`,
              })}
            />
          </Card>
        </section>

        <section>
          <TrendVideoGallery
            selectedHashtag={selectedHashtag}
            onClearHashtag={() => setSelectedHashtag('')}
            videos={viralVideos}
            isLoading={isLoadingVideos}
            onVideoClick={handleVideoClick}
          />
        </section>

        <section>
          <TrendingHashtags
            onHashtagClick={(hashtag) =>
              setSelectedHashtag(
                hashtag.hashtag.replace(LEADING_HASH_PATTERN, ''),
              )
            }
            hashtags={trendingHashtags}
            isLoading={isLoadingHashtags}
            selectedPlatform={hashtagPlatform}
          />
        </section>

        <section>
          <TrendingSounds sounds={trendingSounds} isLoading={isLoadingSounds} />
        </section>
      </Container>

      <HookRemixModal
        video={remixVideo}
        isOpen={remixVideo !== null}
        onClose={handleRemixClose}
      />
    </>
  );
}
