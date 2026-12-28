import {
  createPostGroupsWorld,
  DUE,
  draft,
  dueTarget,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  scheduled,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { FIRST_COMMENT_LABEL } from '@api/collections/posts/services/post-first-comment.util';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  ReleaseAttachmentKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { ConflictException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const { CANCELLED, DRAFT, PAUSED, PUBLISHED, SCHEDULED } = TargetExecutionState;
const COMMENT = {
  body: '#launch #notes',
  kind: ReleaseAttachmentKind.COMMENT,
};

describe('a comment of a release', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const create = async (body: Row) => {
    const { id } = await world.service.create(ORG, MEMBER, body);
    return { id, post: world.rows('post')[0] };
  };
  /** What the composer and the agent save under a post. */
  const saveChild = (parentId: unknown, columns: Row = {}): Row =>
    world.seed('post', {
      brandId: 'brand-1',
      description: COMMENT.body,
      isDeleted: false,
      label: FIRST_COMMENT_LABEL,
      order: 1,
      organizationId: ORG,
      parentId,
      platform: CredentialPlatform.TWITTER,
      targetExecutionState: DRAFT,
      userId: MEMBER,
      ...columns,
    });

  describe.each([FIRST_COMMENT_LABEL, 'Thread reply'])(
    'written in the composer as "%s"',
    (label) => {
      it.each<[string, (id: string, postId: string) => Promise<unknown>]>([
        [
          'scheduled',
          (id, postId) =>
            world.service.scheduleTarget(ORG, MEMBER, id, postId, DUE),
        ],
        [
          'published now',
          (id, postId) =>
            world.service.publishTargetNow(ORG, MEMBER, id, postId),
        ],
        [
          'published now with its release',
          (id) => world.service.publishNow(ORG, MEMBER, id),
        ],
      ])('goes out with a draft that is %s', async (_name, send) => {
        const { id, post } = await create(draft());
        const child = saveChild(post.id, { label });

        await send(id, String(post.id));

        expect(child).toMatchObject({
          credentialId: 'cred-x',
          description: COMMENT.body,
          isDeleted: false,
          scheduledDate: post.scheduledDate,
          targetExecutionState: SCHEDULED,
        });
      });

      it('goes out with a held post a member approves', async () => {
        const { id, post } = await create(scheduled());
        post.targetExecutionState = PAUSED;
        const child = saveChild(post.id, { label });

        await world.service.resume(ORG, MEMBER, id, String(post.id));

        expect(child).toMatchObject({
          isDeleted: false,
          targetExecutionState: SCHEDULED,
        });
      });

      it('is paused, resumed and cancelled with its post', async () => {
        const { id, post } = await create(scheduled());
        const child = saveChild(post.id, {
          label,
          targetExecutionState: SCHEDULED,
        });

        await world.service.pause(ORG, MEMBER, id);
        expect(child.targetExecutionState).toBe(PAUSED);
        await world.service.resume(ORG, MEMBER, id);
        expect(child.targetExecutionState).toBe(SCHEDULED);
        await world.service.cancel(ORG, MEMBER, id);
        expect(child.targetExecutionState).toBe(CANCELLED);
      });

      it('is not sent again when it is already out', async () => {
        const { id, post } = await create(scheduled());
        const child = saveChild(post.id, {
          label,
          targetExecutionState: PUBLISHED,
        });

        await world.service.pause(ORG, MEMBER, id);
        await world.service.resume(ORG, MEMBER, id);

        expect(child.targetExecutionState).toBe(PUBLISHED);
      });
    },
  );

  it('stays apart from the comment a release edit manages', async () => {
    const { id, post } = await create(scheduled({ attachments: [COMMENT] }));
    const child = saveChild(post.id, { description: 'Written by hand' });

    await world.service.update(ORG, MEMBER, id, {
      attachments: [{ ...COMMENT, body: '#edited' }],
    });

    expect(child).toMatchObject({
      description: 'Written by hand',
      isDeleted: false,
    });
    expect(world.rows('post')[1].description).toBe('#edited');
  });

  it('is managed by its release when the release is titled "First"', async () => {
    const { id } = await create(
      scheduled({ attachments: [COMMENT], title: 'First' }),
    );

    await world.service.update(ORG, MEMBER, id, {
      attachments: [{ ...COMMENT, body: '#edited' }],
    });

    expect(world.rows('post').slice(1)).toMatchObject([
      { description: '#edited' },
    ]);
  });

  it('written on a draft release goes out when the release is published now', async () => {
    const { id } = await create(draft({ attachments: [COMMENT] }));

    await world.service.publishNow(ORG, MEMBER, id);

    expect(world.rows('post')[1].targetExecutionState).toBe(SCHEDULED);
  });

  it('moves to the new time of its channel', async () => {
    const { id, post } = await create(scheduled({ attachments: [COMMENT] }));

    await world.service.updateTarget(ORG, MEMBER, id, String(post.id), {
      scheduledDate: '2026-07-10T12:00:00.000Z',
    });

    expect(world.rows('post')[1].scheduledDate).toEqual(
      new Date('2026-07-10T12:00:00.000Z'),
    );
  });

  it('is paused with a channel whose edit is refused', async () => {
    const { id, post } = await create(scheduled({ attachments: [COMMENT] }));
    world.world.onPolicyCheck = async () => {
      throw new ConflictException('Held');
    };

    await expect(
      world.service.updateTarget(ORG, MEMBER, id, String(post.id), {
        scheduledDate: '2026-07-10T12:00:00.000Z',
      }),
    ).rejects.toThrow('Held');

    expect(world.rows('post').map((row) => row.targetExecutionState)).toEqual([
      PAUSED,
      PAUSED,
    ]);
  });

  describe('saved under the draft a release replaces', () => {
    const saveDraft = () => {
      world.seed('post', {
        brandId: 'brand-1',
        description: 'Launch note for X',
        groupId: null,
        id: 'draft-1',
        isDeleted: false,
        organizationId: ORG,
        parentId: null,
        platform: CredentialPlatform.TWITTER,
        publishedAt: null,
        status: 'draft',
        targetExecutionState: DRAFT,
        userId: MEMBER,
      });
      return saveChild('draft-1');
    };
    const live = () => world.rows('post').filter((row) => !row.isDeleted);

    it('goes out with the release and leaves no draft behind', async () => {
      const saved = saveDraft();

      const release = await world.service.create(
        ORG,
        MEMBER,
        scheduled({ draftPostId: 'draft-1' }),
      );

      expect(saved.isDeleted).toBe(true);
      expect(release.attachments).toMatchObject([COMMENT]);
      const [post, ...children] = live();
      expect(children).toMatchObject([
        {
          description: COMMENT.body,
          groupId: release.id,
          parentId: post.id,
          targetExecutionState: SCHEDULED,
        },
      ]);
    });

    it('gives way to the comment of the request', async () => {
      saveDraft();

      await world.service.create(
        ORG,
        MEMBER,
        scheduled({
          draftPostId: 'draft-1',
          targets: [dueTarget({ attachments: [{ ...COMMENT, body: '#new' }] })],
        }),
      );

      expect(live().slice(1)).toMatchObject([{ description: '#new' }]);
    });

    it('is not sent to a channel it was not written for', async () => {
      const saved = saveDraft();
      saved.platform = CredentialPlatform.INSTAGRAM;

      await world.service.create(
        ORG,
        MEMBER,
        scheduled({ draftPostId: 'draft-1' }),
      );

      expect(live()).toHaveLength(1);
    });

    it('is refused, not dropped, when it carries its own media', async () => {
      const saved = saveDraft();
      world.seed('postIngredient', {
        ingredientId: 'image-1',
        organizationId: ORG,
        postId: saved.id,
      });

      await expect(
        world.service.create(
          ORG,
          MEMBER,
          scheduled({ draftPostId: 'draft-1' }),
        ),
      ).rejects.toThrow('a reply with its own media');
      expect(world.rows('postGroup')).toEqual([]);
    });
  });
});
