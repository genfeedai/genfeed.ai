import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { CredentialsService } from '@api/collections/credentials/services/credentials.service';
import type { BreakoutRemixOfferService } from '@api/collections/outliers/services/breakout-remix-offer.service';
import type { OutliersService } from '@api/collections/outliers/services/outliers.service';
import { SourcePostsService } from '@api/collections/source-posts/services/source-posts.service';
import type { SourceCollectResult } from '@api/services/source-collector/source-collector.types';
import {
  createInMemoryPrisma,
  createInMemoryTables,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import { getActionDefinition } from '@genfeedai/actions';
import {
  Platform,
  SocialSourcePlatform,
  SocialSourceType,
  SourcePostActionType,
} from '@genfeedai/contracts';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';

vi.unmock('@genfeedai/prisma');

/**
 * Whether a collected post's numbers make a breakout. Reading and storing that
 * evidence has its own specs; here it is what the detector answers.
 */
const detector = vi.hoisted(() => ({
  /** Null when the collected post cannot be evidence. */
  status: 'captured' as string | null,
  /** The evidence handed to the detector, oldest first. */
  captured: [] as unknown[],
}));

vi.mock(
  '@api/collections/outliers/services/native-source-exposure-observation.util',
  () => ({
    prepareNativeCollectedExposure: async (
      _tx: unknown,
      scope: unknown,
      attempt: unknown,
      evidence: unknown,
    ) => (detector.status === null ? null : { attempt, evidence, scope }),
  }),
);
vi.mock(
  '@api/collections/outliers/services/breakout-collected-signal.util',
  () => ({
    captureAndDetectNativeSourceExposureObservation: async (
      _tx: unknown,
      prepared: unknown,
    ) => {
      detector.captured.push(prepared);
      return { status: detector.status };
    },
  }),
);

const NOW = new Date('2026-10-08T12:00:00.000Z');
const SCOPE = { brandId: 'brand-1', organizationId: 'org-1' };
const MEMBER = { ...SCOPE, userId: 'user-1' };
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

function createWorld() {
  const tables = createInMemoryTables({
    defaults: { sourcePost: { collectedAt: NOW } },
    relations: {
      listeningTheme: {
        evidence: {
          from: 'id',
          isMany: true,
          table: 'listeningThemeEvidence',
          to: 'themeId',
        },
        topic: { from: 'topicId', table: 'listeningTopic', to: 'id' },
      },
      listeningThemeEvidence: {
        evidence: {
          from: 'evidenceId',
          table: 'listeningEvidence',
          to: 'id',
        },
      },
      post: {
        ingredientLinks: {
          from: 'id',
          isMany: true,
          table: 'postIngredientLink',
          to: 'postId',
        },
      },
      postIngredientLink: {
        ingredient: { from: 'ingredientId', table: 'ingredient', to: 'id' },
      },
      sourcePost: {
        source: { from: 'sourceId', table: 'socialSource', to: 'id' },
      },
    },
    unique: {
      post: ['organizationId', 'targetIdempotencyKey'],
      postIngredientLink: ['postId', 'ingredientId'],
      sourcePost: ['sourceId', 'externalId'],
    },
  });
  const prisma = asPrismaService(
    createInMemoryPrisma(tables, {
      // No reply is stored as a comment.
      methods: { $queryRaw: async () => [] },
    }) as object,
  );
  const logger = createMockLogger();
  type Collaborators = ConstructorParameters<typeof CredentialsService>;
  const credentials = new CredentialsService(
    prisma,
    logger,
    {} as unknown as Collaborators[2],
    {} as unknown as Collaborators[3],
    {} as unknown as Collaborators[4],
    {} as unknown as Collaborators[5],
    {} as unknown as Collaborators[6],
  );
  /** What was asked of the outlier snapshots, in order. */
  const outlierRuns: unknown[][] = [];
  const snapshots = { refreshError: null as Error | null };
  const offers: unknown[][] = [];
  const service = new SourcePostsService(
    prisma,
    logger,
    credentials,
    {
      authorize: async (account: unknown) => {
        outlierRuns.push(['authorize', account]);
      },
      refresh: async (account: unknown) => {
        if (snapshots.refreshError) throw snapshots.refreshError;
        outlierRuns.push([
          'refresh',
          account,
          tables.table('sourcePost').length,
        ]);
      },
    } as unknown as OutliersService,
    {
      offerAfterCommit: async (actor: unknown, source: unknown) => {
        offers.push([actor, source]);
      },
    } as unknown as BreakoutRemixOfferService,
  );
  const addSource = (id: string, values: Row = {}) =>
    tables.insert('socialSource', {
      ...SCOPE,
      credentialId: null,
      id,
      sourceType: SocialSourceType.ACCOUNT,
      ...values,
    });
  const addPost = (id: string, values: Row = {}) =>
    tables.insert('sourcePost', {
      ...SCOPE,
      authorHandle: 'genfeed',
      externalId: `external-${id}`,
      id,
      platform: SocialSourcePlatform.TWITTER,
      publishedAt: daysAgo(1),
      sourceId: 'source-1',
      text: 'Interesting AI post',
      ...values,
    });
  const addAccount = (id: string, platform: string, values: Row = {}) =>
    tables.insert('credential', {
      ...SCOPE,
      externalId: `account-${id}`,
      id,
      isConnected: true,
      platform,
      userId: 'connector-1',
      ...values,
    });
  /** The source the collector reads, as its caller describes it. */
  const collected = (platform: string = SocialSourcePlatform.TWITTER) => ({
    ...SCOPE,
    avatarUrl: 'https://img.test/a.png',
    followersCount: 900,
    handle: 'author',
    id: 'source-1',
    platform,
    userId: 'user-1',
  });
  const item = (externalId: string, values: Row = {}) => ({
    ...SCOPE,
    contentType: 'tweet',
    externalId,
    platform: SocialSourcePlatform.TWITTER,
    sourceId: 'source-1',
    text: 'Own post',
    ...values,
  });
  return {
    addAccount,
    addPost,
    addSource,
    collected,
    insert: tables.insert,
    item,
    offers,
    outlierRuns,
    posts: () => tables.table('sourcePost'),
    rows: (name: string) => tables.table(name),
    service,
    snapshots,
  };
}

type World = ReturnType<typeof createWorld>;

const ids = (rows: unknown[]) => (rows as Row[]).map((row) => row.id);

describe('SourcePostsService', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    detector.status = 'captured';
    detector.captured.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('storing what was collected', () => {
    it('stores each post once under its source and rejects posts without an id', async () => {
      const world = createWorld();
      world.addSource('source-1');

      const result = await world.service.upsertCollectedPosts(
        world.collected(),
        [
          world.item(undefined as unknown as string),
          world.item('   '),
          world.item(' tweet-1 '),
        ],
      );

      expect(result.rejectedCount).toBe(2);
      expect(result.posts).toHaveLength(1);
      expect(world.posts()).toEqual([
        expect.objectContaining({
          ...SCOPE,
          authorAvatarUrl: 'https://img.test/a.png',
          authorFollowersCount: 900,
          authorHandle: 'author',
          externalId: 'tweet-1',
          sourceId: 'source-1',
          userId: 'user-1',
        }),
      ]);
    });

    it('updates a post collected again and brings back a removed one', async () => {
      const world = createWorld();
      world.addSource('source-1');
      world.addPost('post-1', { externalId: 'tweet-1', isDeleted: true });

      const { posts } = await world.service.upsertCollectedPosts(
        world.collected(),
        [world.item('tweet-1', { metrics: { likes: 9 }, text: 'Edited' })],
      );

      expect(posts).toEqual([
        expect.objectContaining({ id: 'post-1', isDeleted: false }),
      ]);

      expect(world.posts()).toEqual([
        expect.objectContaining({
          id: 'post-1',
          isDeleted: false,
          metrics: { likes: 9 },
          text: 'Edited',
        }),
      ]);
    });

    it('keeps a saved playback copy when the post is collected again', async () => {
      const world = createWorld();
      world.addSource('source-1');
      const copy = {
        playbackExpiresAtMs: NOW.getTime() + 60_000,
        playbackKey: 'assets/trend-playback/post-1-1.mp4',
        playbackUrl: 'https://cdn.test/assets/trend-playback/post-1-1.mp4',
      };
      world.addPost('a', {
        externalId: 'post-1',
        isDeleted: true,
        raw: { provider: 'old', ...copy },
      });
      world.addPost('b', { externalId: 'post-2', raw: { provider: 'old' } });

      await world.service.upsertCollectedPosts(
        world.collected(SocialSourcePlatform.TIKTOK),
        ['post-1', 'post-2'].map((externalId) =>
          world.item(externalId, { raw: { provider: 'new' } }),
        ),
      );

      expect(world.posts().map(({ raw }) => raw)).toEqual([
        { provider: 'new', ...copy },
        { provider: 'new' },
      ]);
    });

    it('stores nothing for a source of another organization or a removed one', async () => {
      const world = createWorld();
      world.addSource('source-1', { organizationId: 'org-2' });
      const collect = () =>
        world.service.upsertCollectedPosts(world.collected(), [
          world.item('tweet-1'),
        ]);

      await expect(collect()).rejects.toMatchObject({ status: 404 });
      Object.assign(world.rows('socialSource')[0] ?? {}, {
        isDeleted: true,
        organizationId: 'org-1',
      });
      await expect(collect()).rejects.toMatchObject({ status: 404 });

      expect(world.posts()).toEqual([]);
      expect(world.outlierRuns).toEqual([]);
    });

    it("refreshes an account's outliers after storing the batch", async () => {
      const world = createWorld();
      world.addSource('source-1');
      const account = {
        ...SCOPE,
        accountId: 'source-1',
        accountType: 'social_source',
      };

      await world.service.upsertCollectedPosts(world.collected(), [
        world.item('tweet-1'),
      ]);

      expect(world.outlierRuns).toEqual([
        ['authorize', account],
        ['refresh', account, 1],
      ]);
    });

    it('leaves outliers alone for a source that is not an account', async () => {
      const world = createWorld();
      world.addSource('source-1', { sourceType: SocialSourceType.TIMELINE });

      await world.service.upsertCollectedPosts(world.collected(), [
        world.item('tweet-1'),
      ]);

      expect(world.outlierRuns).toEqual([]);
    });

    it('reports a failed outlier refresh after storing the posts', async () => {
      const world = createWorld();
      world.addSource('source-1');
      world.snapshots.refreshError = new Error('snapshot failed');

      await expect(
        world.service.upsertCollectedPosts(world.collected(), [
          world.item('tweet-1'),
        ]),
      ).rejects.toThrow('snapshot failed');

      expect(world.posts()).toHaveLength(1);
    });
  });

  describe('a breakout on the own account (#7708)', () => {
    const attempt = {
      ...SCOPE,
      credentialId: 'credential-1',
      platform: Platform.TWITTER,
      provider: 'brand-oauth',
      receivedAt: NOW,
      requestStartedAt: NOW,
      sourceAttemptId: 'attempt-1',
    };
    const evidence = { id: 'tweet-1', nativeFormat: 'text', text: 'Own post' };
    const collection = {
      breakoutAttempt: attempt,
      posts: [evidence],
      provider: 'brand-oauth',
    } as unknown as SourceCollectResult;

    const createOwnWorld = (
      sourceType: SocialSourceType = SocialSourceType.OWN_ACCOUNT,
    ) => {
      const world = createWorld();
      world.addSource('source-1', {
        credentialId: 'credential-1',
        sourceType,
      });
      world.addAccount('credential-1', 'TWITTER');
      return world;
    };
    const collect = (world: World, result = collection) =>
      world.service.upsertCollectedPosts(
        world.collected(),
        [world.item('tweet-1')],
        result,
      );
    const offer = [
      { organizationId: 'org-1', userId: 'connector-1' },
      {
        ...SCOPE,
        credentialId: 'credential-1',
        externalId: 'tweet-1',
        platform: Platform.TWITTER,
      },
    ];

    it('records the evidence against the stored post and offers a remix to who connected the account', async () => {
      const world = createOwnWorld();

      await collect(world);

      expect(detector.captured).toEqual([
        {
          attempt,
          evidence,
          scope: {
            ...SCOPE,
            credentialId: 'credential-1',
            externalId: 'tweet-1',
            nativeSourcePostId: world.posts()[0]?.id,
            platform: Platform.TWITTER,
            postId: null,
          },
        },
      ]);
      expect(world.offers).toEqual([offer]);
    });

    it("records nothing for someone else's account", async () => {
      const world = createOwnWorld(SocialSourceType.ACCOUNT);

      await collect(world);

      expect(detector.captured).toEqual([]);
      expect(world.offers).toEqual([]);
    });

    it('records nothing when another provider collected than the one attempted', async () => {
      const world = createOwnWorld();

      await collect(world, { ...collection, provider: 'apify' });

      expect(detector.captured).toEqual([]);
    });

    it.each([
      ['replayed', 1],
      ['held', 0],
    ])(
      'makes %s evidence offer %s times, the offer service removing repeats',
      async (status, count) => {
        const world = createOwnWorld();
        detector.status = status;

        await collect(world);

        expect(world.offers).toHaveLength(count);
      },
    );

    it('offers nothing for a post that cannot be evidence', async () => {
      const world = createOwnWorld();
      detector.status = null;

      await collect(world);

      expect(detector.captured).toEqual([]);
      expect(world.offers).toEqual([]);
    });

    it.each([
      ['no member connected the account', { userId: null }],
      ['the account belongs to another brand', { brandId: 'brand-2' }],
    ])('offers nothing when %s', async (_name, values) => {
      const world = createOwnWorld();
      Object.assign(world.rows('credential')[0] ?? {}, values);

      await expect(collect(world)).resolves.toMatchObject({
        rejectedCount: 0,
      });

      expect(world.offers).toEqual([]);
    });
  });

  describe('reading', () => {
    const createListed = () => {
      const world = createWorld();
      world.addSource('source-1', { sourceType: 'post' });
      world.addSource('timeline', { sourceType: SocialSourceType.TIMELINE });
      world.addSource('own', { sourceType: SocialSourceType.OWN_ACCOUNT });
      world.addPost('imported', { publishedAt: daysAgo(3) });
      world.addPost('timeline-1', {
        publishedAt: daysAgo(1),
        sourceId: 'timeline',
      });
      world.addPost('own-1', { publishedAt: daysAgo(2), sourceId: 'own' });
      world.addPost('old', { publishedAt: daysAgo(30) });
      world.addPost('undated', {
        collectedAt: daysAgo(2),
        publishedAt: null,
      });
      world.addPost('removed', { isDeleted: true });
      world.addPost('other-brand', { brandId: 'brand-2' });
      world.addPost('other-org', { organizationId: 'org-2' });
      return world;
    };

    it("lists the brand's live posts, newest first, one page at a time", async () => {
      const { service } = createListed();

      const result = await service.listByBrand(SCOPE, { limit: 2, page: 2 });

      expect(result).toMatchObject({ limit: 2, page: 2, pages: 3, total: 5 });
      expect(ids(result.docs)).toEqual(['own-1', 'imported']);
    });

    it.each([
      [{ sourceId: 'own' }, ['own-1']],
      [{ sourceType: 'post' }, ['undated', 'imported', 'old']],
      [
        { excludeSourceTypes: [SocialSourceType.OWN_ACCOUNT] },
        ['undated', 'timeline-1', 'imported', 'old'],
      ],
      [
        { search: ' GENFEED ' },
        ['undated', 'timeline-1', 'own-1', 'imported', 'old'],
      ],
      [{ search: 'nothing' }, []],
    ])('narrows the list and its count by %j', async (query, expected) => {
      const { service } = createListed();

      const result = await service.listByBrand(SCOPE, query);

      expect(ids(result.docs)).toEqual(expected);
      expect(result.total).toBe(expected.length);
    });

    it('finds an imported URL by its id, ignoring timeline copies and other tenants', async () => {
      const { service } = createListed();
      const find = (externalId: string) =>
        service.findByExternalIdScoped(
          SCOPE,
          SocialSourcePlatform.TWITTER,
          externalId,
          [SocialSourceType.TIMELINE],
        );

      await expect(find('external-imported')).resolves.toMatchObject({
        id: 'imported',
      });
      await expect(find('external-timeline-1')).resolves.toBeNull();
      await expect(find('external-other-org')).resolves.toBeNull();
    });

    it.each(['removed', 'other-brand', 'other-org'])(
      'does not open a %s post',
      async (id) => {
        const { service } = createListed();

        await expect(service.findOneScoped(id, SCOPE)).rejects.toMatchObject({
          status: 404,
        });
      },
    );

    it("builds the week's corpus from the brand's recent posts", async () => {
      const world = createListed();
      world.addPost('rich', {
        authorHandle: 'source',
        metrics: { comments: 2, likes: 10 },
        publishedAt: daysAgo(0),
        sourceUrl: 'https://x.com/source/status/1',
        text: 'AI content is shifting toward operators.',
      });

      const result = await world.service.getWeeklyCorpus(
        'org-1',
        'brand-1',
        7,
        3,
      );

      // As in the database, a post without a publication date sorts first.
      expect(result.count).toBe(3);
      expect(ids(result.posts)).toEqual(['undated', 'rich', 'timeline-1']);
      expect(result.corpus).toContain(
        '2. twitter @source (2026-10-08)\nAI content is shifting toward operators.\nMetrics: 10 likes, 2 comments\nSource: https://x.com/source/status/1',
      );
    });

    it.each([
      [{ sourceIds: ['own', 'timeline'] }, ['timeline-1', 'own-1']],
      [{ sourceTypes: ['post'] }, ['undated', 'imported']],
    ])("narrows the week's corpus by %j", async (filter, expected) => {
      const { service } = createListed();

      const result = await service.getWeeklyCorpus(
        'org-1',
        'brand-1',
        7,
        50,
        filter,
      );

      expect(ids(result.posts)).toEqual(expected);
    });

    it('says so when nothing was collected', async () => {
      const world = createWorld();

      await expect(
        world.service.getWeeklyCorpus('org-1', 'brand-1', 30),
      ).resolves.toMatchObject({
        corpus:
          'No followed source posts were collected for this brand in the last 30 days.',
        count: 0,
      });
    });

    it('counts recent posts per source', async () => {
      const { service } = createListed();

      await expect(
        service.countRecentPostsBySource('org-1', 'brand-1', 7),
      ).resolves.toEqual({ own: 1, 'source-1': 2, timeline: 1 });
    });
  });

  describe('drafting from a collected post', () => {
    const createDraftWorld = (values: Row = {}) => {
      const world = createWorld();
      world.addSource('source-1');
      world.addPost('source-post-1', { externalId: 'tweet-1', ...values });
      world.addAccount('credential-x', 'TWITTER');
      world.addAccount('credential-threads', 'THREADS');
      return world;
    };
    const draft = (
      world: World,
      input: Parameters<SourcePostsService['createDraftFromPost']>[2],
    ) => world.service.createDraftFromPost('source-post-1', MEMBER, input);

    it('creates a quote draft for the connected account', async () => {
      const world = createDraftWorld();

      const result = await draft(world, {
        actionType: SourcePostActionType.QUOTE,
      });

      expect(world.rows('post')).toEqual([
        expect.objectContaining({
          ...MEMBER,
          credentialId: 'credential-x',
          description:
            'Draft a brand-fit response inspired by: Interesting AI post',
          id: result.draftId,
          label: 'Quote: @genfeed',
          platform: 'twitter',
          quoteTweetId: 'tweet-1',
          sourceActionId: 'source-post-1',
        }),
      ]);
    });

    it('drafts from a Threads post for the Threads account, not for X', async () => {
      const world = createDraftWorld({
        platform: SocialSourcePlatform.THREADS,
      });

      await draft(world, { actionType: SourcePostActionType.QUOTE });

      expect(world.rows('post')).toEqual([
        expect.objectContaining({
          credentialId: 'credential-threads',
          quoteTweetId: null,
        }),
      ]);
    });

    it('labels a repost as one, with the text asked for', async () => {
      const world = createDraftWorld();

      await draft(world, {
        actionType: SourcePostActionType.REPOST,
        text: '  Ship it  ',
      });

      expect(world.rows('post')).toEqual([
        expect.objectContaining({
          description: 'Ship it',
          label: 'Repost: @genfeed',
          quoteTweetId: null,
        }),
      ]);
    });

    it('refuses when the brand has no account on that platform', async () => {
      const world = createDraftWorld({
        platform: SocialSourcePlatform.LINKEDIN,
      });

      await expect(draft(world, {})).rejects.toMatchObject({ status: 400 });

      expect(world.rows('post')).toEqual([]);
    });

    describe('in answer to a listening theme', () => {
      const attribution = {
        actionType: SourcePostActionType.REPLY,
        listeningEvidenceIds: ['evidence-1'],
        listeningThemeId: 'theme-1',
        listeningTopicId: 'topic-1',
      };
      const createThemeWorld = (
        evidence: Row = {},
        theme: Row = {},
        topic: Row = {},
      ) => {
        const world = createDraftWorld();
        world.insert('listeningTopic', { ...SCOPE, id: 'topic-1', ...topic });
        world.insert('listeningTheme', {
          ...SCOPE,
          id: 'theme-1',
          topicId: 'topic-1',
          ...theme,
        });
        world.insert('listeningEvidence', {
          ...SCOPE,
          id: 'evidence-1',
          sourcePostId: 'source-post-1',
          topicId: 'topic-1',
          ...evidence,
        });
        world.insert('listeningThemeEvidence', {
          evidenceId: 'evidence-1',
          themeId: 'theme-1',
        });
        return world;
      };

      it('stores one draft with its evidence, however often it is asked', async () => {
        const world = createThemeWorld();

        const first = await draft(world, attribution);
        Object.assign(world.rows('post')[0] ?? {}, { isDeleted: true });
        const second = await draft(world, attribution);

        expect(second.draftId).toBe(first.draftId);
        expect(world.rows('post')).toEqual([
          expect.objectContaining({
            isDeleted: false,
            listeningEvidenceIds: ['evidence-1'],
            listeningThemeId: 'theme-1',
            listeningTopicId: 'topic-1',
            targetIdempotencyKey: expect.stringMatching(/^listening-response:/),
          }),
        ]);
      });

      it.each([
        ['evidence for another post', [{ sourcePostId: 'other' }]],
        ['removed evidence', [{ isDeleted: true }]],
        ['evidence of another organization', [{ organizationId: 'org-2' }]],
        ['evidence of another brand', [{ brandId: 'brand-2' }]],
        ['evidence of another topic', [{ topicId: 'topic-2' }]],
        ['a theme of another brand', [{}, { brandId: 'brand-2' }]],
        ['a theme of another topic', [{}, { topicId: 'topic-2' }]],
        ['a removed topic', [{}, {}, { isDeleted: true }]],
      ])('refuses %s before writing a post', async (_name, rows) => {
        const world = createThemeWorld(...(rows as [Row, Row, Row]));

        await expect(draft(world, attribution)).rejects.toThrow(
          'Listening attribution evidence is unavailable',
        );

        expect(world.rows('post')).toEqual([]);
      });

      it.each([
        ['one unknown item among the evidence', ['evidence-1', 'evidence-2']],
        ['no evidence', []],
      ])('refuses %s', async (_name, listeningEvidenceIds) => {
        const world = createThemeWorld();

        await expect(
          draft(world, { ...attribution, listeningEvidenceIds }),
        ).rejects.toMatchObject({ status: 400 });

        expect(world.rows('post')).toEqual([]);
      });
    });
  });

  describe('attaching an image to a draft', () => {
    const createAttachWorld = () => {
      const world = createWorld();
      world.insert('post', { ...SCOPE, category: 'TEXT', id: 'post-1' });
      world.insert('ingredient', { ...SCOPE, id: 'first' });
      world.insert('ingredient', { ...SCOPE, id: 'second' });
      world.insert('ingredient', {
        ...SCOPE,
        brandId: 'brand-2',
        id: 'other-brand',
      });
      world.insert('postIngredientLink', {
        ingredientId: 'first',
        position: 0,
        postId: 'post-1',
      });
      return world;
    };

    it('adds it after the images already there and answers with ids only', async () => {
      const world = createAttachWorld();

      const attached = await world.service.attachIngredientToPost(
        'post-1',
        'second',
        SCOPE,
      );

      expect(attached).toEqual({ ingredientId: 'second', postId: 'post-1' });
      expect(world.rows('post')[0]).toMatchObject({ category: 'IMAGE' });
      expect(
        world
          .rows('postIngredientLink')
          .map(({ ingredientId, position }) => [ingredientId, position]),
      ).toEqual([
        ['first', 0],
        ['second', 1],
      ]);
      // The workflow action's closed contract refuses anything beyond the ids.
      const action = getActionDefinition('attachPostIngredient');
      compileActionContract('attachPostIngredient', {
        inputSchema: action?.inputSchema as Readonly<Record<string, unknown>>,
        outputSchema: action?.outputSchema as Readonly<Record<string, unknown>>,
      }).validateOutput(attached, {
        nodeId: 'node',
        runId: 'run',
        workflowId: 'workflow',
        workflowVersionId: 'version',
      });
    });

    it.each([
      ['an image of another brand', 'post-1', 'other-brand', 'Image'],
      ['an unknown draft', 'post-2', 'second', 'Post draft'],
    ])('refuses %s', async (_name, postId, ingredientId, message) => {
      const world = createAttachWorld();

      await expect(
        world.service.attachIngredientToPost(postId, ingredientId, SCOPE),
      ).rejects.toThrow(message);

      expect(world.rows('postIngredientLink')).toHaveLength(1);
      expect(world.rows('post')[0]).toMatchObject({ category: 'TEXT' });
    });
  });

  describe('YouTube outside the Genfeed app', () => {
    const refusal = { response: { code: 'youtube_app_only' } };
    const createYoutubeWorld = () => {
      const world = createWorld();
      world.addPost('x', { publishedAt: daysAgo(2) });
      world.addPost('yt', {
        platform: SocialSourcePlatform.YOUTUBE,
        publishedAt: daysAgo(1),
      });
      return world;
    };

    it.each(OUTSIDE_CALLERS)(
      'refuses %s a stored YouTube post and a YouTube filter',
      async (_name, caller) => {
        const { service } = createYoutubeWorld();

        await expect(
          runWithActionOrigin(caller, () => service.findOneScoped('yt', SCOPE)),
        ).rejects.toMatchObject(refusal);
        await expect(
          runWithActionOrigin(caller, () =>
            service.listByBrand(SCOPE, {
              platform: SocialSourcePlatform.YOUTUBE,
            }),
          ),
        ).rejects.toMatchObject(refusal);
      },
    );

    it.each([
      ...OUTSIDE_CALLERS.map(([name, caller]) => ({
        caller,
        expected: ['x'],
        name,
      })),
      ...IN_APP_CALLERS.map(([name, caller]) => ({
        caller,
        expected: ['yt', 'x'],
        name,
      })),
    ])(
      'lists $expected for $name, in the list and the corpus',
      async ({ caller, expected }) => {
        const { service } = createYoutubeWorld();

        const [list, week] = await runWithActionOrigin(caller, () =>
          Promise.all([
            service.listByBrand(SCOPE, {}),
            service.getWeeklyCorpus('org-1', 'brand-1'),
          ]),
        );

        expect(ids(list.docs)).toEqual(expected);
        expect(list.total).toBe(expected.length);
        expect(ids(week.posts)).toEqual(expected);
      },
    );
  });
});
