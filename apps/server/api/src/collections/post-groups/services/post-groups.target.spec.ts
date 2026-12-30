import { isDeepStrictEqual } from 'node:util';
import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import {
  createPostGroupsWorld,
  DUE,
  draft,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  target,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { readHeldRelease } from '@api/collections/posts/services/post-schedule-refusal.util';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostVisibility,
  PublishApprovalStatus,
  ReleaseStatus,
  ReleaseTargetSource,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';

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

  describe('the approval of an edited post', () => {
    const { PAUSED, SCHEDULED } = TargetExecutionState;
    const { APPROVED, INVALIDATED } = PublishApprovalStatus;
    // Only a member in the app approves a YouTube post.
    const inApp = <Result>(run: () => Promise<Result>) =>
      runWithActionOrigin(IN_APP_CALLERS[0][1], run);
    const createScheduled = async () => {
      const created = await createVideo(youtube());
      await inApp(() =>
        world.service.scheduleTarget(
          ORG,
          MEMBER,
          created.id,
          String(created.posts[0].id),
          DUE,
        ),
      );
      return created;
    };
    const makePrivate = ({
      id,
      posts,
    }: {
      id: string;
      posts: readonly Row[];
    }) =>
      inApp(() =>
        world.service.updateTarget(ORG, MEMBER, id, String(posts[0].id), {
          visibility: PostVisibility.PRIVATE,
        }),
      );
    const statuses = () =>
      world.rows('publishApproval').map(({ status }) => status);
    const refuse = (then: () => void = () => {}) => {
      world.world.onPolicyCheck = async () => {
        then();
        throw new BadRequestException('Needs approval.');
      };
    };

    it('is renewed when who may see it changes', async () => {
      const created = await createScheduled();

      await makePrivate(created);

      expect(statuses()).toEqual([INVALIDATED, APPROVED]);
      expect(world.rows('publishApproval')[1].id).toBe(
        created.posts[0].publishApprovalId,
      );
      expect(created.posts[0].targetExecutionState).toBe(SCHEDULED);
    });

    it.each<[string, Row]>([
      ['its date', { scheduledDate: '2026-07-10T09:00:00.000Z' }],
      ['its timezone', { timezone: 'Europe/Malta' }],
      ['its first comment', { attachments: [{ body: 'Hi', kind: 'comment' }] }],
    ])('is renewed for a change of %s', async (_what, change) => {
      const { id, posts } = await createScheduled();
      const [first] = structuredClone(world.rows('publishApproval'));

      await inApp(() =>
        world.service.updateTarget(
          ORG,
          MEMBER,
          id,
          String(posts[0].id),
          change,
        ),
      );

      const active = world
        .rows('publishApproval')
        .filter(({ status }) => status === APPROVED);
      expect(active).toHaveLength(1);
      expect(active[0].operationId).not.toBe(first.operationId);
      expect(posts[0].publishApprovalId).toBe(active[0].id);
    });

    it('is renewed for a change of the settings of an X post', async () => {
      const { id, posts } = await create();
      const postId = String(posts[0].id);
      await world.service.scheduleTarget(ORG, MEMBER, id, postId, DUE);
      const { publishApprovalId } = structuredClone(posts[0]);

      await world.service.updateTarget(ORG, MEMBER, id, postId, {
        settings: { replyPolicy: 'everyone' },
      });

      expect(statuses()).toEqual([INVALIDATED, APPROVED]);
      expect(posts[0].publishApprovalId).not.toBe(publishApprovalId);
    });

    it('is renewed when the post goes back to what was approved before', async () => {
      const created = await createScheduled();
      const [first] = structuredClone(world.rows('publishApproval'));
      const show = (visibility: PostVisibility) =>
        inApp(() =>
          world.service.updateTarget(
            ORG,
            MEMBER,
            created.id,
            String(created.posts[0].id),
            { visibility },
          ),
        );

      await show(PostVisibility.PRIVATE);
      await show(PostVisibility.PUBLIC);

      expect(statuses()).toEqual([APPROVED, INVALIDATED]);
      const [renewed] = world.rows('publishApproval');
      expect(renewed.operationId).not.toBe(first.operationId);
      expect(created.posts[0]).toMatchObject({
        publishApprovalId: renewed.id,
        targetExecutionState: SCHEDULED,
      });
      expect(world.alerts).toEqual([]);
    });

    it('stays when only its place in the list changes', async () => {
      const { id, posts } = await createScheduled();
      const before = structuredClone(world.rows('publishApproval'));

      await world.service.updateTarget(ORG, MEMBER, id, String(posts[0].id), {
        order: 2,
      });

      expect(posts[0].order).toBe(2);
      expect(world.rows('publishApproval')).toEqual(before);
    });

    it('is dropped and not renewed for a paused post', async () => {
      const created = await createScheduled();
      created.posts[0].targetExecutionState = PAUSED;

      await makePrivate(created);

      expect(statuses()).toEqual([INVALIDATED]);
    });

    it('pauses the post and says why when it is refused', async () => {
      const created = await createScheduled();
      refuse();

      await expect(makePrivate(created)).rejects.toThrow('Needs approval.');

      expect(created.posts[0]).toMatchObject({
        targetError: { message: 'Needs approval.' },
        targetExecutionState: PAUSED,
      });
      expect(world.alerts).toMatchObject([{ userId: MEMBER }]);
      expect(world.rows('activity').at(-1)).toMatchObject({
        entityId: created.posts[0].id,
        userId: MEMBER,
      });
      expect(statuses()).toEqual([INVALIDATED]);
      const { statusTransitions } = world.row('postGroup', created.id);
      expect((statusTransitions as Row[]).at(-1)).toMatchObject({
        actorId: MEMBER,
        reason:
          'Re-approval of the edited channel target failed: Needs approval.',
        targetId: created.posts[0].id,
        to: ReleaseStatus.PAUSED,
      });
    });

    it('names the release it paused and its brand when it is refused (#15179)', async () => {
      const created = await createScheduled();
      const { scheduledDate } = structuredClone(created.posts[0]);
      refuse();

      const error = await makePrivate(created).catch(
        (refusal: unknown) => refusal,
      );

      expect(readHeldRelease(error)).toEqual({
        brandSlug: 'main',
        organizationSlug: 'acme',
        releaseId: created.id,
        targets: [
          {
            credentialId: 'cred-youtube',
            platform: YOUTUBE,
            reason: 'Needs approval.',
            targetId: created.posts[0].id,
          },
        ],
      });
      expect(created.posts[0].scheduledDate).toEqual(scheduledDate);
    });

    describe('that is scheduled again without another change', () => {
      const setState = (
        { id, posts }: { id: string; posts: readonly Row[] },
        executionState: TargetExecutionState,
      ) =>
        inApp(() =>
          world.service.updateTarget(ORG, MEMBER, id, String(posts[0].id), {
            executionState,
          }),
        );
      /** Paused, with no approval left after an edit. */
      const createPausedEdited = async () => {
        const created = await createScheduled();
        await setState(created, PAUSED);
        await makePrivate(created);
        expect(statuses()).toEqual([INVALIDATED]);
        return created;
      };

      it('is given for what the paused post has become', async () => {
        const created = await createPausedEdited();

        await setState(created, SCHEDULED);

        expect(statuses()).toEqual([INVALIDATED, APPROVED]);
        expect(created.posts[0]).toMatchObject({
          publishApprovalId: world.rows('publishApproval')[1].id,
          targetExecutionState: SCHEDULED,
        });
      });

      it('is given to a draft with a date', async () => {
        const created = await createVideo(youtube());
        created.posts[0].scheduledDate = new Date(DUE);

        await setState(created, SCHEDULED);

        expect(statuses()).toEqual([APPROVED]);
        expect(created.posts[0]).toMatchObject({
          publishApprovalId: world.rows('publishApproval')[0].id,
          targetExecutionState: SCHEDULED,
        });
      });

      it('pauses the post again when it is refused', async () => {
        const created = await createPausedEdited();
        refuse();

        await expect(setState(created, SCHEDULED)).rejects.toThrow(
          'Needs approval.',
        );

        expect(created.posts[0]).toMatchObject({
          targetError: { message: 'Needs approval.' },
          targetExecutionState: PAUSED,
        });
        expect(statuses()).toEqual([INVALIDATED]);
      });

      it('stays when a paused post was not edited', async () => {
        const created = await createScheduled();
        const before = structuredClone(world.rows('publishApproval'));
        await setState(created, PAUSED);

        await setState(created, SCHEDULED);

        expect(world.rows('publishApproval')).toEqual(before);
        expect(created.posts[0]).toMatchObject({
          publishApprovalId: before[0].id,
          targetExecutionState: SCHEDULED,
        });
      });

      it('is not ended by a refusal, which pauses the post again', async () => {
        const created = await createScheduled();
        await setState(created, PAUSED);
        refuse();

        await expect(setState(created, SCHEDULED)).rejects.toThrow(
          'Needs approval.',
        );

        expect(statuses()).toEqual([APPROVED]);
        expect(created.posts[0].targetExecutionState).toBe(PAUSED);
      });

      it('stays as it is for a post that already was scheduled', async () => {
        const created = await createScheduled();
        const before = structuredClone(world.rows('publishApproval'));
        refuse();

        await setState(created, SCHEDULED);

        expect(world.rows('publishApproval')).toEqual(before);
        expect(created.posts[0].targetExecutionState).toBe(SCHEDULED);
      });

      it('stays when a paused post only moves in the list', async () => {
        const created = await createScheduled();
        await setState(created, PAUSED);
        const before = structuredClone(world.rows('publishApproval'));

        await world.service.updateTarget(
          ORG,
          MEMBER,
          created.id,
          String(created.posts[0].id),
          { order: 2 },
        );

        expect(world.rows('publishApproval')).toEqual(before);
      });

      it('stays when the post is only paused', async () => {
        const created = await createScheduled();
        const before = structuredClone(world.rows('publishApproval'));

        await setState(created, PAUSED);

        expect(world.rows('publishApproval')).toEqual(before);
      });
    });

    it('answers the refusal even when the post cannot be paused', async () => {
      const created = await createScheduled();
      refuse(() => {
        created.posts[0].isDeleted = true;
      });

      await expect(makePrivate(created)).rejects.toThrow('Needs approval.');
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
