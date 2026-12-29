import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { assertMayApprovePosts } from '@api/publish-approvals/publish-approval-permission';
import { AutonomousPublishPolicyService } from '@api/services/autonomous-publishing/autonomous-publish-policy.service';
import { buildAgentReviewActivity } from '@api/services/notifications/workflow-notifications/workflow-outcome-activity';
import type { TurboRunItemFull } from '@api/services/turbo-run/turbo-run.types';
import { TurboRunReviewService } from '@api/services/turbo-run/turbo-run-review.service';
import {
  ActionOrigin,
  AgentPublishDecision,
  ApiKeyScope,
  ContentFormat,
  MemberRole,
  PersistedReviewDecision,
  ReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import type { ITurboRunSummary } from '@genfeedai/contracts/interfaces';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

const reviewActivity = { key: 'agent-review-expired' };
vi.mock(
  '@api/services/notifications/workflow-notifications/workflow-outcome-activity',
  () => ({
    buildAgentReviewActivity: vi.fn(async () => reviewActivity),
  }),
);

function fixture() {
  let item: TurboRunItemFull = {
    id: 'item-1',
    postId: 'post-1',
    caption: 'Caption',
    format: ContentFormat.IMAGE,
    platform: 'instagram',
    status: TurboRunItemStatus.COMPLETED,
    reviewDecision: ReviewDecision.UNSET as ReviewDecision,
    scheduledDate: '2099-09-24T15:00:00.000Z',
  };
  let post = {
    id: 'post-1',
    brandId: 'brand-1',
    platform: 'instagram',
    updatedAt: new Date('2026-09-20T00:00:00Z'),
    agentStrategyId: 'strategy-1',
    credentialId: 'credential-1',
    targetExecutionState: TargetExecutionState.DRAFT,
    isDeleted: false,
    reviewDecision: null as string | null,
    scheduledDate: null as Date | null,
    createdAt: new Date('2026-09-20T00:00:00Z'),
  };
  const calls: string[] = [];
  let turboRunUpdatedAt = new Date('2026-09-20T00:00:00Z');
  const turboRun = () => ({
    id: 'run-1',
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
    config: {},
    items: [{ ...item }],
    status: TurboRunStatus.COMPLETED,
    updatedAt: turboRunUpdatedAt,
  });
  const tx = {
    $queryRaw: vi.fn(async () => {
      calls.push('lock');
      return [{ id: 'run-1' }];
    }),
    turboRun: {
      findFirst: vi.fn(async () => {
        calls.push('read');
        return turboRun();
      }),
      updateMany: vi.fn(async ({ data }) => {
        item = data.items[0];
        return { count: 1 };
      }),
    },
    turboRunItem: { upsert: vi.fn() },
    agentStrategy: {
      findFirst: vi.fn().mockResolvedValue({
        isActive: true,
        config: {},
        policies: {
          publishPolicy: {
            autoPublishEnabled: true,
            platformStates: {
              instagram: { approvalStreak: 4, autoPublishEnabled: true },
            },
          },
        },
      }),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    brand: { findFirst: vi.fn().mockResolvedValue({ agentConfig: {} }) },
    agentPublishAudit: { create: vi.fn() },
    post: {
      findFirst: vi.fn(async () => (post.isDeleted ? null : { ...post })),
      findMany: vi.fn(async () => [{ ...post }]),
      updateMany: vi.fn(async () => ({ count: 1 })),
    },
  };
  // Transactions queue like the database's run row lock; concurrent review calls must reload after their predecessor commits.
  let tail = Promise.resolve();
  const prisma = {
    // The pre-transaction read that warms the Policy judge.
    turboRun: { findFirst: vi.fn(async () => turboRun()) },
    $transaction: <T>(fn: (client: typeof tx) => Promise<T>) => {
      const result = tail.then(() => fn(tx));
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  const people = {
    keyScopes: [] as string[],
    role: MemberRole.CREATOR as MemberRole,
  };
  const approvals = {
    // The real rule, on one member and one API key.
    assertMayApprovePosts: (actor: {
      actorUserId: string;
      organizationId: string;
    }) =>
      assertMayApprovePosts(
        {
          apiKey: { findFirst: async () => ({ scopes: people.keyScopes }) },
          member: {
            findFirst: async ({
              where,
            }: {
              where: { role: { key: { in: string[] } } };
            }) =>
              where.role.key.in.includes(people.role)
                ? { id: 'member-1' }
                : null,
          },
          organization: { findFirst: async () => null },
        } as unknown as Parameters<typeof assertMayApprovePosts>[0],
        actor,
      ),
    createForCurrentPost: vi.fn(async () => ({
      id: 'grant-1',
      artifactVersionPinId: 'pin-1',
    })),
    invalidatePost: vi.fn(
      async (
        _org: string,
        _id: string,
        _reason: string,
        _actor?: string,
        _tx?: unknown,
      ) => {},
    ),
  };
  const lifecycle = {
    transition: vi.fn(async ({ nextState, mutation }, client) => {
      expect(client).toBe(tx);
      post = { ...post, ...mutation, targetExecutionState: nextState };
      return { kind: 'transitioned', target: post };
    }),
  };
  const policy = {
    assessPostMediaReasons: vi.fn().mockResolvedValue([]),
    recordReviewDecision: vi.fn(),
    resolveReviewTimeoutHours: vi.fn(async () => 24),
    resolveForPost: vi.fn(async () => ({
      reviewTimeoutHours: 24,
      result: { decision: AgentPublishDecision.DENIED },
    })),
  };
  const activityRecorder = { recordInTransaction: vi.fn() };
  const service = new TurboRunReviewService(
    prisma as unknown as ConstructorParameters<typeof TurboRunReviewService>[0],
    { log: vi.fn() } as unknown as ConstructorParameters<
      typeof TurboRunReviewService
    >[1],
    {} as unknown as ConstructorParameters<typeof TurboRunReviewService>[2],
    lifecycle as unknown as ConstructorParameters<
      typeof TurboRunReviewService
    >[3],
    approvals as unknown as ConstructorParameters<
      typeof TurboRunReviewService
    >[4],
    {
      toTurboRunSummary: async (row: unknown) => row,
    } as unknown as ConstructorParameters<typeof TurboRunReviewService>[5],
    policy as unknown as ConstructorParameters<typeof TurboRunReviewService>[6],
    activityRecorder as unknown as ConstructorParameters<
      typeof TurboRunReviewService
    >[7],
    {
      assertActive: vi.fn(),
      run: vi.fn(
        async (
          _ids: string[],
          _org: string,
          operation: () => Promise<unknown>,
        ) => operation(),
      ),
    } as never,
  );
  return {
    activityRecorder,
    service,
    updateUnrelatedTurboRun: () => {
      turboRunUpdatedAt = new Date('2026-09-27T00:00:00Z');
    },
    tx,
    people,
    approvals,
    lifecycle,
    policy,
    calls,
    current: () => ({ item, post }),
  };
}

describe('who may approve in Approvals', () => {
  const approve = (f: ReturnType<typeof fixture>) =>
    f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1');
  const throughKey = (f: ReturnType<typeof fixture>, scope: ApiKeyScope) => {
    f.people.keyScopes = [scope];
    return runWithActionOrigin(
      { actorUserId: 'user-1', apiKeyId: 'key-1', origin: ActionOrigin.API },
      () => approve(f),
    );
  };

  it.each([MemberRole.OWNER, MemberRole.ADMIN, MemberRole.CREATOR])(
    'approves for role %s',
    async (role) => {
      const f = fixture();
      f.people.role = role;
      await approve(f);
      expect(f.current().item.reviewDecision).toBe(ReviewDecision.APPROVED);
    },
  );

  it.each([MemberRole.USER, MemberRole.ANALYTICS, MemberRole.SUPPORT])(
    'refuses role %s and leaves the post waiting',
    async (role) => {
      const f = fixture();
      f.people.role = role;
      await expect(approve(f)).rejects.toThrow(
        'Your role cannot approve posts',
      );
      expect(f.current().item.reviewDecision).toBe(ReviewDecision.UNSET);
      expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    },
  );

  it('takes an API key only when it may approve', async () => {
    const f = fixture();
    await expect(throughKey(f, ApiKeyScope.POSTS_PUBLISH)).rejects.toThrow(
      'this API key may not approve posts',
    );
    expect(f.current().item.reviewDecision).toBe(ReviewDecision.UNSET);
    await throughKey(f, ApiKeyScope.POSTS_APPROVE);
    expect(f.current().item.reviewDecision).toBe(ReviewDecision.APPROVED);
  });
});

describe('Autonomous review transaction boundary', () => {
  it('applies rewrites as edits, invalidates approval, and leaves publication in draft', async () => {
    const f = fixture();
    vi.spyOn(f.service, 'getTurboRun').mockResolvedValue({
      id: 'run-1',
      items: [],
    } as unknown as ITurboRunSummary);
    f.current().item.reviewDecision = ReviewDecision.APPROVED;
    f.current().post.reviewDecision = PersistedReviewDecision.APPROVED;
    const realPolicy = new AutonomousPublishPolicyService(
      asPrismaService(f.tx),
      f.activityRecorder as unknown as ConstructorParameters<
        typeof AutonomousPublishPolicyService
      >[1],
    );
    f.policy.recordReviewDecision.mockImplementation((input, transaction) =>
      realPolicy.recordReviewDecision(input, transaction),
    );
    const expectedDate = new Date('2026-09-20T00:00:00Z');
    await f.service.applyRewrites(
      'run-1',
      'org-1',
      'user-1',
      new Map([['item-1', 'Rewritten caption']]),
      new Map([['post-1', expectedDate]]),
    );
    expect(f.current().item.caption).toBe('Rewritten caption');
    expect(f.current().item.reviewDecision).toBe(ReviewDecision.UNSET);
    expect(f.current().post.reviewDecision).toBeNull();
    expect(f.tx.turboRunItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ reviewDecision: null }),
      }),
    );
    expect(f.tx.agentStrategy.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          policies: expect.objectContaining({
            publishPolicy: expect.objectContaining({
              platformStates: expect.objectContaining({
                instagram: expect.objectContaining({
                  approvalStreak: 0,
                  autoPublishEnabled: false,
                }),
              }),
            }),
          }),
        }),
      }),
    );
    expect(f.current().item.reviewEvents).toEqual([
      expect.objectContaining({
        decision: ReviewDecision.REQUEST_CHANGES,
        reviewerId: 'user-1',
      }),
    ]);
    expect(f.policy.recordReviewDecision).toHaveBeenCalledWith(
      expect.objectContaining({
        hasRewriteHistory: true,
        decision: ReviewDecision.REQUEST_CHANGES,
      }),
      f.tx,
    );
    expect(f.approvals.invalidatePost).toHaveBeenCalledWith(
      'org-1',
      'post-1',
      'Content rewritten',
      'user-1',
      f.tx,
    );
    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    expect(f.lifecycle.transition).toHaveBeenCalledWith(
      expect.objectContaining({
        nextState: TargetExecutionState.DRAFT,
        mutation: expect.objectContaining({ description: 'Rewritten caption' }),
      }),
      f.tx,
    );
  });

  it('allows unrelated run updates after the post snapshot', async () => {
    const f = fixture();
    vi.spyOn(f.service, 'getTurboRun').mockResolvedValue({
      id: 'run-1',
      items: [],
    } as unknown as ITurboRunSummary);
    const versions = new Map([['post-1', f.current().post.updatedAt]]);
    f.updateUnrelatedTurboRun();
    await expect(
      f.service.applyRewrites(
        'run-1',
        'org-1',
        'user-1',
        new Map([['item-1', 'New']]),
        versions,
      ),
    ).resolves.toMatchObject({ id: 'run-1' });
    expect(f.current().item.caption).toBe('New');
    expect(f.tx.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it('records the rewrite job on the review event in the apply transaction', async () => {
    const f = fixture();
    vi.spyOn(f.service, 'getTurboRun').mockResolvedValue({
      id: 'run-1',
      items: [],
    } as unknown as ITurboRunSummary);

    await f.service.applyRewrites(
      'run-1',
      'org-1',
      'user-1',
      new Map([['item-1', 'New']]),
      new Map([['post-1', f.current().post.updatedAt]]),
      'job-1',
    );

    expect(f.current().item.reviewEvents?.at(-1)).toMatchObject({
      feedback: 'Content rewritten',
      rewriteJobId: 'job-1',
    });
    expect(f.tx.turboRunItem.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          data: expect.objectContaining({
            reviewEvents: expect.arrayContaining([
              expect.objectContaining({ rewriteJobId: 'job-1' }),
            ]),
          }),
        }),
      }),
    );
  });

  it('rejects a rewrite when rejection skips the item before the apply lock', async () => {
    const f = fixture();
    const versions = new Map([['post-1', f.current().post.updatedAt]]);
    f.current().item.status = TurboRunItemStatus.SKIPPED;
    f.current().item.reviewDecision = ReviewDecision.REJECTED;
    await expect(
      f.service.applyRewrites(
        'run-1',
        'org-1',
        'user-1',
        new Map([['item-1', 'New']]),
        versions,
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(f.current().item.caption).toBe('Caption');
    expect(f.lifecycle.transition).not.toHaveBeenCalled();
    expect(f.tx.turboRun.updateMany).not.toHaveBeenCalled();
    expect(f.approvals.invalidatePost).not.toHaveBeenCalled();
  });

  it('allows an intentional rewrite of an approved completed item', async () => {
    const f = fixture();
    f.current().item.reviewDecision = ReviewDecision.APPROVED;
    vi.spyOn(f.service, 'getTurboRun').mockResolvedValue({
      id: 'run-1',
      items: [],
    } as unknown as ITurboRunSummary);
    await f.service.applyRewrites(
      'run-1',
      'org-1',
      'user-1',
      new Map([['item-1', 'New']]),
      new Map([['post-1', f.current().post.updatedAt]]),
    );
    expect(f.current().item.caption).toBe('New');
    expect(f.current().item.reviewDecision).toBe(ReviewDecision.UNSET);
  });

  it('returns 409 when a selected post changes after the snapshot', async () => {
    const f = fixture();
    const versions = new Map([['post-1', f.current().post.updatedAt]]);
    f.current().post.updatedAt = new Date('2026-09-27T00:00:00Z');
    await expect(
      f.service.applyRewrites(
        'run-1',
        'org-1',
        'user-1',
        new Map([['item-1', 'New']]),
        versions,
      ),
    ).rejects.toMatchObject({
      constructor: ConflictException,
      status: 409,
    });
    expect(f.lifecycle.transition).not.toHaveBeenCalled();
    expect(f.tx.turboRun.updateMany).not.toHaveBeenCalled();
    expect(f.approvals.invalidatePost).not.toHaveBeenCalled();
    expect(f.policy.recordReviewDecision).not.toHaveBeenCalled();
  });

  it('expires a pending draft without ever creating a publish grant', async () => {
    const f = fixture();
    expect(
      await f.service.expireAutonomousReviewTurboRun('run-1', 'org-1'),
    ).toEqual(['post-1']);
    expect(f.calls.slice(0, 2)).toEqual(['lock', 'read']);
    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    // The sweep reads only the review window, never the publish gate (#7339).
    expect(f.policy.resolveForPost).not.toHaveBeenCalled();
    expect(f.policy.resolveReviewTimeoutHours).toHaveBeenCalledWith(
      'org-1',
      expect.anything(),
      f.tx,
    );
    expect(f.approvals.invalidatePost.mock.calls[0]?.[4]).toBe(f.tx);
    expect(f.current().post).toMatchObject({
      isDeleted: true,
      targetExecutionState: TargetExecutionState.CANCELLED,
    });
    expect(f.current().item.reviewFeedback).toContain('expired');
    expect(buildAgentReviewActivity).toHaveBeenCalledWith(
      f.tx,
      expect.objectContaining({ expired: true, postId: 'post-1' }),
    );
    // Recorded inside the run transaction, so it commits with the expiry.
    expect(f.activityRecorder.recordInTransaction).toHaveBeenCalledWith(
      f.tx,
      reviewActivity,
    );
  });
  it('preserves interactive drafts without an autonomous origin and respects a configured review window', async () => {
    const interactive = fixture();
    interactive.current().post.agentStrategyId = '';
    expect(
      await interactive.service.expireAutonomousReviewTurboRun(
        'run-1',
        'org-1',
        new Date('2026-09-24T00:00:00Z'),
      ),
    ).toEqual([]);
    expect(interactive.lifecycle.transition).not.toHaveBeenCalled();
    const delayed = fixture();
    delayed.policy.resolveReviewTimeoutHours.mockResolvedValue(168);
    expect(
      await delayed.service.expireAutonomousReviewTurboRun(
        'run-1',
        'org-1',
        new Date('2026-09-24T00:00:00Z'),
      ),
    ).toEqual([]);
    expect(delayed.lifecycle.transition).not.toHaveBeenCalled();
  });

  it('expiration winning the lock makes a racing approval a replay without a grant', async () => {
    const f = fixture();
    await Promise.all([
      f.service.expireAutonomousReviewTurboRun('run-1', 'org-1'),
      f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1'),
    ]);
    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    expect(f.current().post.targetExecutionState).toBe(
      TargetExecutionState.CANCELLED,
    );
  });
  it('approval winning the lock prevents expiry and repeated approval cannot mint another grant', async () => {
    const f = fixture();
    const approval = f.service.approveItems(
      'run-1',
      ['item-1'],
      'org-1',
      'user-1',
    );
    // The role is read first, so expiry may start only once approval has the lock.
    await vi.waitFor(() => expect(f.calls).toContain('lock'));
    await Promise.all([
      approval,
      f.service.expireAutonomousReviewTurboRun('run-1', 'org-1'),
    ]);
    await f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1');
    expect(f.approvals.createForCurrentPost).toHaveBeenCalledTimes(1);
    expect(f.policy.recordReviewDecision).toHaveBeenCalledTimes(1);
    expect(f.approvals.invalidatePost).not.toHaveBeenCalled();
    expect(f.current().post.targetExecutionState).toBe(
      TargetExecutionState.SCHEDULED,
    );
  });
  it('rejects callbacks for a prior post version before any grant or rejection', async () => {
    const f = fixture();
    const stale = { 'post-1': '2026-09-19T00:00:00.000Z' };
    await expect(
      f.service.approveItems(
        'run-1',
        ['item-1'],
        'org-1',
        'user-1',
        false,
        stale,
      ),
    ).rejects.toThrow('older draft version');
    await expect(
      f.service.rejectItems(
        'run-1',
        ['item-1'],
        'org-1',
        undefined,
        'user-1',
        stale,
      ),
    ).rejects.toThrow('older draft version');
    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    expect(f.approvals.invalidatePost).not.toHaveBeenCalled();
  });

  it('rejects a callback retargeted to a different post or an item without a post', async () => {
    const f = fixture();
    const expected = { 'original-post': '2026-09-20T00:00:00.000Z' };
    await expect(
      f.service.approveItems(
        'run-1',
        ['item-1'],
        'org-1',
        'user-1',
        false,
        expected,
      ),
    ).rejects.toThrow('expected draft');
    await expect(
      f.service.rejectItems(
        'run-1',
        ['item-1'],
        'org-1',
        undefined,
        'user-1',
        expected,
      ),
    ).rejects.toThrow('expected draft');
    delete f.current().item.postId;
    await expect(
      f.service.approveItems(
        'run-1',
        ['item-1'],
        'org-1',
        'user-1',
        false,
        expected,
      ),
    ).rejects.toThrow('expected draft');
    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    expect(f.lifecycle.transition).not.toHaveBeenCalled();
  });

  it('denies autonomous approval inside the transaction even when invoked directly', async () => {
    const f = fixture();
    await expect(
      f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1', true),
    ).rejects.toThrow('explicit policy');
    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    expect(f.policy.recordReviewDecision).not.toHaveBeenCalled();
  });
  it('does not count machine approval toward human graduation', async () => {
    const f = fixture();
    f.policy.resolveForPost.mockResolvedValue({
      reviewTimeoutHours: 24,
      result: { decision: AgentPublishDecision.PERMITTED },
    });
    await f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1', true);
    expect(f.approvals.createForCurrentPost).toHaveBeenCalledTimes(1);
    expect(f.policy.recordReviewDecision).not.toHaveBeenCalled();
  });
  it('judges the brand Policy before the transaction, then again inside it', async () => {
    const f = fixture();
    f.policy.resolveForPost.mockResolvedValue({
      reviewTimeoutHours: 24,
      result: { decision: AgentPublishDecision.PERMITTED },
    });
    await f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1', true);
    expect(f.policy.resolveForPost.mock.calls).toEqual([
      [expect.objectContaining({ organizationId: 'org-1', postId: 'post-1' })],
      [expect.objectContaining({ postId: 'post-1' }), f.tx],
    ]);
  });
  it('evaluates the brand Policy caps and schedules the post in the same transaction (#7458)', async () => {
    const f = fixture();
    f.policy.resolveForPost.mockResolvedValue({
      reviewTimeoutHours: 24,
      result: { decision: AgentPublishDecision.PERMITTED },
    });
    await f.service.approveItems('run-1', ['item-1'], 'org-1', 'user-1', true);
    // The evaluation that counts the caps takes the brand lock in this
    // transaction, which stays open until the SCHEDULED write commits.
    expect(f.policy.resolveForPost.mock.calls).toContainEqual([
      expect.objectContaining({ postId: 'post-1' }),
      f.tx,
    ]);
    expect(f.lifecycle.transition).toHaveBeenCalledWith(
      expect.objectContaining({ nextState: TargetExecutionState.SCHEDULED }),
      f.tx,
    );
    expect(f.approvals.createForCurrentPost).toHaveBeenCalledWith(
      expect.objectContaining({ transaction: f.tx }),
    );
  });
});

describe('Approving a draft whose planned time has passed', () => {
  const minutesAgo = (minutes: number) =>
    new Date(Date.now() - minutes * 60_000).toISOString();
  const approve = (f: ReturnType<typeof fixture>, scheduledDate?: string) =>
    f.service.approveItems(
      'run-1',
      ['item-1'],
      'org-1',
      'user-1',
      false,
      undefined,
      scheduledDate,
    );

  it('refuses it without a new date, and schedules nothing', async () => {
    const f = fixture();
    f.current().item.scheduledDate = minutesAgo(90);

    await expect(approve(f)).rejects.toThrow(
      'The planned time of this draft has passed.',
    );

    expect(f.approvals.createForCurrentPost).not.toHaveBeenCalled();
    expect(f.lifecycle.transition).not.toHaveBeenCalled();
    expect(f.current().item.reviewDecision).toBe(ReviewDecision.UNSET);
  });

  it('moves the post and its thread to the new date before it is scheduled', async () => {
    const f = fixture();
    f.current().item.scheduledDate = minutesAgo(90);

    await approve(f, '2099-10-01T09:00:00+02:00');

    expect(f.tx.post.updateMany).toHaveBeenCalledWith({
      data: { scheduledDate: new Date('2099-10-01T07:00:00.000Z') },
      where: expect.objectContaining({
        OR: [{ id: { in: ['post-1'] } }, { parentId: { in: ['post-1'] } }],
        organizationId: 'org-1',
        targetExecutionState: TargetExecutionState.DRAFT,
      }),
    });
    expect(f.tx.post.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      f.approvals.createForCurrentPost.mock.invocationCallOrder[0] ?? 0,
    );
    expect(f.current().item.scheduledDate).toBe('2099-10-01T07:00:00.000Z');
    expect(f.current().post.targetExecutionState).toBe(
      TargetExecutionState.SCHEDULED,
    );
  });

  it('refuses a new date that has passed as well', async () => {
    const f = fixture();

    await expect(approve(f, minutesAgo(90))).rejects.toThrow(
      'Pick a date that has not passed yet.',
    );
    expect(f.tx.post.updateMany).not.toHaveBeenCalled();
  });

  it('goes by the post when it was moved after the draft was written', async () => {
    const f = fixture();
    f.current().item.scheduledDate = minutesAgo(90);
    f.current().post.scheduledDate = new Date('2099-10-01T07:00:00.000Z');

    await approve(f);

    expect(f.current().post.targetExecutionState).toBe(
      TargetExecutionState.SCHEDULED,
    );
  });

  it('still accepts a draft that came due while it was being decided', async () => {
    const f = fixture();
    f.current().item.scheduledDate = minutesAgo(1);

    await approve(f);

    expect(f.current().item.reviewDecision).toBe(ReviewDecision.APPROVED);
  });
});
