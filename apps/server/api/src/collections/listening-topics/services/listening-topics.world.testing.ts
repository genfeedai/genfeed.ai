import type { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import { ListeningTopicCollectorService } from '@api/collections/listening-topics/services/listening-topic-collector.service';
import { ListeningTopicsService } from '@api/collections/listening-topics/services/listening-topics.service';
import type { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import type { CacheInvalidationService } from '@api/common/services/cache-invalidation.service';
import type { SourceCollectorService } from '@api/services/source-collector/source-collector.service';
import type {
  CollectedSourcePost,
  SourceCollectContext,
  SourceCollectResult,
} from '@api/services/source-collector/source-collector.types';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  ListeningSourcePlatform,
  SocialSourceType,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';

export const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };
export const CONTEXT = { ...SCOPE, userId: 'user-1' };
/** What the clock reads in these specs. */
export const NOW = new Date('2026-08-26T10:00:00.000Z');

/** One read a provider was asked for. */
type CollectRequest = {
  context: SourceCollectContext;
  handle: string;
  kind: 'list' | 'search' | 'timeline';
  platform?: string;
};

const RELATIONS = {
  listeningEvidence: {
    topicSource: {
      from: 'topicSourceId',
      table: 'listeningTopicSource',
      to: 'id',
    },
  },
  listeningTopic: {
    sources: {
      from: 'id',
      isMany: true,
      shared: ['brandId', 'organizationId'],
      table: 'listeningTopicSource',
      to: 'topicId',
    },
  },
  listeningTopicSource: {
    source: { from: 'sourceId', table: 'socialSource', to: 'id' },
  },
} as const;

/**
 * One brand that follows an X account (`x-1`), an Instagram account (`instagram-1`) and a
 * YouTube channel (`youtube-1`). The topic service, the collector and the
 * storage of collected posts are the real services on in-memory tables. The
 * providers, the cache and the outlier numbers are fakes.
 */
export function createListeningTopicsWorld() {
  const tables = createInMemoryTables({
    defaults: { listeningTopicSource: { collectionState: 'pending' } },
    relations: RELATIONS,
    unique: {
      listeningEvidence: ['topicId', 'platform', 'externalId'],
      listeningTopic: {
        columns: ['organizationId', 'brandId', 'fingerprint'],
        index: 'listening_topics_scope_fingerprint_key',
        where: { isDeleted: false },
      },
      listeningTopicSource: ['topicId', 'sourceId'],
      sourcePost: ['sourceId', 'externalId'],
    },
  });
  const requests: CollectRequest[] = [];
  /** Cached answers by key, each with the tags it was stored under. */
  const cache = new Map<string, readonly string[]>();
  const world = {
    /** What the provider returns for a read; throw to make it fail. */
    onCollect: async (
      _request: CollectRequest,
    ): Promise<readonly Partial<CollectedSourcePost>[]> => [],
    /** Runs before each query, as `listeningTopic.create`. */
    onQuery: (_statement: string): void => {},
  };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => world.onQuery(statement),
  }) as PrismaService;

  const collect = async (
    request: CollectRequest,
  ): Promise<SourceCollectResult> => {
    requests.push(request);
    return {
      handle: request.handle,
      platform: request.platform ?? ListeningSourcePlatform.TWITTER,
      posts: [...(await world.onCollect(request))] as CollectedSourcePost[],
      provider: 'app-bearer',
    };
  };
  const collector = {
    collectList: (handle: string, context: SourceCollectContext) =>
      collect({ context, handle, kind: 'list' }),
    collectSearch: (handle: string, context: SourceCollectContext) =>
      collect({ context, handle, kind: 'search' }),
    collectTimeline: (
      platform: string,
      handle: string,
      context: SourceCollectContext,
    ) => collect({ context, handle, kind: 'timeline', platform }),
  } as unknown as SourceCollectorService;

  const topics = new ListeningTopicsService(prisma, {
    invalidate: async (...keys: string[]) => {
      for (const key of keys) cache.delete(key);
    },
    invalidateByTags: async (tags: string[]) => {
      for (const [key, known] of cache)
        if (known.some((tag) => tags.includes(tag))) cache.delete(key);
      return 0;
    },
  } as unknown as CacheInvalidationService);
  const sourcePosts = new SourcePostsService(
    prisma,
    createMockLogger(),
    {} as unknown as CredentialsService,
    {
      authorize: async () => {},
      refresh: async () => {},
    } as unknown as OutliersService,
  );

  const follow = (id: string, platform: string, columns: Row = {}): Row =>
    tables.insert('socialSource', {
      ...CONTEXT,
      credentialId: `credential-${id}`,
      handle: id,
      id,
      isActive: true,
      platform,
      sourceType: SocialSourceType.ACCOUNT,
      ...columns,
    });
  follow('x-1', ListeningSourcePlatform.TWITTER);
  follow('instagram-1', ListeningSourcePlatform.INSTAGRAM);
  follow('youtube-1', ListeningSourcePlatform.YOUTUBE);

  return {
    cache,
    collector: new ListeningTopicCollectorService(
      prisma,
      collector,
      sourcePosts,
    ),
    follow,
    requests,
    /** The rows of a table, oldest first. */
    rows: (table: string): readonly Row[] => tables.table(table),
    seed: tables.insert,
    topics,
    world,
  };
}

export type ListeningTopicsWorld = ReturnType<
  typeof createListeningTopicsWorld
>;
