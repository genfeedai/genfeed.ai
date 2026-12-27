'use client';

import TrendingTopicsSection from '@app/(protected)/[orgSlug]/[brandSlug]/discovery/trends/TrendingTopicsSection';
import { useDiscoveryTrends } from '@app/(protected)/[orgSlug]/[brandSlug]/discovery/trends/useDiscoveryTrends';
import { AppDiscoveryCatalogBoundary } from '@app-i18n/AppGlobalModalIntlBoundary';
import {
  APP_ROUTES,
  DISCOVERY_TOPICS_HREF,
} from '@genfeedai/contracts/constants';
import { useOrgUrl } from '@genfeedai/hooks/navigation/use-org-url';
import { ErrorBoundary } from '@ui/display/error-boundary/ErrorBoundary';
import { Alert, AlertDescription, AlertTitle } from '@ui/primitives/alert';
import { InlineMessage } from '@ui/primitives/inline-message';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import ResultDetailsFrame from './ResultDetailsFrame';

function TrendsList({ platform }: { platform: string }): ReactElement {
  const translate = useTranslations('pages.analytics.trends.page');
  const discovery = useTranslations('ui.discovery');
  const { href } = useOrgUrl();
  const {
    error,
    hasNicheKeywords,
    isLoadingTrends,
    isPreferencesResolved,
    isShowingSharedFallback,
    PLATFORM_CONFIG_LOOKUP,
    relevance,
    trendingTopics,
  } = useDiscoveryTrends(platform);

  if (error && !isLoadingTrends && trendingTopics.length === 0) {
    return <InlineMessage tone="error">{discovery('loadError')}</InlineMessage>;
  }

  return (
    <>
      {isShowingSharedFallback ? (
        <Alert variant="info">
          <AlertTitle>{translate('sharedFallback.title')}</AlertTitle>
          <AlertDescription>
            {translate(
              isPreferencesResolved && !hasNicheKeywords
                ? 'sharedFallback.noKeywordsDescription'
                : 'sharedFallback.description',
            )}
          </AlertDescription>
        </Alert>
      ) : null}
      <TrendingTopicsSection
        getRowLink={(item) => ({
          href: href(`${APP_ROUTES.DISCOVERY.TRENDS}/${item.id}`),
          label: `Open ${item.topic}`,
        })}
        hasRowSidebar={false}
        isLoadingTrends={isLoadingTrends}
        platformConfigLookup={PLATFORM_CONFIG_LOOKUP}
        relevance={isShowingSharedFallback ? 'market' : relevance}
        trendingTopics={trendingTopics}
      />
    </>
  );
}

/** The brand's trends on the platform the agent looked at. */
export default function TrendsResultDetails({
  onClose,
  platform,
}: {
  onClose: () => void;
  platform: string;
}): ReactElement {
  const translate = useTranslations('agent.resultModal');
  const { href } = useOrgUrl();

  return (
    <ResultDetailsFrame
      onClose={onClose}
      page={{
        href: href(DISCOVERY_TOPICS_HREF),
        label: translate('openTrends'),
      }}
      size="xl"
      title={translate('trendsTitle')}
    >
      <AppDiscoveryCatalogBoundary>
        <ErrorBoundary presentation="inline">
          <div className="space-y-4 p-5">
            <TrendsList platform={platform} />
          </div>
        </ErrorBoundary>
      </AppDiscoveryCatalogBoundary>
    </ResultDetailsFrame>
  );
}
