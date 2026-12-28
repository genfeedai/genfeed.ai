import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { CreateListeningTopicDto } from '@api/collections/listening-topics/dto/create-listening-topic.dto';
import {
  CONTEXT,
  createListeningTopicsWorld,
  type ListeningTopicsWorld,
  NOW,
  SCOPE,
} from '@api/collections/listening-topics/services/listening-topics.world.testing';
import type { CollectedSourcePost } from '@api/services/source-collector/source-collector.types';
import { ListeningEvidenceType, SocialSourceType } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const HOUR = 3_600_000;
const NOT_FOUND = 'Listening topic not found';

/** A post the topic of these specs listens for, an hour old. */
const post = (
  id: string | undefined,
  columns: Partial<CollectedSourcePost> = {},
): Partial<CollectedSourcePost> => ({
  createdAt: new Date(NOW.getTime() - HOUR),
  id,
  platform: 'twitter',
  text: 'AI agents in production',
  ...columns,
});

describe('ListeningTopicCollectorService', () => {
  let world: ListeningTopicsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createListeningTopicsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const createTopic = (body: Partial<CreateListeningTopicDto> = {}) =>
    world.topics.createScoped(
      {
        excludedKeywords: ['crypto'],
        keywords: ['AI agents'],
        label: 'Agents',
        languages: ['en'],
        sourceIds: ['x-1'],
        ...body,
      },
      CONTEXT,
    );
  const collect = (id: string, topicSourceIds?: string[]) =>
    world.collector.collectScoped(id, {}, SCOPE, topicSourceIds);
  const answer = (...posts: Partial<CollectedSourcePost>[]) => {
    world.world.onCollect = async () => posts;
  };
  const membership = (sourceId = 'x-1') =>
    world.rows('listeningTopicSource').find((row) => row.sourceId === sourceId);
  const foundPosts = () =>
    world.rows('listeningEvidence').map(({ externalId }) => externalId);
  const readHandles = () => world.requests.map(({ handle }) => handle);

  it('stores a matching post with where it came from', async () => {
    const { id } = await createTopic({ freshnessHours: 48 });
    const createdAt = new Date(NOW.getTime() - HOUR);
    answer(
      post('post-1', {
        authorId: 'author-1',
        authorUsername: 'operator',
        contentUrl: 'https://x.com/operator/status/1',
        metrics: { likes: 7, views: undefined },
        text: ` AI Agents ${'a'.repeat(1000)}`,
      }),
    );

    const topic = await collect(id);

    const [stored] = world.rows('sourcePost');
    expect(stored).toMatchObject({ externalId: 'post-1', sourceId: 'x-1' });
    expect(world.rows('listeningEvidence')).toMatchObject([
      {
        ...SCOPE,
        authorExternalId: 'author-1',
        authorHandle: 'operator',
        collectedAt: NOW,
        contentExcerpt: `AI Agents ${'a'.repeat(990)}`,
        eventType: ListeningEvidenceType.POST,
        externalId: 'post-1',
        freshnessExpiresAt: new Date(createdAt.getTime() + 48 * HOUR),
        metadata: {
          collectorProvider: 'app-bearer',
          rawEvidenceReference: { sourcePostId: stored.id },
        },
        metrics: { likes: 7 },
        occurredAt: createdAt,
        platform: 'twitter',
        sourcePostId: stored.id,
        sourceUrl: 'https://x.com/operator/status/1',
        topicId: id,
        topicSourceId: membership()?.id,
      },
    ]);
    expect(membership()).toMatchObject({
      collectionCursor: 'post-1',
      collectionState: 'success',
      lastCollectedAt: NOW,
      lastCollectionError: null,
      rateLimitedAt: null,
    });
    expect(topic).toMatchObject({
      id,
      lastCollectedAt: NOW,
      sources: [{ collectionState: 'success', sourceId: 'x-1' }],
    });
  });

  it('stores each post with its own text and numbers', async () => {
    const { id } = await createTopic();
    const one = { metrics: { likes: 1 }, text: 'AI agents, part one' };
    const two = {
      metrics: { likes: 2, views: undefined },
      text: 'AI agents, part two',
    };
    answer(post('post-1', one), post(' post-2 ', two));

    await collect(id);

    expect(
      world
        .rows('listeningEvidence')
        .map(({ contentExcerpt, externalId, metrics }) => [
          externalId,
          contentExcerpt,
          Object.entries(metrics ?? {}),
        ]),
    ).toEqual([
      ['post-1', one.text, [['likes', 1]]],
      ['post-2', two.text, [['likes', 2]]],
    ]);
  });

  it('dates a post without a date by when it was read, and knows a reply', async () => {
    const { id } = await createTopic();
    answer(post('reply', { createdAt: undefined, inReplyToId: 'someone' }));

    await collect(id);

    expect(world.rows('listeningEvidence')).toMatchObject([
      { eventType: ListeningEvidenceType.REPLY, occurredAt: NOW },
    ]);
  });

  it.each<[string, Partial<CollectedSourcePost>, boolean]>([
    ['in any case', { text: 'New: AI AGENTS' }, true],
    ['without the words', { text: 'A company update' }, false],
    ['with a word to leave out', { text: 'AI agents buy Crypto' }, false],
    ['in the language', { language: 'EN' }, true],
    ['in a regional form of the language', { language: 'en-GB' }, true],
    ['in another language', { language: 'fr' }, false],
    ['in a language X could not tell', { language: 'und' }, true],
    ['without a language', { language: undefined }, true],
  ])('decides on a post %s', async (_name, columns, isFound) => {
    const { id } = await createTopic();
    answer(post('post-1', columns));

    await collect(id);

    expect(foundPosts()).toEqual(isFound ? ['post-1'] : []);
  });

  it('takes a post in the general language for a regional one', async () => {
    const { id } = await createTopic({ languages: ['pt-BR'] });
    answer(
      post('general', { language: 'pt' }),
      post('other', { language: 'es' }),
    );

    await collect(id);

    expect(foundPosts()).toEqual(['general']);
  });

  it('takes posts in every language for a topic without one', async () => {
    const { id } = await createTopic({ languages: [] });
    answer(post('french', { language: 'fr' }));

    await collect(id);

    expect(foundPosts()).toEqual(['french']);
  });

  it('keeps one row for a post it reads twice, with the latest numbers', async () => {
    const { id } = await createTopic();
    answer(post('post-1', { metrics: { likes: 1 } }));
    await collect(id);
    const [found] = world.rows('listeningEvidence');
    found.isDeleted = true;
    const later = new Date(NOW.getTime() + HOUR);
    vi.setSystemTime(later);
    answer(post('post-1', { metrics: { likes: 9 } }));

    await collect(id);

    expect(world.rows('listeningEvidence')).toHaveLength(1);
    expect(found).toMatchObject({
      collectedAt: later,
      isDeleted: false,
      metrics: { likes: 9 },
    });
  });

  it('reads on from the newest post, also when no post matched', async () => {
    const { id } = await createTopic();
    const text = 'A company update';
    answer(
      post('older', { createdAt: new Date(NOW.getTime() - 2 * HOUR), text }),
      post(' newest ', { text }),
      post('undated', { createdAt: undefined, text }),
    );

    await collect(id);
    await collect(id);

    expect(world.requests.map(({ context }) => context.sinceId)).toEqual([
      undefined,
      'newest',
    ]);
    expect(membership()).toMatchObject({
      collectionState: 'empty',
      lastCollectedAt: NOW,
      lastCollectionError: null,
    });
    expect(world.rows('listeningTopic')).toMatchObject([
      { lastCollectedAt: NOW },
    ]);
  });

  it('keeps its place when nothing new was posted', async () => {
    const { id } = await createTopic();
    answer(post('post-1'));
    await collect(id);
    answer();

    await collect(id);

    expect(membership()).toMatchObject({
      collectionCursor: 'post-1',
      collectionState: 'empty',
    });
  });

  it('skips posts without an id and says how many', async () => {
    const { id } = await createTopic();
    answer(post(undefined), post('post-1'));
    await collect(id);
    expect(foundPosts()).toEqual(['post-1']);
    expect(membership()).toMatchObject({
      collectionState: 'success',
      lastCollectionError:
        'Skipped 1 collected post without a stable external identifier',
    });

    answer(post(undefined), post(' '));
    await collect(id);
    expect(membership()).toMatchObject({
      collectionCursor: 'post-1',
      collectionState: 'empty',
      lastCollectionError:
        'Skipped 2 collected posts without a stable external identifier',
    });
  });

  it('stores no found post when saving them fails half way', async () => {
    const { id } = await createTopic();
    answer(post('post-1'), post('post-2'));
    let saved = 0;
    world.world.onQuery = (statement) => {
      if (statement === 'listeningEvidence.upsert' && ++saved === 2)
        throw new Error('Connection lost');
    };

    await collect(id);

    expect(foundPosts()).toEqual([]);
    expect(membership()).toMatchObject({
      collectionState: 'failed',
      lastCollectionError: 'Connection lost',
    });
    expect(membership()?.collectionCursor).toBeUndefined();
  });

  describe('when a provider fails', () => {
    it.each([
      ['HTTP 429', 'rate_limited', NOW],
      ['Too many requests', 'rate_limited', NOW],
      ['Quota used up', 'rate_limited', NOW],
      ['Provider unavailable', 'failed', null],
    ])(
      '(%s) it is noted, and the other sources are still read',
      async (message, collectionState, rateLimitedAt) => {
        const { id } = await createTopic({ sourceIds: ['x-1', 'instagram-1'] });
        answer(post('post-1'));
        await collect(id);
        world.world.onCollect = async ({ handle }) => {
          if (handle === 'x-1') throw new Error(message);
          return [];
        };

        await collect(id);

        expect(membership()).toMatchObject({
          collectionCursor: 'post-1',
          collectionState,
          lastCollectionError: message,
          rateLimitedAt,
        });
        expect(membership('instagram-1')?.collectionState).toBe('empty');
      },
    );

    it.each([
      ['a post', [post('post-1')], 'success'],
      ['nothing', [], 'empty'],
    ])(
      'forgets the failure once a read finds %s',
      async (_name, posts, collectionState) => {
        const { id } = await createTopic();
        world.world.onCollect = async () => {
          throw new Error('HTTP 429');
        };
        await collect(id);
        answer(...posts);

        await collect(id);

        expect(membership()).toMatchObject({
          collectionState,
          lastCollectionError: null,
          rateLimitedAt: null,
        });
      },
    );
  });

  it('notes a network that has no reader', async () => {
    world.follow('reddit-1', 'reddit');
    const { id } = await createTopic({ sourceIds: ['reddit-1'] });

    await collect(id);

    expect(world.requests).toEqual([]);
    expect(membership('reddit-1')).toMatchObject({
      collectionState: 'failed',
      lastCollectionError: 'No source collectors registered for reddit',
    });
  });

  it('asks the provider as the account of the source', async () => {
    const { id } = await createTopic();

    await world.collector.collectScoped(id, { limit: 40 }, SCOPE);
    await collect(id);

    const request = {
      context: {
        ...SCOPE,
        credentialId: 'credential-x-1',
        includeReplies: true,
        includeReposts: false,
        limit: 40,
      },
      handle: 'x-1',
      kind: 'timeline',
      platform: 'twitter',
    };
    expect(world.requests).toEqual([
      request,
      { ...request, context: { ...request.context, limit: 25 } },
    ]);
  });

  it.each([
    [SocialSourceType.LIST, 'twitter', '42', 'list'],
    [SocialSourceType.SEARCH, 'threads', 'ai video', 'search'],
  ])('reads a %s source as one', async (sourceType, platform, handle, kind) => {
    world.follow('special', platform, { handle, sourceType });
    const { id } = await createTopic({ sourceIds: ['special'] });

    await collect(id);

    expect(world.requests).toMatchObject([{ handle, kind }]);
  });

  it('reads no more than three sources at a time', async () => {
    const sourceIds = ['a', 'b', 'c', 'd', 'e'];
    for (const id of sourceIds) world.follow(id, 'twitter');
    const { id } = await createTopic({ sourceIds });
    const finish: Array<() => void> = [];
    world.world.onCollect = () =>
      new Promise((resolve) => {
        finish.push(() => resolve([]));
      });

    const collection = collect(id);
    await vi.advanceTimersByTimeAsync(0);
    expect(readHandles()).toEqual(['a', 'b', 'c']);

    finish[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(readHandles()).toEqual(['a', 'b', 'c', 'd']);

    for (const end of finish) end();
    await vi.advanceTimersByTimeAsync(0);
    finish[4]();
    await collection;
    expect(readHandles()).toEqual(sourceIds);
  });

  describe('reads', () => {
    it('only the asked sources of the topic', async () => {
      const { id } = await createTopic({ sourceIds: ['x-1', 'instagram-1'] });

      await collect(id, [String(membership('instagram-1')?.id)]);

      expect(readHandles()).toEqual(['instagram-1']);
    });

    it('no source the topic dropped, or that is no longer followed', async () => {
      for (const id of ['dropped', 'stopped', 'removed'])
        world.follow(id, 'twitter');
      const { id } = await createTopic({
        sourceIds: ['dropped', 'removed', 'stopped', 'x-1'],
      });
      const source = (wanted: string) =>
        world.rows('socialSource').find((row) => row.id === wanted);
      Object.assign(membership('dropped') ?? {}, { isDeleted: true });
      Object.assign(source('stopped') ?? {}, { isActive: false });
      Object.assign(source('removed') ?? {}, { isDeleted: true });

      await collect(id);

      expect(readHandles()).toEqual(['x-1']);
    });

    it.each([
      { brandId: 'brand-2', organizationId: 'org-1' },
      { brandId: 'brand-1', organizationId: 'org-2' },
    ])('nothing for $organizationId, $brandId', async (scope) => {
      const { id } = await createTopic();

      await expect(
        world.collector.collectScoped(id, {}, scope),
      ).rejects.toThrow(NOT_FOUND);
      expect(world.requests).toEqual([]);
    });

    it.each([{ isActive: false }, { isDeleted: true }])(
      'nothing for a topic with %j',
      async (columns) => {
        const { id } = await createTopic();
        Object.assign(world.rows('listeningTopic')[0], columns);

        await expect(collect(id)).rejects.toThrow(NOT_FOUND);
        expect(world.requests).toEqual([]);
      },
    );
  });

  it('finds nothing when the topic is paused while it is read', async () => {
    const { id } = await createTopic();
    world.world.onCollect = async () => {
      world.rows('listeningTopic')[0].isActive = false;
      return [];
    };

    await expect(collect(id)).rejects.toThrow(NOT_FOUND);
  });

  describe('YouTube stays in the Genfeed app', () => {
    const MIXED = { sourceIds: ['x-1', 'youtube-1'] };
    const ONLY_YOUTUBE = { sourceIds: ['youtube-1'] };

    it.each(OUTSIDE_CALLERS)('for %s', async (_name, origin) => {
      const mixed = await createTopic(MIXED);
      const youtube = await createTopic(ONLY_YOUTUBE);

      await runWithActionOrigin(origin, async () => {
        await expect(collect(youtube.id)).rejects.toMatchObject({
          response: { code: 'youtube_app_only' },
        });
        const topic = await collect(mixed.id);
        expect(topic.sources).toMatchObject([{ sourceId: 'x-1' }]);
      });

      expect(readHandles()).toEqual(['x-1']);
    });

    it.each(IN_APP_CALLERS)('and is read for %s', async (_name, origin) => {
      const { id } = await createTopic(MIXED);

      await runWithActionOrigin(origin, () => collect(id));

      expect(readHandles()).toEqual(['x-1', 'youtube-1']);
    });

    it('and is read in the scheduled sweep', async () => {
      const { id } = await createTopic(ONLY_YOUTUBE);

      await collect(id);

      expect(readHandles()).toEqual(['youtube-1']);
    });
  });
});
