import { tikTokWarmupSignals } from '@api/collections/credentials/services/tiktok-booking-audience.testing';
import {
  createInMemoryPrisma,
  type Row,
} from '@api/shared/testing/in-memory-tables';
import {
  CredentialPlatform,
  PostCategory,
  PostFrequency,
  ReleaseStatus,
  TargetExecutionState,
} from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import {
  createApprovals,
  createPostTables,
} from '@workers/services/recurring-posts.testing';
import { ReleaseRecurrenceMaterializerService } from '@workers/services/release-recurrence-materializer.service';

const ORG = 'org-1';
const DAILY = { frequency: PostFrequency.DAILY, interval: 1, maxRepeats: 2 };

/** One published release with a target and its reply, on in-memory tables. */
function createWorld(group: Row = {}, target: Row = {}) {
  const tables = createPostTables();
  const approvals = createApprovals(tables);
  const world = { onQuery: (_statement: string): void => {} };
  const prisma = createInMemoryPrisma(tables, {
    onQuery: (statement) => world.onQuery(statement),
  }) as object;
  const release = tables.insert('postGroup', {
    attachments: [{ body: 'First comment', kind: 'comment' }],
    baseContent: 'Evergreen release',
    brandId: 'brand-1',
    campaignId: 'campaign-1',
    id: 'release-1',
    media: [{ assetId: 'asset-1' }],
    organizationId: ORG,
    ownerId: 'user-1',
    recurrence: DAILY,
    scheduledAt: new Date('2026-07-20T09:00:00.000Z'),
    timezone: 'UTC',
    title: 'Evergreen release',
    ...group,
  });
  const addPost = (columns: Row, asset: string) => {
    const post = tables.insert('post', {
      agentStrategyId: 'strategy-1',
      agentThreadId: 'thread-1',
      brandId: 'brand-1',
      campaignId: 'campaign-1',
      category: PostCategory.TEXT,
      credentialId: 'credential-1',
      description: 'Evergreen release',
      groupId: 'release-1',
      order: 0,
      organizationId: ORG,
      originalPostId: null,
      parentId: null,
      platform: CredentialPlatform.TWITTER,
      targetExecutionState: TargetExecutionState.PUBLISHED,
      targetSettings: { audience: 'public' },
      timezone: 'UTC',
      userId: 'user-1',
      workflowExecutionId: 'agent-run-1',
      ...columns,
    });
    tables.insert('postIngredient', {
      ingredientId: asset,
      position: 0,
      postId: post.id,
    });
    return post;
  };
  const source = addPost(
    {
      id: 'target-1',
      scheduledDate: new Date('2026-07-20T09:15:00.000Z'),
      ...target,
    },
    'asset-1',
  );
  addPost(
    {
      description: 'First comment',
      id: 'reply-1',
      parentId: 'target-1',
      scheduledDate: new Date('2026-07-20T09:20:00.000Z'),
    },
    'asset-2',
  );
  const service = new ReleaseRecurrenceMaterializerService(
    asPrismaService(prisma),
    createMockLogger(),
    {
      createForCurrentPost: approvals.approve,
      readApproverId: approvals.readApprover,
    } as never,
    { refreshForPosts: async () => {} },
  );
  const scope = { groupId: 'release-1', organizationId: ORG };
  return Object.assign(world, {
    addPost,
    approvals,
    isDue: (input = scope) => service.shouldMaterialize(input),
    mediaOf: (postId: unknown) =>
      tables
        .table('postIngredient')
        .filter((link) => link.postId === postId)
        .map((link) => link.ingredientId),
    /** The release the run added; undefined when it added none. */
    next: () => tables.table('postGroup').at(1),
    newPosts: () =>
      tables
        .table('post')
        .filter((post) => post.groupId === tables.table('postGroup').at(1)?.id),
    release,
    run: (input = scope) =>
      service.materializeNext({ ...input, workflowExecutionId: 'execution-2' }),
    source,
    tables,
  });
}

describe('ReleaseRecurrenceMaterializerService', () => {
  it('stores a repeat its TikTok account may not send as failed, with the reason', async () => {
    const world = createWorld(
      {},
      {
        category: PostCategory.VIDEO,
        platform: CredentialPlatform.TIKTOK,
        targetSettings: { musicUsageAccepted: true, privacyLevel: 'public' },
        targetValidationState: 'valid',
      },
    );
    world.tables.insert('credential', {
      id: 'credential-1',
      organizationId: ORG,
      warmupSignals: tikTokWarmupSignals('credential-1', ['SELF_ONLY']),
    });

    await world.run();

    expect(world.newPosts()[0]).toMatchObject({
      targetError: {
        message: expect.stringContaining('It allows: Only me.'),
      },
      targetExecutionState: TargetExecutionState.FAILED,
      targetValidationIssues: [expect.stringContaining('It allows: Only me.')],
      targetValidationState: 'invalid',
    });
  });

  it('stores the next release with its target, reply, media and approval', async () => {
    const world = createWorld();

    const result = await world.run();

    const next = world.next();
    expect(result).toEqual({ occurrenceId: next?.id, status: 'created' });
    expect(next).toMatchObject({
      attachments: [{ body: 'First comment', kind: 'comment' }],
      brandId: 'brand-1',
      campaignId: 'campaign-1',
      media: [{ assetId: 'asset-1' }],
      organizationId: ORG,
      ownerId: 'user-1',
      recurrence: {
        ...DAILY,
        isExhausted: false,
        nextRunAt: '2026-07-22T09:00:00.000Z',
        parentReleaseId: 'release-1',
        repeatCount: 1,
      },
      scheduledAt: new Date('2026-07-21T09:00:00.000Z'),
      status: ReleaseStatus.SCHEDULED,
      timezone: 'UTC',
    });
    expect(world.release.recurrence).toMatchObject({
      isExhausted: false,
      nextRunAt: '2026-07-21T09:00:00.000Z',
      parentReleaseId: null,
      repeatCount: 0,
    });

    const [target, reply] = world.newPosts();
    expect(target).toMatchObject({
      agentThreadId: 'thread-1',
      campaignId: 'campaign-1',
      originalPostId: 'target-1',
      scheduledDate: new Date('2026-07-21T09:15:00.000Z'),
      targetExecutionState: TargetExecutionState.SCHEDULED,
      targetSettings: { audience: 'public' },
      workflowExecutionId: 'execution-2',
    });
    expect(reply).toMatchObject({
      campaignId: 'campaign-1',
      description: 'First comment',
      originalPostId: 'reply-1',
      parentId: target.id,
      scheduledDate: new Date('2026-07-21T09:20:00.000Z'),
    });
    expect(world.mediaOf(target.id)).toEqual(['asset-1']);
    expect(world.mediaOf(reply.id)).toEqual(['asset-2']);
    expect(world.tables.table('publishApproval')).toEqual([
      expect.objectContaining({
        actorUserId: 'user-1',
        mode: 'scheduled',
        organizationId: ORG,
        postId: target.id,
      }),
    ]);
  });

  it('approves an occurrence in the name of whoever approved its source', async () => {
    const world = createWorld();
    world.tables.insert('publishApproval', {
      actorUserId: 'approver-1',
      organizationId: ORG,
      postId: 'target-1',
    });

    await world.run();

    expect(world.tables.table('publishApproval').at(-1)).toMatchObject({
      actorUserId: 'approver-1',
      postId: world.newPosts()[0].id,
    });
  });

  it.each([
    {
      // 02:30 does not exist in New York on 2026-03-08: the post runs at
      // 03:00, and the occurrence after it is back on 02:30.
      name: 'moves an occurrence out of a daylight saving gap',
      group: {
        recurrence: { ...DAILY, maxRepeats: 5 },
        scheduledAt: new Date('2026-03-07T07:30:00.000Z'),
        timezone: 'America/New_York',
      },
      anchorAt: '2026-03-07T07:30:00.000Z',
      nextRunAt: '2026-03-09T06:30:00.000Z',
      scheduledAt: '2026-03-08T07:00:00.000Z',
    },
    {
      name: 'continues on the series own time after an occurrence was moved',
      group: {
        recurrence: {
          ...DAILY,
          anchorAt: '2026-03-07T07:30:00.000Z',
          maxRepeats: 5,
          parentReleaseId: 'release-0',
          repeatCount: 1,
        },
        scheduledAt: new Date('2026-03-08T07:00:00.000Z'),
        timezone: 'America/New_York',
      },
      anchorAt: '2026-03-07T07:30:00.000Z',
      nextRunAt: '2026-03-10T06:30:00.000Z',
      scheduledAt: '2026-03-09T06:30:00.000Z',
    },
    {
      // 23:00 does not exist in Greenland on 2025-03-29, so that day's post ran
      // at 00:00 on the 30th. The 30th still has its own post at 23:00.
      name: 'does not skip a day after a gap moved a post to the next date',
      group: {
        recurrence: {
          ...DAILY,
          anchorAt: '2025-03-29T01:00:00.000Z',
          maxRepeats: 5,
          parentReleaseId: 'release-0',
          repeatCount: 1,
        },
        scheduledAt: new Date('2025-03-30T01:00:00.000Z'),
        timezone: 'America/Godthab',
      },
      anchorAt: '2025-03-29T01:00:00.000Z',
      nextRunAt: '2025-04-01T00:00:00.000Z',
      scheduledAt: '2025-03-31T00:00:00.000Z',
    },
  ])('$name', async ({ anchorAt, group, nextRunAt, scheduledAt }) => {
    const world = createWorld(group);

    await world.run();

    expect(world.next()).toMatchObject({
      recurrence: { anchorAt, nextRunAt },
      scheduledAt: new Date(scheduledAt),
    });
  });

  it('adds one release when the same run is delivered twice', async () => {
    const world = createWorld();

    const first = await world.run();
    const second = await world.run();

    expect(second).toEqual({ ...first, status: 'reused' });
    expect(world.tables.table('postGroup')).toHaveLength(2);
    expect(world.newPosts()).toHaveLength(2);
    expect(world.tables.table('publishApproval')).toHaveLength(1);
  });

  it.each([
    ['its repeats are used up', { ...DAILY, maxRepeats: 1, repeatCount: 1 }],
    [
      'its end date has passed',
      {
        endDate: '2026-07-20T09:00:00.000Z',
        frequency: PostFrequency.DAILY,
        interval: 1,
      },
    ],
  ])('closes the series when %s', async (_, recurrence) => {
    const world = createWorld({ recurrence });

    await expect(world.run()).resolves.toEqual({ status: 'exhausted' });

    expect(world.release.recurrence).toMatchObject({
      isExhausted: true,
      nextRunAt: null,
    });
    expect(world.next()).toBeUndefined();
    await expect(world.isDue()).resolves.toBe(false);
  });

  it('tries again after a database conflict and stores one release', async () => {
    const world = createWorld();
    let conflicts = 1;
    world.onQuery = (statement) => {
      if (statement === 'post.create' && conflicts-- > 0)
        throw Object.assign(new Error('write conflict'), { code: 'P2034' });
    };

    await expect(world.run()).resolves.toMatchObject({ status: 'created' });

    expect(world.tables.table('postGroup')).toHaveLength(2);
    expect(world.newPosts()).toHaveLength(2);
  });

  it('stores nothing at all when an approval cannot be saved', async () => {
    const world = createWorld();
    world.approvals.onApprove = () => {
      throw new Error('approval persistence failed');
    };

    await expect(world.run()).rejects.toThrow('approval persistence failed');

    expect(world.tables.table('postGroup')).toEqual([world.release]);
    expect(world.tables.table('post')).toHaveLength(2);
    expect(world.release.recurrence).toEqual(DAILY);
  });

  it('never copies a YouTube target, which a member must approve each time', async () => {
    const world = createWorld();
    world.addPost(
      { id: 'video-1', platform: CredentialPlatform.YOUTUBE },
      'asset-3',
    );

    await world.run();

    expect(world.newPosts().map((post) => post.platform)).toEqual([
      CredentialPlatform.TWITTER,
      CredentialPlatform.TWITTER,
    ]);
  });

  it.each([
    ['published', {}, {}, true],
    ['paused', { recurrence: { ...DAILY, isPaused: true } }, {}, false],
    ['used up', { recurrence: { ...DAILY, isExhausted: true } }, {}, false],
    ['not recurring', { recurrence: null }, {}, false],
    ['deleted', { isDeleted: true }, {}, false],
    ['of another organization', { organizationId: 'org-2' }, {}, false],
    [
      'still publishing',
      {},
      { targetExecutionState: TargetExecutionState.PUBLISHING },
      false,
    ],
  ])('a release that is %s is due', async (_, group, target, isDue) => {
    await expect(createWorld(group, target).isDue()).resolves.toBe(isDue);
  });

  it.each([
    ['paused', { recurrence: { ...DAILY, isPaused: true } }],
    ['deleted', { isDeleted: true }],
    ['given to another organization', { organizationId: 'org-2' }],
  ])('adds nothing to a release %s after the check', async (_, change) => {
    const world = createWorld();
    await expect(world.isDue()).resolves.toBe(true);
    Object.assign(world.release, change);

    await expect(world.run()).resolves.toEqual({ status: 'not_applicable' });

    expect(world.next()).toBeUndefined();
  });
});
