import type { ApifyTrendItem } from '@api/collections/trends/interfaces/trend.interfaces';
import { TrendFetchService } from '@api/collections/trends/services/modules/trend-fetch.service';
import type { TrendRefreshHealthService } from '@api/collections/trends/services/modules/trend-refresh-health.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import type { InstagramService } from '@api/services/integrations/instagram/services/instagram.service';
import type { InstagramHashtagSearchService } from '@api/services/integrations/instagram/services/instagram-hashtag-search.service';
import type { LinkedInService } from '@api/services/integrations/linkedin/services/linkedin.service';
import type { PinterestService } from '@api/services/integrations/pinterest/services/pinterest.service';
import type { RedditService } from '@api/services/integrations/reddit/services/reddit.service';
import type { TiktokService } from '@api/services/integrations/tiktok/services/tiktok.service';
import type { TwitterService } from '@api/services/integrations/twitter/services/twitter.service';
import type { XaiService } from '@api/services/integrations/xai/services/xai.service';
import type { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

/** What one outside provider answers: rows, or the error it throws. */
type Answer = Row[] | Error;

export function createTrendFetchWorld() {
  const tables = createInMemoryTables();
  const unsavable = new Set<string>();
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      onQuery: (statement, args) => {
        const topic = (args.data as Row | undefined)?.topic;
        if (statement === 'trend.create' && unsavable.has(String(topic)))
          throw new Error('database write failed with secret');
      },
    }) as object,
  );
  const logger = createMockLogger();

  const cached = new Map<
    string,
    { tags?: string[]; ttl?: number; value: unknown }
  >();
  const cache = {
    generateKey: (...parts: string[]) => parts.join(':'),
    get: async (key: string) => cached.get(key)?.value ?? null,
    set: async (
      key: string,
      value: unknown,
      options: { tags?: string[]; ttl?: number },
    ) => {
      cached.set(key, { ...options, value });
    },
  } as unknown as CacheService;

  /** Every request that left for a provider, in order. */
  const calls: Array<{ args: unknown[]; provider: string }> = [];
  const answers: Record<string, Answer> = {};
  const hooks: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  const provider =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push({ args, provider: name });
      const hook = hooks[name];
      if (hook) return hook(...args);
      const answer = answers[name] ?? [];
      if (answer instanceof Error) throw answer;
      return answer;
    };
  const client = <Service>(name: string, method = 'getTrends') =>
    ({ [method]: provider(name) }) as unknown as Service;

  const apify = {
    getInstagramTrends: provider('apifyInstagram'),
    getTwitterTrends: provider('apifyTwitter'),
  } as unknown as ApifyService;

  // The receipt store and its pause rule have their own specs; this one keeps
  // the receipts it is handed and pauses the datasets a test names.
  const paused = new Set<string>();
  const receipts: Row[] = [];
  const recordedFor: Array<string | null> = [];
  const refreshHealth = {
    isScrapePaused: async (dataset: { dataset: string; platform: string }) =>
      paused.has(`${dataset.platform} ${dataset.dataset}`),
    record: async (organizationId: string | null, evidence: object[]) => {
      recordedFor.push(organizationId);
      for (const receipt of evidence) receipts.push({ ...receipt });
    },
  } as unknown as TrendRefreshHealthService;

  const service = new TrendFetchService(
    prisma,
    logger,
    cache,
    apify,
    client<InstagramService>('instagram'),
    client<LinkedInService>('linkedin'),
    client<XaiService>('grok'),
    client<TwitterService>('x'),
    client<RedditService>('reddit'),
    client<YoutubeService>('youtube'),
    client<PinterestService>('pinterest'),
    client<TiktokService>('tiktok'),
    refreshHealth,
    client<InstagramHashtagSearchService>('hashtagSearch', 'readTopMedia'),
  );

  /** A brand of an organization, with the preferences it saved for trends. */
  const addBrand = (
    organizationId: string,
    brandId: string,
    config: Row | null = null,
    description = 'AI content automation',
  ) => {
    tables.insert('brand', {
      description,
      id: brandId,
      isDeleted: false,
      organizationId,
    });
    if (config)
      tables.insert('trendPreferences', {
        brandId,
        config,
        isDeleted: false,
        organizationId,
      });
  };

  return {
    addBrand,
    answers: answers as Record<string, Answer | ApifyTrendItem[]>,
    cached,
    calls,
    hooks,
    logger,
    paused,
    /** The providers that were asked, in order. */
    asked: () => calls.map((call) => call.provider),
    receipts,
    recordedFor,
    service,
    trends: () => tables.table('trend'),
    unsavable,
  };
}
