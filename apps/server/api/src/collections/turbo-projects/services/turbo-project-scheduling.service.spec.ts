import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import { OUTSIDE_CALLERS } from '@api/action-origin/youtube-app-only.testing';
import type { ScheduleTurboProjectDto } from '@api/collections/turbo-projects/dto/schedule-turbo-project.dto';
import {
  createTurboProjectsWorld,
  SCOPE,
  type TurboProjectsWorld,
} from '@api/collections/turbo-projects/services/turbo-projects.world.testing';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  CREDENTIAL,
  LATER,
  OTHER_ORG,
} from '@api/services/turbo-run/turbo-run.world.testing';
import {
  IngredientCategory,
  PostCategory,
  TargetExecutionState,
  TurboProjectStatus,
  TurboProjectStep,
} from '@genfeedai/contracts';
import type { IScheduleTurboProjectResult } from '@genfeedai/contracts/interfaces';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

const SECOND = 'credential-2';
const first = { credentialId: CREDENTIAL, platform: 'twitter' };
const second = { credentialId: SECOND, platform: 'twitter' };

let world: TurboProjectsWorld;
beforeEach(() => {
  world = createTurboProjectsWorld();
  world.seed('credential', {
    brandId: 'brand-1',
    id: SECOND,
    isConnected: true,
    organizationId: 'org-1',
    platform: 'TWITTER',
  });
  world.project({ status: TurboProjectStatus.REVIEWING });
});

const approvedItem = (overrides: Record<string, unknown> = {}) =>
  world.reviewedItem('item-1', 'approved', overrides);
const schedule = (
  targets: ScheduleTurboProjectDto['targets'] = [first],
  captions?: Record<string, string>,
): Promise<IScheduleTurboProjectResult> =>
  world.scheduling.schedule('project-1', { captions, targets }, SCOPE);
const item = () => world.row('turboProjectItem', 'item-1');
const post = (id: string) => world.row('post', id);
const reviewPost = () => post('post-item-1');
/** The drafts written for further destinations. */
const extraPosts = () =>
  world.rows('post').filter(({ id }) => id !== 'post-item-1');
const bindings = () =>
  item().scheduledTargets as Array<Record<string, unknown>>;
const sentTo = () =>
  bindings().map(({ credentialId, postId, status }) => [
    credentialId,
    postId,
    status,
  ]);
const mediaOf = (postId: unknown) =>
  world
    .rows('postIngredient')
    .filter((link) => link.postId === postId && !link.isDeleted)
    .map((link) => link.ingredientId);

describe('scheduling approved items', () => {
  it('sends the review draft to the first account and a draft of its own to the next', async () => {
    approvedItem({ outputCategory: IngredientCategory.VIDEO });
    world.row('ingredient', 'image-post-item-1').category = 'VIDEO';

    const result = await schedule(
      [{ ...first, scheduledDate: LATER }, second],
      { 'item-1': 'Edited caption' },
    );

    expect(result).toEqual({ failedCount: 0, scheduledCount: 2 });
    const [clone] = extraPosts();
    expect(reviewPost()).toMatchObject({
      credentialId: CREDENTIAL,
      description: 'Edited caption',
      scheduledDate: new Date(LATER),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    expect(clone).toMatchObject({
      brandId: 'brand-1',
      category: PostCategory.VIDEO,
      credentialId: SECOND,
      sourceActionId: 'turbo-project-item:item-1',
      targetExecutionState: TargetExecutionState.SCHEDULED,
      targetIdempotencyKey: `turbo-project-item:item-1:${SECOND}`,
    });
    expect(mediaOf(clone?.id)).toEqual(['image-post-item-1']);
    expect(sentTo()).toEqual([
      [CREDENTIAL, 'post-item-1', 'scheduled'],
      [SECOND, clone?.id, 'scheduled'],
    ]);
    expect(item().scheduledAt).toBeInstanceOf(Date);
    expect(world.row('turboProject', 'project-1')).toMatchObject({
      settings: {
        schedule: {
          targets: [
            expect.objectContaining({ credentialId: CREDENTIAL }),
            expect.objectContaining({ credentialId: SECOND }),
          ],
        },
      },
      step: TurboProjectStep.SCHEDULE,
    });
    // Both posts went out under a publish approval.
    expect(reviewPost().publishApprovalId).toEqual(expect.any(String));
    expect(clone?.publishApprovalId).toEqual(expect.any(String));
  });

  it.each([
    ['swapped in the inbox', false],
    ['deleted from the Library since', true],
  ])(
    'publishes the media the draft carries now, %s',
    async (_label, isDeleted) => {
      approvedItem();
      world.seed('ingredient', {
        category: 'IMAGE',
        id: 'swapped',
        isDeleted,
        organizationId: 'org-1',
      });
      world.rows('postIngredient')[0].ingredientId = 'swapped';

      // A new draft for another account may not pick up deleted media.
      await schedule(isDeleted ? [first] : [first, second]);

      expect(mediaOf('post-item-1')).toEqual(['swapped']);
      for (const { id } of extraPosts())
        expect(mediaOf(id)).toEqual(['swapped']);
    },
  );

  it('keeps the caption approved in the inbox when none is given', async () => {
    approvedItem();
    reviewPost().description = 'Rewritten in the inbox';

    await schedule();

    expect(reviewPost().description).toBe('Rewritten in the inbox');
  });

  it('uses a review draft already aimed at the same account', async () => {
    approvedItem();
    reviewPost().credentialId = CREDENTIAL;

    await schedule();

    expect(extraPosts()).toEqual([]);
    expect(sentTo()).toEqual([[CREDENTIAL, 'post-item-1', 'scheduled']]);
  });

  it.each([
    ['aimed at another account', TargetExecutionState.DRAFT],
    ['already scheduled outside the project', TargetExecutionState.SCHEDULED],
  ])('leaves a review draft %s where it is', async (_label, state) => {
    approvedItem();
    Object.assign(reviewPost(), {
      credentialId: SECOND,
      targetExecutionState: state,
    });

    await schedule();

    expect(reviewPost()).toMatchObject({
      credentialId: SECOND,
      targetExecutionState: state,
    });
    expect(sentTo()).toEqual([[CREDENTIAL, extraPosts()[0]?.id, 'scheduled']]);
  });

  it('reuses, and restores, the draft already written for an account', async () => {
    approvedItem();
    world.seedPost('clone', {
      credentialId: null,
      isDeleted: true,
      targetIdempotencyKey: `turbo-project-item:item-1:${SECOND}`,
    });

    await schedule([first, second]);

    expect(world.rows('post')).toHaveLength(2);
    expect(post('clone')).toMatchObject({
      isDeleted: false,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
  });

  it('records every extra draft on the review item before it can go out', async () => {
    approvedItem();
    let linked: unknown;
    world.world.onQuery = (statement) => {
      if (statement === 'publishApproval.create' && extraPosts().length)
        linked ??= structuredClone(
          world.reviewItem('review-item-1').destinationPostIds,
        );
    };

    await schedule([first, second]);

    const ids = [extraPosts()[0]?.id];
    expect(linked).toEqual(ids);
    expect(world.reviewItem('review-item-1').destinationPostIds).toEqual(ids);
  });

  it('schedules once when two requests arrive together', async () => {
    approvedItem();

    const results = await Promise.all([schedule(), schedule()]);

    expect(results).toEqual([
      { failedCount: 0, scheduledCount: 1 },
      { failedCount: 0, scheduledCount: 0 },
    ]);
    expect(world.rows('publishApproval')).toHaveLength(1);
  });
});

describe('scheduling again', () => {
  const bound = (credentialId: string, status: string) => ({
    credentialId,
    postId: 'post-item-1',
    status,
  });
  const wentOut = (state = TargetExecutionState.SCHEDULED) => {
    Object.assign(reviewPost(), {
      credentialId: CREDENTIAL,
      publishApprovalId: 'approval-1',
      targetExecutionState: state,
    });
  };

  it('sends only to the accounts that have not gone out', async () => {
    approvedItem({ scheduledTargets: [bound(CREDENTIAL, 'scheduled')] });
    wentOut();

    const result = await schedule([first, second]);

    expect(result).toEqual({ failedCount: 0, scheduledCount: 1 });
    expect(sentTo().map(([credentialId]) => credentialId)).toEqual([
      CREDENTIAL,
      SECOND,
    ]);
    expect(world.rows('publishApproval')).toHaveLength(1);
  });

  it('sends again a post a review decision pulled back to draft', async () => {
    approvedItem({
      scheduledAt: new Date('2026-09-28T11:00:00Z'),
      scheduledTargets: [bound(CREDENTIAL, 'scheduled')],
    });
    reviewPost().credentialId = CREDENTIAL;

    const result = await schedule();

    expect(result).toEqual({ failedCount: 0, scheduledCount: 1 });
    expect(reviewPost().targetExecutionState).toBe(
      TargetExecutionState.SCHEDULED,
    );
  });

  it('records, without resending, a publish whose outcome was never saved', async () => {
    approvedItem({ scheduledTargets: [bound(CREDENTIAL, 'pending')] });
    wentOut(TargetExecutionState.PUBLISHED);

    const result = await schedule();

    expect(result).toEqual({ failedCount: 0, scheduledCount: 1 });
    expect(world.rows('publishApproval')).toEqual([]);
    expect(sentTo()).toEqual([[CREDENTIAL, 'post-item-1', 'scheduled']]);
  });

  it('reuses the post bound to an account whose first attempt failed', async () => {
    approvedItem({ scheduledTargets: [bound(SECOND, 'failed')] });

    await schedule([first, second]);

    expect(reviewPost().credentialId).toBe(SECOND);
    expect(extraPosts().map(({ credentialId }) => credentialId)).toEqual([
      CREDENTIAL,
    ]);
  });
});

describe('a post already sitting on the account', () => {
  it('is scheduled again when no publish approval covers it', async () => {
    approvedItem();
    Object.assign(reviewPost(), {
      credentialId: CREDENTIAL,
      scheduledDate: new Date(LATER),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });

    await schedule();

    expect(reviewPost().publishApprovalId).toEqual(expect.any(String));
  });
});

describe('a destination that fails', () => {
  it('counts an account the channel refuses as failed', async () => {
    approvedItem();

    const result = await schedule([first], { 'item-1': 'x'.repeat(100_000) });

    expect(result).toEqual({ failedCount: 1, scheduledCount: 0 });
    expect(sentTo()).toEqual([[CREDENTIAL, 'post-item-1', 'failed']]);
    expect(item().scheduledAt).toBeNull();
  });

  it('keeps what went out when the media of an item is gone for the next account', async () => {
    approvedItem();
    world.row('ingredient', 'image-post-item-1').isDeleted = true;

    const result = await schedule([first, second]);

    expect(result).toEqual({ failedCount: 1, scheduledCount: 1 });
    expect(sentTo()).toEqual([[CREDENTIAL, 'post-item-1', 'scheduled']]);
    expect(extraPosts()).toEqual([]);
    expect(world.row('turboProject', 'project-1')).toMatchObject({
      settings: { schedule: { targets: [first, second] } },
      step: TurboProjectStep.SCHEDULE,
    });
  });

  it('keeps the other accounts going when one call fails', async () => {
    approvedItem();
    let calls = 0;
    world.world.onQuery = (statement) => {
      if (statement === 'publishApproval.create' && ++calls === 1)
        throw new Error('Media readiness failed for one approval');
    };

    const result = await schedule([first, second]);

    expect(result).toEqual({ failedCount: 1, scheduledCount: 1 });
    expect(bindings().map(({ status }) => status)).toEqual([
      'failed',
      'scheduled',
    ]);
  });

  it('counts what really went out when the call fails after committing', async () => {
    approvedItem();
    vi.mocked(world.logger.log).mockImplementation((message: unknown) => {
      if (message === 'Batch scheduled posts') throw new Error('log sink down');
    });

    const result = await schedule();

    expect(result).toEqual({ failedCount: 0, scheduledCount: 1 });
    expect(sentTo()).toEqual([[CREDENTIAL, 'post-item-1', 'scheduled']]);
  });
});

describe('what may be scheduled', () => {
  const nothingSent = () => {
    expect(world.rows('publishApproval')).toEqual([]);
    expect(extraPosts()).toEqual([]);
  };

  it('reads the inbox decision only once the review lock is held', async () => {
    approvedItem();
    world.world.onReviewLock = () => {
      world.row('turboRunItem', 'review-item-1').reviewDecision = 'REJECTED';
    };

    await expect(schedule([first, second])).rejects.toThrow(
      'Approve at least one item before scheduling',
    );
    expect(world.reviewLocks).toEqual([
      { organizationId: 'org-1', turboRunIds: ['run-item-1'] },
    ]);
    nothingSent();
  });

  it('refuses an item whose review draft is gone', async () => {
    approvedItem();
    reviewPost().isDeleted = true;

    await expect(schedule([first, second])).rejects.toThrow(
      'Approve at least one item before scheduling',
    );
    expect(world.rows('publishApproval')).toEqual([]);
  });

  it.each([
    ['another brand', { brandId: 'brand-2' }],
    ['another organization', { organizationId: OTHER_ORG }],
  ])('refuses an account of %s', async (_label, overrides) => {
    approvedItem();
    Object.assign(world.row('credential', SECOND), overrides);

    await expect(schedule([second])).rejects.toThrow(
      'not connected to this brand',
    );
    nothingSent();
  });

  it.each(OUTSIDE_CALLERS)(
    'refuses %s a YouTube destination',
    async (_name, caller) => {
      approvedItem();
      world.row('credential', SECOND).platform = 'YOUTUBE';

      await expect(
        runWithActionOrigin(caller, () =>
          schedule([{ credentialId: SECOND, platform: 'youtube' }]),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      nothingSent();
    },
  );

  it('cannot reach a project of another organization', async () => {
    approvedItem();
    world.row('turboProject', 'project-1').organizationId = OTHER_ORG;

    await expect(schedule()).rejects.toThrow(NotFoundException);
    nothingSent();
  });
});
