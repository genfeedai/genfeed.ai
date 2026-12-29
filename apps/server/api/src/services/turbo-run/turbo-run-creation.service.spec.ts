import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { CreateManualReviewTurboRunDto } from '@api/services/turbo-run/dto/create-manual-review-turbo-run.dto';
import {
  BRAND,
  createTurboRunWorld,
  MEMBER,
  ORG,
  OTHER_ORG,
  type TurboRunWorld,
} from '@api/services/turbo-run/turbo-run.world.testing';
import {
  ContentFormat,
  ReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

type ReviewItem = CreateManualReviewTurboRunDto['items'][number];

let world: TurboRunWorld;
beforeEach(() => {
  world = createTurboRunWorld();
});

const draft = (overrides: Partial<ReviewItem> = {}): ReviewItem => ({
  caption: 'Review this generated post',
  format: ContentFormat.IMAGE,
  ...overrides,
});
const review = (items: ReviewItem[], brandId = BRAND) =>
  world.runs.createManualReviewTurboRun({ brandId, items }, MEMBER, ORG);
const append = (runId: string, items: ReviewItem[], brandId = BRAND) =>
  world.runs.appendManualReviewItems(runId, { brandId, items }, MEMBER, ORG);
const liveRuns = () => world.rows('turboRun').filter((row) => !row.isDeleted);
const livePosts = () => world.rows('post').filter((row) => !row.isDeleted);
const failOn = (statement: string) => {
  world.world.onQuery = (actual) => {
    if (actual === statement) throw new Error(`${statement} failed`);
  };
};

describe('opening a review run for finished drafts', () => {
  it('links an existing post instead of making another and says drafts are ready', async () => {
    world.seedPost('post-1');

    const run = await review([draft({ postId: 'post-1' })]);

    expect(world.rows('post')).toHaveLength(1);
    expect(run.status).toBe(TurboRunStatus.COMPLETED);
    expect(world.row('post', 'post-1')).toMatchObject({
      reviewItemId: run.items[0]?.id,
      reviewTurboRunId: run.id,
    });
    expect(world.draftsReady).toEqual([
      {
        brandId: BRAND,
        draftCount: 1,
        organizationId: ORG,
        turboRunId: run.id,
        userId: MEMBER,
      },
    ]);
  });

  it('writes a draft post for an output that has none', async () => {
    world.seed('ingredient', { id: 'video-1', organizationId: ORG });

    const run = await review([
      draft({
        ingredientId: 'video-1',
        opportunitySourceUrl: 'https://example.com/coffee',
        platform: 'twitter',
      }),
    ]);

    const [post] = livePosts();
    expect(post).toMatchObject({
      brandId: BRAND,
      description: 'Review this generated post',
      organizationId: ORG,
      platform: 'twitter',
      reviewTurboRunId: run.id,
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: MEMBER,
    });
    expect(world.rows('postIngredient')).toEqual([
      expect.objectContaining({ ingredientId: 'video-1', postId: post?.id }),
    ]);
    expect(run.items[0]).toMatchObject({
      opportunitySourceUrl: 'https://example.com/coffee',
      postId: post?.id,
      reviewDecision: ReviewDecision.UNSET,
      status: TurboRunItemStatus.COMPLETED,
    });
  });

  it('restores the deleted post that already owns the hand-off key', async () => {
    world.seedPost('post-old', {
      isDeleted: true,
      targetIdempotencyKey: 'run-1:variant-1',
    });

    const run = await review([
      draft({ targetIdempotencyKey: 'run-1:variant-1' }),
    ]);

    expect(world.rows('post')).toHaveLength(1);
    expect(world.row('post', 'post-old').isDeleted).toBe(false);
    expect(run.items[0]?.postId).toBe('post-old');
  });

  it.each([
    ['another organization', { organizationId: OTHER_ORG }],
    ['another brand', { brandId: 'brand-2' }],
  ])('refuses a post of %s', async (_label, overrides) => {
    world.seedPost('post-1', overrides);

    await expect(review([draft({ postId: 'post-1' })])).rejects.toThrow(
      BadRequestException,
    );
    expect(world.rows('turboRun')).toEqual([]);
    expect(world.row('post', 'post-1').reviewTurboRunId).toBeUndefined();
  });

  it('refuses the same post twice', async () => {
    world.seedPost('post-1');

    await expect(
      review([draft({ postId: 'post-1' }), draft({ postId: 'post-1' })]),
    ).rejects.toThrow('only once');
    expect(world.rows('turboRun')).toEqual([]);
  });

  it('refuses media of another organization', async () => {
    world.seed('ingredient', { id: 'foreign', organizationId: OTHER_ORG });

    await expect(review([draft({ ingredientId: 'foreign' })])).rejects.toThrow(
      'do not belong to this organization',
    );
    expect(world.rows('post')).toEqual([]);
  });

  it("refuses another organization's brand and another brand's strategy", async () => {
    world.seed('brand', { id: 'brand-x', organizationId: OTHER_ORG });
    world.seed('agentStrategy', {
      brandId: 'brand-2',
      id: 'strategy-2',
      organizationId: ORG,
    });

    await expect(review([draft()], 'brand-x')).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      world.runs.createManualReviewTurboRun(
        { agentStrategyId: 'strategy-2', brandId: BRAND, items: [draft()] },
        MEMBER,
        ORG,
      ),
    ).rejects.toThrow('does not belong to this brand');
    expect(world.rows('turboRun')).toEqual([]);
  });

  it('removes the drafts it wrote, and no other, when the run cannot be saved', async () => {
    world.seedPost('post-1');
    failOn('turboRun.create');

    await expect(
      review([draft({ postId: 'post-1' }), draft()]),
    ).rejects.toThrow('turboRun.create failed');

    expect(livePosts().map(({ id }) => id)).toEqual(['post-1']);
    expect(world.rows('post')).toHaveLength(2);
    expect(world.draftsReady).toEqual([]);
  });

  it('removes the drafts already written when a later one fails', async () => {
    let creations = 0;
    world.world.onQuery = (statement) => {
      if (statement === 'post.create' && ++creations === 2)
        throw new Error('second draft failed');
    };

    await expect(review([draft(), draft()])).rejects.toThrow(
      'second draft failed',
    );

    expect(livePosts()).toEqual([]);
  });

  it('unwinds the run and its links when a post disappears while linking', async () => {
    world.seedPost('post-1');
    world.seedPost('post-2');
    world.world.onQuery = (statement, args) => {
      const data = args.data as { reviewTurboRunId?: string } | undefined;
      if (statement === 'post.updateMany' && data?.reviewTurboRunId)
        world.row('post', 'post-2').isDeleted = true;
    };

    await expect(
      review([draft({ postId: 'post-1' }), draft({ postId: 'post-2' })]),
    ).rejects.toThrow(NotFoundException);

    expect(liveRuns()).toEqual([]);
    expect(world.row('post', 'post-1')).toMatchObject({
      isDeleted: false,
      reviewItemId: null,
      reviewTurboRunId: null,
    });
  });

  it.each(OUTSIDE_CALLERS)(
    'refuses %s a review run over a YouTube post or a new YouTube draft',
    async (_name, caller) => {
      world.seedPost('post-yt', { platform: 'youtube' });

      for (const item of [
        draft({ postId: 'post-yt' }),
        draft({ platform: 'youtube' }),
      ])
        await expect(
          runWithActionOrigin(caller, () => review([item])),
        ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(world.rows('turboRun')).toEqual([]);
      expect(world.rows('post')).toHaveLength(1);
    },
  );
});

describe('adding later outputs to a review run', () => {
  const source = 'turbo-project-item:project-item-2';
  const open = async () => {
    const run = await review([draft()]);
    world.draftsReady.length = 0;
    return run.id;
  };

  it('adds the draft to the same run and links its post', async () => {
    const runId = await open();

    const run = await append(runId, [draft({ platform: 'twitter' })]);

    expect(run).toMatchObject({
      completedCount: 2,
      platforms: ['twitter'],
      totalCount: 2,
    });
    expect(world.rows('turboRunItem')).toHaveLength(2);
    expect(livePosts().map((post) => post.reviewTurboRunId)).toEqual([
      runId,
      runId,
    ]);
    expect(world.draftsReady).toEqual([
      expect.objectContaining({ draftCount: 1, turboRunId: runId }),
    ]);
  });

  it('keeps the first review item when the same source arrives again', async () => {
    const runId = await open();
    const first = await append(runId, [draft({ sourceActionId: source })]);
    world.draftsReady.length = 0;

    const second = await append(runId, [draft({ sourceActionId: source })]);

    expect(second.items.map(({ id }) => id)).toEqual(
      first.items.map(({ id }) => id),
    );
    expect(livePosts()).toHaveLength(2);
    expect(world.rows('post')).toHaveLength(3);
    expect(world.draftsReady).toEqual([]);
  });

  it.each([
    ['a run that is gone', 'missing', BRAND],
    ["another brand's run", 'own', 'brand-2'],
  ])(
    'removes the draft it wrote when asked to add to %s',
    async (_label, target, brandId) => {
      world.seed('brand', { id: 'brand-2', organizationId: ORG });
      world.seed('memberBrand', {
        id: 'brand-2',
        memberId: 'member-1',
        organizationId: ORG,
      });
      const runId = await open();

      await expect(
        append(target === 'own' ? runId : target, [draft()], brandId),
      ).rejects.toThrow(NotFoundException);

      expect(livePosts()).toHaveLength(1);
      expect(world.rows('turboRunItem')).toHaveLength(1);
    },
  );
});

describe('planning a bulk run', () => {
  const dto = {
    brandId: BRAND,
    count: 4,
    dateRange: {
      end: '2026-08-15T00:00:00.000Z',
      start: '2026-08-12T00:00:00.000Z',
    },
    platforms: ['instagram'],
  };
  const create = (overrides: Partial<typeof dto> = {}) =>
    world.runs.createTurboRun({ ...dto, ...overrides }, MEMBER, ORG);

  it('spreads pending items over the dates and platforms in the default mix', async () => {
    const run = await create({
      count: 10,
      platforms: ['Instagram', 'x', 'INSTAGRAM', 'twitter'],
    });

    expect(run.status).toBe(TurboRunStatus.PENDING);
    expect(run.platforms).toEqual(['instagram', 'twitter']);
    expect(run.pendingCount).toBe(10);
    expect(run.items.map(({ format }) => format)).toEqual([
      ...Array(6).fill(ContentFormat.IMAGE),
      ...Array(3).fill(ContentFormat.VIDEO),
      ContentFormat.CAROUSEL,
    ]);
    expect(run.items.slice(0, 3).map(({ platform }) => platform)).toEqual([
      'instagram',
      'twitter',
      'instagram',
    ]);
    expect(run.items[0]?.scheduledDate).toBe(dto.dateRange.start);
    expect(run.items[9]?.scheduledDate).toBe(dto.dateRange.end);
    expect(world.rows('turboRunItem')).toHaveLength(10);
  });

  it('follows the requested content mix', async () => {
    const run = await world.runs.createTurboRun(
      {
        ...dto,
        contentMix: {
          carouselPercent: 0,
          imagePercent: 0,
          reelPercent: 50,
          storyPercent: 50,
          videoPercent: 0,
        },
      },
      MEMBER,
      ORG,
    );

    expect(run.items.map(({ format }) => format)).toEqual([
      ContentFormat.REEL,
      ContentFormat.REEL,
      ContentFormat.STORY,
      ContentFormat.STORY,
    ]);
  });

  it.each([
    ['no platform', [], 'At least one platform'],
    ['an unknown platform', ['instagram', 'myspace'], 'Invalid Turbo run'],
  ])('refuses %s', async (_label, platforms, message) => {
    await expect(create({ platforms })).rejects.toThrow(message);
    expect(world.rows('turboRun')).toEqual([]);
  });

  it.each(OUTSIDE_CALLERS)(
    'refuses %s bulk generation for YouTube',
    async (_name, caller) => {
      await expect(
        runWithActionOrigin(caller, () =>
          create({ platforms: ['instagram', 'YouTube'] }),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(world.rows('turboRun')).toEqual([]);
    },
  );

  it('still generates for YouTube in the app', async () => {
    await runWithActionOrigin(IN_APP_CALLERS[0][1], () =>
      create({ platforms: ['youtube'] }),
    );

    expect(world.rows('turboRun')).toHaveLength(1);
  });

  it("refuses another organization's brand", async () => {
    world.seed('brand', { id: 'brand-x', organizationId: OTHER_ORG });

    await expect(create({ brandId: 'brand-x' })).rejects.toThrow(
      NotFoundException,
    );
    expect(world.rows('turboRun')).toEqual([]);
  });

  it.each([
    ['another organization', { organizationId: OTHER_ORG }],
    ['another brand', { brandId: 'brand-2' }],
    ['a deleted strategy', { isDeleted: true }],
  ])('refuses a strategy of %s', async (_label, overrides) => {
    world.seed('agentStrategy', {
      brandId: BRAND,
      id: 'strategy-1',
      organizationId: ORG,
      ...overrides,
    });

    await expect(
      world.runs.createTurboRun(dto, MEMBER, ORG, undefined, 'strategy-1'),
    ).rejects.toThrow(NotFoundException);
    expect(world.rows('turboRun')).toEqual([]);
  });

  it('refuses more posts than the agent has left to make', async () => {
    world.seed('agentStrategy', {
      brandId: BRAND,
      config: { postsPerWeek: 1 },
      id: 'strategy-1',
      organizationId: ORG,
    });

    await expect(
      world.runs.createTurboRun(
        { ...dto, count: 2 },
        MEMBER,
        ORG,
        undefined,
        'strategy-1',
      ),
    ).rejects.toThrow('This agent may make');
    expect(world.rows('turboRun')).toEqual([]);
  });

  it('leaves an ordinary run without a strategy', async () => {
    await create();

    expect(world.rows('turboRun')[0]?.agentStrategyId).toBeNull();
  });

  it.each(['bulk', 'review'] as const)(
    'answers a repeated %s request once and lets a failed one be retried',
    async (kind) => {
      const send = () =>
        kind === 'bulk'
          ? world.runs.createTurboRun(dto, MEMBER, ORG, 'key-1')
          : world.runs.createManualReviewTurboRun(
              { brandId: BRAND, items: [draft()] },
              MEMBER,
              ORG,
              'key-1',
            );
      failOn('turboRun.create');
      await expect(send()).rejects.toThrow('turboRun.create failed');
      world.world.onQuery = () => {};

      const first = await send();
      const second = await send();

      expect(second.id).toBe(first.id);
      expect(liveRuns()).toHaveLength(1);
    },
  );

  it('refuses a duplicate while the first request is still running', async () => {
    const send = () => world.runs.createTurboRun(dto, MEMBER, ORG, 'key-1');

    const [first, second] = await Promise.allSettled([send(), send()]);

    expect(first.status).toBe('fulfilled');
    expect(second).toMatchObject({
      reason: expect.any(ConflictException),
      status: 'rejected',
    });
    expect(liveRuns()).toHaveLength(1);
  });
});
