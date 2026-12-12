import type { IReleasePolicyHold } from '@genfeedai/contracts/interfaces';
import type {
  ReleaseReviewPost,
  ReleaseReviewSnapshot,
} from '@mcp/shared/interfaces/mcp-release-review.interface';
import {
  RELEASE_REVIEW_META_KEY,
  readReleaseReviewOutcome,
  readReleaseReviewReplay,
  releaseReviewCall,
  withReleaseReviews,
} from '@mcp/ui/card-release-review';
import { buildReleaseReviewView } from '@mcp/ui/card-release-review-view';

const DIGEST_A = 'a'.repeat(64);
const DIGEST_B = 'b'.repeat(64);
const DIGEST_C = 'c'.repeat(64);

function post(
  releaseIndex: number,
  overrides: Partial<ReleaseReviewPost> = {},
): ReleaseReviewPost {
  return {
    accountHandle: 'genfeed',
    accountLabel: 'Genfeed',
    error: null,
    index: releaseIndex,
    isRemoved: false,
    media: [],
    platform: 'linkedin',
    releaseId: null,
    releaseIndex,
    scheduledAt: '2026-12-24T08:00:00.000Z',
    target: { platform: 'linkedin' },
    text: `Post ${releaseIndex + 1} in full`,
    timezone: 'Europe/Paris',
    title: `Post ${releaseIndex + 1}`,
    ...overrides,
  };
}

function snapshot(
  overrides: Partial<ReleaseReviewSnapshot> = {},
): ReleaseReviewSnapshot {
  return {
    digests: [DIGEST_A],
    holds: [],
    isTooLarge: false,
    posts: [post(0)],
    releases: [{ title: 'Post 1' }],
    ...overrides,
  };
}

const VIDEO_HOLD: IReleasePolicyHold = {
  detail: 'Video is always reviewed by a member before it publishes.',
  index: 0,
  isClearedByConfirmation: true,
  platform: 'youtube',
  rule: 'video_always_reviewed',
};

describe('the release review card view (#13003)', () => {
  it('shows a post as it goes out: text, account, local time with zone, cover and settings', () => {
    const view = buildReleaseReviewView(
      snapshot({
        posts: [
          post(0, {
            media: [
              { kind: 'image', order: 0, url: 'https://cdn.genfeed.ai/1.png' },
              { kind: 'image', order: 1, url: 'https://cdn.genfeed.ai/2.png' },
            ],
            target: {
              platform: 'linkedin',
              settings: { isFirstCommentPinned: true },
              visibility: 'public',
            },
          }),
        ],
      }),
      { isBatch: false },
    );

    const [card, summary] = view.cards;
    expect(card).toMatchObject({
      description: 'Post 1 in full',
      id: 'review:0:0',
      releaseIndex: 0,
      status: 'review_pending',
    });
    expect(card.facts).toEqual([
      { label: 'Account', value: 'Genfeed @genfeed' },
      { label: 'Goes out', value: 'Dec 24, 2026, 9:00 AM (Europe/Paris)' },
      { label: 'Visibility', value: 'Public' },
      { label: 'Cover', value: 'Image 1 of 2' },
      { label: 'Settings', value: 'Is first comment pinned: on' },
    ]);
    expect(card.actions).toBeUndefined();
    expect(summary).toMatchObject({
      description: 'Nothing is scheduled until you approve.',
      id: 'review:summary',
      title: 'Ready to schedule',
    });
    expect(summary.actions?.map((action) => action.label)).toEqual([
      'Approve & schedule',
      'Request changes',
      'Reject',
    ]);
    expect(view).toMatchObject({ isApproval: true, layout: 'cards' });
  });

  it('says a mandatory video review is met by approving, and a hard hold stays held', () => {
    const view = buildReleaseReviewView(
      snapshot({
        holds: [
          VIDEO_HOLD,
          {
            detail: 'The caption uses a banned phrase.',
            index: 0,
            isClearedByConfirmation: false,
            platform: 'youtube',
            rule: 'banned_phrase',
          },
        ],
        posts: [post(0, { platform: 'youtube' })],
      }),
      { isBatch: false },
    );

    expect(view.cards[0].issues).toEqual([
      {
        message:
          'The caption uses a banned phrase. This stays held after you approve, until a member approves it in Genfeed.',
        severity: 'error',
      },
      {
        message:
          'Video is always reviewed by a member before it publishes. Approving here counts as that review.',
        severity: 'warning',
      },
    ]);
  });

  it('shows no hold on a text post the Policy does not hold', () => {
    const view = buildReleaseReviewView(snapshot({ holds: [VIDEO_HOLD] }), {
      isBatch: false,
    });

    expect(view.cards[0].issues).toBeUndefined();
  });

  it('offers no approve when the posts could not be shown, and says so', () => {
    const view = buildReleaseReviewView(
      snapshot({ digests: null, holds: null, posts: null }),
      { isBatch: false },
    );

    const [summary] = view.cards;
    expect(summary.actions?.map((action) => action.label)).toEqual([
      'Request changes',
      'Reject',
    ]);
    expect(summary.issues?.map((issue) => issue.message)).toEqual([
      'The posts could not be shown in full here, so they cannot be approved on this card. Confirm in the conversation instead.',
      'The brand Policy could not be checked just now, so a post may still be held for review after you approve.',
    ]);
  });

  it('says an approval was refused because the content changed since review', () => {
    const view = buildReleaseReviewView(snapshot(), {
      isBatch: false,
      isStale: true,
    });

    expect(view.cards[1].issues?.[0]).toMatchObject({
      message: expect.stringContaining(
        'Something changed since you reviewed it',
      ),
      severity: 'error',
    });
  });

  it('gives each release of a batch its own answer, once, even across channels', () => {
    const view = buildReleaseReviewView(
      snapshot({
        digests: [DIGEST_A, DIGEST_B],
        posts: [post(0), post(0, { platform: 'x' }), post(1)],
        releases: [{}, {}],
      }),
      { isBatch: true },
    );

    expect(
      view.cards.map((card) => [
        card.id,
        card.actions?.map((action) => action.label) ?? [],
      ]),
    ).toEqual([
      ['review:0:0', ['Approve & schedule', 'Request changes', 'Reject']],
      ['review:0:1', []],
      ['review:1:2', ['Approve & schedule', 'Request changes', 'Reject']],
      [
        'review:summary',
        ['Approve & schedule all 2', 'Request changes', 'Reject'],
      ],
    ]);
    expect(view.cards[2].actions?.[2]).toMatchObject({
      indexes: [1],
      prompt: 'I rejected post 2 of 2 on the review card. Do not schedule it.',
    });
  });
});

describe('the release review replay', () => {
  const batch = {
    [RELEASE_REVIEW_META_KEY]: {
      digests: [DIGEST_A, DIGEST_B, DIGEST_C],
      input: {
        brandId: 'brand-1',
        idempotencyKey: 'batch-key',
        releases: [{ title: 'a' }, { title: 'b' }, { title: 'c' }],
      },
      name: 'create_scheduled_release',
    },
  };

  it('reads only a whole replay, with one well-formed digest per release', () => {
    expect(readReleaseReviewReplay(batch)).toMatchObject({
      digests: [DIGEST_A, DIGEST_B, DIGEST_C],
      name: 'create_scheduled_release',
    });
    const meta = batch[RELEASE_REVIEW_META_KEY];
    for (const broken of [
      { ...meta, digests: [DIGEST_A, DIGEST_B] },
      { ...meta, digests: [DIGEST_A, DIGEST_B, 'not-a-digest'] },
      { ...meta, name: '' },
      { ...meta, input: {} },
    ]) {
      expect(
        readReleaseReviewReplay({ [RELEASE_REVIEW_META_KEY]: broken }),
      ).toBeUndefined();
    }
    expect(readReleaseReviewReplay(undefined)).toBeUndefined();
  });

  it('approves the whole call as reviewed, confirmed, with its digests', () => {
    const replay = readReleaseReviewReplay(batch);
    if (!replay) throw new Error('replay');

    expect(releaseReviewCall(replay, [0, 1, 2], 'acme')).toEqual({
      arguments: {
        brandId: 'brand-1',
        confirmed: true,
        idempotencyKey: 'batch-key',
        organization: 'acme',
        releases: [{ title: 'a' }, { title: 'b' }, { title: 'c' }],
        reviewDigests: [DIGEST_A, DIGEST_B, DIGEST_C],
      },
      name: 'create_scheduled_release',
    });
  });

  it('approves part of a batch without the batch key, whose positions would not line up', () => {
    const replay = readReleaseReviewReplay(batch);
    if (!replay) throw new Error('replay');

    expect(releaseReviewCall(replay, [2]).arguments).toEqual({
      brandId: 'brand-1',
      confirmed: true,
      release: { title: 'c' },
      reviewDigests: [DIGEST_C],
    });
    expect(releaseReviewCall(replay, [0, 2]).arguments).toEqual({
      brandId: 'brand-1',
      confirmed: true,
      releases: [{ title: 'a' }, { title: 'c' }],
      reviewDigests: [DIGEST_A, DIGEST_C],
    });
  });

  it('keeps a catalog call wrapped in its action', () => {
    const replay = readReleaseReviewReplay({
      [RELEASE_REVIEW_META_KEY]: {
        action: 'create',
        digests: [DIGEST_A],
        input: { release: { title: 'a' } },
        name: 'schedule_release',
      },
    });
    if (!replay) throw new Error('replay');

    expect(releaseReviewCall(replay, [0])).toEqual({
      arguments: {
        action: 'create',
        input: {
          confirmed: true,
          release: { title: 'a' },
          reviewDigests: [DIGEST_A],
        },
      },
      name: 'schedule_release',
    });
  });
});

describe('the release review outcome', () => {
  it('maps created positions back to the reviewed releases and fails the rest', () => {
    expect(
      readReleaseReviewOutcome(
        {
          structuredContent: {
            data: { created: [{ id: 'r', index: 1 }], failed: [] },
          },
        },
        [0, 2],
      ),
    ).toEqual({ 0: 'failed', 2: 'scheduled' });
  });

  it('tells a changed review from a failure', () => {
    expect(
      readReleaseReviewOutcome(
        {
          isError: true,
          structuredContent: { code: 'confirmation_required' },
        },
        [0],
      ),
    ).toEqual({ 0: 'changed' });
    expect(readReleaseReviewOutcome({ isError: true }, [0])).toEqual({
      0: 'failed',
    });
    expect(readReleaseReviewOutcome({ structuredContent: {} }, [0])).toEqual({
      0: 'scheduled',
    });
  });

  it('turns answered posts into receipts and offers only what is still open', () => {
    const view = buildReleaseReviewView(
      snapshot({
        digests: [DIGEST_A, DIGEST_B, DIGEST_C],
        posts: [post(0), post(1), post(2)],
        releases: [{}, {}, {}],
      }),
      { isBatch: true },
    );

    const answered = withReleaseReviews(view, { 0: 'scheduled', 1: 'failed' });

    const [first, second, third, summary] = answered.cards;
    expect(first).toMatchObject({ actions: [], status: 'review_scheduled' });
    expect(first.facts).toContainEqual({
      label: 'Goes out',
      value: 'Dec 24, 2026, 9:00 AM (Europe/Paris)',
    });
    expect(second.status).toBe('failed');
    expect(second.actions?.map((action) => action.label)).toEqual([
      'Try again',
    ]);
    expect(third.status).toBe('review_pending');
    expect(summary.actions?.map((action) => action.label)).toEqual([
      'Approve & schedule remaining 2',
      'Request changes',
      'Reject',
    ]);

    const done = withReleaseReviews(view, {
      0: 'scheduled',
      1: 'rejected',
      2: 'changes_requested',
    });
    expect(done.cards[3]).toMatchObject({
      actions: [],
      description: '1 scheduled · 1 sent back for changes · 1 rejected.',
      status: '',
    });
  });
});
