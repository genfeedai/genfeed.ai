import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  BRAND,
  createTurboRunWorld,
  LATER,
  MEMBER,
  ORG,
  OTHER_ORG,
  type TurboRunWorld,
} from '@api/services/turbo-run/turbo-run.world.testing';
import {
  ReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
} from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

let world: TurboRunWorld;
beforeEach(() => {
  world = createTurboRunWorld();
});

const post = () => world.row('post', 'post-1');
const item = () => world.reviewItem('item-1');
/** Everything an approval or refusal could have changed. */
const stored = () =>
  structuredClone({
    approvals: world.rows('publishApproval'),
    items: world.row('turboRun', 'run-1').items,
    pins: world.rows('contentVersionPin'),
    post: post(),
    row: item(),
  });

const seedReview = (overrides: Record<string, unknown> = {}) => {
  world.seedPost('post-1');
  world.seedRun('run-1', [
    world.item('item-1', { postId: 'post-1', ...overrides }),
  ]);
};
const approve = () => world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER);

describe('approving a review item', () => {
  it('schedules a dated draft under an approval and a pinned version', async () => {
    seedReview({
      opportunitySourceType: 'event',
      opportunitySourceUrl: 'https://example.com/coffee',
      scheduledDate: LATER,
    });
    post().scheduledDate = new Date(LATER);

    const result = await approve();

    const [approval] = world.rows('publishApproval');
    const [pin] = world.rows('contentVersionPin');
    expect(approval).toMatchObject({ organizationId: ORG, postId: 'post-1' });
    expect(post()).toMatchObject({
      publishApprovalId: approval?.id,
      reviewDecision: 'APPROVED',
      reviewVersionPinId: pin?.id,
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    expect(post().reviewedAt).toBeInstanceOf(Date);
    expect(item()).toMatchObject({
      reviewDecision: ReviewDecision.APPROVED,
      reviewEvents: [
        expect.objectContaining({
          decision: ReviewDecision.APPROVED,
          reviewerId: MEMBER,
          versionPinId: pin?.id,
        }),
      ],
      versionPinId: pin?.id,
    });
    expect(result.items[0]).toMatchObject({
      publishApproval: expect.objectContaining({ id: approval?.id }),
      versionPinId: pin?.id,
    });

    // Publishing fills in the receipt the reviewer then reads.
    Object.assign(post(), {
      externalId: 'tweet-1',
      publishedAt: new Date(LATER),
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });
    Object.assign(world.row('publishApproval', String(approval?.id)), {
      status: 'published',
    });
    const published = await world.runs.getTurboRun('run-1', ORG);
    expect(published.items[0]).toMatchObject({
      opportunitySourceUrl: 'https://example.com/coffee',
      postExternalId: 'tweet-1',
      publishApproval: expect.objectContaining({ status: 'published' }),
      scheduledDate: LATER,
      versionPinId: pin?.id,
    });
  });

  it('moves an overdue draft to the date the reviewer picks', async () => {
    const overdue = '2020-01-01T09:00:00.000Z';
    seedReview({ scheduledDate: overdue });
    post().scheduledDate = new Date(overdue);

    await world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER, LATER);

    expect(post()).toMatchObject({
      scheduledDate: new Date(LATER),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
  });

  it('refuses a post that is no longer a draft', async () => {
    seedReview();
    post().targetExecutionState = TargetExecutionState.PUBLISHED;
    const before = stored();

    await expect(approve()).rejects.toThrow('Only a current draft');

    expect(stored()).toEqual(before);
  });

  it('keeps the approval of a draft its channel cannot take, as failed', async () => {
    seedReview({ scheduledDate: LATER });
    post().scheduledDate = new Date(LATER);
    post().description = 'x'.repeat(100_000);

    await approve();

    expect(post()).toMatchObject({
      reviewDecision: 'APPROVED',
      targetExecutionState: TargetExecutionState.FAILED,
    });
    expect(item().reviewDecision).toBe(ReviewDecision.APPROVED);
  });

  it('pins an undated draft and leaves it unscheduled', async () => {
    seedReview();

    await approve();

    const [pin] = world.rows('contentVersionPin');
    expect(post()).toMatchObject({
      reviewDecision: 'APPROVED',
      reviewVersionPinId: pin?.id,
      targetExecutionState: TargetExecutionState.DRAFT,
    });
    expect(world.rows('publishApproval')).toEqual([]);
  });

  it('takes the review lock before it reads anything', async () => {
    seedReview();
    let readBeforeLock: string[] = [];
    world.world.onReviewLock = () => {
      readBeforeLock = [...world.statements];
    };

    await approve();

    expect(world.reviewLocks).toEqual([
      { organizationId: ORG, turboRunIds: ['run-1'] },
    ]);
    expect(readBeforeLock).toEqual([]);
  });

  it('changes nothing when the draft cannot be approved', async () => {
    seedReview({ scheduledDate: LATER });
    post().scheduledDate = new Date(LATER);
    const before = stored();
    world.world.onQuery = (statement) => {
      if (statement === 'publishApproval.create')
        throw new Error('Canonical Post changed.');
    };

    await expect(approve()).rejects.toThrow('Canonical Post changed.');

    expect(stored()).toEqual(before);
  });

  it('takes back the post and the pin when the run cannot be saved', async () => {
    seedReview();
    const before = stored();
    world.world.onQuery = (statement) => {
      if (statement === 'turboRun.updateMany')
        throw new Error('run write failed');
    };

    await expect(approve()).rejects.toThrow('run write failed');

    expect(stored()).toEqual(before);
  });

  it('reports a draft that disappeared before the approval finished', async () => {
    seedReview();
    world.world.onQuery = (statement) => {
      if (statement === 'post.updateMany') post().isDeleted = true;
    };

    const error = await approve().catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(NotFoundException);
    expect((error as NotFoundException).getResponse()).toEqual({
      detail: 'A canonical Post disappeared before approval completed.',
      title: 'Resource Not Found',
    });
    expect(item().reviewDecision).toBeUndefined();
  });

  it('approves an older item that never had a post', async () => {
    world.seedRun('run-1', [world.item('item-1')]);

    const result = await approve();

    expect(item().reviewDecision).toBe(ReviewDecision.APPROVED);
    expect(result.items[0]?.versionPinId).toBeUndefined();
    expect(world.rows('contentVersionPin')).toEqual([]);
  });

  it('refuses an unattended approval the brand never allowed', async () => {
    seedReview({ scheduledDate: LATER });
    const before = stored();

    await expect(
      world.runs.approveAutonomousItems('run-1', ['item-1'], ORG, MEMBER),
    ).rejects.toThrow('explicit policy');

    expect(stored()).toEqual(before);
  });

  it('cannot reach a run of another organization', async () => {
    seedReview();

    await expect(
      world.runs.approveItems('run-1', ['item-1'], OTHER_ORG, MEMBER),
    ).rejects.toThrow(NotFoundException);
    expect(item().reviewDecision).toBeUndefined();
  });
});

describe('declining a review item', () => {
  it('returns the post to draft when changes are requested', async () => {
    seedReview();
    post().targetExecutionState = TargetExecutionState.SCHEDULED;

    await world.runs.requestChanges(
      'run-1',
      ['item-1'],
      ORG,
      'Use a clearer opening line.',
      MEMBER,
    );

    expect(post()).toMatchObject({
      isDeleted: false,
      reviewDecision: 'REQUEST_CHANGES',
      reviewFeedback: 'Use a clearer opening line.',
      targetExecutionState: TargetExecutionState.DRAFT,
    });
    expect(item()).toMatchObject({
      reviewDecision: ReviewDecision.REQUEST_CHANGES,
      reviewEvents: [
        expect.objectContaining({
          feedback: 'Use a clearer opening line.',
          reviewerId: MEMBER,
        }),
      ],
      status: TurboRunItemStatus.COMPLETED,
    });
  });

  it('cancels the post when the item is rejected', async () => {
    seedReview();

    await world.runs.rejectItems(
      'run-1',
      ['item-1'],
      ORG,
      'This misses the brief.',
      MEMBER,
    );

    expect(post()).toMatchObject({
      isDeleted: true,
      reviewDecision: 'REJECTED',
      reviewFeedback: 'This misses the brief.',
      targetExecutionState: TargetExecutionState.CANCELLED,
    });
    expect(item()).toMatchObject({
      reviewDecision: ReviewDecision.REJECTED,
      reviewEvents: [expect.objectContaining({ reviewerId: MEMBER })],
      status: TurboRunItemStatus.SKIPPED,
    });
  });
});

describe('reading a reviewed run', () => {
  it('takes the pin from the post for an item stored without one', async () => {
    seedReview();
    post().reviewVersionPinId = 'pin-from-post';

    const result = await world.runs.getTurboRun('run-1', ORG);

    expect(result.items[0]?.versionPinId).toBe('pin-from-post');
  });

  it('names reviewers only through a live membership of this organization', async () => {
    const event = (reviewerId?: string) => ({
      decision: ReviewDecision.APPROVED,
      reviewedAt: '2026-07-20T08:00:00.000Z',
      reviewerId,
    });
    world.seed('user', { firstName: 'Other', handle: 'o', id: 'outsider' });
    world.seed('member', {
      isActive: true,
      organizationId: OTHER_ORG,
      userId: 'outsider',
    });
    world.seed('user', { handle: 'gone', id: 'gone', isDeleted: true });
    world.seed('member', {
      isActive: true,
      organizationId: ORG,
      userId: 'gone',
    });
    seedReview({
      reviewEvents: [event(MEMBER), event('outsider'), event('gone'), event()],
    });

    const result = await world.runs.getTurboRun('run-1', ORG);

    expect(
      result.items[0]?.reviewEvents?.map(({ reviewer }) => reviewer),
    ).toEqual([
      expect.objectContaining({
        displayName: 'Ada Lovelace',
        handle: 'ada',
        id: MEMBER,
      }),
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe('creating a run for an agent strategy', () => {
  const dto = {
    brandId: BRAND,
    count: 1,
    dateRange: { end: '2026-09-25', start: '2026-09-24' },
    platforms: ['instagram'],
  };

  it('stores the strategy and answers a repeated request with the same run', async () => {
    world.seed('agentStrategy', {
      brandId: BRAND,
      id: 'strategy-1',
      organizationId: ORG,
    });
    const create = () =>
      world.runs.createTurboRun(dto, MEMBER, ORG, 'request-1', 'strategy-1');

    const first = await create();
    const second = await create();

    expect(second.id).toBe(first.id);
    expect(world.rows('turboRun')).toEqual([
      expect.objectContaining({ agentStrategyId: 'strategy-1' }),
    ]);
  });
});
