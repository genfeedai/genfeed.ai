import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { IN_APP_CALLERS } from '@api/action-origin/youtube-app-only.testing';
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
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  IngredientCategory,
  PostVisibility,
  PublishApprovalStatus,
  TargetExecutionState,
  TargetValidationState,
} from '@genfeedai/contracts';
import type { PostGroupCreateProvenance } from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const { CANCELLED, DRAFT, FAILED, PAUSED, PUBLISHED, SCHEDULED } =
  TargetExecutionState;
const AGENT = {
  agentContextSource: 'explicit',
  agentContextVersion: 3,
  agentThreadId: 'thread-1',
} as const;
/** Threads takes 500 characters. */
const TOO_LONG = 'a'.repeat(501);

describe('PostGroupsService sending a draft post', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
    world.connect('cred-threads', { platform: CredentialPlatform.THREADS });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe.each([
    [
      'scheduled for later',
      (id: string, postId: string) =>
        world.service.scheduleTarget(ORG, MEMBER, id, postId, DUE),
    ],
    [
      'published now',
      (id: string, postId: string) =>
        world.service.publishTargetNow(ORG, MEMBER, id, postId),
    ],
    [
      'published now with its release',
      (id: string) => world.service.publishNow(ORG, MEMBER, id),
    ],
  ])('%s', (_name, send) => {
    const createThreadsDraft = async (baseContent: string, caption: string) => {
      const { id } = await world.service.create(
        ORG,
        MEMBER,
        draft({
          baseContent,
          targets: [
            target({
              caption,
              credentialId: 'cred-threads',
              platform: CredentialPlatform.THREADS,
            }),
          ],
        }),
      );
      return { id, post: world.rows('post')[0] };
    };

    it('accepts a caption that fits its channel when the shared text does not', async () => {
      const { id, post } = await createThreadsDraft(TOO_LONG, 'Short note');

      await send(id, String(post.id));

      expect(post).toMatchObject({
        description: 'Short note',
        targetExecutionState: SCHEDULED,
      });
    });

    it('refuses a caption that is too long for its channel when the shared text fits', async () => {
      const { id, post } = await createThreadsDraft('Short note', TOO_LONG);

      await expect(send(id, String(post.id))).rejects.toMatchObject({
        response: {
          detail: expect.stringContaining('500 characters or fewer'),
          title: 'Invalid channel target',
        },
      });
      expect(post.targetExecutionState).toBe(DRAFT);
      expect(world.jobs).toEqual([]);
    });
  });

  const createDraft = async (body: Row = {}) => {
    const { id } = await world.service.create(ORG, MEMBER, draft(body));
    return { id, post: world.rows('post')[0] };
  };
  const schedule = (
    { id, post }: { id: string; post: Row },
    at = DUE,
    provenance?: PostGroupCreateProvenance,
  ) =>
    world.service.scheduleTarget(
      ORG,
      MEMBER,
      id,
      String(post.id),
      at,
      provenance,
    );
  const createTikTokDraft = (settings: Row = {}) => {
    world.connect('cred-tiktok', { platform: CredentialPlatform.TIKTOK });
    world.seed('ingredient', {
      category: IngredientCategory.VIDEO,
      id: 'video-1',
      organizationId: ORG,
    });
    return createDraft({
      media: [{ assetId: 'video-1', kind: 'video' }],
      targets: [
        target({
          credentialId: 'cred-tiktok',
          platform: CredentialPlatform.TIKTOK,
          settings: {
            musicUsageAccepted: true,
            privacyLevel: 'public',
            ...settings,
          },
        }),
      ],
    });
  };

  it('schedules one post with its approval and leaves the others a draft', async () => {
    const { id, post } = await createDraft({ targets: [target(), target()] });

    // What the draft stored about its channel may be out of date by now.
    post.targetReadiness = null;
    post.targetValidationState = TargetValidationState.INVALID;

    const release = await schedule({ id, post }, DUE, AGENT);

    expect(release.targets).toMatchObject([
      { executionState: SCHEDULED, id: post.id, scheduledAt: DUE },
      { executionState: DRAFT },
    ]);
    expect(post).toMatchObject({
      ...AGENT,
      scheduledDate: new Date(DUE),
      targetExecutionState: SCHEDULED,
      targetReadiness: {
        canSchedule: true,
        credentialId: 'cred-x',
        state: 'publish_capable',
      },
      targetValidationState: TargetValidationState.VALID,
    });
    expect(world.rows('publishApproval')).toEqual([
      expect.objectContaining({
        actorUserId: MEMBER,
        id: post.publishApprovalId,
        postId: post.id,
        provenance: expect.objectContaining({
          releaseId: id,
          surface: 'agent-schedule-post',
        }),
        scheduleIntent: {
          kind: 'scheduled',
          scheduledAt: DUE,
          timezone: 'UTC',
        },
        status: PublishApprovalStatus.APPROVED,
      }),
    ]);
    // The sweep sends it when it is due.
    expect(world.jobs).toEqual([]);
  });

  it('publishes one post now at the time of the server and queues only that post', async () => {
    const { id, post } = await createDraft({ targets: [target(), target()] });
    const sibling = world.rows('post')[1];
    await schedule({ id, post: sibling });

    await world.service.publishTargetNow(ORG, MEMBER, id, String(post.id), {
      source: 'post-desk',
    });

    expect(post).toMatchObject({
      scheduledDate: NOW,
      targetExecutionState: SCHEDULED,
    });
    const approval = world.row(
      'publishApproval',
      String(post.publishApprovalId),
    );
    expect(approval).toMatchObject({
      provenance: { releaseId: id, surface: 'post-desk-schedule' },
      scheduleIntent: { kind: 'immediate' },
    });
    expect(world.jobs).toEqual([
      expect.objectContaining({
        approvalId: approval.id,
        postId: post.id,
        source: 'publish_now',
      }),
    ]);
  });

  it('sends a TikTok video to the TikTok app until it is published another way', async () => {
    const { id, post } = await createTikTokDraft();
    const settings = { musicUsageAccepted: true, privacyLevel: 'public' };

    await world.service.publishTargetViaTikTokApp(
      ORG,
      MEMBER,
      id,
      String(post.id),
    );

    expect(post.targetSettings).toEqual({
      ...settings,
      deliveryMode: 'tiktok_app',
    });
    expect(world.jobs).toMatchObject([
      { postId: post.id, source: 'tiktok_app' },
    ]);

    await schedule({ id, post });
    expect(post.targetSettings).toEqual(settings);
  });

  it('refuses to send another channel to the TikTok app', async () => {
    const { id, post } = await createDraft();

    await expect(
      world.service.publishTargetViaTikTokApp(ORG, MEMBER, id, String(post.id)),
    ).rejects.toThrow(
      'Publish via TikTok App is only available for TikTok videos.',
    );
    expect(post.targetExecutionState).toBe(DRAFT);
    expect(world.jobs).toEqual([]);
  });

  it('changes nothing when the same schedule is asked for twice', async () => {
    const created = await createDraft();
    await schedule(created, DUE, AGENT);
    const { updatedAt: _written, ...before } = created.post;
    const alerts = world.alerts.length;
    vi.setSystemTime(NOW.getTime() + 60_000);

    await schedule(created, DUE, AGENT);

    expect(created.post).toMatchObject(before);
    expect(world.alerts).toHaveLength(alerts);
    expect(world.rows('publishApproval')).toHaveLength(1);
  });

  it('moves a scheduled post to another time with a new approval', async () => {
    const created = await createDraft();
    await schedule(created);
    const later = '2026-07-10T12:00:00.000Z';

    await schedule(created, later);

    expect(created.post.scheduledDate).toEqual(new Date(later));
    expect(
      world
        .rows('publishApproval')
        .filter(({ status }) => status === PublishApprovalStatus.APPROVED),
    ).toMatchObject([{ scheduleIntent: { scheduledAt: later } }]);
  });

  it('schedules the comment of a post with it', async () => {
    const { id, post } = await createDraft({
      attachments: [{ body: 'First comment', kind: 'comment' }],
    });

    await schedule({ id, post });

    expect(world.rows('post')).toMatchObject([
      { id: post.id, targetExecutionState: SCHEDULED },
      { parentId: post.id, targetExecutionState: SCHEDULED },
    ]);
  });

  it('publishes a failed post now with a clean error and fresh attempts', async () => {
    const { id, post } = await createDraft();
    Object.assign(post, {
      lastAttemptAt: NOW,
      retryCount: 3,
      targetError: { code: 'provider_refused', message: 'Refused' },
      targetExecutionState: FAILED,
    });

    await world.service.publishTargetNow(ORG, MEMBER, id, String(post.id));

    expect(post).toMatchObject({
      lastAttemptAt: null,
      retryCount: 0,
      targetError: null,
      targetExecutionState: SCHEDULED,
    });
    expect(world.jobs).toMatchObject([{ postId: post.id }]);
  });

  it('keeps the attempts of a post that did not fail', async () => {
    const created = await createDraft();
    const attempts = { lastAttemptAt: NOW, retryCount: 2 };
    Object.assign(created.post, attempts);

    await schedule(created);

    expect(created.post).toMatchObject(attempts);
  });

  it('publishes a stopped post once when the request comes twice', async () => {
    const created = await createDraft();
    const { id, post } = created;
    await schedule(created);
    post.targetExecutionState = PAUSED;
    post.targetError = { code: 'schedule_approval_refused' };
    vi.setSystemTime(new Date('2026-07-10T00:00:00.000Z'));
    const recover = () =>
      world.service.publishTargetNow(
        ORG,
        MEMBER,
        id,
        String(post.id),
        undefined,
        { scheduledDate: DUE, state: PAUSED },
      );

    await recover();
    await expect(recover()).rejects.toThrow('This schedule changed');

    expect(world.jobs).toHaveLength(1);
  });

  describe('a YouTube video', () => {
    const createYouTubeDraft = async (
      settings: unknown,
      visibility: string,
    ) => {
      world.connect('cred-youtube', { platform: CredentialPlatform.YOUTUBE });
      world.seed('ingredient', {
        category: IngredientCategory.VIDEO,
        id: 'video-1',
        organizationId: ORG,
      });
      const created = await createDraft({
        media: [{ assetId: 'video-1', kind: 'video' }],
        targets: [
          target({
            credentialId: 'cred-youtube',
            platform: CredentialPlatform.YOUTUBE,
          }),
        ],
      });
      Object.assign(created.post, { targetSettings: settings, visibility });
      return created;
    };
    // Only a member in the app approves a YouTube post.
    const scheduleInApp = (created: Parameters<typeof schedule>[0]) =>
      runWithActionOrigin(IN_APP_CALLERS[0][1], () => schedule(created));

    it.each([
      [PostVisibility.PRIVATE, {}],
      [PostVisibility.PUBLIC, {}],
      [PostVisibility.UNLISTED, null],
    ])(
      'goes out as %s when its settings are %j',
      async (visibility, settings) => {
        const created = await createYouTubeDraft(settings, visibility);

        await scheduleInApp(created);

        expect(created.post).toMatchObject({
          targetExecutionState: SCHEDULED,
          targetSettings: { privacyStatus: visibility },
        });
      },
    );

    it('is refused with the name of the wrong setting', async () => {
      const created = await createYouTubeDraft(
        { privacyStatus: 'friends' },
        PostVisibility.PUBLIC,
      );

      await expect(scheduleInApp(created)).rejects.toThrow(
        'YouTube setting Privacy must use one of: public, unlisted, private.',
      );
      expect(created.post.targetExecutionState).toBe(DRAFT);
    });
  });

  describe('changes nothing when', () => {
    const credential = () => world.row('credential', 'cred-x');

    it.each<
      [string, string | RegExp, (created: { id: string; post: Row }) => void]
    >([
      [
        'the channel belongs to another organization',
        'not connected to this organization',
        () => {
          credential().organizationId = 'org-2';
        },
      ],
      [
        'the channel is disconnected',
        'is not connected.',
        () => {
          credential().isConnected = false;
        },
      ],
      [
        'the access to the channel ran out',
        'expired',
        () => {
          credential().accessTokenExpiry = new Date('2026-07-01T00:00:00.000Z');
        },
      ],
      [
        'the channel belongs to another brand',
        'belongs to a different brand',
        () => {
          credential().brandId = 'brand-2';
        },
      ],
      [
        'the platform is unknown',
        'not supported',
        ({ post }) => {
          post.platform = 'unsupported-platform';
        },
      ],
      [
        'the release has no brand',
        'missing a brand assignment',
        ({ id }) => {
          world.row('postGroup', id).brandId = null;
        },
      ],
      [
        'the post is of another brand than its release',
        'does not match its canonical release',
        ({ post }) => {
          post.brandId = 'brand-2';
        },
      ],
      [
        'the post was cancelled',
        'cannot be scheduled from cancelled',
        ({ post }) => {
          post.targetExecutionState = CANCELLED;
        },
      ],
      [
        'the post was published',
        'cannot be scheduled from published',
        ({ post }) => {
          post.targetExecutionState = PUBLISHED;
        },
      ],
      [
        'the approval is refused',
        'Needs approval.',
        () => {
          world.world.onPolicyCheck = async () => {
            throw new BadRequestException('Needs approval.');
          };
        },
      ],
    ])('%s', async (_name, message, change) => {
      const created = await createDraft();
      change(created);
      const before = { ...created.post };
      const release = { ...world.row('postGroup', created.id) };

      await expect(schedule(created)).rejects.toThrow(message);

      expect(created.post).toEqual(before);
      expect(world.row('postGroup', created.id)).toEqual(release);
      expect(world.rows('publishApproval')).toEqual([]);
      expect(world.jobs).toEqual([]);
    });

    it.each([
      ['not-a-date', 'valid ISO 8601'],
      ['2026-07-08T22:25:11.000Z', 'must be now or in the future'],
      ['2026-07-09T12:00:00', 'explicit UTC offset'],
    ])('the time is %s', async (at, message) => {
      const created = await createDraft();
      const before = { ...created.post };

      await expect(schedule(created, at)).rejects.toThrow(message);

      expect(created.post).toEqual(before);
    });

    it('the caption of the post is empty, whatever the shared text says', async () => {
      const created = await createDraft();
      created.post.description = '';

      await expect(schedule(created)).rejects.toMatchObject({
        response: { detail: expect.stringContaining('requires caption text') },
      });

      expect(created.post.targetExecutionState).toBe(DRAFT);
      expect(world.rows('publishApproval')).toEqual([]);
    });

    it('someone else changes the post at the same moment', async () => {
      const { id, post } = await createDraft();
      // The wallet is read after the post and before it is written.
      Object.defineProperty(world.world, 'balance', {
        get: () => {
          post.updatedAt = new Date(NOW.getTime() + 1);
          return 1000;
        },
      });

      await expect(
        world.service.publishTargetNow(ORG, MEMBER, id, String(post.id)),
      ).rejects.toThrow('changed while scheduling');

      expect(post.targetExecutionState).toBe(DRAFT);
      expect(world.rows('publishApproval')).toEqual([]);
      expect(world.jobs).toEqual([]);
    });
  });
});
