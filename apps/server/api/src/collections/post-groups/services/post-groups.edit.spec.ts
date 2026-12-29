import {
  approvedPosts,
  createPostGroupsWorld,
  draft,
  dueTarget,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  scheduled,
  target,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ApiKeyScope,
  CredentialPlatform,
  IngredientCategory,
  PersistedReviewDecision,
  PostCategory,
  PublishApprovalStatus,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const { DRAFT, FAILED, PAUSED, PUBLISHED, SCHEDULED } = TargetExecutionState;
const { POSTS_DRAFT, POSTS_PUBLISH, POSTS_SCHEDULE } = ApiKeyScope;

const key = (...scopes: ApiKeyScope[]) => ({ isApiKey: true, scopes });
const needs = (scope: ApiKeyScope) => ({
  response: {
    code: 'API_KEY_PUBLISHING_SCOPE_REQUIRED',
    requiredScopes: [scope],
  },
});

describe('PostGroupsService with an API key and on edits', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const create = (body: Row, requestKey?: string, apiKey?: Row) =>
    world.service.create(ORG, MEMBER, body, requestKey, undefined, apiKey);
  const edit = (id: string, body: Row, apiKey?: Row) =>
    world.service.update(ORG, MEMBER, id, body, apiKey);
  /** Everything stored, to show that a refusal changed nothing. */
  const stored = () =>
    structuredClone(
      ['postGroup', 'post', 'publishApproval'].map((table) =>
        world.rows(table),
      ),
    );
  /** A release whose posts are in the given states, one per state. */
  const releaseWith = async (...states: TargetExecutionState[]) => {
    const { id } = await create(
      scheduled({
        targets: states.map((state) => dueTarget({ caption: `Now ${state}` })),
      }),
      'same-request',
    );
    const posts = world.rows('post');
    for (const [index, state] of states.entries())
      posts[index].targetExecutionState = state;
    return { id, posts };
  };

  describe('an API key', () => {
    it.each<[string, Row]>([
      ['asks for one', scheduled()],
      [
        'only names a date',
        {
          ...draft({ scheduledDate: '2026-07-09T12:00:00.000Z' }),
          status: undefined,
        },
      ],
    ])(
      'that may only draft makes no scheduled release when it %s',
      async (_name, body) => {
        await expect(
          create(body, undefined, key(POSTS_DRAFT)),
        ).rejects.toMatchObject(needs(POSTS_SCHEDULE));
        expect(stored().flat()).toEqual([]);

        await create(body, undefined, key(POSTS_SCHEDULE));
        expect(world.rows('post')).toEqual([
          expect.objectContaining({ targetExecutionState: SCHEDULED }),
        ]);
      },
    );

    it.each([
      [SCHEDULED, POSTS_DRAFT, POSTS_SCHEDULE],
      [PUBLISHED, POSTS_SCHEDULE, POSTS_PUBLISH],
    ])(
      'gets no %s release back for a repeated request with only %s',
      async (state, held, needed) => {
        const { id } = await releaseWith(state);
        const before = stored();

        await expect(
          create(draft(), 'same-request', key(held)),
        ).rejects.toMatchObject(needs(needed));
        expect(stored()).toEqual(before);

        await expect(
          create(draft(), 'same-request', key(needed)),
        ).resolves.toMatchObject({ id });
      },
    );

    it('that may only draft cannot edit a scheduled release', async () => {
      const { id } = await releaseWith(SCHEDULED);
      const before = stored();

      await expect(
        edit(id, { title: 'Changed title' }, key(POSTS_DRAFT)),
      ).rejects.toMatchObject(needs(POSTS_SCHEDULE));
      expect(stored()).toEqual(before);
    });

    it('that may only draft corrects the text of a published release, and nothing goes out', async () => {
      const { id, posts } = await releaseWith(PUBLISHED);
      const approvals = structuredClone(world.rows('publishApproval'));

      await edit(
        id,
        { baseContent: 'I am feeling observed.' },
        key(POSTS_DRAFT),
      );

      expect(world.row('postGroup', id).baseContent).toBe(
        'I am feeling observed.',
      );
      expect(posts).toEqual([
        expect.objectContaining({
          description: 'I am feeling observed.',
          targetExecutionState: PUBLISHED,
        }),
      ]);
      expect(world.rows('publishApproval')).toEqual(approvals);
      expect(world.jobs).toEqual([]);
    });

    it('that may only draft changes nothing but the text of a published release', async () => {
      const { id } = await releaseWith(PUBLISHED);
      const before = stored();

      await expect(
        edit(id, { baseContent: 'Changed', media: [] }, key(POSTS_DRAFT)),
      ).rejects.toMatchObject(needs(POSTS_PUBLISH));
      expect(stored()).toEqual(before);
    });

    it.each<[string, ApiKeyScope, Row, ApiKeyScope]>([
      [
        'its timezone without the right to schedule',
        POSTS_DRAFT,
        { timezone: 'Europe/Malta' },
        POSTS_SCHEDULE,
      ],
      [
        'it to published without the right to publish',
        POSTS_SCHEDULE,
        { executionState: PUBLISHED },
        POSTS_PUBLISH,
      ],
    ])('cannot change one post: %s', async (_name, held, body, needed) => {
      const { id, posts } = await releaseWith(SCHEDULED);
      const before = stored();

      await expect(
        world.service.updateTarget(
          ORG,
          MEMBER,
          id,
          String(posts[0].id),
          body,
          key(held),
        ),
      ).rejects.toMatchObject(needs(needed));
      expect(stored()).toEqual(before);

      // The same answer for a post that is not there: a key without the right
      // cannot find out which posts exist.
      await expect(
        world.service.updateTarget(
          ORG,
          MEMBER,
          'no-release',
          'no-post',
          body,
          key(held),
        ),
      ).rejects.toMatchObject(needs(needed));
    });
  });

  // Without a new approval the edited post stays "scheduled", then is refused
  // when it is due.
  it('approves the new version of a scheduled post after an edit', async () => {
    const { id, posts } = await releaseWith(SCHEDULED);
    const [first] = world.rows('publishApproval');

    await edit(id, { baseContent: 'Edited caption' });

    expect(posts[0]).toMatchObject({
      description: 'Edited caption',
      targetExecutionState: SCHEDULED,
    });
    const [old, current, ...others] = world.rows('publishApproval');
    expect(others).toEqual([]);
    expect(old).toMatchObject({
      id: first.id,
      status: PublishApprovalStatus.INVALIDATED,
    });
    expect(current).toMatchObject({
      actorUserId: MEMBER,
      id: posts[0].publishApprovalId,
      status: PublishApprovalStatus.APPROVED,
    });
    expect(current.artifactVersionPinId).not.toBe(old.artifactVersionPinId);
  });

  it('keeps the text a post was published with when its failed sibling is edited', async () => {
    const { id, posts } = await releaseWith(PUBLISHED, FAILED);

    await edit(id, { baseContent: 'Shorter caption' }, key(POSTS_PUBLISH));

    expect(posts.map(({ description }) => description)).toEqual([
      'Now published',
      'Shorter caption',
    ]);
  });

  it('does not approve a draft that is edited', async () => {
    const { id } = await create(draft());

    await edit(id, { baseContent: 'Edited caption' });

    expect(world.rows('post')[0].description).toBe('Edited caption');
    expect(world.rows('publishApproval')).toEqual([]);
  });

  it('schedules a draft only when the status is sent with the date', async () => {
    const { id } = await create(draft());
    const [post] = world.rows('post');

    await edit(id, { scheduledDate: '2031-01-01T09:00:00.000Z' });
    expect(post.targetExecutionState).toBe(DRAFT);

    await edit(id, {
      scheduledDate: '2031-01-01T09:00:00.000Z',
      status: ReleaseStatus.SCHEDULED,
    });
    expect(world.rows('post')[0].targetExecutionState).toBe(SCHEDULED);
    expect(approvedPosts(world)).toHaveLength(1);
  });

  it.each([
    ['its own author', MEMBER],
    ['a member who may not approve posts', 'member-without-approval'],
  ])(
    'refuses to let %s schedule a post that waits for approval',
    async (_who, actor) => {
      const { id } = await create(draft());
      Object.assign(world.rows('post')[0], {
        reviewDecision: null,
        reviewItemId: 'review-1',
      });
      const before = stored();

      await expect(
        world.service.update(ORG, actor, id, {
          scheduledDate: '2031-01-01T09:00:00.000Z',
          status: ReleaseStatus.SCHEDULED,
        }),
      ).rejects.toThrow('This post is waiting for approval');
      expect(stored()).toEqual(before);
    },
  );

  it('schedules a post once its review approved it', async () => {
    const { id } = await create(draft());
    Object.assign(world.rows('post')[0], {
      reviewDecision: PersistedReviewDecision.APPROVED,
      reviewItemId: 'review-1',
    });

    await edit(id, {
      scheduledDate: '2031-01-01T09:00:00.000Z',
      status: ReleaseStatus.SCHEDULED,
    });
    expect(world.rows('post')[0].targetExecutionState).toBe(SCHEDULED);
  });

  it('moves a release and its posts, sent ones too, to a campaign of its brand', async () => {
    const { id, posts } = await releaseWith(PUBLISHED, SCHEDULED);
    world.seed('campaign', {
      brandId: 'brand-1',
      id: 'campaign-1',
      organizationId: ORG,
    });

    await edit(id, { campaignId: 'campaign-1' });

    expect(
      [world.row('postGroup', id), ...posts].map((row) => row.campaignId),
    ).toEqual(['campaign-1', 'campaign-1', 'campaign-1']);
    expect(approvedPosts(world)).toHaveLength(2);
  });

  it.each<[string, Row]>([
    ['another organization', { organizationId: 'org-2' }],
    ['another brand', { brandId: 'brand-2' }],
    ['the trash', { isDeleted: true }],
  ])('refuses a campaign of %s', async (_name, columns) => {
    const { id } = await releaseWith(SCHEDULED);
    world.seed('campaign', {
      brandId: 'brand-1',
      id: 'campaign-1',
      organizationId: ORG,
      ...columns,
    });
    const before = stored();

    await expect(edit(id, { campaignId: 'campaign-1' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(stored()).toEqual(before);
  });

  it('refuses to schedule a post its channel cannot take', async () => {
    world.connect('cred-youtube', { platform: CredentialPlatform.YOUTUBE });

    // YouTube takes a video; this release has none.
    const body = draft({
      status: ReleaseStatus.SCHEDULED,
      targets: [
        target({
          credentialId: 'cred-youtube',
          platform: CredentialPlatform.YOUTUBE,
        }),
      ],
    });

    await expect(create(body)).rejects.toMatchObject({
      response: { title: 'Invalid channel target' },
    });
    expect(stored().flat()).toEqual([]);
  });

  it('pauses only the posts that did not go out when the release is paused', async () => {
    const { id, posts } = await releaseWith(PUBLISHED, SCHEDULED);

    await edit(id, { status: ReleaseStatus.PAUSED });

    expect(posts.map((post) => post.targetExecutionState)).toEqual([
      PUBLISHED,
      PAUSED,
    ]);
  });

  it('leaves the posts as they are when only the title changes', async () => {
    const { id, posts } = await releaseWith(SCHEDULED);
    // Not valid any more: a new title is no reason to check and fail it.
    posts[0].description = 'a'.repeat(30_000);
    const before = structuredClone(posts);

    await edit(id, { title: 'New title' });

    expect(world.row('postGroup', id).title).toBe('New title');
    expect(posts).toEqual(before);
  });

  it.each([SCHEDULED, PUBLISHED])(
    'keeps the text of a comment when the caption of a %s release changes',
    async (state) => {
      const { id } = await create(
        scheduled({
          attachments: [{ body: 'First comment', kind: 'comment' }],
          targets: [dueTarget()],
        }),
      );
      for (const post of world.rows('post')) post.targetExecutionState = state;

      await edit(id, { baseContent: 'Edited caption' });

      expect(world.rows('post').map(({ description }) => description)).toEqual([
        'Edited caption',
        'First comment',
      ]);
    },
  );

  it('fails only the post whose channel cannot take the new caption', async () => {
    world.connect('cred-threads', { platform: CredentialPlatform.THREADS });
    const { id } = await create(
      scheduled({
        targets: [
          dueTarget({
            credentialId: 'cred-threads',
            platform: CredentialPlatform.THREADS,
          }),
          dueTarget(),
        ],
      }),
    );
    const [threads, x] = world.rows('post');

    await edit(id, { baseContent: 'a'.repeat(501) });

    expect(threads).toMatchObject({
      targetError: { code: 'channel_target.caption_too_long' },
      targetExecutionState: FAILED,
    });
    expect(x.targetExecutionState).toBe(SCHEDULED);
    expect(approvedPosts(world)).toEqual([x.id]);
  });

  describe('when the media of a release change', () => {
    const addMedia = (id: string, category = IngredientCategory.IMAGE) =>
      world.seed('ingredient', { category, id, organizationId: ORG });
    const media = (...ids: string[]) => ids.map((assetId) => ({ assetId }));
    const mediaOf = (post: Row) =>
      world
        .rows('postIngredient')
        .filter(({ postId }) => postId === post.id)
        .sort((a, b) => Number(a.position) - Number(b.position))
        .map(({ ingredientId }) => ingredientId);

    it('gives the posts that did not go out the new media in their order', async () => {
      const { id, posts } = await releaseWith(PUBLISHED, SCHEDULED);
      addMedia('image-1');
      addMedia('image-2');
      addMedia('image-3');

      await edit(id, { media: media('image-1', 'image-2') });
      await edit(id, { media: media('image-3', 'image-1') });

      expect(posts.map(mediaOf)).toEqual([[], ['image-3', 'image-1']]);
      expect(posts.map(({ category }) => category)).toEqual([
        PostCategory.TEXT,
        PostCategory.IMAGE,
      ]);
      expect(posts[1].targetExecutionState).toBe(SCHEDULED);
    });

    it('saves whether each one is a picture or a video (#11425)', async () => {
      const { id } = await releaseWith(SCHEDULED);
      addMedia('image-1');
      addMedia('video-1', IngredientCategory.VIDEO);

      await edit(id, { media: media('image-1', 'video-1') });

      expect(world.row('postGroup', id).media).toMatchObject([
        { assetId: 'image-1', kind: 'image' },
        { assetId: 'video-1', kind: 'video' },
      ]);
    });

    it('makes a post without media a text post', async () => {
      const { id, posts } = await releaseWith(SCHEDULED);
      addMedia('image-1');
      await edit(id, { media: media('image-1') });

      await edit(id, { baseContent: 'Only text', media: [] });

      expect(mediaOf(posts[0])).toEqual([]);
      expect(posts[0].category).toBe(PostCategory.TEXT);
    });

    it('keeps a reel a reel while its media is a video', async () => {
      const { id, posts } = await releaseWith(SCHEDULED);
      posts[0].category = PostCategory.REEL;
      addMedia('video-1', IngredientCategory.VIDEO);

      await edit(id, { media: media('video-1') });

      expect(posts[0].category).toBe(PostCategory.REEL);
    });

    it('keeps media deleted from the Library, but only on the release that has it', async () => {
      const { id, posts } = await releaseWith(SCHEDULED);
      addMedia('image-1');
      addMedia('image-2');
      await edit(id, { media: media('image-1') });
      world.row('ingredient', 'image-1').isDeleted = true;

      await edit(id, { media: media('image-1', 'image-2') });
      expect(mediaOf(posts[0])).toEqual(['image-1', 'image-2']);

      const other = await create(draft());
      await expect(edit(other.id, { media: media('image-1') })).rejects.toThrow(
        'Media image-1 not found',
      );
    });
  });
});
