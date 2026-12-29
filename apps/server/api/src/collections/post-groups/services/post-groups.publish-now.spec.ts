import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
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
import { pinApprovedDrafts } from '@api/services/turbo-run/turbo-run-review-approval';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  ActionOrigin,
  AgentPublishDecision,
  ApiKeyScope,
  CredentialPlatform,
  MemberRole,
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

  describe('a post that waits for approval', () => {
    const PLAIN_MEMBER = 'plain-member';

    const createWaiting = async (role = MemberRole.USER) => {
      world.seed('role', { id: 'role-other', key: role });
      world.seed('member', {
        id: 'member-2',
        isActive: true,
        organizationId: ORG,
        roleId: 'role-other',
        userId: PLAIN_MEMBER,
      });
      const { id, posts } = await create(draft());
      Object.assign(posts[0], {
        reviewDecision: null,
        reviewItemId: 'review-1',
      });
      return { id, postId: String(posts[0].id) };
    };
    const throughKey = <T>(
      scopes: ApiKeyScope[],
      publish: () => Promise<T>,
    ) => {
      world.seed('apiKey', {
        id: 'key-1',
        isRevoked: false,
        organizationId: ORG,
        scopes,
        userId: MEMBER,
      });
      return runWithActionOrigin(
        { actorUserId: MEMBER, apiKeyId: 'key-1', origin: ActionOrigin.API },
        publish,
      );
    };
    const ways = [
      [
        'the whole release now',
        (actor: string, id: string, _postId: string) =>
          world.service.publishNow(ORG, actor, id),
      ],
      [
        'the post now',
        (actor: string, id: string, postId: string) =>
          world.service.publishTargetNow(ORG, actor, id, postId),
      ],
      [
        'the post later',
        (actor: string, id: string, postId: string) =>
          world.service.scheduleTarget(
            ORG,
            actor,
            id,
            postId,
            '2031-01-01T09:00:00.000Z',
          ),
      ],
    ] as const;
    const expectUntouched = () => {
      expect(world.rows('post')[0]).toMatchObject({
        reviewDecision: null,
        targetExecutionState: DRAFT,
      });
      expect(world.rows('publishApproval')).toEqual([]);
      expect(queued()).toEqual([]);
    };

    const everyRole = (roles: MemberRole[]) =>
      roles.flatMap((role) =>
        ways.map(([what, publish]) => [role, what, publish] as const),
      );

    it.each(
      everyRole([MemberRole.USER, MemberRole.ANALYTICS, MemberRole.SUPPORT]),
    )(
      'refuses a member with role %s to publish %s',
      async (role, _what, publish) => {
        const { id, postId } = await createWaiting(role);

        await expect(publish(PLAIN_MEMBER, id, postId)).rejects.toThrow(
          'Your role cannot approve posts',
        );

        expectUntouched();
      },
    );

    it.each(
      everyRole([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR]),
    )('lets a member with role %s publish %s', async (role, _what, publish) => {
      const { id, postId } = await createWaiting(role);

      await publish(PLAIN_MEMBER, id, postId);

      expect(world.rows('post')[0].reviewDecision).toBe('APPROVED');
    });

    it.each(['REQUEST_CHANGES', 'REJECTED'])(
      'refuses a plain member to publish a post reviewed as %s',
      async (reviewDecision) => {
        const { id } = await createWaiting();
        Object.assign(world.rows('post')[0], { reviewDecision });

        await expect(
          world.service.publishNow(ORG, PLAIN_MEMBER, id),
        ).rejects.toThrow('Your role cannot approve posts');

        expect(queued()).toEqual([]);
      },
    );

    it.each([
      [
        'the post',
        (id: string, postId: string, scheduledDate: string) =>
          world.service.updateTarget(ORG, PLAIN_MEMBER, id, postId, {
            scheduledDate,
          }),
      ],
      [
        'its release',
        (id: string, _postId: string, scheduledDate: string) =>
          world.service.update(ORG, PLAIN_MEMBER, id, { scheduledDate }),
      ],
    ])(
      'leaves a failed post as it was when a plain member gives %s a new date',
      async (_what, move) => {
        const { id, postId } = await createWaiting();
        const failed = {
          reviewDecision: 'REJECTED',
          scheduledDate: new Date('2030-01-01T09:00:00.000Z'),
          targetExecutionState: TargetExecutionState.FAILED,
        };
        Object.assign(world.rows('post')[0], failed);

        await expect(
          move(id, postId, '2031-01-01T09:00:00.000Z'),
        ).rejects.toThrow('Your role cannot approve posts');

        expect(world.rows('post')[0]).toMatchObject(failed);
      },
    );

    describe('held by a publishing rule', () => {
      const createHeld = async (role: MemberRole) => {
        const { id, postId } = await createWaiting(role);
        Object.assign(world.rows('post')[0], {
          policyViolations: [
            {
              detail: 'Video is always reviewed.',
              rule: 'video_always_reviewed',
            },
          ],
          reviewItemId: null,
          targetExecutionState: TargetExecutionState.PAUSED,
        });
        return { id, postId };
      };
      const inApp = <T>(run: () => Promise<T>) =>
        runWithActionOrigin(
          { actorUserId: PLAIN_MEMBER, origin: ActionOrigin.UI },
          run,
        );
      const lifts = [
        [
          'resuming it',
          (id: string, postId: string) =>
            world.service.resume(ORG, PLAIN_MEMBER, id, postId),
        ],
        [
          'resuming its release',
          (id: string) => world.service.resume(ORG, PLAIN_MEMBER, id),
        ],
        [
          'publishing it now',
          (id: string, postId: string) =>
            world.service.publishTargetNow(ORG, PLAIN_MEMBER, id, postId),
        ],
        [
          'publishing its release now',
          (id: string) => world.service.publishNow(ORG, PLAIN_MEMBER, id),
        ],
      ] as const;
      const heldRow = () => world.rows('post')[0];
      const NEW_DATE = '2031-01-01T09:00:00.000Z';
      const schedules = [
        ...lifts.slice(2),
        [
          'scheduling it',
          (id: string, postId: string) =>
            world.service.scheduleTarget(
              ORG,
              PLAIN_MEMBER,
              id,
              postId,
              NEW_DATE,
            ),
        ],
        [
          'editing its state',
          (id: string, postId: string) =>
            world.service.updateTarget(ORG, PLAIN_MEMBER, id, postId, {
              executionState: SCHEDULED,
            }),
        ],
        [
          'editing the state of its release',
          (id: string) =>
            world.service.update(ORG, PLAIN_MEMBER, id, { status: SCHEDULED }),
        ],
      ] as const;

      it.each(
        [TargetExecutionState.PAUSED, TargetExecutionState.DRAFT].flatMap(
          (state) =>
            schedules.map(([what, lift]) => [state, what, lift] as const),
        ),
      )(
        'refuses a plain member to lift the hold of a %s post approved before by %s',
        async (targetExecutionState, _what, lift) => {
          const { id, postId } = await createHeld(MemberRole.USER);
          Object.assign(heldRow(), {
            publishApprovalId: 'approval-before',
            scheduledDate: new Date(NEW_DATE),
            targetExecutionState,
          });

          await expect(inApp(() => lift(id, postId))).rejects.toThrow(
            'Your role cannot approve posts',
          );

          expect(heldRow()).toMatchObject({
            publishApprovalId: 'approval-before',
            targetExecutionState,
          });
          expect(queued()).toEqual([]);
        },
      );

      it.each(lifts)(
        'refuses a plain member to lift the hold by %s',
        async (_what, lift) => {
          const { id, postId } = await createHeld(MemberRole.USER);

          await expect(inApp(() => lift(id, postId))).rejects.toThrow(
            'Your role cannot approve posts',
          );

          expect(heldRow().targetExecutionState).toBe(
            TargetExecutionState.PAUSED,
          );
          expect(world.rows('publishApproval')).toEqual([]);
          expect(queued()).toEqual([]);
        },
      );

      it.each(lifts)(
        'lets a creator lift the hold by %s',
        async (_what, lift) => {
          const { id, postId } = await createHeld(MemberRole.CREATOR);
          heldRow().scheduledDate = new Date('2031-01-01T09:00:00.000Z');

          await inApp(() => lift(id, postId));

          expect(heldRow().targetExecutionState).toBe(SCHEDULED);
          expect(world.rows('publishApproval')).toHaveLength(1);
        },
      );
    });

    it.each(ways)(
      'refuses an API key that may not approve to publish %s',
      async (_what, publish) => {
        const { id, postId } = await createWaiting();

        await expect(
          throughKey(
            [ApiKeyScope.POSTS_SCHEDULE, ApiKeyScope.POSTS_PUBLISH],
            () => publish(MEMBER, id, postId),
          ),
        ).rejects.toThrow('this API key may not approve posts');

        expectUntouched();
      },
    );

    it.each(ways)(
      'closes the approval when someone who may approve publishes %s',
      async (_what, publish) => {
        const { id, postId } = await createWaiting();

        await throughKey(
          [ApiKeyScope.POSTS_APPROVE, ApiKeyScope.POSTS_PUBLISH],
          () => publish(MEMBER, id, postId),
        );

        expect(world.rows('post')[0]).toMatchObject({
          reviewDecision: 'APPROVED',
          reviewedAt: NOW,
          targetExecutionState: SCHEDULED,
        });
        expect(world.rows('publishApproval')).toMatchObject([
          {
            actorUserId: MEMBER,
            postId,
            status: PublishApprovalStatus.APPROVED,
          },
        ]);
      },
    );

    it('leaves an approval the publishing policy gave to that policy', async () => {
      const { postId } = await createWaiting();
      const scheduledDate = new Date('2031-01-01T09:00:00.000Z');
      Object.assign(world.rows('post')[0], { scheduledDate });

      const { publishApprovals } = await pinApprovedDrafts({
        assertExpectedPostVersion: () => undefined,
        autonomous: true,
        autonomousPublishPolicy: {
          resolveForPost: async () => ({
            result: { decision: AgentPublishDecision.PERMITTED },
          }),
        },
        createdByUserId: PLAIN_MEMBER,
        orgId: ORG,
        publishApprovalsService: world.publishApprovalsService,
        selectedPostIds: [postId],
        transaction: world.prisma,
        turboRunId: 'run-1',
        turboRunItems: [{ id: 'review-1', postId, scheduledDate }],
        turboRunRecord: {},
      } as unknown as Parameters<typeof pinApprovedDrafts>[0]);

      expect(publishApprovals.get(postId)).toMatchObject({
        actorUserId: PLAIN_MEMBER,
      });
      expect(world.rows('post')[0].reviewDecision).toBe('APPROVED');
    });

    it('still lets a member who may not approve publish an ordinary draft', async () => {
      const { id } = await createWaiting();
      Object.assign(world.rows('post')[0], { reviewItemId: null });

      await world.service.publishNow(ORG, PLAIN_MEMBER, id);

      expect(queued()).toHaveLength(1);
    });
  });
});
