import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  BRAND,
  createTurboRunWorld,
  LATER,
  MEMBER,
  ORG,
  type TurboRunWorld,
} from '@api/services/turbo-run/turbo-run.world.testing';
import {
  ActionOrigin,
  ApiKeyScope,
  MemberRole,
  ReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const DRAFTED = new Date('2026-09-20T00:00:00.000Z');
/** What `post.updatedAt` reads when a reviewer is shown the draft. */
const SEEN = { 'post-1': DRAFTED.toISOString() };

let world: TurboRunWorld;
const post = () => world.row('post', 'post-1');
const item = () => world.reviewItem('item-1');
const platformState = () =>
  (
    world.row('agentStrategy', 'strategy-1').policies as {
      publishPolicy: {
        platformStates: {
          twitter: { approvalStreak: number; autoPublishEnabled: boolean };
        };
      };
    }
  ).publishPolicy.platformStates.twitter;

beforeEach(() => {
  world = createTurboRunWorld();
  world.seed('agentStrategy', {
    brandId: BRAND,
    config: {},
    id: 'strategy-1',
    isActive: true,
    organizationId: ORG,
    policies: {
      publishPolicy: {
        autoPublishEnabled: true,
        platformStates: {
          twitter: { approvalStreak: 4, autoPublishEnabled: false },
        },
      },
    },
  });
  world.seedPost('post-1', {
    agentStrategyId: 'strategy-1',
    createdAt: DRAFTED,
    scheduledDate: new Date(LATER),
    updatedAt: DRAFTED,
  });
  world.seedRun('run-1', [
    world.item('item-1', { postId: 'post-1', scheduledDate: LATER }),
  ]);
});

/** Lets the brand publish this agent's drafts without a person. */
const allowAutoPublish = () => {
  world.row('brand', BRAND).agentConfig = { autoPublish: { enabled: true } };
  platformState().autoPublishEnabled = true;
};
const approve = (
  options: {
    expected?: Record<string, string>;
    isAutonomous?: boolean;
    scheduledDate?: string;
  } = {},
) =>
  world.review.approveItems(
    'run-1',
    ['item-1'],
    ORG,
    MEMBER,
    options.isAutonomous,
    options.expected,
    options.scheduledDate,
  );
const rewrite = (caption = 'Rewritten caption', jobId?: string) =>
  world.review.applyRewrites(
    'run-1',
    ORG,
    MEMBER,
    new Map([['item-1', caption]]),
    new Map([['post-1', DRAFTED]]),
    jobId,
  );
const expire = (now?: Date) =>
  world.review.expireAutonomousReviewTurboRun('run-1', ORG, now);
const grants = () => world.rows('publishApproval');

describe('applying a rewrite', () => {
  it('edits the draft, withdraws its approval and waits for review again', async () => {
    allowAutoPublish();
    await approve();
    post().updatedAt = DRAFTED;

    const summary = await rewrite();

    expect(post()).toMatchObject({
      description: 'Rewritten caption',
      reviewDecision: null,
      reviewVersionPinId: null,
      targetExecutionState: TargetExecutionState.DRAFT,
    });
    expect(grants().map(({ status }) => status)).not.toContain('approved');
    expect(summary.items[0]).toMatchObject({
      caption: 'Rewritten caption',
      reviewDecision: ReviewDecision.UNSET,
    });
    expect(summary.items[0]?.versionPinId).toBeUndefined();
    expect(summary.items[0]?.publishApproval).toBeUndefined();
    expect(item().reviewEvents).toEqual([
      expect.objectContaining({ decision: ReviewDecision.APPROVED }),
      expect.objectContaining({
        decision: ReviewDecision.REQUEST_CHANGES,
        reviewerId: MEMBER,
      }),
    ]);
    expect(world.row('turboRunItem', 'item-1').reviewDecision).toBeNull();
    // An edited draft ends the platform's run of clean approvals.
    expect(platformState()).toMatchObject({
      approvalStreak: 0,
      autoPublishEnabled: false,
    });
  });

  it('records the rewrite job on the review event', async () => {
    await rewrite('New', 'job-1');

    expect(item().reviewEvents).toEqual([
      expect.objectContaining({
        feedback: 'Content rewritten',
        rewriteJobId: 'job-1',
      }),
    ]);
  });

  it('is not put off by other changes to the run', async () => {
    world.row('turboRun', 'run-1').updatedAt = new Date();

    await rewrite('New');

    expect(item().caption).toBe('New');
  });

  it.each([
    [
      'the item was rejected meanwhile',
      () => {
        Object.assign(world.row('turboRunItem', 'item-1'), {
          data: { ...item(), status: TurboRunItemStatus.SKIPPED },
        });
      },
    ],
    ['the post changed meanwhile', () => (post().updatedAt = new Date())],
    ['the post is gone', () => (post().isDeleted = true)],
    [
      'the post moved on while it was rewritten',
      () => {
        world.world.onQuery = (statement, args) => {
          const data = args.data as Record<string, unknown> | undefined;
          if (statement === 'post.updateMany' && data?.description)
            post().updatedAt = new Date(0);
        };
      },
    ],
  ])('refuses with a conflict when %s', async (_label, arrange) => {
    arrange();

    await expect(rewrite()).rejects.toThrow(ConflictException);

    expect(post().description).toBe('Caption');
    expect(item().caption).toBe('Caption');
    expect(platformState().approvalStreak).toBe(4);
  });
});

describe('expiring a draft nobody reviewed', () => {
  it('cancels it and tells the owner, without ever granting a publish', async () => {
    expect(await expire()).toEqual(['post-1']);

    expect(world.statements.indexOf('tx:turboRun.findFirst')).toBe(0);
    expect(grants()).toEqual([]);
    expect(post()).toMatchObject({
      isDeleted: true,
      targetExecutionState: TargetExecutionState.CANCELLED,
    });
    expect(item()).toMatchObject({
      reviewDecision: ReviewDecision.REJECTED,
      reviewFeedback: expect.stringContaining('expired'),
      status: TurboRunItemStatus.SKIPPED,
    });
    expect(world.rows('activity').map(({ entityId }) => entityId)).toContain(
      'post-1',
    );
    expect(world.rows('notificationDelivery').length).toBeGreaterThan(0);
  });

  it('leaves a draft no agent or persona wrote', async () => {
    post().agentStrategyId = null;

    expect(await expire()).toEqual([]);
    expect(post().targetExecutionState).toBe(TargetExecutionState.DRAFT);
  });

  it.each([
    ['a week when the strategy sets nothing', undefined, 168],
    ['as long as the strategy allows', 24, 24],
  ])('waits %s', async (_label, configured, allowed) => {
    const policies = world.row('agentStrategy', 'strategy-1').policies as {
      publishPolicy: Record<string, unknown>;
    };
    policies.publishPolicy.reviewTimeoutHours = configured;
    const hoursLater = (hours: number) =>
      new Date(DRAFTED.getTime() + hours * 3_600_000);

    expect(await expire(hoursLater(allowed - 1))).toEqual([]);
    expect(post().isDeleted).toBe(false);
    expect(await expire(hoursLater(allowed))).toEqual(['post-1']);
  });

  it.each([
    ['a decided item', () => (item().reviewDecision = 'approved')],
    ['a decided post', () => (post().reviewDecision = 'APPROVED')],
  ])('leaves %s', async (_label, arrange) => {
    arrange();

    expect(await expire()).toEqual([]);
    expect(post().isDeleted).toBe(false);
  });

  it('makes an approval that arrives after it grant nothing', async () => {
    await Promise.all([expire(), approve()]);

    expect(grants()).toEqual([]);
    expect(post().targetExecutionState).toBe(TargetExecutionState.CANCELLED);
  });

  it('cannot undo an approval that got there first, which grants once', async () => {
    await Promise.all([approve(), expire()]);
    await approve();

    expect(grants()).toHaveLength(1);
    expect(platformState().approvalStreak).toBe(5);
    expect(post().targetExecutionState).toBe(TargetExecutionState.SCHEDULED);
  });
});

describe('a decision made from a message', () => {
  const reject = (expected: Record<string, string>) =>
    world.review.rejectItems(
      'run-1',
      ['item-1'],
      ORG,
      undefined,
      MEMBER,
      expected,
    );
  const untouched = () => {
    expect(grants()).toEqual([]);
    expect(post().targetExecutionState).toBe(TargetExecutionState.DRAFT);
    expect(item().reviewDecision).toBeUndefined();
  };

  it('refuses a selection naming an item the reviewer was not shown', async () => {
    const expected = { 'post-1': DRAFTED.toISOString() };

    await expect(
      world.review.approveItems(
        'run-1',
        ['item-1', 'missing'],
        ORG,
        MEMBER,
        false,
        expected,
      ),
    ).rejects.toThrow('no longer refers');
    untouched();
  });

  it('refuses an older version of the draft', async () => {
    const expected = { 'post-1': '2026-09-19T00:00:00.000Z' };

    await expect(approve({ expected })).rejects.toThrow('older draft version');
    await expect(reject(expected)).rejects.toThrow('older draft version');
    untouched();
  });

  it.each([
    ['another post', () => {}, { 'original-post': DRAFTED.toISOString() }],
    ['an item with no post', () => delete item().postId, SEEN],
  ])('refuses one that now points at %s', async (_label, arrange, expected) => {
    arrange();

    await expect(approve({ expected })).rejects.toThrow('expected draft');
    await expect(reject(expected)).rejects.toThrow('expected draft');
    untouched();
  });

  it('applies to the version the reviewer saw', async () => {
    await approve({ expected: SEEN });

    expect(post().targetExecutionState).toBe(TargetExecutionState.SCHEDULED);
  });
});

describe('who may approve', () => {
  const OTHER = 'user-other';
  const approveAs = (role: MemberRole) => {
    world.seed('role', { id: 'role-other', key: role });
    world.seed('user', { handle: 'grace', id: OTHER });
    world.seed('member', {
      id: 'member-other',
      isActive: true,
      organizationId: ORG,
      roleId: 'role-other',
      userId: OTHER,
    });
    return world.review.approveItems('run-1', ['item-1'], ORG, OTHER);
  };
  const approveThroughKey = (scopes: ApiKeyScope[]) => {
    world.seed('apiKey', {
      id: 'key-1',
      isRevoked: false,
      organizationId: ORG,
      scopes,
      userId: MEMBER,
    });
    return runWithActionOrigin(
      { actorUserId: MEMBER, apiKeyId: 'key-1', origin: ActionOrigin.API },
      () => approve(),
    );
  };
  const expectWaiting = () => {
    expect(item().reviewDecision ?? ReviewDecision.UNSET).toBe(
      ReviewDecision.UNSET,
    );
    expect(post().targetExecutionState).toBe(TargetExecutionState.DRAFT);
    expect(grants()).toEqual([]);
  };

  it.each([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR])(
    'lets a member with role %s approve, also their own post',
    async (role) => {
      post().userId = OTHER;

      await approveAs(role);

      expect(item().reviewDecision).toBe(ReviewDecision.APPROVED);
      expect(grants()).toHaveLength(1);
    },
  );

  it.each([MemberRole.USER, MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'refuses a member with role %s and leaves the post waiting',
    async (role) => {
      await expect(approveAs(role)).rejects.toThrow(
        'Your role cannot approve posts',
      );

      expectWaiting();
    },
  );

  it('refuses an API key without the approve permission', async () => {
    await expect(
      approveThroughKey([ApiKeyScope.POSTS_PUBLISH]),
    ).rejects.toThrow('this API key may not approve posts');

    expectWaiting();
  });

  it('takes an API key that may approve', async () => {
    await approveThroughKey([ApiKeyScope.POSTS_APPROVE]);

    expect(item().reviewDecision).toBe(ReviewDecision.APPROVED);
  });
});

describe('approving without a person', () => {
  const unattended = () => approve({ isAutonomous: true });

  it('is refused unless the brand policy permits it', async () => {
    await expect(unattended()).rejects.toThrow('explicit policy');

    expect(grants()).toEqual([]);
    expect(post().targetExecutionState).toBe(TargetExecutionState.DRAFT);
  });

  it.each([
    ['a destination', () => (post().credentialId = null)],
    ['a schedule', () => delete item().scheduledDate],
  ])('is refused without %s', async (_label, arrange) => {
    allowAutoPublish();
    arrange();

    await expect(unattended()).rejects.toThrow('explicit policy');
    expect(grants()).toEqual([]);
  });

  it('decides again inside the transaction that schedules the post', async () => {
    allowAutoPublish();

    await unattended();

    // The first reading is the judge's, before any lock is held (#7458).
    const reads = world.statements.filter((statement) =>
      statement.endsWith('agentStrategy.findFirst'),
    );
    expect(reads[0]).toBe('agentStrategy.findFirst');
    expect(reads).toContain('tx:agentStrategy.findFirst');
    expect(grants()).toHaveLength(1);
    expect(post().targetExecutionState).toBe(TargetExecutionState.SCHEDULED);
  });

  it('refuses when the permission is withdrawn before the transaction', async () => {
    allowAutoPublish();
    world.world.onReviewLock = () => {
      world.row('brand', BRAND).agentConfig = {};
    };

    await expect(unattended()).rejects.toThrow('explicit policy');
    expect(grants()).toEqual([]);
  });

  it("does not count toward the platform's human approvals", async () => {
    allowAutoPublish();

    await unattended();

    expect(platformState().approvalStreak).toBe(4);
  });
});

describe('approving a draft whose planned time has passed', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000);
  const planned = (minutes: number) => {
    item().scheduledDate = minutesAgo(minutes).toISOString();
    post().scheduledDate = minutesAgo(minutes);
  };

  it('is refused without a new date, and schedules nothing', async () => {
    planned(90);

    await expect(approve()).rejects.toThrow(
      'The planned time of this draft has passed.',
    );
    expect(grants()).toEqual([]);
    expect(item().reviewDecision).toBeUndefined();
  });

  it('moves the post and its thread to the new date before approving', async () => {
    planned(90);
    world.seedPost('reply', { parentId: 'post-1' });

    await approve({ scheduledDate: '2099-10-01T09:00:00+02:00' });

    const moved = new Date('2099-10-01T07:00:00.000Z');
    expect(post()).toMatchObject({
      scheduledDate: moved,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    expect(world.row('post', 'reply').scheduledDate).toEqual(moved);
    expect(item().scheduledDate).toBe(moved.toISOString());
    expect(grants()).toHaveLength(1);
  });

  it('refuses a new date that has passed as well', async () => {
    await expect(
      approve({ scheduledDate: minutesAgo(90).toISOString() }),
    ).rejects.toThrow('Pick a date that has not passed yet.');
    expect(post().scheduledDate).toEqual(new Date(LATER));
  });

  it('goes by the post when it was moved after the draft was written', async () => {
    item().scheduledDate = minutesAgo(90).toISOString();

    await approve();

    expect(post().targetExecutionState).toBe(TargetExecutionState.SCHEDULED);
  });

  it('accepts a draft that came due while it was being decided', async () => {
    planned(1);

    await approve();

    expect(item().reviewDecision).toBe(ReviewDecision.APPROVED);
  });
});
