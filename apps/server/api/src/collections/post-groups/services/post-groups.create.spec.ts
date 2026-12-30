import {
  approvedPosts,
  createPostGroupsWorld,
  DUE,
  draft,
  dueTarget,
  MEMBER,
  NOW,
  ORG,
  scheduled,
  target,
  type PostGroupsWorld as World,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import { reapprovalHold } from '@api/collections/posts/services/post-reapproval-hold.util';
import { readHeldRelease } from '@api/collections/posts/services/post-schedule-refusal.util';
import { BrandedPublishHoldException } from '@api/services/branded-text-generation/branded-publish-hold.service';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  IngredientCategory,
  PostCategory,
  PostEntityModel,
  PublishApprovalStatus,
  ReleaseStatus,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import { MEMBER_APPROVAL_VIOLATION } from '@genfeedai/contracts/api-types/contracts/brand-publish-policy.contract';
import { BadRequestException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const { PAUSED, SCHEDULED } = TargetExecutionState;
const policyUnavailable = () =>
  new BrandedPublishHoldException({
    brandId: 'brand-1',
    reason: 'policy_violation',
    violations: [
      { detail: 'Check unavailable', rule: 'policy_judge_unavailable' },
    ],
  });

/** Creates a release with one paused X target per caption. */
async function pausedRelease(world: World, captions: string[]) {
  const release = await world.service.create(
    ORG,
    MEMBER,
    scheduled({ targets: captions.map((caption) => dueTarget({ caption })) }),
  );
  await world.service.pause(ORG, MEMBER, release.id);
  const ids = (release.targets ?? []).map(({ id }) => id);
  return { ids, releaseId: release.id };
}

describe('PostGroupsService creating a release', () => {
  let world: World;
  const create = (body: Row, ...rest: [string?, Row?]) =>
    world.service.create(ORG, MEMBER, body, rest[0], rest[1] as never);
  const states = (ids: string[]) =>
    ids.map((id) => world.row('post', id).targetExecutionState);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('stores a scheduled release with its post, who made it and the approval to publish', async () => {
    const release = await create(
      scheduled({
        targets: [dueTarget({ settings: { replyPolicy: 'everyone' } })],
      }),
      'same-request',
      {
        agentContextSource: 'explicit',
        agentContextVersion: 3,
        agentStrategyId: 'strategy-1',
        agentThreadId: 'thread-1',
        source: 'agent',
        sourceActionId: 'publish-card-1',
        workflowExecutionId: 'run-1',
      },
    );

    expect(release).toMatchObject({
      status: ReleaseStatus.SCHEDULED,
      targetSummary: { scheduled: 1, total: 1 },
    });
    expect(world.rows('postGroup')).toEqual([
      expect.objectContaining({
        id: release.id,
        idempotencyKey: 'same-request',
        organizationId: ORG,
        ownerId: MEMBER,
        status: ReleaseStatus.SCHEDULED,
      }),
    ]);
    const [post, ...others] = world.rows('post');
    expect(others).toEqual([]);
    expect(post).toMatchObject({
      agentContextSource: 'explicit',
      agentContextVersion: 3,
      agentStrategyId: 'strategy-1',
      agentThreadId: 'thread-1',
      description: 'Launch note for X',
      groupId: release.id,
      scheduledDate: new Date(DUE),
      source: 'agent',
      sourceActionId: 'publish-card-1',
      targetExecutionState: SCHEDULED,
      targetSettings: { replyPolicy: 'everyone' },
      targetValidationState: TargetValidationState.VALID,
      workflowExecutionId: 'run-1',
    });
    expect(world.rows('publishApproval')).toEqual([
      expect.objectContaining({
        actorUserId: MEMBER,
        id: post.publishApprovalId,
        postId: post.id,
        scheduleIntent: {
          kind: 'scheduled',
          scheduledAt: DUE,
          timezone: 'UTC',
        },
        status: PublishApprovalStatus.APPROVED,
      }),
    ]);
  });

  it('refuses a new release with one link in two replies, unless it copies a past post', async () => {
    const body = draft({
      attachments: [
        { body: 'Make yours: genfeed.ai/christmas', kind: 'thread' },
      ],
      targets: [
        target({
          attachments: [
            { body: 'https://genfeed.ai/christmas', kind: 'comment' },
          ],
        }),
      ],
    });

    await expect(create(body, undefined, { source: 'agent' })).rejects.toThrow(
      /carry the same link/,
    );
    expect(world.rows('postGroup')).toEqual([]);
    expect(world.rows('post')).toEqual([]);

    await create(body, undefined, { source: 'calendar-republish' });
    const [root, ...replies] = world.rows('post');
    expect(
      replies.map(({ description, parentId }) => [description, parentId]),
    ).toEqual(
      expect.arrayContaining([
        ['Make yours: genfeed.ai/christmas', root.id],
        ['https://genfeed.ai/christmas', root.id],
      ]),
    );
  });

  it.each([
    CredentialPlatform.GHOST,
    CredentialPlatform.WORDPRESS,
    CredentialPlatform.MEDIUM,
    CredentialPlatform.DEV_TO,
  ])(
    'schedules a %s release linked to its source article',
    async (platform) => {
      world.connect('cred-blog', { platform });

      const release = await create(
        scheduled({
          baseContent: '<h2>Intro</h2><p>Long-form body</p>',
          targets: [dueTarget({ credentialId: 'cred-blog', platform })],
        }),
        undefined,
        { source: 'article', sourceArticleId: 'article-1' },
      );

      expect(release.status).toBe(ReleaseStatus.SCHEDULED);
      expect(world.rows('post')).toEqual([
        expect.objectContaining({
          entityArticleId: 'article-1',
          entityModel: PostEntityModel.ARTICLE,
          label: 'Launch note',
          platform,
          targetExecutionState: SCHEDULED,
          targetValidationState: TargetValidationState.VALID,
        }),
      ]);
    },
  );

  it('saves whether media sent without a kind is a picture or a video (#11425)', async () => {
    world.seed('ingredient', {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
      organizationId: ORG,
    });

    const { id } = await create(draft({ media: [{ assetId: 'video-1' }] }));

    expect(world.row('postGroup', id).media).toMatchObject([
      { assetId: 'video-1', kind: 'video' },
    ]);
  });

  it('links the release media to the post, which takes its category', async () => {
    world.seed('ingredient', {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
      organizationId: ORG,
    });

    await create(draft({ media: [{ assetId: 'video-1', kind: 'video' }] }));

    const [post] = world.rows('post');
    expect(post.category).toBe(PostCategory.VIDEO);
    expect(world.rows('postIngredient')).toEqual([
      expect.objectContaining({ ingredientId: 'video-1', postId: post.id }),
    ]);
  });

  it.each([
    ['of another organization', { organizationId: 'org-2' }],
    ['that was deleted', { isDeleted: true }],
  ])('stores nothing for a release with media %s', async (_name, columns) => {
    world.seed('ingredient', {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
      organizationId: ORG,
      ...columns,
    });

    await expect(
      create(draft({ media: [{ assetId: 'video-1', kind: 'video' }] })),
    ).rejects.toThrow(/does not belong to your organization/);
    expect(world.rows('postGroup')).toEqual([]);
    expect(world.rows('post')).toEqual([]);
  });

  it('stores a post without media as text, with its own caption', async () => {
    await create(
      draft({ targets: [target({ caption: 'X-specific launch note' })] }),
    );

    expect(world.rows('post')).toEqual([
      expect.objectContaining({
        category: PostCategory.TEXT,
        description: 'X-specific launch note',
      }),
    ]);
  });

  it('stores the id of the quoted X post from its link', async () => {
    const settings = {
      quotedPost: '1856322244019101979',
      replyPolicy: 'everyone',
    };

    const release = await create(
      scheduled({
        targets: [
          dueTarget({
            settings: {
              ...settings,
              quotedPost:
                'https://x.com/VincentShipsIt/status/1856322244019101979',
            },
          }),
        ],
      }),
    );

    expect(world.rows('post')).toEqual([
      expect.objectContaining({
        quoteTweetId: '1856322244019101979',
        targetSettings: settings,
      }),
    ]);
    expect(release.targets?.[0]?.settings).toEqual(settings);
  });

  it('refuses to schedule an X post that quotes something else', async () => {
    await expect(
      create(
        scheduled({
          targets: [
            dueTarget({
              settings: { quotedPost: 'https://example.com/a/status/1' },
            }),
          ],
        }),
      ),
    ).rejects.toMatchObject({
      response: {
        detail: expect.stringContaining(
          'X quoted post must be a link to an X post',
        ),
        title: 'Invalid channel target',
      },
    });
    expect(world.rows('post')).toEqual([]);
  });

  it('keeps with each scheduled post whether its channel can publish', async () => {
    await create(scheduled());

    expect(world.rows('post')[0].targetReadiness).toMatchObject({
      canSchedule: true,
      credentialId: 'cred-x',
      state: 'publish_capable',
      tokenFreshness: 'pass',
    });
  });

  it('saves a draft, but schedules nothing, on a channel whose access ran out', async () => {
    world.row('credential', 'cred-x').accessTokenExpiry = new Date(
      '2026-07-01T00:00:00.000Z',
    );

    await expect(create(scheduled())).rejects.toMatchObject({
      response: {
        classification: 'expired_credential',
        credentialId: 'cred-x',
        platform: CredentialPlatform.TWITTER,
        readinessState: 'blocked',
        title: 'Channel not ready to publish',
      },
    });
    expect(world.rows('postGroup')).toEqual([]);
    expect(world.rows('post')).toEqual([]);
    expect(world.jobs).toEqual([]);

    const release = await create(draft());
    expect(release.status).toBe(ReleaseStatus.DRAFT);
    expect(world.rows('post')[0].targetReadiness).toMatchObject({
      canSchedule: false,
      state: 'blocked',
    });
    expect(world.rows('publishApproval')).toEqual([]);
  });

  it('answers a repeated request with the release it already made, even once the channel is gone', async () => {
    const first = await create(scheduled(), 'same-request');
    // The repeat makes nothing, so what changed since cannot refuse it.
    world.row('credential', 'cred-x').isConnected = false;
    const again = await create(scheduled(), 'same-request');

    expect(again.id).toBe(first.id);
    expect(world.rows('postGroup')).toHaveLength(1);
    expect(world.rows('post')).toHaveLength(1);
  });

  it('makes one release of two identical requests at the same time', async () => {
    const [first, second] = await Promise.all([
      create(draft(), 'same-request'),
      create(draft(), 'same-request'),
    ]);

    expect(second.id).toBe(first.id);
    expect(world.rows('postGroup')).toHaveLength(1);
    expect(world.rows('post')).toHaveLength(1);
  });

  it('on Genfeed Cloud, pauses a release by a member who is not on its brand', async () => {
    vi.stubEnv('GENFEED_CLOUD', 'true');
    await create(scheduled());
    expect(approvedPosts(world)).toHaveLength(1);

    world.row('memberBrand', 'brand-1').isDeleted = true;
    await expect(create(scheduled())).rejects.toThrow('Brand access denied');

    expect(approvedPosts(world)).toHaveLength(1);
    expect(world.rows('post').map((post) => post.targetExecutionState)).toEqual(
      [SCHEDULED, PAUSED],
    );
  });

  it('waits for the other posts before it reports the one that was refused', async () => {
    let finishSibling = () => {};
    const sibling = new Promise<void>((resolve) => {
      finishSibling = resolve;
    });
    const unavailable = new Error('Policy check unavailable');
    world.world.onPolicyCheck = async ({ description }) => {
      if (description === 'refused') throw unavailable;
      await sibling;
    };
    let hasReturned = false;
    const result = create(
      scheduled({
        targets: [
          dueTarget({ caption: 'refused' }),
          dueTarget({ caption: 'slow' }),
        ],
      }),
    ).catch((error: unknown) => {
      hasReturned = true;
      return error;
    });

    await vi.advanceTimersByTimeAsync(1000);
    expect(hasReturned).toBe(false);
    finishSibling();

    await expect(result).resolves.toBe(unavailable);
    const [refused, slow] = world.rows('post');
    expect(states([String(refused.id), String(slow.id)])).toEqual([
      PAUSED,
      SCHEDULED,
    ]);
    expect(approvedPosts(world)).toEqual([slow.id]);
  });

  it.each([
    [
      'the Policy check is unavailable',
      { detail: 'Check unavailable', rule: 'policy_judge_unavailable' },
      /Policy check is unavailable/,
      'policy_judge_unavailable: The Policy check is unavailable.',
    ],
    [
      'it breaks the Policy',
      { detail: 'Names a rival.', rule: 'banned_topic' },
      /breaks the brand Policy/,
      'banned_topic: Names a rival.',
    ],
    [
      'a member must approve it',
      MEMBER_APPROVAL_VIOLATION,
      /person to approve every post/,
      `member_approval_required: ${MEMBER_APPROVAL_VIOLATION.detail}`,
    ],
  ] as const)(
    'names the release it left paused when %s (#15179)',
    async (_name, violation, reason, rule) => {
      world.world.onPolicyCheck = async ({ description }) => {
        if (description === 'held')
          throw new BrandedPublishHoldException({
            brandId: 'brand-1',
            reason: 'policy_violation',
            violations: [violation],
          });
      };

      const error = await create(
        scheduled({
          targets: [
            dueTarget({ caption: 'held' }),
            dueTarget({ caption: 'fine' }),
          ],
        }),
      ).catch((refusal: unknown) => refusal);

      const [release] = world.rows('postGroup');
      const [held, fine] = world.rows('post');
      expect(readHeldRelease(error)).toEqual({
        brandSlug: 'main',
        organizationSlug: 'acme',
        releaseId: release.id,
        targets: [
          {
            credentialId: 'cred-x',
            platform: CredentialPlatform.TWITTER,
            reason: expect.stringMatching(reason),
            rules: [rule],
            targetId: held.id,
          },
        ],
      });
      // Still held, still unapproved, and still due when it was planned.
      expect(states([String(held.id), String(fine.id)])).toEqual([
        PAUSED,
        SCHEDULED,
      ]);
      expect(approvedPosts(world)).toEqual([fine.id]);
      expect(held.scheduledDate).toEqual(new Date(DUE));
    },
  );

  it('still answers the hold itself when the slugs of its link cannot be read', async () => {
    const unavailable = policyUnavailable();
    world.world.onPolicyCheck = async () => {
      vi.spyOn(world.prisma.brand, 'findFirst').mockRejectedValue(
        new Error('database offline'),
      );
      throw unavailable;
    };

    await expect(create(scheduled())).rejects.toBe(unavailable);
    expect(readHeldRelease(unavailable)).toMatchObject({
      brandSlug: null,
      releaseId: world.rows('postGroup')[0].id,
    });
  });

  it('keeps one paused release after a failed check, then checks it again on resume', async () => {
    const unavailable = policyUnavailable();
    world.world.onPolicyCheck = async () => {
      throw unavailable;
    };

    await expect(create(scheduled(), 'same-request')).rejects.toBe(unavailable);
    const [{ id: groupId, statusTransitions }] = world.rows('postGroup');
    expect(statusTransitions).toEqual([
      expect.objectContaining({ to: ReleaseStatus.SCHEDULED }),
      expect.objectContaining({
        actorId: MEMBER,
        reason: expect.stringContaining('Approval of the release failed'),
        to: ReleaseStatus.PAUSED,
      }),
    ]);
    expect(world.alerts).toHaveLength(1);
    await expect(create(scheduled(), 'same-request')).resolves.toMatchObject({
      id: groupId,
      status: ReleaseStatus.PAUSED,
      targets: [{ executionState: PAUSED }],
    });

    await expect(
      world.service.resume(ORG, MEMBER, String(groupId)),
    ).rejects.toBe(unavailable);
    await expect(
      world.service.getOne(ORG, String(groupId)),
    ).resolves.toMatchObject({ status: ReleaseStatus.PAUSED });

    world.world.onPolicyCheck = async () => {};
    await world.service.resume(ORG, MEMBER, String(groupId));
    await expect(
      world.service.getOne(ORG, String(groupId)),
    ).resolves.toMatchObject({
      status: ReleaseStatus.SCHEDULED,
      targets: [{ executionState: SCHEDULED }],
    });
    expect(world.rows('postGroup')).toHaveLength(1);
    expect(world.rows('post')).toHaveLength(1);
    expect(approvedPosts(world)).toEqual([world.rows('post')[0].id]);
  });
});

describe('PostGroupsService resuming a release', () => {
  let world: World;
  const states = (ids: string[]) =>
    ids.map((id) => world.row('post', id).targetExecutionState);
  /** The posts that went through the approval check, once recording. */
  const checked: unknown[] = [];

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
    checked.length = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const recordChecks = () => {
    world.world.onPolicyCheck = async ({ id }) => {
      checked.push(id);
    };
  };

  it('keeps an approved post scheduled and names each refused one', async () => {
    const { ids, releaseId } = await pausedRelease(world, [
      'fine',
      'held',
      'too long',
    ]);
    world.world.onPolicyCheck = async ({ description }) => {
      if (description !== 'fine')
        throw new BadRequestException(`Refused: ${description}`);
    };

    await expect(
      world.service.resume(ORG, MEMBER, releaseId),
    ).rejects.toMatchObject({
      refusedTargets: [
        { reason: 'Refused: held', targetId: ids[1] },
        { reason: 'Refused: too long', targetId: ids[2] },
      ],
    });
    expect(states(ids)).toEqual([SCHEDULED, PAUSED, PAUSED]);
    expect(world.row('post', ids[1]).targetError).toMatchObject({
      code: 'schedule_approval_refused',
      message: 'Refused: held',
    });
  });

  it('resumes and checks only the named post', async () => {
    const { ids, releaseId } = await pausedRelease(world, ['one', 'two']);
    recordChecks();

    await world.service.resume(ORG, MEMBER, releaseId, ids[0]);

    expect(states(ids)).toEqual([SCHEDULED, PAUSED]);
    expect(checked).toEqual([ids[0]]);
  });

  it('does not approve a post that was already scheduled', async () => {
    const { ids, releaseId } = await pausedRelease(world, ['one', 'two']);
    await world.service.resume(ORG, MEMBER, releaseId, ids[1]);
    recordChecks();

    await world.service.resume(ORG, 'owner-1', releaseId, ids[0]);

    expect(states(ids)).toEqual([SCHEDULED, SCHEDULED]);
    // Another member's approval must not land on a post they did not review.
    expect(checked).toEqual([ids[0]]);
  });

  // An edit after the approval clears the decision; a post from a review batch
  // keeps its review link, any other post is held with this error.
  const openApprovals: [string, Row][] = [
    [
      'whose review has no decision',
      { reviewDecision: null, reviewItemId: 'review-1' },
    ],
    [
      'edited since its approval',
      {
        publishApprovalId: null,
        reviewDecision: null,
        targetError: { ...reapprovalHold.targetError },
      },
    ],
  ];

  it.each(openApprovals)(
    'does not send out a post %s when its release is resumed',
    async (_case, open) => {
      const { ids, releaseId } = await pausedRelease(world, ['one', 'two']);
      Object.assign(world.row('post', ids[1]), open);
      recordChecks();

      await expect(
        world.service.resume(ORG, MEMBER, releaseId),
      ).rejects.toThrow('waiting for approval');

      expect(states(ids)).toEqual([PAUSED, PAUSED]);
      expect(checked).toEqual([]);
      expect(world.row('post', ids[1])).toMatchObject(open);
    },
  );

  it.each(openApprovals)(
    'sends out a post %s once a member approves that post by name',
    async (_case, open) => {
      const { ids, releaseId } = await pausedRelease(world, ['one', 'two']);
      Object.assign(world.row('post', ids[1]), open);
      recordChecks();

      await world.service.resume(ORG, MEMBER, releaseId, ids[1]);

      expect(states(ids)).toEqual([PAUSED, SCHEDULED]);
      expect(checked).toEqual([ids[1]]);
    },
  );

  it('resumes a release beside a cancelled post that was never approved', async () => {
    const { ids, releaseId } = await pausedRelease(world, ['one', 'two']);
    Object.assign(world.row('post', ids[1]), {
      reviewDecision: null,
      reviewItemId: 'review-1',
      targetExecutionState: TargetExecutionState.CANCELLED,
    });

    await world.service.resume(ORG, MEMBER, releaseId);

    expect(states(ids)).toEqual([SCHEDULED, TargetExecutionState.CANCELLED]);
  });

  it('refuses a post that is not in the release and leaves the rest paused', async () => {
    const { ids, releaseId } = await pausedRelease(world, ['one']);
    recordChecks();

    await expect(
      world.service.resume(ORG, MEMBER, releaseId, 'someone-elses-post'),
    ).rejects.toThrow(/someone-elses-post/);
    expect(states(ids)).toEqual([PAUSED]);
    expect(checked).toEqual([]);
  });
});
