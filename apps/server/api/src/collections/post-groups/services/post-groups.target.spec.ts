import { isDeepStrictEqual } from 'node:util';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  createPostGroupsWorld,
  draft,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  target,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostVisibility,
  ReleaseStatus,
  ReleaseTargetSource,
  TargetExecutionState,
} from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const { TWITTER, YOUTUBE } = CredentialPlatform;

describe('PostGroupsService reading and editing the posts of a release', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const create = async (body: Row = {}) => {
    const { id } = await world.service.create(ORG, MEMBER, draft(body));
    return { id, posts: world.rows('post') };
  };
  const youtube = (columns: Row = {}) =>
    target({ credentialId: 'cred-youtube', platform: YOUTUBE, ...columns });
  /** A draft with a video, for YouTube and the given other channels. */
  const createVideo = (...targets: Row[]) => {
    world.connect('cred-youtube', { platform: YOUTUBE });
    world.seed('ingredient', {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
      organizationId: ORG,
    });
    return create({
      media: [{ assetId: 'video-1', kind: 'video' }],
      targets,
    });
  };
  /** Everything stored, to show that a refusal changed nothing. */
  const stored = () =>
    structuredClone(['postGroup', 'post'].map((table) => world.rows(table)));

  describe('YouTube is available only in the Genfeed app', () => {
    describe.each(OUTSIDE_CALLERS)('for %s', (_name, context) => {
      it('leaves the YouTube post out of a release', async () => {
        const { id } = await createVideo(target(), youtube());

        const release = await runWithActionOrigin(context, () =>
          world.service.getOne(ORG, id),
        );

        expect(release.targets).toMatchObject([{ platform: TWITTER }]);
      });

      it.each<[string, (id: string, postId: string) => Promise<unknown>]>([
        ['pausing', (id) => world.service.pause(ORG, MEMBER, id)],
        [
          'editing',
          (id) => world.service.update(ORG, MEMBER, id, { title: 'New' }),
        ],
        [
          'editing the post of',
          (id, postId) =>
            world.service.updateTarget(ORG, MEMBER, id, postId, { order: 3 }),
        ],
      ])('refuses %s a release with a YouTube post', async (_action, act) => {
        const { id, posts } = await createVideo(target(), youtube());
        const before = stored();

        await expect(
          runWithActionOrigin(context, () => act(id, String(posts[1].id))),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);

        expect(stored()).toEqual(before);
      });

      it('refuses to read a release with only a YouTube post', async () => {
        const { id } = await createVideo(youtube());

        await expect(
          runWithActionOrigin(context, () => world.service.getOne(ORG, id)),
        ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      });
    });

    it.each(IN_APP_CALLERS)('shows it to the %s', async (_name, context) => {
      const { id } = await createVideo(target(), youtube());

      const release = await runWithActionOrigin(context, () =>
        world.service.getOne(ORG, id),
      );

      expect(release.targets).toMatchObject([
        { platform: TWITTER },
        { platform: YOUTUBE },
      ]);
    });
  });

  describe('editing one post', () => {
    const edit = (
      { id, posts }: { id: string; posts: readonly Row[] },
      body: Row,
    ) => world.service.updateTarget(ORG, MEMBER, id, String(posts[0].id), body);

    it('sets the YouTube privacy with the visibility and keeps the other settings', async () => {
      const created = await createVideo(
        youtube({ settings: { madeForKids: true, playlistId: 'playlist-1' } }),
      );

      await edit(created, { visibility: PostVisibility.PRIVATE });

      expect(created.posts[0]).toMatchObject({
        targetSettings: {
          madeForKids: true,
          playlistId: 'playlist-1',
          privacyStatus: PostVisibility.PRIVATE,
        },
        visibility: PostVisibility.PRIVATE,
      });
    });

    it('changes only the timezone of a YouTube post when only that is given', async () => {
      const created = await createVideo(youtube());
      const before = structuredClone(created.posts[0]);

      await edit(created, { timezone: 'Europe/Malta' });

      expect(created.posts[0]).toMatchObject({
        ...before,
        timezone: 'Europe/Malta',
      });
    });

    it('stores the quoted X post and clears it when the settings drop it', async () => {
      const created = await create();

      await edit(created, {
        settings: { quotedPost: 'https://x.com/a/status/1856322244019101979' },
      });
      expect(created.posts[0]).toMatchObject({
        quoteTweetId: '1856322244019101979',
        targetSettings: { quotedPost: '1856322244019101979' },
      });

      await edit(created, { settings: { replyPolicy: 'everyone' } });
      expect(created.posts[0]).toMatchObject({
        quoteTweetId: null,
        targetSettings: { replyPolicy: 'everyone' },
      });
    });
  });

  it('shows the latest numbers of each post with its release', async () => {
    const { id, posts } = await create({ targets: [target(), target()] });
    const statements: unknown[] = [];
    world.world.onRawQuery = (statement) => {
      statements.push(statement);
      return [
        {
          brandId: 'brand-1',
          date: NOW,
          engagementRate: 0.14,
          id: 'analytics-1',
          organizationId: ORG,
          platform: TWITTER,
          postId: posts[1].id,
          totalComments: 8,
          totalLikes: 55,
          totalSaves: 3,
          totalShares: 5,
          totalViews: 1000,
          updatedAt: NOW,
        },
      ];
    };

    const release = await world.service.getOne(ORG, id);

    const [first, second] = release.targets ?? [];
    expect(first.analytics?.snapshot ?? null).toBeNull();
    expect(second.analytics).toMatchObject({
      snapshot: { likes: 55, views: 1000 },
      state: 'ready',
    });
    // One statement for all posts.
    expect(statements).toHaveLength(1);
  });

  /** The SQL itself runs in post-group-release-list.postgres.spec.ts. */
  describe('the release list', () => {
    const list = async (query: Row) => {
      const statements: { sql: string; values: unknown[] }[] = [];
      world.world.onRawQuery = (statement) => {
        statements.push(statement);
        return [];
      };
      await world.service.list(ORG, query);
      return statements[0];
    };

    const times = (values: unknown[], value: unknown) =>
      values.filter((bound) => isDeepStrictEqual(bound, value)).length;

    it.each<[string, Row, unknown[]]>([
      ['brand', { brandId: 'brand-7' }, ['brand-7']],
      ['campaign', { campaignId: 'campaign-7' }, ['campaign-7']],
      ['category', { contentType: [PostCategory.REEL] }, [PostCategory.REEL]],
      ['channel', { credentialId: ['cred-7'] }, ['cred-7']],
      [
        'state of a post',
        { executionState: [TargetExecutionState.FAILED] },
        [TargetExecutionState.FAILED],
      ],
      ['platform', { platform: [YOUTUBE] }, [YOUTUBE]],
      ['search text', { search: '  launch  ' }, ['%launch%']],
      [
        'source',
        { source: [ReleaseTargetSource.WORKFLOW] },
        [ReleaseTargetSource.WORKFLOW],
      ],
      [
        'status',
        { status: [ReleaseStatus.PARTIALLY_PUBLISHED] },
        [ReleaseStatus.PARTIALLY_PUBLISHED],
      ],
      [
        'dates',
        {
          endDate: '2026-07-27T00:00:00.000Z',
          startDate: '2026-07-20T00:00:00.000Z',
        },
        [
          new Date('2026-07-20T00:00:00.000Z'),
          new Date('2026-07-27T00:00:00.000Z'),
        ],
      ],
    ])('is narrowed by %s', async (_name, query, expected) => {
      const all = await list({});
      const { values } = await list(query);

      for (const value of expected) {
        // The statement names some states and statuses by itself.
        expect(times(values, value)).toBeGreaterThan(times(all.values, value));
      }
      expect(values).toContain(ORG);
    });

    it('returns the asked page in the asked order', async () => {
      const { sql, values } = await list({
        limit: 1,
        page: 3,
        publicationState: 'not-posted',
        sort: 'createdAt: -1',
      });

      expect(sql).toContain('NOT "isPublished"');
      expect(sql).toContain('ORDER BY "createdAt" DESC NULLS LAST');
      // One row, after the first two.
      expect(values.slice(-2)).toEqual([1, 2]);
    });
  });
});
