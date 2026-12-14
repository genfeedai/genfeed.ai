import { Platform, Timeframe } from '@genfeedai/contracts';
import type { INewsItem, NewsDraftKind } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  isBrandResourceReady,
  useCollectionScope,
} from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { NewsService } from '@services/external/news.service';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { NewsDraftState } from '@/features/news/news.types';
import { useResearchSearchParamState } from '@/features/research/work-surface/ResearchWorkSurfaceProvider';

const NEWS_TIMEFRAMES = [Timeframe.H24, Timeframe.H72, Timeframe.D7] as const;

const NEWS_DRAFT_PLATFORMS = [
  Platform.TWITTER,
  Platform.LINKEDIN,
  Platform.THREADS,
  Platform.FACEBOOK,
  Platform.INSTAGRAM,
] as const;

export function useDiscoveryNews() {
  const translate = useTranslations('ui.discovery.news');
  const scope = useCollectionScope();
  // Empty only while no brand is in scope, when nothing is read or drafted.
  const brandId = scope.brandId ?? '';
  const getService = useAuthedService((token: string) =>
    NewsService.getInstance(token),
  );
  const [timeframe, setTimeframe] = useResearchSearchParamState<
    (typeof NEWS_TIMEFRAMES)[number]
  >({
    allowedValues: NEWS_TIMEFRAMES,
    defaultValue: Timeframe.H72,
    key: 'timeframe',
  });
  const [platform, setPlatform] = useResearchSearchParamState<
    (typeof NEWS_DRAFT_PLATFORMS)[number]
  >({
    allowedValues: NEWS_DRAFT_PLATFORMS,
    defaultValue: Platform.TWITTER,
    key: 'platform',
  });
  const [drafts, setDrafts] = useState<Record<string, NewsDraftState>>({});

  const radar = useQuery({
    queryKey: ['discovery-news', scope.organizationId, brandId, timeframe],
    enabled: isBrandResourceReady(scope),
    queryFn: async ({ signal }) =>
      (await getService()).getRadar({ brandId, timeframe }, signal),
    staleTime: 30000,
    retry: false,
  });

  /** An article is always an X Article, so the chosen network leaves it alone. */
  function draftKeyOf(item: INewsItem, kind: NewsDraftKind): string {
    return [brandId, item.id, kind, kind === 'article' ? '' : platform].join(
      ':',
    );
  }

  async function draft(item: INewsItem, kind: NewsDraftKind): Promise<void> {
    const draftKey = draftKeyOf(item, kind);
    // A retry keeps the first click's key, so it can never pay twice.
    const requestKey = drafts[draftKey]?.requestKey ?? crypto.randomUUID();
    setDrafts((current) => ({
      ...current,
      [draftKey]: { requestKey, status: 'drafting' },
    }));
    try {
      const service = await getService();
      const { turboRunId } = await service.draft(kind, {
        brandId,
        platform: kind === 'article' ? undefined : platform,
        requestKey,
        sourceName: item.sourceName,
        summary: item.summary,
        title: item.title,
        url: item.url,
      });
      setDrafts((current) => ({
        ...current,
        [draftKey]: { requestKey, status: 'ready', turboRunId },
      }));
      NotificationsService.getInstance().success(translate('queued'));
    } catch (error) {
      logger.error('News draft failed', error);
      setDrafts((current) => ({
        ...current,
        [draftKey]: { requestKey, status: 'failed' },
      }));
      NotificationsService.getInstance().error(translate('draftError'));
    }
  }

  return {
    NEWS_DRAFT_PLATFORMS,
    draft,
    draftStateOf: (item: INewsItem, kind: NewsDraftKind) =>
      drafts[draftKeyOf(item, kind)],
    error: radar.error,
    isLoading: radar.isLoading,
    items: radar.data?.items ?? [],
    platform,
    reload: radar.refetch,
    setPlatform,
    setTimeframe,
    summary: radar.data?.summary,
    timeframe,
  };
}
