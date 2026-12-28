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
  PublishApprovalStatus,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';

vi.unmock('@genfeedai/prisma');

const { FAILED, PUBLISHED, SCHEDULED } = TargetExecutionState;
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
});
