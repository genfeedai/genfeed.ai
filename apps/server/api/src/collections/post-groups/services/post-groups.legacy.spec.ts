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
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  IngredientCategory,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';

vi.unmock('@genfeedai/prisma');

/** What older posts carry as their group: a value that names no release. */
const LEGACY = 'legacy-batch';
const { DRAFT, SCHEDULED } = TargetExecutionState;

describe('PostGroupsService with posts older than releases', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const releases = () =>
    world.rows('postGroup').filter(({ isDeleted }) => !isDeleted);
  /** Draft posts that no release holds. */
  const createLegacy = async (
    groupId: string | null = LEGACY,
    body: Row = {},
  ) => {
    const { id } = await world.service.create(ORG, MEMBER, draft(body));
    world.row('postGroup', id).isDeleted = true;
    const posts = world.rows('post');
    for (const post of posts) post.groupId = groupId;
    return posts;
  };

  describe.each<
    [string, (postId: string, org?: string) => Promise<IReleaseGroup>]
  >([
    [
      'editing',
      (postId, org = ORG) =>
        world.service.updateTarget(org, MEMBER, LEGACY, postId, {
          timezone: 'Europe/Malta',
        }),
    ],
    [
      'scheduling',
      (postId, org = ORG) =>
        world.service.scheduleTarget(org, MEMBER, LEGACY, postId, DUE),
    ],
    [
      'publishing',
      (postId, org = ORG) =>
        world.service.publishTargetNow(org, MEMBER, LEGACY, postId),
    ],
  ])('%s one post by its old group', (_name, act) => {
    it('makes one release for it and uses that again', async () => {
      const [post, other] = await createLegacy(LEGACY, {
        targets: [target(), target()],
      });

      const first = await act(String(post.id));
      const second = await act(String(post.id));

      expect(second.id).toBe(first.id);
      expect(first.id).not.toBe(LEGACY);
      expect(releases()).toMatchObject([{ id: first.id, ownerId: MEMBER }]);
      expect(post.groupId).toBe(first.id);
      expect(other).toMatchObject({
        groupId: LEGACY,
        targetExecutionState: DRAFT,
      });
    });

    it('finds nothing in another organization', async () => {
      const [post] = await createLegacy();

      await expect(act(String(post.id), 'org-2')).rejects.toBeInstanceOf(
        NotFoundException,
      );

      expect(releases()).toEqual([]);
      expect(post).toMatchObject({
        groupId: LEGACY,
        targetExecutionState: DRAFT,
      });
    });
  });

  it('does not move a post to a release that does not hold it', async () => {
    const [post] = await createLegacy();
    const { id } = await world.service.create(ORG, MEMBER, draft());
    const postId = String(post.id);

    for (const act of [
      () => world.service.updateTarget(ORG, MEMBER, id, postId, { order: 1 }),
      () => world.service.scheduleTarget(ORG, MEMBER, id, postId, DUE),
    ])
      await expect(act()).rejects.toBeInstanceOf(NotFoundException);

    expect(releases()).toHaveLength(1);
    expect(post).toMatchObject({ groupId: LEGACY, order: 0 });
  });

  describe('publishing the whole old group', () => {
    const publish = (org = ORG) =>
      world.service.publishNow(org, MEMBER, LEGACY);

    it('publishes its only post, whatever replies and deleted posts it has', async () => {
      const [post] = await createLegacy();
      world.seed('post', { ...post, id: 'reply-1', parentId: post.id });
      world.seed('post', { ...post, id: 'deleted-1', isDeleted: true });

      const release = await publish();

      expect(releases()).toMatchObject([{ id: release.id }]);
      expect(post).toMatchObject({
        groupId: release.id,
        targetExecutionState: SCHEDULED,
      });
      expect(world.jobs).toMatchObject([
        { postId: post.id, source: 'publish_now' },
      ]);

      // The post left the old group, so a second click finds nothing.
      await expect(publish()).rejects.toBeInstanceOf(NotFoundException);
      expect(world.jobs).toHaveLength(1);
    });

    it('refuses a group of several posts', async () => {
      await createLegacy(LEGACY, { targets: [target(), target()] });

      await expect(publish()).rejects.toThrow(
        'This grouping has several posts. Publish each target separately.',
      );
      expect(releases()).toEqual([]);
      expect(world.jobs).toEqual([]);
    });

    it.each([1, 2])(
      'finds nothing in another organization, with %i posts',
      async (count) => {
        const [post] = await createLegacy(LEGACY, {
          targets: Array.from({ length: count }, () => target()),
        });

        await expect(publish('org-2')).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(post.groupId).toBe(LEGACY);
        expect(releases()).toEqual([]);
      },
    );
  });

  describe('making a release of a post', () => {
    const ensure = (postId: unknown, org = ORG) =>
      world.service.ensureReleaseForPost(org, MEMBER, String(postId));

    it('keeps its text, brand and videos in their order', async () => {
      world.connect('cred-tiktok', { platform: CredentialPlatform.TIKTOK });
      for (const id of ['video-1', 'video-2'])
        world.seed('ingredient', {
          category: IngredientCategory.VIDEO,
          id,
          organizationId: ORG,
        });
      const [post] = await createLegacy(null, {
        media: [
          { assetId: 'video-2', kind: 'video' },
          { assetId: 'video-1', kind: 'video' },
        ],
        targets: [
          target({
            credentialId: 'cred-tiktok',
            platform: CredentialPlatform.TIKTOK,
          }),
        ],
      });

      const release = await ensure(post.id);

      expect(releases()).toMatchObject([
        {
          baseContent: 'Launch note for X',
          brandId: 'brand-1',
          id: release.id,
          media: [
            { assetId: 'video-2', kind: 'video', order: 0 },
            { assetId: 'video-1', kind: 'video', order: 1 },
          ],
          status: ReleaseStatus.DRAFT,
          title: 'Launch note',
        },
      ]);
    });

    describe('for Instagram, from a draft with no placement', () => {
      const createInstagram = async (kind: 'image' | 'video') => {
        world.connect('cred-ig', { platform: CredentialPlatform.INSTAGRAM });
        world.seed('ingredient', {
          category:
            kind === 'video'
              ? IngredientCategory.VIDEO
              : IngredientCategory.IMAGE,
          id: 'media-1',
          organizationId: ORG,
        });
        const [post] = await createLegacy(null, {
          media: [{ assetId: 'media-1', kind }],
          targets: [
            target({
              credentialId: 'cred-ig',
              platform: CredentialPlatform.INSTAGRAM,
              settings: { placement: kind === 'video' ? 'reel' : 'feed' },
            }),
          ],
        });
        post.targetSettings = {};
        return post;
      };

      it.each([
        ['image', 'feed'],
        ['video', 'reel'],
      ] as const)('publishes one %s as a %s', async (kind, placement) => {
        const post = await createInstagram(kind);

        const release = await ensure(post.id);
        await world.service.publishTargetNow(
          ORG,
          MEMBER,
          release.id,
          String(post.id),
        );

        expect(post).toMatchObject({
          targetExecutionState: SCHEDULED,
          targetSettings: { placement },
        });
        expect(world.jobs).toMatchObject([{ postId: post.id }]);
      });

      it('repairs a draft that already has a release', async () => {
        const post = await createInstagram('image');
        const { id } = await ensure(post.id);
        post.targetSettings = {};

        expect((await ensure(post.id)).id).toBe(id);
        expect(post.targetSettings).toEqual({ placement: 'feed' });
      });

      it('leaves an approved post as it was approved', async () => {
        const post = await createInstagram('image');
        post.publishApprovalId = 'approval-1';

        await ensure(post.id);

        expect(post.targetSettings).toEqual({});
      });

      it('changes nothing for another organization', async () => {
        const post = await createInstagram('image');

        await expect(ensure(post.id, 'org-2')).rejects.toBeInstanceOf(
          NotFoundException,
        );
        expect(post.targetSettings).toEqual({});
      });
    });

    it('makes one release for two requests at the same time', async () => {
      const [post] = await createLegacy(null);

      const [first, second] = await Promise.all([
        ensure(post.id),
        ensure(post.id),
      ]);

      expect(second.id).toBe(first.id);
      expect(releases()).toMatchObject([{ id: first.id }]);
      expect(post.groupId).toBe(first.id);
    });

    it('refuses a reply, and does not say so to another organization', async () => {
      const [post] = await createLegacy(null);
      world.seed('post', { ...post, id: 'reply-1', parentId: post.id });

      await expect(ensure('reply-1')).rejects.toThrow(
        'Schedule the thread root',
      );
      await expect(ensure('reply-1', 'org-2')).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(releases()).toEqual([]);
    });
  });
});
