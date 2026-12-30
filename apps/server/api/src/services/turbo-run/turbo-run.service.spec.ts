import { NotFoundException } from '@api/exceptions/not-found.exception';
import {
  BRAND,
  CREDENTIAL,
  createTurboRunWorld,
  LATER,
  MEMBER,
  ORG,
  OTHER_ORG,
  type TurboRunWorld,
} from '@api/services/turbo-run/turbo-run.world.testing';
import {
  CredentialPlatform,
  ReviewDecision,
  TargetExecutionState,
  TurboRunItemStatus,
  toPrismaCredentialPlatform,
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

describe('approving a draft for the accounts the reviewer picks', () => {
  const LINKEDIN = 'credential-linkedin';
  const approveFor = (credentialIds: string[], scheduledDate?: string) =>
    world.runs.approveItems(
      'run-1',
      ['item-1'],
      ORG,
      MEMBER,
      scheduledDate,
      credentialIds,
    );
  const copies = () =>
    world
      .rows('post')
      .filter((row) => !row.isDeleted && !row.parentId && row.id !== 'post-1');

  beforeEach(() => {
    world.seed('credential', {
      brandId: BRAND,
      id: LINKEDIN,
      isConnected: true,
      organizationId: ORG,
      platform: toPrismaCredentialPlatform(CredentialPlatform.LINKEDIN),
    });
    // What an agent hands over: text and media, no network and no account.
    seedReview({ platform: undefined });
    Object.assign(post(), { credentialId: null, platform: null });
  });

  it('schedules one post per account from a draft without one', async () => {
    world.seed('post', {
      brandId: BRAND,
      category: 'text',
      description: 'Second part',
      id: 'reply-1',
      order: 1,
      organizationId: ORG,
      parentId: 'post-1',
      targetExecutionState: TargetExecutionState.DRAFT,
      userId: MEMBER,
    });

    await approveFor([CREDENTIAL, LINKEDIN], LATER);

    expect(post()).toMatchObject({
      credentialId: CREDENTIAL,
      platform: CredentialPlatform.TWITTER,
      scheduledDate: new Date(LATER),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    const [copy, ...others] = copies();
    expect(others).toEqual([]);
    expect(copy).toMatchObject({
      credentialId: LINKEDIN,
      description: 'Caption',
      organizationId: ORG,
      platform: CredentialPlatform.LINKEDIN,
      reviewDecision: 'APPROVED',
      scheduledDate: new Date(LATER),
      targetExecutionState: TargetExecutionState.SCHEDULED,
    });
    expect(
      world
        .rows('postIngredient')
        .filter((row) => row.postId === copy?.id)
        .map((row) => row.ingredientId),
    ).toEqual(['image-post-1']);
    expect(
      world.rows('post').filter((row) => row.parentId === copy?.id),
    ).toEqual([
      expect.objectContaining({
        credentialId: LINKEDIN,
        description: 'Second part',
        targetExecutionState: TargetExecutionState.SCHEDULED,
      }),
    ]);
    expect(
      world.rows('publishApproval').map((approval) => approval.postId),
    ).toEqual(['post-1', copy?.id]);
    expect(item()).toMatchObject({
      destinationPostIds: [copy?.id],
      platform: CredentialPlatform.TWITTER,
      reviewDecision: ReviewDecision.APPROVED,
    });
  });

  it('keeps the account of the draft when it is one of the picks', async () => {
    post().credentialId = LINKEDIN;
    post().platform = CredentialPlatform.LINKEDIN;

    await approveFor([CREDENTIAL, LINKEDIN], LATER);

    expect(post().credentialId).toBe(LINKEDIN);
    expect(copies().map((copy) => copy.credentialId)).toEqual([CREDENTIAL]);
  });

  it('replaces the posts of an earlier approval with the new pick', async () => {
    await approveFor([CREDENTIAL, LINKEDIN], LATER);
    const [first] = copies();
    await world.runs.requestChanges(
      'run-1',
      ['item-1'],
      ORG,
      'Shorter',
      MEMBER,
    );

    await approveFor([CREDENTIAL], LATER);

    expect(copies()).toEqual([]);
    expect(world.row('post', String(first?.id))).toMatchObject({
      isDeleted: true,
      targetExecutionState: TargetExecutionState.CANCELLED,
    });
    expect(item().destinationPostIds).toEqual([]);
  });

  it('never sends a draft twice to an account that already has it', async () => {
    await approveFor([CREDENTIAL, LINKEDIN], LATER);
    const [first] = copies();
    Object.assign(world.row('post', String(first?.id)), {
      targetExecutionState: TargetExecutionState.PUBLISHED,
    });
    await world.runs.requestChanges(
      'run-1',
      ['item-1'],
      ORG,
      'Shorter',
      MEMBER,
    );

    await approveFor([LINKEDIN, CREDENTIAL], LATER);

    expect(post().credentialId).toBe(CREDENTIAL);
    expect(copies().map((copy) => copy.id)).toEqual([first?.id]);
  });

  it('undoes everything when one account cannot take the post', async () => {
    // Fits X, too long for LinkedIn.
    post().description = 'x'.repeat(10_000);
    const before = stored();

    await expect(approveFor([CREDENTIAL, LINKEDIN], LATER)).rejects.toThrow(
      /Invalid Channel Target/,
    );

    expect(stored()).toEqual(before);
    expect(copies()).toEqual([]);
  });

  it.each([
    ['of another organization', { organizationId: OTHER_ORG }],
    ['of another brand', { brandId: 'brand-2' }],
    ['that lost its connection', { isConnected: false }],
  ])('refuses an account %s', async (_case, overrides) => {
    Object.assign(world.row('credential', LINKEDIN), overrides);
    const before = stored();

    await expect(approveFor([CREDENTIAL, LINKEDIN], LATER)).rejects.toThrow(
      'not connected to this brand',
    );

    expect(stored()).toEqual(before);
  });

  it('refuses accounts without a time', async () => {
    const before = stored();

    await expect(approveFor([CREDENTIAL])).rejects.toThrow(
      'Pick when the post goes out',
    );

    expect(stored()).toEqual(before);
  });
});
