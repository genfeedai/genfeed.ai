import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { YoutubeAppOnlyException } from '@api/action-origin/youtube-app-only.policy';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { ScheduledReleaseBatchApprovalService } from '@api/collections/review-inbox/services/scheduled-release-batch-approval.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { IScheduledReleaseBatchPost } from '@genfeedai/contracts/interfaces';
import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-14T08:00:00.000Z');

function described(count: number): IScheduledReleaseBatchPost[] {
  return Array.from({ length: count }, (_, index) => ({
    accountHandle: 'acme',
    accountLabel: 'Acme',
    error: null,
    index,
    isRemoved: false,
    media: [],
    platform: 'twitter',
    releaseId: null,
    scheduledAt: '2026-11-15T08:00:00.000Z',
    text: `Post ${index}`,
    timezone: 'UTC',
    title: `Post ${index}`,
  }));
}

function approval(overrides: Record<string, unknown> = {}) {
  return {
    arguments: { releases: [{}, {}, {}, {}] },
    createdAt: NOW,
    id: 'apr-1',
    organizationId: 'org-1',
    result: null,
    status: 'PENDING',
    toolName: 'create_scheduled_release',
    user: { email: 'v@example.com', firstName: 'Vincent', lastName: 'S' },
    userId: 'user-1',
    ...overrides,
  };
}

function build(
  row: unknown,
  brandIds: string[] = ['brand-1'],
  options: { isReclaimable?: boolean } = {},
) {
  const claims: string[] = [];
  const attached: unknown[] = [];
  let reviewed: unknown;
  const service = new ScheduledReleaseBatchApprovalService(
    {
      $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
        run({
          mcpApproval: {
            updateMany: async ({ data }: { data: { arguments: unknown } }) => {
              reviewed = data.arguments;
              return { count: 1 };
            },
          },
        }),
      credential: {
        findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
          where.id.in.filter((id) => id === 'cred-yt').map((id) => ({ id })),
      },
      mcpApproval: {
        findFirst: async () => row,
        updateMany: async () => ({ count: 0 }),
      },
    } as never,
    {
      resolve: async () =>
        approval({ arguments: reviewed, status: 'APPROVED' }),
      reclaimStaleExecution: async () => options.isReclaimable ?? true,
      attachResult: async (_id: string, _org: string, result: unknown) => {
        attached.push(result);
      },
      claimExecution: async (id: string) => {
        claims.push(id);
        return claims.length === 1;
      },
    } as never,
    {
      assertBrandAccess: async (
        _org: string,
        releases: { brandId?: string }[],
        allowed: string[] | undefined,
      ) => {
        if (
          allowed &&
          releases.some((r) => !allowed.includes(r.brandId ?? ''))
        ) {
          throw new NotFoundException('Brand');
        }
      },
      create: async (
        _org: string,
        _user: string,
        _releases: unknown[],
        options: { indexes: number[] },
      ) => ({
        created: options.indexes.map((index) => ({
          index,
          releaseId: `rel-${index}`,
        })),
        errors: [],
      }),
      describe: async () => ({
        brandIds,
        brandLabel: 'Acme',
        posts: described(4),
      }),
    } as never,
    { error: () => undefined } as never,
  );
  return { attached, claims, service };
}

const apiKeyContext = {} as never;

describe('ScheduledReleaseBatchApprovalService.approve', () => {
  it('refuses a decision that removes every post', async () => {
    const { service } = build(null);

    await expect(
      service.approve(approval() as never, [0, 1, 2, 3], {}),
    ).rejects.toThrow(BadRequestException);
  });

  it('stores the normalized selection on the approved batch', async () => {
    const { service } = build(null);
    const approved = await service.approve(approval() as never, [1, 1, 9], {});
    expect(approved.arguments).toEqual({
      releases: [{}, {}, {}, {}],
      reviewedExcludedIndexes: [1],
    });
  });

  it('refuses a brand-limited key a week that reaches other brands', async () => {
    const { service } = build(null);
    const week = approval({
      arguments: {
        releases: [{ brandId: 'brand-1' }, { brandId: 'brand-2' }],
      },
    });

    await expect(
      service.approve(week as never, [], { allowedBrandIds: ['brand-1'] }),
    ).rejects.toThrow(NotFoundException);
    await expect(
      service.approve(week as never, [], {
        allowedBrandIds: ['brand-1', 'brand-2'],
      }),
    ).resolves.toMatchObject({ status: 'APPROVED' });
  });
});

describe('ScheduledReleaseBatchApprovalService.schedule', () => {
  it('schedules the kept posts and records their release ids on the approval', async () => {
    const { attached, service } = build(null);

    const result = await service.schedule(
      await service.approve(approval() as never, [1], {}),
      apiKeyContext,
    );

    expect(result?.created).toEqual([
      { index: 0, releaseId: 'rel-0' },
      { index: 2, releaseId: 'rel-2' },
      { index: 3, releaseId: 'rel-3' },
    ]);
    expect(attached).toEqual([
      {
        created: result?.created,
        errors: [],
        excludedIndexes: [1],
        total: 4,
      },
    ]);
  });

  it('schedules once: a second run finds the approval already claimed', async () => {
    const { service } = build(null);

    await service.schedule(approval() as never, apiKeyContext);

    expect(
      await service.schedule(approval() as never, apiKeyContext),
    ).toBeNull();
  });

  it('is not a batch for another tool', async () => {
    const { service } = build(null);

    expect(
      await service.schedule(
        approval({ arguments: {}, toolName: 'create_post' }) as never,
        apiKeyContext,
      ),
    ).toBeNull();
  });
});

describe('ScheduledReleaseBatchApprovalService.resumeStalled', () => {
  const stalled = (overrides: Record<string, unknown> = {}) =>
    approval({
      arguments: {
        releases: [{}, {}, {}, {}],
        reviewedExcludedIndexes: [1],
      },
      executionClaimedAt: null,
      resolvedAt: new Date('2026-11-14T08:00:00.000Z'),
      status: 'APPROVED',
      ...overrides,
    });

  it('finishes an approved week that was never scheduled, without the removed posts', async () => {
    const { attached, service } = build(stalled());

    const result = await service.resumeStalled(
      'org-1',
      'apr-1',
      apiKeyContext,
      undefined,
      new Date('2026-11-14T08:10:00.000Z'),
    );

    expect(result?.created.map((entry) => entry.index)).toEqual([0, 2, 3]);
    expect(attached).toEqual([
      {
        created: result?.created,
        errors: [],
        excludedIndexes: [1],
        total: 4,
      },
    ]);
  });

  it('leaves a run that is still inside its window alone', async () => {
    const { attached, service } = build(stalled(), ['brand-1'], {
      isReclaimable: false,
    });

    expect(
      await service.resumeStalled('org-1', 'apr-1', apiKeyContext, undefined),
    ).toBeNull();
    expect(attached).toEqual([]);
  });

  it.each([
    [
      'an outcome already recorded',
      stalled({ result: { created: [], errors: [] } }),
    ],
    ['a batch still waiting for a decision', stalled({ status: 'PENDING' })],
    ['another tool', stalled({ arguments: {}, toolName: 'create_post' })],
  ])('resumes nothing for %s', async (_label, row) => {
    const { attached, service } = build(row);

    expect(
      await service.resumeStalled('org-1', 'apr-1', apiKeyContext, undefined),
    ).toBeNull();
    expect(attached).toEqual([]);
  });

  it('refuses a week that reaches brands a limited key cannot use', async () => {
    const { attached, service } = build(
      stalled({ arguments: { releases: [{ brandId: 'brand-2' }] } }),
    );

    expect(
      await service.resumeStalled('org-1', 'apr-1', apiKeyContext, ['brand-1']),
    ).toBeNull();
    expect(attached).toEqual([]);
  });
});

describe('ScheduledReleaseBatchApprovalService.getReview', () => {
  const reviewOf = (credentialId: string) => {
    const releases = [{ targets: [{ credentialId }] }];
    const { service } = build(approval({ arguments: { releases } }));
    return service.getReview('org-1', 'user-1', 'apr-1', undefined);
  };

  it.each(OUTSIDE_CALLERS)(
    'refuses %s a batch for a YouTube channel only',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, () => reviewOf('cred-yt')),
      ).rejects.toBeInstanceOf(YoutubeAppOnlyException);
      await expect(
        runWithActionOrigin(caller, () => reviewOf('cred-x')),
      ).resolves.toMatchObject({ approvalId: 'apr-1' });
    },
  );

  it.each(IN_APP_CALLERS)(
    'shows %s a batch for a YouTube channel',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, () => reviewOf('cred-yt')),
      ).resolves.toMatchObject({ approvalId: 'apr-1' });
    },
  );

  it('lists every post of a pending batch, with when it expires', async () => {
    const { service } = build(approval());

    const review = await service.getReview(
      'org-1',
      'user-1',
      'apr-1',
      undefined,
    );

    expect(review).toMatchObject({
      approvalId: 'apr-1',
      brandLabel: 'Acme',
      expiresAt: '2026-11-21T08:00:00.000Z',
      requestedByLabel: 'Vincent S',
      status: 'pending',
      total: 4,
    });
    expect(review.posts).toHaveLength(4);
  });

  it('shows what a web approval recorded: release ids, removed posts and failures', async () => {
    const { service } = build(
      approval({
        result: {
          created: [{ index: 0, releaseId: 'rel-0' }],
          errors: [
            { index: 3, message: 'The account needs to be reconnected.' },
          ],
          excludedIndexes: [1, 2],
          total: 4,
        },
        status: 'APPROVED',
      }),
    );

    const review = await service.getReview(
      'org-1',
      'user-1',
      'apr-1',
      undefined,
    );

    expect(review.status).toBe('partially_scheduled');
    expect(review.expiresAt).toBeNull();
    expect(
      review.posts.map((post) => [post.releaseId, post.isRemoved, post.error]),
    ).toEqual([
      ['rel-0', false, null],
      [null, true, null],
      [null, true, null],
      [null, false, 'The account needs to be reconnected.'],
    ]);
  });

  it('shows what a chat approval recorded the same way', async () => {
    const { service } = build(
      approval({
        result: {
          content: [],
          structuredContent: {
            data: {
              created: [0, 1, 2, 3].map((index) => ({
                index,
                releaseId: `rel-${index}`,
              })),
              errors: [],
            },
          },
        },
        status: 'APPROVED',
      }),
    );

    const review = await service.getReview(
      'org-1',
      'user-1',
      'apr-1',
      undefined,
    );

    expect(review.status).toBe('scheduled');
    expect(review.posts.map((post) => post.releaseId)).toEqual([
      'rel-0',
      'rel-1',
      'rel-2',
      'rel-3',
    ]);
  });

  it.each([
    ['declined', { reason: 'rejected' }, 'declined'],
    ['declined', { reason: 'expired' }, 'expired'],
  ])(
    'tells %s from expired by the recorded reason',
    async (_label, result, status) => {
      const { service } = build(approval({ result, status: 'DECLINED' }));

      expect(
        (await service.getReview('org-1', 'user-1', 'apr-1', undefined)).status,
      ).toBe(status);
    },
  );

  it('keeps removed posts visible as removed while scheduling', async () => {
    const { service } = build(
      approval({
        status: 'APPROVED',
        arguments: {
          releases: [{}, {}, {}, {}],
          reviewedExcludedIndexes: [1, 3],
        },
      }),
    );
    const review = await service.getReview(
      'org-1',
      'user-1',
      'apr-1',
      undefined,
    );
    expect(review.posts.map((post) => post.isRemoved)).toEqual([
      false,
      true,
      false,
      true,
    ]);
  });

  it('is scheduling while an approval has no recorded outcome yet', async () => {
    const { service } = build(approval({ status: 'APPROVED' }));

    expect(
      (await service.getReview('org-1', 'user-1', 'apr-1', undefined)).status,
    ).toBe('scheduling');
  });

  it('hides a batch from a viewer who cannot see its brand', async () => {
    const { service } = build(approval(), ['brand-2']);

    await expect(
      service.getReview('org-1', 'user-1', 'apr-1', ['brand-1']),
    ).rejects.toThrow(NotFoundException);
  });

  it('is not found for an approval that is not a batch', async () => {
    const { service } = build(
      approval({ arguments: {}, toolName: 'create_post' }),
    );

    await expect(
      service.getReview('org-1', 'user-1', 'apr-1', undefined),
    ).rejects.toThrow(NotFoundException);
  });
});
