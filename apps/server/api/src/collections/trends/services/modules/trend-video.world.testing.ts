import { TrendPlaybackService } from '@api/collections/trends/services/modules/trend-playback.service';
import type { TrendRefreshHealthService } from '@api/collections/trends/services/modules/trend-refresh-health.service';
import { TrendThumbnailService } from '@api/collections/trends/services/modules/trend-thumbnail.service';
import { TrendVideoService } from '@api/collections/trends/services/modules/trend-video.service';
import type { CacheService } from '@api/services/cache/cache.service';
import type { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import type { ApifyService } from '@api/services/integrations/apify/services/apify.service';
import type { YoutubeService } from '@api/services/integrations/youtube/services/youtube.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import type { ConfigService } from '@libs/config/config.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import type { HttpService } from '@nestjs/axios';
import { of } from 'rxjs';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the promotion triggers copy out of `data` on every write. */
const promoted =
  (keyField: string) =>
  (row: Row): Row => {
    const data = (row.data ?? {}) as Row;
    return {
      expiresAt:
        typeof data.expiresAt === 'string' ? new Date(data.expiresAt) : null,
      isCurrent: data.isCurrent === true,
      lookupKey: typeof data[keyField] === 'string' ? data[keyField] : null,
      platform: typeof data.platform === 'string' ? data.platform : null,
    };
  };

export function createTrendVideoWorld() {
  const tables = createInMemoryTables({
    computed: {
      trendingHashtag: promoted('hashtag'),
      trendingSound: promoted('soundId'),
      trendingVideo: promoted('externalId'),
    },
  });

  const statements: string[] = [];
  const failing = new Set<string>();
  const expiredCopies: Array<{ id: string; playbackKey: string }> = [];
  const database = { sweepError: null as Error | null, sweptRows: 0 };
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      methods: {
        $executeRaw: async (sql: TemplateStringsArray) => {
          statements.push(sql.join('?').replace(/\s+/g, ' ').trim());
          return database.sweptRows;
        },
        $queryRaw: async (sql: TemplateStringsArray) => {
          if (database.sweepError) throw database.sweepError;
          return sql.join('?').includes('"trending_videos"')
            ? expiredCopies
            : [];
        },
      },
      onQuery: (statement, args) => {
        if (failing.has(statement)) throw new Error('database unavailable');
        const data = (args.data as Row | undefined)?.data as Row | undefined;
        if (data && failing.has(`${statement}:${data.externalId}`))
          throw new Error('P2007: invalid input syntax');
      },
    }) as object,
  );

  const logger = createMockLogger();

  const cached = new Map<string, unknown>();
  const cache = {
    get: async (key: string) => cached.get(key) ?? null,
    set: async (key: string, value: unknown) => {
      cached.set(key, value);
    },
  } as unknown as CacheService;

  /** Each paid Apify run that was bought, in order. */
  const bought: string[] = [];
  const answers = {
    hashtags: [] as Row[] | Error,
    sounds: [] as Row[] | Error,
    videos: [] as Row[] | Error,
    youtube: [] as Row[] | Error,
  };
  const answer = (source: keyof typeof answers): Row[] => {
    const value = answers[source];
    if (value instanceof Error) throw value;
    return value;
  };
  const apify = {
    getTikTokSounds: async (limit: number) => {
      bought.push(`tiktok sounds ${limit}`);
      return answer('sounds');
    },
    getTikTokVideos: async (limit: number) => {
      bought.push(`tiktok videos ${limit}`);
      return answer('videos');
    },
    getTrendingHashtags: async (platform: string, limit: number) => {
      bought.push(`${platform} hashtags ${limit}`);
      return answer('hashtags');
    },
  } as unknown as ApifyService;

  const youtubeRequests: Array<{ limit: number; region: string }> = [];
  const youtube = {
    getTrends: async (region: string, limit: number) => {
      youtubeRequests.push({ limit, region });
      return answer('youtube');
    },
  } as unknown as YoutubeService;

  const uploads: Array<{ folder: string; name: string; url: string }> = [];
  const storage = { error: null as Error | null };
  const files = {
    uploadToS3: async (
      name: string,
      folder: string,
      source: { url: string },
    ) => {
      if (storage.error) throw storage.error;
      uploads.push({ folder, name, url: source.url });
      return {
        publicUrl: `https://cdn.test/${folder}/${name}`,
        s3Key: `${folder}/${name}`,
      };
    },
  } as unknown as FilesClientService;

  const deletedCopies: unknown[] = [];
  const http = {
    post: (_url: string, body: unknown) => {
      deletedCopies.push(body);
      return of({ data: {} });
    },
  } as unknown as HttpService;
  const config = {
    get: (key: string) =>
      key === 'GENFEEDAI_MICROSERVICES_FILES_URL' ? 'http://files.test' : '',
  } as unknown as ConfigService;

  // The receipt store and its pause rule have their own specs; this one keeps
  // the receipts it is handed and pauses the datasets a test names.
  const paused = new Set<string>();
  const receipts: Row[] = [];
  const refreshHealth = {
    isScrapePaused: async (dataset: { dataset: string; platform: string }) =>
      paused.has(`${dataset.platform} ${dataset.dataset}`),
    record: async (organizationId: string | null, evidence: object[]) => {
      for (const receipt of evidence)
        receipts.push({ ...receipt, organizationId });
    },
  } as unknown as TrendRefreshHealthService;
  const playback = new TrendPlaybackService(
    prisma,
    {} as unknown as ConstructorParameters<typeof TrendPlaybackService>[1],
    config,
    http,
    logger,
  );
  const service = new TrendVideoService(
    prisma,
    logger,
    cache,
    apify,
    youtube,
    refreshHealth,
    playback,
    new TrendThumbnailService(files, logger),
  );

  /** Stores a current trend row that expires in four days. */
  const addTrend = (
    table: 'trendingHashtag' | 'trendingSound' | 'trendingVideo',
    data: Row,
    columns: Row = {},
  ) =>
    tables.insert(table, {
      data: {
        expiresAt: new Date(Date.now() + 4 * DAY_MS).toISOString(),
        isCurrent: true,
        isDeleted: false,
        ...data,
      },
      isDeleted: false,
      ...columns,
    });

  const rows = (table: string) => tables.table(table);

  return {
    addTrend,
    answers,
    bought,
    cached,
    database,
    deletedCopies,
    expiredCopies,
    failing,
    logger,
    paused,
    receipts,
    rows,
    service,
    statements,
    storage,
    tables,
    /** The `data` blob of every row of a trend table. */
    stored: (table: string) => rows(table).map((row) => row.data as Row),
    uploads,
    youtubeRequests,
  };
}
