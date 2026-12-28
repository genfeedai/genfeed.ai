import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import type { CreateListeningTopicDto } from '@api/collections/listening-topics/dto/create-listening-topic.dto';
import {
  ListeningEvidenceQueryDto,
  ListeningTopicsQueryDto,
} from '@api/collections/listening-topics/dto/listening-topics-query.dto';
import type { ListeningTopicDocument } from '@api/collections/listening-topics/schemas/listening-topic.schema';
import {
  CONTEXT,
  createListeningTopicsWorld,
  type ListeningTopicsWorld,
  NOW,
  SCOPE,
} from '@api/collections/listening-topics/services/listening-topics.world.testing';
import {
  CACHE_PATTERNS,
  CACHE_TAGS,
} from '@api/common/constants/cache-patterns.constants';
import type { Row } from '@api/shared/testing/in-memory-tables';
import { uniqueViolation } from '@api/shared/testing/unique-violation.fixture';
import { ListeningEvidenceType } from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const OTHER_BRAND = { brandId: 'brand-2', organizationId: 'org-1' };
const OTHER_ORGANIZATION = { brandId: 'brand-1', organizationId: 'org-2' };
const APP_ONLY = { response: { code: 'youtube_app_only' } };
const DUPLICATE = 'An equivalent listening topic already exists for this brand';
const NOT_FOUND = 'Listening topic not found';

describe('ListeningTopicsService', () => {
  let world: ListeningTopicsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createListeningTopicsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const create = (body: Partial<CreateListeningTopicDto> = {}) =>
    world.topics.createScoped(
      { keywords: ['AI'], label: 'AI', sourceIds: ['x-1'], ...body },
      CONTEXT,
    );
  const list = (query: Partial<ListeningTopicsQueryDto> = {}, scope = SCOPE) =>
    world.topics.findAllScoped(
      scope,
      Object.assign(new ListeningTopicsQueryDto(), query),
    );
  const listEvidence = (
    topicId: string,
    query: Partial<ListeningEvidenceQueryDto> = {},
    scope = SCOPE,
  ) =>
    world.topics.listEvidence(
      topicId,
      scope,
      Object.assign(new ListeningEvidenceQueryDto(), query),
    );
  const sourceIds = ({ sources }: ListeningTopicDocument) =>
    sources.map(({ sourceId }) => sourceId);
  const labels = ({ docs }: { docs: ListeningTopicDocument[] }) =>
    docs.map(({ label }) => label);
  /** Everything stored, to show that a refusal changed nothing. */
  const stored = () =>
    structuredClone([
      world.rows('listeningTopic'),
      world.rows('listeningTopicSource'),
    ]);
  /** Runs once, just before the given query: what another request does then. */
  const meanwhile = (statement: string, act: () => void) => {
    world.world.onQuery = (current) => {
      if (current !== statement) return;
      world.world.onQuery = () => {};
      act();
    };
  };
  /** Fills the cache and returns what is left of it. */
  const cacheAnswers = (topicId: string) => {
    world.cache.set(CACHE_PATTERNS.LISTENING_TOPICS_LIST('org-1'), []);
    world.cache.set(CACHE_PATTERNS.LISTENING_TOPICS_SINGLE(topicId), []);
    world.cache.set('page-2', [CACHE_TAGS.LISTENING_TOPICS]);
    world.cache.set('other', ['posts']);
    return () => [...world.cache.keys()];
  };

  describe('a new topic', () => {
    it('is stored with clean words and its sources', async () => {
      const topic = await create({
        description: '  Who uses agents ',
        excludedKeywords: ['Crypto', ' '],
        keywords: ['Open Source', ' AI Agents ', 'ai agents'],
        label: ' Agent adoption ',
        languages: ['EN', 'en'],
        sourceIds: ['x-1', ' instagram-1', 'x-1'],
      });

      expect(world.rows('listeningTopic')).toMatchObject([
        {
          ...CONTEXT,
          description: 'Who uses agents',
          excludedKeywords: ['crypto'],
          freshnessHours: 24,
          id: topic.id,
          isActive: true,
          keywords: ['ai agents', 'open source'],
          label: 'Agent adoption',
          languages: ['en'],
        },
      ]);
      expect(world.rows('listeningTopicSource')).toMatchObject([
        {
          ...SCOPE,
          platform: 'instagram',
          sourceId: 'instagram-1',
          topicId: topic.id,
        },
        { ...SCOPE, platform: 'twitter', sourceId: 'x-1', topicId: topic.id },
      ]);
      expect(sourceIds(topic)).toEqual(['instagram-1', 'x-1']);
    });

    it('drops the cached topic lists', async () => {
      const left = cacheAnswers('any');

      await create();

      expect(left()).toEqual([
        CACHE_PATTERNS.LISTENING_TOPICS_SINGLE('any'),
        'other',
      ]);
    });

    it('is the one already there when it listens for the same', async () => {
      const first = await create({ keywords: ['AI', 'agents'] });

      const second = await create({
        keywords: ['Agents', 'ai'],
        label: 'Other name',
      });

      expect(second).toEqual(first);
      expect(world.rows('listeningTopic')).toHaveLength(1);
    });

    it.each<[string, Partial<CreateListeningTopicDto>]>([
      ['words', { keywords: ['agents'] }],
      ['words to leave out', { excludedKeywords: ['crypto'] }],
      ['languages', { languages: ['fr'] }],
      ['age limit', { freshnessHours: 48 }],
      ['sources', { sourceIds: ['instagram-1'] }],
    ])('is a second one when its %s differ', async (_name, body) => {
      await create();
      await create(body);

      expect(world.rows('listeningTopic')).toHaveLength(2);
    });

    it('can be made again after it was removed', async () => {
      const first = await create();
      await world.topics.removeScoped(first.id, SCOPE);

      const second = await create();

      expect(second.id).not.toBe(first.id);
    });

    it('is the one a request at the same time stored first', async () => {
      const { fingerprint } = await create();
      const [winner] = world.rows('listeningTopic');
      winner.isDeleted = true;
      meanwhile('listeningTopic.create', () => {
        winner.isDeleted = false;
      });
      const left = cacheAnswers(String(winner.id));

      const topic = await create();

      expect(topic).toMatchObject({ fingerprint, id: winner.id });
      expect(world.rows('listeningTopic')).toHaveLength(1);
      expect(left()).toEqual(['other']);
    });

    it('answers any other storage error as it is', async () => {
      const error = uniqueViolation('listening_topics_id_scope_key');
      meanwhile('listeningTopic.create', () => {
        throw error;
      });

      await expect(create()).rejects.toBe(error);
      expect(stored().flat()).toEqual([]);
    });

    it.each<[string, Partial<CreateListeningTopicDto>, string]>([
      ['no words', { keywords: [' '] }, 'requires at least one keyword'],
      ['no sources', { sourceIds: [] }, 'at least one authorized source'],
      ['no name', { label: ' ' }, 'label cannot be empty'],
      [
        'a source of another brand',
        { sourceIds: ['x-1', 'other-brand'] },
        'sources are unavailable for this brand',
      ],
      [
        'a source of another organization',
        { sourceIds: ['other-organization'] },
        'sources are unavailable for this brand',
      ],
      [
        'a source no longer followed',
        { sourceIds: ['stopped'] },
        'sources are unavailable for this brand',
      ],
      [
        'a removed source',
        { sourceIds: ['removed'] },
        'sources are unavailable for this brand',
      ],
      [
        'a network it cannot listen to',
        { sourceIds: ['tiktok-1'] },
        'Listening source platform is not supported: tiktok',
      ],
    ])('is refused with %s', async (_name, body, message) => {
      world.follow('other-brand', 'twitter', OTHER_BRAND);
      world.follow('other-organization', 'twitter', OTHER_ORGANIZATION);
      world.follow('stopped', 'twitter', { isActive: false });
      world.follow('removed', 'twitter', { isDeleted: true });
      world.follow('tiktok-1', 'tiktok');

      await expect(create(body)).rejects.toThrow(message);
      expect(stored().flat()).toEqual([]);
    });
  });

  describe('a change', () => {
    const update = (id: string, body: Partial<CreateListeningTopicDto>) =>
      world.topics.updateScoped(id, body, SCOPE);

    it('stores what was given and keeps the rest', async () => {
      const { id } = await create({
        description: 'Before',
        excludedKeywords: ['crypto'],
        languages: ['en'],
      });
      const left = cacheAnswers(id);

      const topic = await update(id, { keywords: ['Agents'], label: 'New' });

      expect(topic).toMatchObject({
        description: 'Before',
        excludedKeywords: ['crypto'],
        keywords: ['agents'],
        label: 'New',
        languages: ['en'],
      });
      expect(sourceIds(topic)).toEqual(['x-1']);
      expect(left()).toEqual(['other']);
    });

    it('adds, removes and brings back sources, and leaves the others as they are', async () => {
      const { id } = await create({ sourceIds: ['x-1', 'instagram-1'] });
      const memberships = world.rows('listeningTopicSource');
      for (const row of memberships)
        row.collectionCursor = `last-${row.sourceId}`;
      world.follow('x-2', 'twitter');

      const without = await update(id, { sourceIds: ['x-1', 'x-2'] });
      expect(sourceIds(without)).toEqual(['x-1', 'x-2']);

      const back = await update(id, { sourceIds: ['x-1', 'instagram-1'] });
      expect(sourceIds(back)).toEqual(['instagram-1', 'x-1']);
      expect(memberships).toMatchObject([
        {
          collectionCursor: 'last-instagram-1',
          isDeleted: false,
          sourceId: 'instagram-1',
        },
        { collectionCursor: 'last-x-1', isDeleted: false, sourceId: 'x-1' },
        { ...SCOPE, isDeleted: true, sourceId: 'x-2', topicId: id },
      ]);
    });

    it('is refused when another topic listens for the same', async () => {
      await create();
      const { id } = await create({ keywords: ['agents'] });
      const before = stored();

      await expect(update(id, { keywords: ['AI'] })).rejects.toThrow(DUPLICATE);
      expect(stored()).toEqual(before);
    });

    it('is refused when a request at the same time stored the same topic', async () => {
      await create();
      const { id } = await create({ keywords: ['agents'] });
      const [winner] = world.rows('listeningTopic');
      winner.isDeleted = true;
      meanwhile('listeningTopic.update', () => {
        winner.isDeleted = false;
      });
      const left = cacheAnswers(id);

      await expect(update(id, { keywords: ['AI'] })).rejects.toThrow(DUPLICATE);
      expect(world.rows('listeningTopic')[1].keywords).toEqual(['agents']);
      expect(left()).toHaveLength(4);
    });

    it('answers any other storage error as it is', async () => {
      const { id } = await create();
      const error = uniqueViolation('listening_topics_id_scope_key');
      meanwhile('listeningTopic.update', () => {
        throw error;
      });

      await expect(update(id, { label: 'New' })).rejects.toBe(error);
    });
  });

  it('removes a topic and keeps its row', async () => {
    const { id } = await create();
    const left = cacheAnswers(id);

    await world.topics.removeScoped(id, SCOPE);

    expect(world.rows('listeningTopic')).toMatchObject([
      { id, isActive: false, isDeleted: true },
    ]);
    expect(left()).toEqual(['other']);
    await expect(world.topics.findOneScoped(id, SCOPE)).rejects.toThrow(
      NOT_FOUND,
    );
  });

  describe.each<
    [string, (id: string, scope: typeof SCOPE) => Promise<unknown>]
  >([
    [
      'changing',
      (id, scope) => world.topics.updateScoped(id, { label: 'New' }, scope),
    ],
    ['removing', (id, scope) => world.topics.removeScoped(id, scope)],
  ])('%s a topic', (_name, act) => {
    it.each([OTHER_BRAND, OTHER_ORGANIZATION])(
      'finds nothing from $organizationId, $brandId',
      async (scope) => {
        const { id } = await create();
        const before = stored();

        await expect(act(id, scope)).rejects.toThrow(NOT_FOUND);
        expect(stored()).toEqual(before);
      },
    );

    it('finds nothing when the topic is removed at the same time', async () => {
      const { id } = await create();
      meanwhile('listeningTopic.update', () => {
        world.rows('listeningTopic')[0].isDeleted = true;
      });
      const left = cacheAnswers(id);

      await expect(act(id, SCOPE)).rejects.toThrow(NOT_FOUND);
      expect(left()).toHaveLength(4);
    });

    it('answers a lost connection as it is', async () => {
      const { id } = await create();
      const error = new Error('Connection lost');
      meanwhile('listeningTopic.update', () => {
        throw error;
      });

      await expect(act(id, SCOPE)).rejects.toBe(error);
    });
  });

  describe('the topic list', () => {
    beforeEach(async () => {
      for (const [minute, body] of [
        {
          description: 'Tools for writers',
          keywords: ['agents'],
          label: 'One',
        },
        { keywords: ['video'], label: 'Two', sourceIds: ['instagram-1'] },
        { isActive: false, keywords: ['image'], label: 'Three' },
      ].entries()) {
        vi.setSystemTime(new Date(NOW.getTime() + minute * 60_000));
        await create(body);
      }
    });

    it('shows one page, newest first', async () => {
      const first = await list({ limit: 2, page: 1 });
      expect(labels(first)).toEqual(['Three', 'Two']);
      expect(first).toMatchObject({ limit: 2, page: 1, pages: 2, total: 3 });

      expect(labels(await list({ limit: 2, page: 2 }))).toEqual(['One']);
    });

    it.each<[string, Partial<ListeningTopicsQueryDto>, string[]]>([
      ['a source', { source: 'instagram-1' }, ['Two']],
      ['only paused topics', { isActive: false }, ['Three']],
      ['a part of the name', { search: 'THR' }, ['Three']],
      ['a part of the description', { search: 'writers' }, ['One']],
      ['a whole word', { search: ' Video ' }, ['Two']],
      ['a part of a word', { search: 'vide' }, []],
    ])('finds the topics for %s', async (_name, query, expected) => {
      expect(labels(await list(query))).toEqual(expected);
    });

    it('leaves out a topic that no longer has the source', async () => {
      const [{ id }] = (await list({ source: 'instagram-1' })).docs;
      await world.topics.updateScoped(id, { sourceIds: ['x-1'] }, SCOPE);

      expect(labels(await list({ source: 'instagram-1' }))).toEqual([]);
    });

    it('shows removed topics only when asked', async () => {
      const [{ id }] = (await list()).docs;
      await world.topics.removeScoped(id, SCOPE);

      expect(labels(await list())).toEqual(['Two', 'One']);
      expect(labels(await list({ isDeleted: true }))).toEqual(['Three']);
    });

    it.each([OTHER_BRAND, OTHER_ORGANIZATION])(
      'is empty for $organizationId, $brandId',
      async (scope) => {
        expect(await list({}, scope)).toMatchObject({ docs: [], total: 0 });
      },
    );
  });

  /** One found post per source of the topic, the newest from the last source. */
  const findPosts = (topicId: string, columns: Row = {}) => {
    for (const [hour, source] of world.rows('listeningTopicSource').entries())
      world.seed('listeningEvidence', {
        ...SCOPE,
        eventType: ListeningEvidenceType.POST,
        id: `post-${source.sourceId}`,
        occurredAt: new Date(NOW.getTime() + hour * 3_600_000),
        platform: source.platform,
        topicId,
        topicSourceId: source.id,
        ...columns,
      });
  };
  const ids = ({ docs }: { docs: Array<{ id: string }> }) =>
    docs.map(({ id }) => id);

  describe('the posts found for a topic', () => {
    it('come newest first, one page at a time', async () => {
      const { id } = await create({ sourceIds: ['x-1', 'instagram-1'] });
      findPosts(id);

      expect(ids(await listEvidence(id))).toEqual([
        'post-x-1',
        'post-instagram-1',
      ]);
      const second = await listEvidence(id, { limit: 1, page: 2 });
      expect(ids(second)).toEqual(['post-instagram-1']);
      expect(second).toMatchObject({ pages: 2, total: 2 });
    });

    it('can be those of one source or one kind', async () => {
      const { id } = await create({ sourceIds: ['x-1', 'instagram-1'] });
      findPosts(id);

      expect(ids(await listEvidence(id, { source: 'x-1' }))).toEqual([
        'post-x-1',
      ]);
      expect(
        ids(await listEvidence(id, { eventType: ListeningEvidenceType.REPLY })),
      ).toEqual([]);
    });

    it('leave out a source the topic no longer has, and removed posts', async () => {
      const { id } = await create({ sourceIds: ['x-1', 'instagram-1'] });
      findPosts(id);
      await world.topics.updateScoped(id, { sourceIds: ['x-1'] }, SCOPE);
      expect(ids(await listEvidence(id))).toEqual(['post-x-1']);

      for (const row of world.rows('listeningEvidence')) row.isDeleted = true;
      expect(ids(await listEvidence(id))).toEqual([]);
    });

    it('are those of this topic only', async () => {
      const { id } = await create();
      findPosts('another-topic');

      expect(await listEvidence(id)).toMatchObject({ docs: [], total: 0 });
    });

    it.each([OTHER_BRAND, OTHER_ORGANIZATION])(
      'are not shown to $organizationId, $brandId',
      async (scope) => {
        const { id } = await create();
        findPosts(id);

        await expect(listEvidence(id, {}, scope)).rejects.toThrow(NOT_FOUND);
      },
    );
  });

  describe('YouTube stays in the Genfeed app', () => {
    const createMixed = () => create({ sourceIds: ['x-1', 'youtube-1'] });

    describe.each(OUTSIDE_CALLERS)('for %s', (_name, origin) => {
      const outside = <Result>(run: () => Promise<Result>) =>
        runWithActionOrigin(origin, run);

      it('refuses a YouTube source in a new topic and in a change', async () => {
        const { id } = await create();
        const before = stored();

        await expect(outside(createMixed)).rejects.toMatchObject(APP_ONLY);
        await expect(
          outside(() =>
            world.topics.updateScoped(
              id,
              { sourceIds: ['x-1', 'youtube-1'] },
              SCOPE,
            ),
          ),
        ).rejects.toMatchObject(APP_ONLY);
        expect(stored()).toEqual(before);
      });

      it('refuses to change or remove a YouTube-only topic', async () => {
        const { id } = await create({ sourceIds: ['youtube-1'] });
        const before = stored();

        await expect(
          outside(() =>
            world.topics.updateScoped(id, { isActive: false }, SCOPE),
          ),
        ).rejects.toMatchObject(APP_ONLY);
        await expect(
          outside(() => world.topics.removeScoped(id, SCOPE)),
        ).rejects.toMatchObject(APP_ONLY);
        expect(stored()).toEqual(before);
      });

      it('shows a mixed topic without its YouTube source and posts', async () => {
        const { id } = await createMixed();
        findPosts(id);

        const topic = await outside(() =>
          world.topics.findOneScoped(id, SCOPE),
        );
        const listed = await outside(() => list());
        const byYouTube = await outside(() => list({ source: 'youtube-1' }));
        const posts = await outside(() => listEvidence(id));

        expect(sourceIds(topic)).toEqual(['x-1']);
        expect(listed.docs.map(sourceIds)).toEqual([['x-1']]);
        expect(byYouTube.docs).toEqual([]);
        expect(ids(posts)).toEqual(['post-x-1']);
        expect(posts.total).toBe(1);
      });

      it('changes a mixed topic and keeps the YouTube source it cannot see', async () => {
        const { id } = await createMixed();

        const topic = await outside(() =>
          world.topics.updateScoped(id, { sourceIds: ['instagram-1'] }, SCOPE),
        );

        expect(sourceIds(topic)).toEqual(['instagram-1']);
        expect(sourceIds(await world.topics.findOneScoped(id, SCOPE))).toEqual([
          'youtube-1',
          'instagram-1',
        ]);
      });
    });

    it.each(IN_APP_CALLERS)(
      'shows, changes and removes YouTube sources for %s',
      async (_name, origin) => {
        await runWithActionOrigin(origin, async () => {
          const { id } = await createMixed();
          findPosts(id);

          expect(ids(await listEvidence(id))).toEqual([
            'post-youtube-1',
            'post-x-1',
          ]);
          const topic = await world.topics.updateScoped(
            id,
            { sourceIds: ['x-1'] },
            SCOPE,
          );
          expect(sourceIds(topic)).toEqual(['x-1']);
        });
      },
    );
  });
});
