import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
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
  ReviewRejectionReason,
  TargetExecutionState,
  TurboRunItemStatus,
  TurboRunStatus,
} from '@genfeedai/contracts';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.unmock('@genfeedai/prisma');

let world: TurboRunWorld;
beforeEach(() => {
  world = createTurboRunWorld();
});

/** Brand feedback is written after the review action returns. */
const settle = async () => {
  vi.useFakeTimers({ toFake: ['setInterval'] });
  await vi.advanceTimersByTimeAsync(0);
  vi.useRealTimers();
};

describe('review inbox counts', () => {
  it('counts the organization by decision and progress', async () => {
    world.seedRun('run-1', [
      world.item('ready-1'),
      world.item('ready-2'),
      world.item('queued', { status: TurboRunItemStatus.PENDING }),
      world.item('working', { status: TurboRunItemStatus.PROCESSING }),
      world.item('approved', { reviewDecision: ReviewDecision.APPROVED }),
      world.item('rejected', {
        reviewDecision: ReviewDecision.REJECTED,
        status: TurboRunItemStatus.SKIPPED,
      }),
      world.item('changes', {
        reviewDecision: ReviewDecision.REQUEST_CHANGES,
      }),
      world.item('failed', { status: TurboRunItemStatus.FAILED }),
    ]);
    world.seedRun('foreign', [world.item('foreign-item')], {
      organizationId: OTHER_ORG,
    });

    const summary = await world.runs.getReviewInboxSummary(ORG);

    expect(summary).toMatchObject({
      approvedCount: 1,
      changesRequestedCount: 1,
      pendingCount: 2,
      readyCount: 2,
      rejectedCount: 1,
    });
    expect(summary.recentItems.map(({ id }) => id).sort()).toEqual([
      'ready-1',
      'ready-2',
    ]);
  });

  it('previews only the newest ready drafts of the requested brand', async () => {
    const clips = {
      clips: [],
      projectId: 'clipper-1',
      runId: 'clipper-run-1',
      schemaVersion: 1,
      status: 'skipped',
    };
    world.seedRun('run-1', [
      world.item('old'),
      world.item('new', { continuityQa: clips, postId: 'post-new' }),
    ]);
    world.row('turboRunItem', 'old').createdAt = new Date('2026-08-01');
    world.row('turboRunItem', 'new').createdAt = new Date('2026-08-02');
    world.seedRun('other-brand', [world.item('elsewhere')], {
      brandId: 'brand-2',
    });

    const summary = await world.runs.getReviewInboxSummary(ORG, BRAND, 1);

    expect(summary.readyCount).toBe(2);
    expect(summary.recentItems).toEqual([
      expect.objectContaining({
        continuityQa: clips,
        id: 'new',
        postId: 'post-new',
        summary: 'Caption',
        turboRunId: 'run-1',
      }),
    ]);
  });

  it('previews a draft with the text its post has now', async () => {
    world.seedPost('post-1', { description: 'The text on the page.' });
    world.seedRun('run-1', [
      world.item('item-1', {
        caption: 'The text as generated.',
        postId: 'post-1',
      }),
    ]);

    const summary = await world.runs.getReviewInboxSummary(ORG);

    expect(summary.recentItems[0]?.summary).toBe('The text on the page.');
  });

  it('keeps the preview strip between one and ten drafts', async () => {
    world.seedRun(
      'run-1',
      Array.from({ length: 12 }, (_, index) => world.item(`item-${index}`)),
    );

    const few = await world.runs.getReviewInboxSummary(ORG, undefined, 0);
    const many = await world.runs.getReviewInboxSummary(ORG, undefined, 50);

    expect(few.recentItems).toHaveLength(1);
    expect(many.recentItems).toHaveLength(10);
  });

  describe('ready YouTube items', () => {
    const readyIds = async () => {
      const { recentItems } = await world.runs.getReviewInboxSummary(ORG);
      return recentItems.map(({ id }) => id).sort();
    };
    beforeEach(() => {
      world.seedRun('run-1', [
        world.item('youtube', { platform: 'youtube' }),
        world.item('instagram', { platform: 'instagram' }),
      ]);
    });

    it.each(OUTSIDE_CALLERS)('are left out for %s', async (_name, caller) => {
      expect(await runWithActionOrigin(caller, readyIds)).toEqual([
        'instagram',
      ]);
    });

    it.each(IN_APP_CALLERS)('are listed for %s', async (_name, caller) => {
      expect(await runWithActionOrigin(caller, readyIds)).toEqual([
        'instagram',
        'youtube',
      ]);
    });
  });
});

describe('listing and opening runs', () => {
  const listed = async (
    query?: Parameters<TurboRunWorld['runs']['getTurboRuns']>[1],
  ) => {
    const { items, total } = await world.runs.getTurboRuns(ORG, query);
    return { ids: items.map(({ id }) => id).sort(), total };
  };

  beforeEach(() => {
    world.seedRun('waiting', [world.item('a')]);
    world.seedRun('decided', [
      world.item('b', { reviewDecision: ReviewDecision.APPROVED }),
    ]);
    world.seedRun('second-brand', [world.item('c')], {
      brandId: 'brand-2',
      status: 'PENDING',
    });
    world.seedRun('deleted', [world.item('d')], { isDeleted: true });
    world.seedRun('foreign', [world.item('e')], { organizationId: OTHER_ORG });
  });

  it('lists every live run of the organization and no other', async () => {
    expect(await listed()).toEqual({
      ids: ['decided', 'second-brand', 'waiting'],
      total: 3,
    });
  });

  it('narrows the list and its total to the requested brand', async () => {
    expect(await listed({ brandId: 'brand-2' })).toEqual({
      ids: ['second-brand'],
      total: 1,
    });
  });

  it('never widens past the brands the caller may see', async () => {
    expect(await listed({ brandIds: [BRAND] })).toEqual({
      ids: ['decided', 'waiting'],
      total: 2,
    });
    expect(await listed({ brandId: 'brand-2', brandIds: [BRAND] })).toEqual({
      ids: [],
      total: 0,
    });
  });

  it('keeps only runs with a finished draft nobody decided on', async () => {
    expect(await listed({ needsReview: true })).toEqual({
      ids: ['second-brand', 'waiting'],
      total: 2,
    });
  });

  it('filters by run status', async () => {
    expect(await listed({ status: TurboRunStatus.PENDING })).toEqual({
      ids: ['second-brand'],
      total: 1,
    });
  });

  it('pages the newest runs first while the total counts them all', async () => {
    world.row('turboRun', 'waiting').createdAt = new Date('2026-01-01');
    world.row('turboRun', 'decided').createdAt = new Date('2026-01-02');
    world.row('turboRun', 'second-brand').createdAt = new Date('2026-01-03');

    expect(await listed({ limit: 1, offset: 1 })).toEqual({
      ids: ['decided'],
      total: 3,
    });
  });

  it('opens a run only inside its organization and allowed brands', async () => {
    await expect(world.runs.getTurboRun('waiting', ORG)).resolves.toMatchObject(
      { brandId: BRAND, id: 'waiting' },
    );
    await expect(world.runs.getTurboRun('foreign', ORG)).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      world.runs.getTurboRun('second-brand', ORG, [BRAND]),
    ).rejects.toThrow(NotFoundException);
  });
});

describe('cancelling and updating a run', () => {
  beforeEach(() => {
    world.seedRun(
      'run-1',
      [
        world.item('waiting', { status: TurboRunItemStatus.PENDING }),
        world.item('done'),
      ],
      { status: 'PENDING' },
    );
  });
  const stored = () => ({
    items: ['waiting', 'done'].map(
      (id) => world.row('turboRunItem', id).status,
    ),
    status: world.row('turboRun', 'run-1').status,
  });

  it('skips only the items still waiting', async () => {
    const summary = await world.runs.cancelTurboRun('run-1', ORG);

    expect(summary.status).toBe(TurboRunStatus.CANCELLED);
    expect(stored()).toEqual({
      items: [TurboRunItemStatus.SKIPPED, TurboRunItemStatus.COMPLETED],
      status: 'CANCELLED',
    });
  });

  it('cancels the same way when the status is set to cancelled', async () => {
    await world.runs.updateTurboRun(
      'run-1',
      { status: TurboRunStatus.CANCELLED },
      ORG,
    );

    expect(stored().items[0]).toBe(TurboRunItemStatus.SKIPPED);
  });

  it('writes another status without touching the items', async () => {
    const summary = await world.runs.updateTurboRun(
      'run-1',
      { status: TurboRunStatus.FAILED },
      ORG,
    );

    expect(summary.status).toBe(TurboRunStatus.FAILED);
    expect(stored()).toEqual({
      items: [TurboRunItemStatus.PENDING, TurboRunItemStatus.COMPLETED],
      status: 'FAILED',
    });
  });

  it("leaves another organization's run alone", async () => {
    await expect(world.runs.cancelTurboRun('run-1', OTHER_ORG)).rejects.toThrow(
      NotFoundException,
    );
    await expect(
      world.runs.updateTurboRun(
        'run-1',
        { status: TurboRunStatus.FAILED },
        OTHER_ORG,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(stored().status).toBe('PENDING');
  });
});

describe('what the brand learns from a review', () => {
  const profile = () => world.rows('harnessProfile')[0];
  const learned = async () => {
    await settle();
    return JSON.stringify(world.rows('harnessProfile'));
  };

  it('keeps a rejected draft and why, under the run brand', async () => {
    world.seedPost('post-1', { description: 'Buy now, limited time only!!!' });
    world.seedRun('run-1', [
      world.item('item-1', {
        caption: 'Buy now, limited time only!!!',
        postId: 'post-1',
      }),
    ]);

    await world.runs.rejectItems(
      'run-1',
      ['item-1'],
      ORG,
      'Too salesy for our voice.',
      MEMBER,
    );

    const text = await learned();
    expect(text).toContain('Buy now, limited time only!!!');
    expect(text).toContain('Too salesy for our voice.');
    expect(text).toContain('turbo_run_item:item-1');
    expect(profile()).toMatchObject({ brandId: BRAND, organizationId: ORG });
  });

  it('stores the picked refusal reason and passes it on with the note', async () => {
    world.seedRun('run-1', [
      world.item('item-1', { caption: 'We are thrilled to announce' }),
    ]);

    const summary = await world.runs.rejectItems(
      'run-1',
      ['item-1'],
      ORG,
      'Nobody talks like this',
      MEMBER,
      ReviewRejectionReason.OFF_VOICE,
    );

    expect(summary.items[0]).toMatchObject({
      rejectionReason: 'off_voice',
      reviewEvents: [
        expect.objectContaining({
          feedback: 'Nobody talks like this',
          rejectionReason: 'off_voice',
          reviewerId: MEMBER,
        }),
      ],
      reviewFeedback: 'Nobody talks like this',
      status: TurboRunItemStatus.SKIPPED,
    });
    expect(await learned()).toContain(
      'Does not sound like the brand: Nobody talks like this',
    );
  });

  it('keeps a change request, using the prompt when there is no caption', async () => {
    world.seedRun('run-1', [
      world.item('item-1', {
        caption: undefined,
        prompt: 'A generic stock-photo style render.',
      }),
    ]);

    await world.runs.requestChanges(
      'run-1',
      ['item-1'],
      ORG,
      'Needs a more distinctive visual.',
    );

    const text = await learned();
    expect(text).toContain('A generic stock-photo style render.');
    expect(text).toContain('Needs a more distinctive visual.');
  });

  it('learns a person-approved, unedited draft as a positive example', async () => {
    world.seedPost('post-1', { description: 'Shipping beats polishing.' });
    world.seedRun('run-1', [
      world.item('item-1', {
        caption: 'Shipping beats polishing.',
        postId: 'post-1',
      }),
    ]);

    await world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER);

    expect(await learned()).toContain('Shipping beats polishing.');
  });

  it.each([
    [
      'approved',
      () => world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER),
    ],
    [
      'refused',
      () => world.runs.rejectItems('run-1', ['item-1'], ORG, 'No', MEMBER),
    ],
    [
      'sent back',
      () => world.runs.requestChanges('run-1', ['item-1'], ORG, 'No', MEMBER),
    ],
  ])(
    'learns the text the reviewer read when an edited draft is %s',
    async (_label, decide) => {
      world.seedPost('post-1', { description: '<p>The text on the page.</p>' });
      world.seedRun('run-1', [
        world.item('item-1', {
          caption: 'The text as generated.',
          postId: 'post-1',
        }),
      ]);

      await decide();

      const text = await learned();
      expect(text).toContain('The text on the page.');
      expect(text).not.toContain('<p>');
      expect(text).not.toContain('The text as generated.');
      expect(world.reviewItem('item-1').caption).toBe(
        '<p>The text on the page.</p>',
      );
    },
  );

  it('does not count an edited draft towards publishing without review', async () => {
    world.seed('agentStrategy', {
      brandId: BRAND,
      config: {},
      id: 'strategy-1',
      isActive: true,
      organizationId: ORG,
      policies: {},
    });
    world.seedPost('post-1', {
      agentStrategyId: 'strategy-1',
      description: 'The text on the page.',
    });
    world.seedRun('run-1', [
      world.item('item-1', {
        caption: 'The text as generated.',
        postId: 'post-1',
      }),
    ]);

    await world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER);

    expect(world.row('agentStrategy', 'strategy-1').policies).toMatchObject({
      publishPolicy: { platformStates: { twitter: { approvalStreak: 0 } } },
    });
  });

  it.each([
    [
      'was rewritten before approval',
      {
        reviewEvents: [
          {
            decision: ReviewDecision.REQUEST_CHANGES,
            feedback: 'Content rewritten',
            reviewedAt: '2026-10-26T10:00:00.000Z',
          },
        ],
      },
    ],
    ['was already approved', { reviewDecision: ReviewDecision.APPROVED }],
    ['has no text', { caption: undefined }],
  ])('learns nothing from a draft that %s', async (_label, overrides) => {
    world.seedPost('post-1', {
      description: 'caption' in overrides ? null : 'Caption',
    });
    world.seedRun('run-1', [
      world.item('item-1', { postId: 'post-1', ...overrides }),
    ]);

    await world.runs.approveItems('run-1', ['item-1'], ORG, MEMBER);

    await settle();
    expect(world.rows('harnessProfile')).toEqual([]);
  });

  it('keeps the decision when the feedback cannot be saved', async () => {
    world.world.onQuery = (statement) => {
      if (statement.startsWith('harnessProfile.'))
        throw new Error('profile store down');
    };
    world.seedRun('run-1', [world.item('item-1')]);

    await world.runs.rejectItems('run-1', ['item-1'], ORG, 'No');
    await settle();

    expect(world.reviewItem('item-1').reviewDecision).toBe(
      ReviewDecision.REJECTED,
    );
  });
});

describe('assigning an item to a reviewer', () => {
  beforeEach(() => {
    world.seedRun('run-1', [
      world.item('item-1', { reviewDecision: ReviewDecision.APPROVED }),
    ]);
  });

  it('assigns an active member and keeps the review decision', async () => {
    const summary = await world.runs.assignItem('run-1', 'item-1', MEMBER, ORG);

    expect(summary.items[0]).toMatchObject({
      assignee: { displayName: 'Ada Lovelace', id: MEMBER },
      assigneeId: MEMBER,
      reviewDecision: ReviewDecision.APPROVED,
    });
    expect(world.row('turboRunItem', 'item-1').assigneeId).toBe(MEMBER);
  });

  it('unassigns and keeps the review decision', async () => {
    await world.runs.assignItem('run-1', 'item-1', MEMBER, ORG);

    const summary = await world.runs.unassignItem('run-1', 'item-1', ORG);

    expect(summary.items[0]).toMatchObject({
      reviewDecision: ReviewDecision.APPROVED,
    });
    expect(summary.items[0]?.assigneeId).toBeUndefined();
    expect(world.row('turboRunItem', 'item-1').assigneeId).toBeNull();
  });

  it.each([
    ['belongs to another organization', { organizationId: OTHER_ORG }, {}],
    ['is inactive', { isActive: false }, {}],
    ['was removed', { isDeleted: true }, {}],
    ['deleted their account', {}, { isDeleted: true }],
  ])('refuses a person who %s', async (_label, member, user) => {
    world.seed('user', { handle: 'x', id: 'user-x', ...user });
    world.seed('member', {
      id: 'member-x',
      isActive: true,
      organizationId: ORG,
      userId: 'user-x',
      ...member,
    });

    await expect(
      world.runs.assignItem('run-1', 'item-1', 'user-x', ORG),
    ).rejects.toThrow(BadRequestException);
    expect(world.row('turboRunItem', 'item-1').assigneeId).toBeNull();
  });

  it('refuses an item the run does not have', async () => {
    await expect(
      world.runs.assignItem('run-1', 'missing', MEMBER, ORG),
    ).rejects.toThrow(NotFoundException);
  });

  it.each(OUTSIDE_CALLERS)(
    'assigns no YouTube item for %s',
    async (_name, caller) => {
      world.seedRun('run-yt', [world.item('yt', { platform: 'youtube' })]);

      await expect(
        runWithActionOrigin(caller, () =>
          world.runs.assignItem('run-yt', 'yt', MEMBER, ORG),
        ),
      ).rejects.toMatchObject({ response: { code: 'youtube_app_only' } });
      expect(world.row('turboRunItem', 'yt').assigneeId).toBeNull();
    },
  );
});

describe('destination posts of a review item', () => {
  const scheduled = (id: string, state = TargetExecutionState.SCHEDULED) =>
    world.seedPost(id, {
      publishApprovalId: `approval-${id}`,
      scheduledDate: new Date(LATER),
      targetExecutionState: state,
    });
  const state = (id: string) => ({
    isDeleted: world.row('post', id).isDeleted,
    state: world.row('post', id).targetExecutionState,
  });
  const approvalOf = (postId: string) =>
    world.rows('publishApproval').find((row) => row.postId === postId)?.status;

  beforeEach(() => {
    scheduled('post-1');
    scheduled('dest-open');
    scheduled('dest-published', TargetExecutionState.PUBLISHED);
    for (const postId of ['post-1', 'dest-open', 'dest-published'])
      world.seed('publishApproval', {
        id: `approval-${postId}`,
        organizationId: ORG,
        postId,
        scopeDigest: postId,
        status: 'approved',
      });
    world.seedRun('run-1', [
      world.item('item-1', {
        destinationPostIds: ['dest-open', 'dest-published'],
        postId: 'post-1',
        reviewDecision: ReviewDecision.APPROVED,
      }),
    ]);
  });

  it('pulls every unpublished post back to draft when changes are requested', async () => {
    await world.runs.requestChanges(
      'run-1',
      ['item-1'],
      ORG,
      'Fix the hook',
      MEMBER,
    );

    expect(state('post-1').state).toBe(TargetExecutionState.DRAFT);
    expect(state('dest-open').state).toBe(TargetExecutionState.DRAFT);
    expect(approvalOf('post-1')).not.toBe('approved');
    expect(approvalOf('dest-open')).not.toBe('approved');
    expect(state('dest-published').state).toBe(TargetExecutionState.PUBLISHED);
    expect(approvalOf('dest-published')).toBe('approved');
  });

  it('cancels every unpublished post when the item is rejected', async () => {
    await world.runs.rejectItems('run-1', ['item-1'], ORG, 'No', MEMBER);

    const cancelled = {
      isDeleted: true,
      state: TargetExecutionState.CANCELLED,
    };
    expect(state('post-1')).toEqual(cancelled);
    expect(state('dest-open')).toEqual(cancelled);
    expect(approvalOf('dest-open')).not.toBe('approved');
    expect(state('dest-published')).toEqual({
      isDeleted: false,
      state: TargetExecutionState.PUBLISHED,
    });
  });

  it('records each further destination on the item once', async () => {
    await world.runs.linkDestinationPosts(
      'run-1',
      'item-1',
      ['dest-open', 'dest-new', 'post-1'],
      ORG,
    );

    expect(world.reviewItem('item-1').destinationPostIds).toEqual([
      'dest-open',
      'dest-published',
      'dest-new',
    ]);
    expect(world.reviewLocks).toEqual([
      { organizationId: ORG, turboRunIds: ['run-1'] },
    ]);
  });

  it("links nothing to an item that is not in the organization's run", async () => {
    await expect(
      world.runs.linkDestinationPosts('run-1', 'missing', ['dest-new'], ORG),
    ).rejects.toThrow(NotFoundException);
    await expect(
      world.runs.linkDestinationPosts(
        'run-1',
        'item-1',
        ['dest-new'],
        OTHER_ORG,
      ),
    ).rejects.toThrow(NotFoundException);
    expect(world.reviewItem('item-1').destinationPostIds).toHaveLength(2);
  });
});
