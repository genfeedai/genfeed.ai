import {
  createPostGroupsWorld,
  draft,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  scheduled,
  target,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  PublishApprovalStatus,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const { CANCELLED, DRAFT, PAUSED, PUBLISHED, SCHEDULED } = TargetExecutionState;
const EXPIRED = new Date('2026-07-01T00:00:00.000Z');

describe('PostGroupsService publishing now', () => {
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
    return { id, posts: world.rows('post') };
  };
  const publishNow = (id: string) => world.service.publishNow(ORG, MEMBER, id);
  const states = () =>
    world.rows('post').map((post) => post.targetExecutionState);
  const queued = () => world.jobs.map(({ postId }) => postId);

  it('queues each post with its approval once the release is stored', async () => {
    const { id, posts } = await create(draft());
    const seen: unknown[] = [];
    world.world.onEnqueue = () =>
      seen.push([world.isInTransaction(), ...states()]);

    const release = await publishNow(id);

    expect(release).toMatchObject({
      id,
      status: ReleaseStatus.SCHEDULED,
      targets: [{ executionState: SCHEDULED, id: posts[0].id }],
    });
    expect(posts[0].scheduledDate).toEqual(NOW);
    const [approval, ...others] = world.rows('publishApproval');
    expect(others).toEqual([]);
    expect(approval).toMatchObject({
      scheduleIntent: { kind: 'immediate' },
      status: PublishApprovalStatus.APPROVED,
    });
    expect(world.jobs).toEqual([
      {
        approvalId: approval.id,
        operationId: approval.operationId,
        organizationId: ORG,
        postId: posts[0].id,
        source: 'publish_now',
        userId: MEMBER,
        versionPinId: approval.artifactVersionPinId,
      },
    ]);
    // The worker may read the post as soon as it is queued.
    expect(seen).toEqual([[false, SCHEDULED]]);
  });

  it('queues the approved post, and pauses and names the refused one', async () => {
    const { id, posts } = await create(
      draft({ targets: [target(), target({ caption: 'held' })] }),
    );
    world.world.onPolicyCheck = async ({ description }) => {
      if (description === 'held')
        throw new BadRequestException('Needs approval.');
    };

    await expect(publishNow(id)).rejects.toMatchObject({
      refusedTargets: [{ reason: 'Needs approval.', targetId: posts[1].id }],
    });
    expect(queued()).toEqual([posts[0].id]);
    expect(states()).toEqual([SCHEDULED, PAUSED]);
  });

  it('sends nothing to a channel whose access ran out', async () => {
    const { id } = await create(draft());
    world.row('credential', 'cred-x').accessTokenExpiry = EXPIRED;

    await expect(publishNow(id)).rejects.toMatchObject({
      response: {
        classification: 'expired_credential',
        credentialId: 'cred-x',
        platform: CredentialPlatform.TWITTER,
        readinessState: 'blocked',
        title: 'Channel not ready to publish',
      },
    });
    expect(states()).toEqual([DRAFT]);
    expect(world.rows('publishApproval')).toEqual([]);
    expect(world.jobs).toEqual([]);
  });

  it.each([CANCELLED, PUBLISHED])(
    'is not held up by the channel or settings of a %s post',
    async (state) => {
      world.connect('cred-youtube', { platform: CredentialPlatform.YOUTUBE });
      world.seed('ingredient', {
        category: 'image',
        id: 'image-1',
        organizationId: ORG,
      });
      const { id, posts } = await create(
        draft({
          media: [{ assetId: 'image-1', kind: 'image' }],
          targets: [
            target({
              credentialId: 'cred-youtube',
              platform: CredentialPlatform.YOUTUBE,
            }),
            target(),
          ],
        }),
      );
      // YouTube takes no image, and this channel lost its access too.
      posts[0].targetExecutionState = state;
      world.row('credential', 'cred-youtube').accessTokenExpiry = EXPIRED;

      await publishNow(id);

      expect(states()).toEqual([state, SCHEDULED]);
      expect(queued()).toEqual([posts[1].id]);
    },
  );

  describe('to X, which costs credits', () => {
    const LINK = 'New drop https://genfeed.ai/drop';
    /** Publishes a whole release, or its first post alone. */
    const publish = (what: string, id: string) =>
      what === 'release'
        ? publishNow(id)
        : world.service.publishTargetNow(
            ORG,
            MEMBER,
            id,
            String(world.rows('post')[0].id),
          );

    it.each<[string, Row, number, string[]]>([
      [
        'a link in the shared text',
        { baseContent: LINK },
        30,
        ['release', 'post'],
      ],
      [
        'a link only in its own caption',
        { targets: [target({ caption: LINK })] },
        30,
        ['release', 'post'],
      ],
      [
        'no link, unlike the shared text',
        { baseContent: LINK, targets: [target({ caption: 'No link here' })] },
        3,
        ['release', 'post'],
      ],
      [
        'links in two posts',
        { targets: [target({ caption: LINK }), target({ caption: LINK })] },
        60,
        ['release'],
      ],
    ])(
      'takes %s only when the wallet covers it all',
      async (_name, body, cost, ways) => {
        for (const what of ways) {
          world = createPostGroupsWorld();
          const { id } = await create(draft(body));
          const drafts = states();
          world.world.balance = cost - 1;

          await expect(publish(what, id)).rejects.toMatchObject({
            message: expect.stringContaining(
              `This needs ${cost} credits and you have ${cost - 1}.`,
            ),
            response: {
              code: 'x_posting_insufficient_credits',
              meta: {
                availableCredits: cost - 1,
                requiredCredits: cost,
                upgradeUrl: expect.stringContaining(
                  '/agent?settings=organization%2Fcredits',
                ),
              },
            },
            status: 402,
          });
          expect(states()).toEqual(drafts);
          expect(world.rows('publishApproval')).toEqual([]);
          expect(world.jobs).toEqual([]);

          world.world.balance = cost;
          await publish(what, id);
          expect(world.jobs).toHaveLength(drafts.length);
        }
      },
    );

    it.each(['release', 'post'])(
      'counts the replies and comments of a %s, but not one already sent',
      async (what) => {
        const { id, posts } = await create(draft());
        for (const [reply, state] of [
          ['reply', DRAFT],
          ['delayed', SCHEDULED],
          ['sent', PUBLISHED],
        ]) {
          world.seed('post', {
            description: reply,
            groupId: null,
            id: reply,
            organizationId: ORG,
            parentId: posts[0].id,
            targetExecutionState: state,
          });
        }
        world.world.balance = 8;

        await expect(publish(what, id)).rejects.toMatchObject({
          message: expect.stringContaining(
            'This needs 9 credits and you have 8.',
          ),
          status: 402,
        });
        expect(world.jobs).toEqual([]);

        world.world.balance = 9;
        await publish(what, id);
        expect(queued()).toEqual([posts[0].id]);
      },
    );

    it('counts only the X posts it sends', async () => {
      world.connect('cred-linkedin', { platform: CredentialPlatform.LINKEDIN });
      const { id, posts } = await create(
        draft({
          targets: [
            target({ caption: LINK }),
            target(),
            target({
              caption: LINK,
              credentialId: 'cred-linkedin',
              platform: CredentialPlatform.LINKEDIN,
            }),
          ],
        }),
      );
      posts[0].targetExecutionState = PUBLISHED;
      world.world.balance = 3;

      await publishNow(id);

      expect(queued()).toEqual([posts[1].id, posts[2].id]);
    });

    // The transaction holds the last connection of the pool, so a wallet read
    // that asks for another one never gets it.
    it.each(['release', 'post'])(
      'publishes one %s when the pool has no spare connection',
      async (what) => {
        const { id, posts } = await create(draft());
        world.world.isPoolFull = true;

        await publish(what, id);

        expect(queued()).toEqual([posts[0].id]);
      },
    );

    it('schedules for later with an empty wallet, which is read when the post is sent', async () => {
      world.world.balance = 0;

      await create(scheduled());

      expect(states()).toEqual([SCHEDULED]);
    });
  });
});
