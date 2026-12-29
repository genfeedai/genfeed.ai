import {
  approvedPosts,
  createPostGroupsWorld,
  DUE,
  dueTarget,
  MEMBER,
  NOW,
  ORG,
  type PostGroupsWorld,
  scheduled,
} from '@api/collections/post-groups/services/post-groups.world.testing';
import type { ScheduledPostWorkflowSource } from '@api/collections/posts/services/scheduled-post-workflow-definition';
import type { Row } from '@api/shared/testing/in-memory-tables';
import {
  PostProviderPublishReceiptStatus,
  ReleaseAttachmentKind,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { ConflictException } from '@nestjs/common';

vi.unmock('@genfeedai/prisma');

const { FAILED, PAUSED, PUBLISHED, SCHEDULED } = TargetExecutionState;
const { ACCEPTED, ATTEMPTING, RELEASED, UNCERTAIN } =
  PostProviderPublishReceiptStatus;
const LATER = '2026-07-20T09:00:00.000Z';
const MANUAL_RETRY: ScheduledPostWorkflowSource = 'manual_retry';

describe('PostGroupsService with paused, failed and published posts', () => {
  let world: PostGroupsWorld;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    world = createPostGroupsWorld();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const create = async (body: Row = scheduled()) => {
    const { id } = await world.service.create(ORG, MEMBER, body);
    return { id, post: world.rows('post')[0] };
  };
  /** A post that was due and could not be sent. */
  const createFailed = async (code: string | null = 'provider_refused') => {
    const created = await create();
    Object.assign(created.post, {
      lastAttemptAt: new Date(DUE),
      retryCount: 3,
      targetError: code && { code, isRetryable: false, message: 'Refused' },
      targetExecutionState: FAILED,
    });
    vi.setSystemTime(new Date('2026-07-10T00:00:00.000Z'));
    return created;
  };
  const createPublished = async (body?: Row) => {
    const created = await create(body);
    Object.assign(created.post, {
      publishedAt: new Date(DUE),
      targetExecutionState: PUBLISHED,
    });
    return created;
  };
  const updateTarget = ({ id, post }: { id: string; post: Row }, body: Row) =>
    world.service.updateTarget(ORG, MEMBER, id, String(post.id), body);
  /** Everything stored, to show that a refusal changed nothing. */
  const stored = () =>
    structuredClone(
      ['postGroup', 'post', 'publishApproval'].map((table) =>
        world.rows(table),
      ),
    );

  describe('pausing a release', () => {
    const withComment = (count: number) =>
      scheduled({
        attachments: [
          {
            body: 'First comment',
            kind: ReleaseAttachmentKind.COMMENT,
            order: 0,
          },
        ],
        targets: Array.from({ length: count }, () => dueTarget()),
      });
    /** The state of each post, followed by that of its comment. */
    const states = () =>
      world
        .rows('post')
        .filter(({ parentId }) => !parentId)
        .map((post) =>
          world
            .rows('post')
            .filter((row) => row === post || row.parentId === post.id)
            .map((row) => row.targetExecutionState),
        );

    it('pauses the post with its comment and records who did it', async () => {
      const { id } = await create(withComment(1));

      const release = await world.service.pause(ORG, MEMBER, id);

      expect(release.status).toBe(ReleaseStatus.PAUSED);
      expect(states()).toEqual([[PAUSED, PAUSED]]);
      expect(release.statusTransitions?.at(-1)).toMatchObject({
        actorId: MEMBER,
        from: ReleaseStatus.SCHEDULED,
        reason: 'Release targets moved to paused',
        to: ReleaseStatus.PAUSED,
      });
      expect(world.row('postGroup', id).statusTransitions).toEqual(
        release.statusTransitions,
      );
    });

    it('leaves a failed post as it is', async () => {
      const { id, post } = await create(withComment(2));
      post.targetExecutionState = FAILED;

      await world.service.pause(ORG, MEMBER, id);

      expect(states()).toEqual([
        [FAILED, SCHEDULED],
        [PAUSED, PAUSED],
      ]);
    });
  });

  describe('trying a failed post again', () => {
    const retry = (created: { id: string; post: Row }) =>
      updateTarget(created, { executionState: SCHEDULED });

    it('queues it with its approval, a clean error and fresh attempts', async () => {
      const created = await createFailed('rate_limited');

      const release = await retry(created);

      expect(release.status).toBe(ReleaseStatus.SCHEDULED);
      expect(created.post).toMatchObject({
        lastAttemptAt: null,
        retryCount: 0,
        targetExecutionState: SCHEDULED,
      });
      expect(release.targets?.[0].error ?? null).toBeNull();
      const approval = world.row(
        'publishApproval',
        String(created.post.publishApprovalId),
      );
      expect(approval.provenance).toMatchObject({
        manualRetryCommand: {
          releaseId: created.id,
          requestedByUserId: MEMBER,
          targetId: created.post.id,
        },
      });
      expect(world.jobs).toEqual([
        {
          approvalId: approval.id,
          operationId: approval.operationId,
          organizationId: ORG,
          postId: created.post.id,
          source: MANUAL_RETRY,
          userId: MEMBER,
          versionPinId: approval.artifactVersionPinId,
        },
      ]);
    });

    it('queues it with the same approval when the queue was down the first time', async () => {
      const created = await createFailed('rate_limited');
      world.world.onEnqueue = () => {
        throw new Error('Queue is down');
      };
      await expect(retry(created)).rejects.toThrow('Queue is down');
      const approvalId = created.post.publishApprovalId;
      const approvals = world.rows('publishApproval').length;
      world.world.onEnqueue = () => {};

      await retry(created);

      expect(world.rows('publishApproval')).toHaveLength(approvals);
      expect(world.jobs).toEqual([
        expect.objectContaining({ approvalId, source: MANUAL_RETRY }),
      ]);
    });

    it('refuses content the channel rejected', async () => {
      const created = await createFailed('content_rejected');
      const before = stored();

      await expect(retry(created)).rejects.toThrow('Edit the rejected content');

      expect(stored()).toEqual(before);
      expect(world.jobs).toEqual([]);
    });
  });

  it.each([
    [
      'a link',
      'https://x.com/acme/status/1860000000000000001',
      'https://x.com/acme/status/1860000000000000001',
    ],
    [
      'a bare post id',
      '1860000000000000001',
      'https://x.com/i/web/status/1860000000000000001',
    ],
  ])(
    'closes a refused X quote as published with %s',
    async (_name, given, url) => {
      const created = await createFailed('x_quote_refused');

      const release = await updateTarget(created, {
        error: null,
        executionState: PUBLISHED,
        url: given,
      });

      expect(release.status).toBe(ReleaseStatus.PUBLISHED);
      expect(created.post).toMatchObject({
        externalId: '1860000000000000001',
        publishedAt: new Date(),
        targetExecutionState: PUBLISHED,
        url,
      });
      expect(world.jobs).toEqual([]);
    },
  );

  describe('a published post', () => {
    it.each<[string, Row, 'release' | 'target']>([
      ['date of its release', { scheduledDate: LATER }, 'release'],
      ['timezone of its release', { timezone: 'Europe/Malta' }, 'release'],
      ['date', { scheduledDate: LATER }, 'target'],
      ['timezone', { timezone: 'Europe/Malta' }, 'target'],
    ])('keeps the %s', async (_name, body, scope) => {
      const created = await createPublished();
      const before = stored();

      await expect(
        scope === 'release'
          ? world.service.update(ORG, MEMBER, created.id, body)
          : updateTarget(created, body),
      ).rejects.toThrow('A published post is locked');

      expect(stored()).toEqual(before);
    });

    it('is published again as one new scheduled post', async () => {
      const { id, post } = await createPublished(
        scheduled({
          targets: [
            dueTarget({
              caption: 'Own caption',
              settings: { replyPolicy: 'everyone' },
            }),
          ],
        }),
      );
      const before = structuredClone(post);
      const republish = () =>
        world.service.republishAt(ORG, MEMBER, id, { scheduledDate: LATER });

      const release = await republish();

      expect(release).toMatchObject({ status: ReleaseStatus.SCHEDULED });
      expect(release.id).not.toBe(id);
      expect(post).toEqual(before);
      const copy = world.rows('post')[1];
      expect(copy).toMatchObject({
        credentialId: 'cred-x',
        description: 'Own caption',
        groupId: release.id,
        scheduledDate: new Date(LATER),
        source: 'calendar-republish',
        targetExecutionState: SCHEDULED,
        targetSettings: { replyPolicy: 'everyone' },
      });
      expect(approvedPosts(world)).toContain(copy.id);
      expect(world.jobs).toEqual([]);

      // A second click asks for the same post.
      await expect(republish()).resolves.toMatchObject({ id: release.id });
      expect(world.rows('post')).toHaveLength(2);
    });
  });

  it('moves a post that is past due and was never sent', async () => {
    const { id, post } = await create();
    vi.setSystemTime(new Date('2026-07-10T00:00:00.000Z'));

    const release = await world.service.republishAt(ORG, MEMBER, id, {
      scheduledDate: LATER,
    });

    expect(release).toMatchObject({ id, status: ReleaseStatus.SCHEDULED });
    expect(world.row('postGroup', id).scheduledAt).toEqual(new Date(LATER));
    expect(world.rows('post')).toEqual([post]);
    expect(post.scheduledDate).toEqual(new Date(LATER));
    expect(approvedPosts(world)).toEqual([post.id]);
    expect(world.jobs).toEqual([]);
  });

  describe('moving a failed post to a new date', () => {
    const move = ({ id }: { id: string }) =>
      world.service.update(ORG, MEMBER, id, { scheduledDate: LATER });
    const sentWith = (columns: Row) => (created: { post: Row }) =>
      Object.assign(created.post, columns);
    const receipt = (columns: Row) => (created: { post: Row }) =>
      world.seed('postProviderPublishReceipt', {
        externalId: null,
        id: 'receipt-1',
        organizationId: ORG,
        persistedAt: null,
        postId: created.post.id,
        ...columns,
      });

    it.each<[string, (created: { id: string; post: Row }) => Promise<unknown>]>(
      [
        ['an edit of the release', move],
        [
          'an edit of the post',
          (created) => updateTarget(created, { scheduledDate: LATER }),
        ],
        [
          'publishing it again',
          ({ id }) =>
            world.service.republishAt(ORG, MEMBER, id, {
              scheduledDate: LATER,
            }),
        ],
      ],
    )('schedules the same post by %s', async (_name, act) => {
      const created = await createFailed();

      await expect(act(created)).resolves.toMatchObject({
        id: created.id,
        status: ReleaseStatus.SCHEDULED,
      });

      expect(world.rows('post')).toEqual([created.post]);
      expect(created.post).toMatchObject({
        lastAttemptAt: null,
        retryCount: 0,
        scheduledDate: new Date(LATER),
        targetExecutionState: SCHEDULED,
      });
      expect(approvedPosts(world)).toEqual([created.post.id]);
      expect(world.jobs).toEqual([]);
    });

    it.each([
      'outcome_unknown',
      'publish_outcome_unverified',
      'publish_retries_exhausted',
      'publish_validation_failed',
      'schedule_missed',
      'content_rejected',
      'duplicate_content',
      'unknown',
      null,
    ])(
      'refuses it when the error %s does not prove it was not sent',
      async (code) => {
        const created = await createFailed(code);
        const before = stored();

        await expect(move(created)).rejects.toBeInstanceOf(ConflictException);

        expect(stored()).toEqual(before);
      },
    );

    it.each<[string, (created: { post: Row }) => unknown]>([
      ['the channel accepted it', receipt({ status: ACCEPTED })],
      ['the outcome is not certain', receipt({ status: UNCERTAIN })],
      ['it is being sent', receipt({ status: ATTEMPTING })],
      [
        'a released attempt has a channel id',
        receipt({ externalId: 'sent-1', status: RELEASED }),
      ],
      [
        'a released attempt was stored as sent',
        receipt({ persistedAt: new Date(DUE), status: RELEASED }),
      ],
      ['it has a channel id', sentWith({ externalId: 'sent-1' })],
      ['it has a channel shortcode', sentWith({ externalShortcode: 'sent-1' })],
      ['it has a link', sentWith({ url: 'https://x.com/acme/status/1' })],
      ['it has a publish time', sentWith({ publishedAt: new Date(DUE) })],
      [
        'it has a publication date',
        sentWith({ publicationDate: new Date(DUE) }),
      ],
    ])('refuses it when %s', async (_name, sent) => {
      const created = await createFailed();
      sent(created);
      const before = stored();

      await expect(move(created)).rejects.toThrow(
        'Delivery could not be ruled out',
      );

      expect(stored()).toEqual(before);
    });

    it('tells the person what to do about content the channel rejected', async () => {
      await expect(
        move(await createFailed('content_rejected')),
      ).rejects.toThrow('Edit the rejected content');
    });

    it.each([
      'publish_retries_exhausted',
      'publish_validation_failed',
      'schedule_missed',
    ])(
      'schedules it after %s when the channel surely has nothing',
      async (code) => {
        const created = await createFailed(code);
        receipt({ status: RELEASED })(created);

        await move(created);

        expect(created.post.targetExecutionState).toBe(SCHEDULED);
      },
    );

    it('schedules a post the brand Policy held from the post page', async () => {
      const created = await createFailed('publish_validation_failed');
      receipt({ status: RELEASED })(created);

      await world.service.scheduleTarget(
        ORG,
        MEMBER,
        created.id,
        String(created.post.id),
        LATER,
        { source: 'post-desk' },
      );

      expect(created.post).toMatchObject({
        scheduledDate: new Date(LATER),
        targetExecutionState: SCHEDULED,
      });
      expect(approvedPosts(world)).toEqual([created.post.id]);
    });

    it('is not a new attempt when the date stays the same', async () => {
      const created = await createFailed();

      const release = await world.service.update(ORG, MEMBER, created.id, {
        scheduledDate: DUE,
      });

      expect(release.status).toBe(ReleaseStatus.FAILED);
      expect(created.post).toMatchObject({
        retryCount: 3,
        targetExecutionState: FAILED,
      });
      expect(approvedPosts(world)).toEqual([]);
    });
  });
});
