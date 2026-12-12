'use client';

import { ButtonVariant, CardGap, Timeframe } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import ButtonRefresh from '@ui/buttons/refresh/button-refresh/ButtonRefresh';
import Card from '@ui/card/Card';
import Container from '@ui/layout/container/Container';
import SectionTopbar from '@ui/layout/section-topbar/SectionTopbar';
import SubbarControls from '@ui/layout/subbar-controls/SubbarControls';
import FilterMenu from '@ui/navigation/filter-menu/FilterMenu';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { MetaLine } from '@ui/typography/meta-line';
import { Flame } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  TrendingHashtags,
  TrendingSounds,
} from '@/components/analytics/trends';
import TrendVideoGallery from '@/components/analytics/trends/trend-video-gallery';
import HookRemixModal from '@/features/trends/list/components/HookRemixModal';
import CorpusHealthButton from '@/features/trends/shared/corpus-health-button';
import TrendingTopicsSection from './TrendingTopicsSection';
import TrendsPageHeader from './TrendsPageHeader';
import { useDiscoveryTrends } from './useDiscoveryTrends';

const LEADING_HASH_PATTERN = /^#/;

export default function DiscoveryTrends() {
  const { href } = useOrgUrl();
  const translate = useTranslations('pages.analytics.trends.page');
  const discovery = useTranslations('ui.discovery');
  const {
    PLATFORM_CONFIG_LOOKUP,
    TRENDS_PLATFORMS,
    corpusHealth,
    relevance,
    setRelevance,
    selectedHashtag,
    setSelectedHashtag,
    error,
    reload,
    formattedLastSyncedAt,
    handleRemixClose,
    handleVideoClick,
    hashtagPlatform,
    isCorpusHealthUnavailable,
    isLoadingHashtags,
    isLoadingSounds,
    isLoadingTrends,
    isLoadingVideos,
    leadingPlatform,
    remixVideo,
    setHashtagPlatform,
    setVideoTimeframe,
    totalTrackedTopics,
    trendingHashtags,
    trendingSounds,
    trendingTopics,
    videoTimeframe,
    viralVideos,
  } = useDiscoveryTrends();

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
            secondaryActions={
              <CorpusHealthButton
                health={corpusHealth}
                isUnavailable={isCorpusHealthUnavailable}
                scope={relevance === 'market' ? 'global' : 'all'}
              />
            }
            filters={
              <FilterMenu
                facets={[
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
        <fieldset className="flex gap-2" aria-label={discovery('scopeLabel')}>
          <Button
            aria-pressed={relevance === 'brand'}
            variant={ButtonVariant.SECONDARY}
            onClick={() => setRelevance('brand')}
          >
            {discovery('forBrand')}
          </Button>
          <Button
            aria-pressed={relevance === 'market'}
            variant={ButtonVariant.SECONDARY}
            onClick={() => setRelevance('market')}
          >
            {discovery('marketView')}
          </Button>
        </fieldset>
        <p className="text-sm text-muted-foreground">
          {discovery('popularNow', { window: videoTimeframe })}
        </p>
        <p className="text-sm text-muted-foreground">
          {relevance === 'brand'
            ? discovery('brandDescription')
            : discovery('marketDescription')}
        </p>
        {error ? (
          <InlineMessage tone="error">{discovery('loadError')}</InlineMessage>
        ) : null}
        {corpusHealth ? (
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>
              {discovery('coverage', {
                fresh: corpusHealth.summary.freshSegments,
                total: corpusHealth.summary.totalSegments,
              })}
            </p>
            {corpusHealth.providerFailures.map((failure) => (
              <MetaLine
                as="p"
                key={`${failure.platform}:${failure.provider}:${failure.reason}`}
                isInline
                items={[
                  failure.platform,
                  <>
                    {failure.provider}
                    {': '}
                    {failure.message}
                  </>,
                ]}
              />
            ))}
          </div>
        ) : null}
        <TrendsPageHeader
          formattedLastSyncedAt={formattedLastSyncedAt}
          videoCount={viralVideos.length}
          platformCount={corpusHealth?.summary.platforms.length ?? 0}
          leadingPlatform={leadingPlatform}
          totalTrackedTopics={totalTrackedTopics}
        />

        <section>
          <Card
            gap={CardGap.LG}
            label={translate('trendingTopics')}
            icon={Flame}
          >
            <TrendingTopicsSection
              isLoadingTrends={isLoadingTrends}
              relevance={relevance}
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
            timeframe={videoTimeframe}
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
