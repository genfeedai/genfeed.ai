import { computePostFollowUpFingerprint } from '@api/collections/post-follow-ups/services/post-follow-up.util';
import { PUBLISHED_AND_LIVE_WHERE } from '@api/collections/posts/services/post-provider-draft.filter';
import {
  CredentialPlatform,
  PublishErrorKind,
  TargetExecutionState,
} from '@genfeedai/contracts';
import {
  PostFollowUpAction,
  PostFollowUpMissedTimePolicy,
  PostFollowUpStatus,
} from '@genfeedai/contracts/api-types/contracts/post-follow-up.contract';
import { isProviderDraftDelivered } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { X_QUOTE_REFUSED_CODE } from '@genfeedai/contracts/api-types/contracts/x-quote-post.contract';
import { PublishError } from '@genfeedai/contracts/interfaces';
import { ForbiddenException } from '@nestjs/common';
import { PostFollowUpDeliveryService } from '@workers/services/post-follow-up-delivery.service';

type FollowUpRow = Record<string, unknown> & { id: string };

const NOW = new Date('2026-12-12T12:00:00.000Z');
const minutes = (value: number) => new Date(NOW.getTime() + value * 60_000);

function createFollowUp(overrides: Record<string, unknown> = {}): FollowUpRow {
  const base = {
    action: PostFollowUpAction.REPOST,
    approvedAt: new Date('2026-12-12T09:00:00.000Z'),
    approvedByUserId: 'user-1',
    attempts: 0,
    brandId: 'brand-1',
    commentary: '',
    createdAt: new Date('2026-12-12T08:00:00.000Z'),
    createdByUserId: 'user-1',
    delayMinutes: null as number | null,
    destinationBrandId: 'brand-1',
    destinationCredentialId: 'cred-1',
    dueAt: minutes(-1) as Date | null,
    externalId: null,
    failureCode: null,
    failureMessage: null,
    heldReason: null,
    id: 'follow-up-1',
    isDeleted: false,
    lastAttemptAt: null,
    missedTimePolicy: PostFollowUpMissedTimePolicy.HOLD,
    missedTimeWindowMinutes: null,
    organizationId: 'org-1',
    publishedAt: null,
    receipt: {},
    scheduledAt: minutes(-1) as Date | null,
    sourcePostId: 'post-1',
    status: PostFollowUpStatus.SCHEDULED,
    url: null,
    ...overrides,
  };
  return {
    ...base,
    approvalFingerprint: computePostFollowUpFingerprint(base as never),
    ...overrides,
  } as FollowUpRow;
}

function createSource(overrides: Record<string, unknown> = {}) {
  return {
    externalId: 'source-ext-1',
    externalShortcode: null,
    id: 'post-1',
    ingredientLinks: [],
    isDeleted: false,
    platform: CredentialPlatform.TWITTER,
    publishedAt: minutes(-30),
    targetExecutionState: TargetExecutionState.PUBLISHED,
    targetSettings: {},
    url: 'https://x.com/a/status/1',
    ...overrides,
  };
}

function setup(options: {
  entitlement?: boolean | null;
  followUp?: FollowUpRow;
  publisher?: Record<string, unknown> | null;
  source?: Record<string, unknown> | null;
  pendingCount?: number;
  approverBrands?: string[];
}) {
  const rows = new Map<string, FollowUpRow>();
  const followUp = options.followUp ?? createFollowUp();
  for (let i = 0; i < (options.pendingCount ?? 0); i++) {
    const id = `pending-${i}`;
    rows.set(
      id,
      createFollowUp({
        id,
        sourcePostId: id,
        delayMinutes: 5,
        scheduledAt: null,
        dueAt: null,
      }),
    );
  }
  rows.set(followUp.id, followUp);
  const sourceFor = (id: unknown) =>
    String(id).startsWith('pending-')
      ? createSource({
          externalId: null,
          targetExecutionState: TargetExecutionState.SCHEDULED,
        })
      : options.source === null
        ? null
        : (options.source ?? createSource());

  const updateMany = vi.fn(
    async ({
      data,
      where,
    }: {
      data: Record<string, unknown>;
      where: Record<string, unknown>;
    }) => {
      const row = rows.get(String(where.id ?? ''));
      const allowed =
        (where.status as { in?: string[] } | string | undefined) ?? undefined;
      if (
        !row ||
        ['approvalFingerprint', 'attempts'].some(
          (key) => key in where && where[key] !== row[key],
        ) ||
        (typeof allowed === 'string' && row.status !== allowed) ||
        (typeof allowed === 'object' &&
          allowed?.in &&
          !allowed.in.includes(String(row.status)))
      ) {
        return { count: 0 };
      }
      for (const [key, value] of Object.entries(data)) {
        if (
          value &&
          typeof value === 'object' &&
          'increment' in (value as object)
        ) {
          row[key] =
            Number(row[key] ?? 0) +
            Number((value as { increment: number }).increment);
        } else {
          row[key] = value;
        }
      }
      return { count: 1 };
    },
  );
  const prisma = {
    post: {
      findFirst: vi.fn(async ({ where }) => sourceFor(where.id)),
    },
    postFollowUp: {
      findMany: vi.fn(async ({ where, take }) =>
        [...rows.values()]
          .filter((row) => {
            if (row.status !== where.status) return false;
            const source = sourceFor(row.sourcePostId);
            if (!where.sourcePost || !source) return true;
            return where.sourcePost.is.OR.some(
              (filter: {
                isDeleted?: boolean;
                targetExecutionState?: { in: string[] };
              }) =>
                (filter === PUBLISHED_AND_LIVE_WHERE &&
                  source.targetExecutionState ===
                    TargetExecutionState.PUBLISHED &&
                  !isProviderDraftDelivered(source)) ||
                (filter.isDeleted !== undefined &&
                  filter.isDeleted === source.isDeleted) ||
                filter.targetExecutionState?.in.includes(
                  String(source.targetExecutionState),
                ),
            );
          })
          .slice(0, take)
          .map((row) => ({ ...row })),
      ),
      updateMany,
    },
  };
  const publishFollowUp = vi.fn().mockResolvedValue({
    executionState: 'published',
    externalId: 'result-ext-1',
    platform: 'twitter',
    success: true,
    url: 'https://x.com/a/status/2',
  });
  const publisher =
    options.publisher === undefined
      ? {
          followUpActions: [
            PostFollowUpAction.REPOST,
            PostFollowUpAction.QUOTE,
            PostFollowUpAction.RESHARE,
            PostFollowUpAction.STORY_PROMOTION,
          ],
          publishFollowUp,
        }
      : options.publisher;
  const lease = {
    extend: vi.fn().mockResolvedValue(true),
    release: vi.fn().mockResolvedValue(undefined),
  };
  const xBilling = {
    chargePublished: vi.fn().mockResolvedValue(undefined),
    checkCanPublish: vi.fn().mockResolvedValue(null),
  };
  const brandAccess = {
    assertDistribution: vi.fn(
      async (actor: { userId: string }, brandId: string) => {
        const brands = options.approverBrands ?? ['brand-1', 'brand-2'];
        if (actor.userId !== 'user-1' || !brands.includes(brandId)) {
          throw new ForbiddenException('Brand access denied');
        }
      },
    ),
  };
  const service = new PostFollowUpDeliveryService(
    { error: vi.fn(), log: vi.fn(), warn: vi.fn() } as never,
    prisma as never,
    { findOne: vi.fn().mockResolvedValue({ id: 'org-1' }) } as never,
    {
      findOne: vi.fn().mockResolvedValue({
        id: 'cred-1',
        platform: CredentialPlatform.TWITTER,
      }),
    } as never,
    { getPublisher: vi.fn().mockReturnValue(publisher) } as never,
    { acquire: vi.fn().mockResolvedValue(lease) } as never,
    xBilling as never,
    {
      resolve: vi.fn().mockResolvedValue(options.entitlement ?? null),
    } as never,
    brandAccess as never,
  );
  return { followUp, publishFollowUp, rows, service, updateMany, xBilling };
}

describe('PostFollowUpDeliveryService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not deliver the old plan when an edit was approved during the sweep', async () => {
    const { followUp, publishFollowUp, service, xBilling } = setup({});
    const replacement = createFollowUp({
      scheduledAt: minutes(90),
      dueAt: minutes(90),
    });
    xBilling.checkCanPublish.mockImplementationOnce(async () => {
      Object.assign(followUp, replacement);
      return null;
    });
    await service.deliverDueFollowUps();
    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.SCHEDULED);
    expect(followUp.dueAt).toEqual(minutes(90));
  });

  it('quotes the eventual X id from the destination brand five minutes after publication', async () => {
    const source = createSource({
      externalId: null,
      publishedAt: null,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    const { service, publishFollowUp, xBilling } = setup({
      source,
      entitlement: true,
      followUp: createFollowUp({
        action: PostFollowUpAction.QUOTE,
        commentary: 'My take',
        destinationBrandId: 'brand-2',
        delayMinutes: 5,
        dueAt: null,
        scheduledAt: null,
      }),
    });
    await service.deliverDueFollowUps();
    expect(publishFollowUp).not.toHaveBeenCalled();
    Object.assign(
      source,
      createSource({ externalId: 'actual-x-id', publishedAt: minutes(-5) }),
    );
    await service.deliverDueFollowUps();
    expect(publishFollowUp.mock.calls[0]?.[0]).toMatchObject({
      action: PostFollowUpAction.QUOTE,
      brandId: 'brand-2',
      source: { externalId: 'actual-x-id' },
    });
    expect(xBilling.chargePublished).toHaveBeenCalledWith(
      expect.objectContaining({ brandId: 'brand-2' }),
    );
  });

  it('publishes an approved repost of a live source with the source’s own id', async () => {
    const { followUp, publishFollowUp, service, xBilling } = setup({});

    await service.deliverDueFollowUps();

    expect(publishFollowUp).toHaveBeenCalledTimes(1);
    expect(publishFollowUp.mock.calls[0][0]).toMatchObject({
      action: PostFollowUpAction.REPOST,
      source: { externalId: 'source-ext-1' },
    });
    expect(followUp.status).toBe(PostFollowUpStatus.PUBLISHED);
    expect(followUp.externalId).toBe('result-ext-1');
    expect(followUp.receipt).toMatchObject({
      resultExternalId: 'result-ext-1',
      sourceExternalId: 'source-ext-1',
    });
    expect(xBilling.chargePublished).toHaveBeenCalledWith(
      expect.objectContaining({ postId: 'follow-up:follow-up-1' }),
    );
  });

  it('delivers a due follow-up behind a full batch of unpublished sources', async () => {
    const { followUp, rows, service } = setup({ pendingCount: 200 });
    await service.deliverDueFollowUps();
    expect(followUp.status).toBe(PostFollowUpStatus.PUBLISHED);
    expect(rows.get('pending-0')?.status).toBe(PostFollowUpStatus.SCHEDULED);
  });

  it('holds a follow-up whose approver no longer has the destination brand', async () => {
    const { followUp, publishFollowUp, service } = setup({
      approverBrands: ['brand-2'],
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.HELD);
    expect(followUp.heldReason).toContain('destination brand');
  });

  it('waits while the source has not published', async () => {
    const { followUp, publishFollowUp, service } = setup({
      source: createSource({
        externalId: null,
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.SCHEDULED);
  });

  it.each([
    ['still holds the source as a draft', null, PostFollowUpStatus.SCHEDULED],
    ['put the source live', minutes(-30), PostFollowUpStatus.PUBLISHED],
  ])(
    'acts on the source only once the provider %s',
    async (_, publishedAt, status) => {
      const { followUp, publishFollowUp, service } = setup({
        source: createSource({ publicationDate: null, publishedAt }),
      });

      await service.deliverDueFollowUps();

      expect(followUp.status).toBe(status);
      expect(publishFollowUp).toHaveBeenCalledTimes(publishedAt ? 1 : 0);
    },
  );

  it('holds the follow-up, with a reason, when the source failed', async () => {
    const { followUp, publishFollowUp, service } = setup({
      source: createSource({
        externalId: null,
        targetExecutionState: TargetExecutionState.FAILED,
      }),
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.HELD);
    expect(followUp.heldReason).toMatch(/failed/);
  });

  it('counts a delay from when the source went live', async () => {
    const { followUp, publishFollowUp, service } = setup({
      followUp: createFollowUp({
        delayMinutes: 60,
        dueAt: null,
        scheduledAt: null,
      }),
      source: createSource({ publishedAt: minutes(-30) }),
    });

    await service.deliverDueFollowUps();

    // 60 minutes after the source went live is 30 minutes from now.
    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.dueAt).toEqual(minutes(30));
    expect(followUp.status).toBe(PostFollowUpStatus.SCHEDULED);
  });

  it('holds a follow-up that is late, unless a late window was reviewed', async () => {
    const held = setup({
      followUp: createFollowUp({
        dueAt: minutes(-90),
        scheduledAt: minutes(-90),
      }),
    });
    await held.service.deliverDueFollowUps();
    expect(held.publishFollowUp).not.toHaveBeenCalled();
    expect(held.followUp.status).toBe(PostFollowUpStatus.HELD);

    const late = setup({
      followUp: createFollowUp({
        dueAt: minutes(-30),
        missedTimePolicy: PostFollowUpMissedTimePolicy.PUBLISH_LATE,
        missedTimeWindowMinutes: 60,
        scheduledAt: minutes(-30),
      }),
    });
    await late.service.deliverDueFollowUps();
    expect(late.publishFollowUp).toHaveBeenCalledTimes(1);
    expect(late.followUp.receipt).toMatchObject({ isLate: true });
  });

  it('cancels a late follow-up the plan says to skip', async () => {
    const { followUp, publishFollowUp, service } = setup({
      followUp: createFollowUp({
        dueAt: minutes(-90),
        missedTimePolicy: PostFollowUpMissedTimePolicy.SKIP,
        scheduledAt: minutes(-90),
      }),
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.CANCELLED);
  });

  it('sends back to review what changed after it was approved', async () => {
    const { followUp, publishFollowUp, service } = setup({
      followUp: createFollowUp({
        action: PostFollowUpAction.QUOTE,
        approvalFingerprint: 'stale-fingerprint',
        commentary: 'New words',
      }),
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.AWAITING_APPROVAL);
    expect(followUp.approvalFingerprint).toBeNull();
  });

  it('does not send twice when another worker holds the claim', async () => {
    const { publishFollowUp, service, updateMany } = setup({});
    const apply = updateMany.getMockImplementation();
    // The guarded update that claims the follow-up finds it already taken.
    updateMany.mockImplementation(async (args) =>
      (args.data as { status?: string }).status ===
      PostFollowUpStatus.PUBLISHING
        ? { count: 0 }
        : (apply as NonNullable<typeof apply>)(args),
    );

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
  });

  it('does not deliver the same follow-up on a second sweep', async () => {
    const { publishFollowUp, service } = setup({});

    await service.deliverDueFollowUps();
    await service.deliverDueFollowUps();

    expect(publishFollowUp).toHaveBeenCalledTimes(1);
  });

  it('holds, and never retries, a follow-up whose outcome is unknown', async () => {
    const { followUp, publishFollowUp, service } = setup({});
    publishFollowUp.mockRejectedValue(
      new PublishError(PublishErrorKind.OUTCOME_UNKNOWN, 'reset'),
    );

    await service.deliverDueFollowUps();
    await service.deliverDueFollowUps();

    expect(publishFollowUp).toHaveBeenCalledTimes(1);
    expect(followUp.status).toBe(PostFollowUpStatus.HELD);
    expect(followUp.heldReason).toMatch(/twice/);
  });

  it('retries a rate limit, then keeps the follow-up scheduled', async () => {
    const { followUp, publishFollowUp, service } = setup({});
    publishFollowUp.mockRejectedValue(
      new PublishError(PublishErrorKind.RATE_LIMITED, 'slow down'),
    );

    await service.deliverDueFollowUps();

    expect(followUp.status).toBe(PostFollowUpStatus.SCHEDULED);
    expect(followUp.attempts).toBe(1);
  });

  it('makes a quote X refuses a manual task with the copy ready', async () => {
    const { followUp, publishFollowUp, service } = setup({
      followUp: createFollowUp({
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
      }),
    });
    publishFollowUp.mockResolvedValue({
      error: 'X refused this quote post.',
      errorCode: X_QUOTE_REFUSED_CODE,
      executionState: 'failed',
      externalId: null,
      platform: 'twitter',
      success: false,
      url: '',
    });

    await service.deliverDueFollowUps();

    expect(followUp.status).toBe(PostFollowUpStatus.MANUAL_TASK);
    expect(followUp.failureCode).toBe(X_QUOTE_REFUSED_CODE);
    expect(followUp.receipt).toMatchObject({
      manualTask: {
        composeUrl: expect.stringContaining('x.com/intent/post'),
        copy: 'More on this',
      },
    });
  });

  it('does not try an X quote after X refused one this week', async () => {
    const { followUp, publishFollowUp, service } = setup({
      entitlement: false,
      followUp: createFollowUp({
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
      }),
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.MANUAL_TASK);
  });

  it('turns an action the network has no publisher for into a manual task', async () => {
    const { followUp, publishFollowUp, service } = setup({
      followUp: createFollowUp({ action: PostFollowUpAction.RESHARE }),
      publisher: null,
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.MANUAL_TASK);
  });

  it('holds an X follow-up when the wallet cannot pay for it', async () => {
    const { followUp, publishFollowUp, service, xBilling } = setup({
      followUp: createFollowUp({
        action: PostFollowUpAction.QUOTE,
        commentary: 'More on this',
      }),
    });
    // The wallet covers a plain repost, not one with a comment.
    xBilling.checkCanPublish.mockImplementation(
      async ({ texts }: { texts: string[] }) =>
        texts.includes('More on this')
          ? {
              code: 'x_posting_insufficient_credits',
              isRetryable: false,
              message: 'Add credits to post on X.',
              platform: CredentialPlatform.TWITTER,
            }
          : null,
    );

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.HELD);
    expect(followUp.heldReason).toBe('Add credits to post on X.');
  });

  it('holds a follow-up claimed long ago whose worker stopped mid-send', async () => {
    const stuck = createFollowUp({
      lastAttemptAt: minutes(-60),
      status: PostFollowUpStatus.PUBLISHING,
    });
    const { followUp, publishFollowUp, service, updateMany } = setup({
      followUp: stuck,
    });
    updateMany.mockImplementationOnce(async ({ data }) => {
      Object.assign(followUp, data);
      return { count: 1 };
    });

    await service.deliverDueFollowUps();

    expect(publishFollowUp).not.toHaveBeenCalled();
    expect(followUp.status).toBe(PostFollowUpStatus.HELD);
  });
});
