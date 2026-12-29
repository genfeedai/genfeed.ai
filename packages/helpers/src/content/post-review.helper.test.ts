import { canApprovePosts, ReviewDecision } from '@genfeedai/contracts';
import {
  hasPostReviewLineage,
  isPostAwaitingReview,
  isPostHeld,
  needsPostApprover,
} from '@helpers/content/post-review.helper';
import { describe, expect, it } from 'vitest';

describe('hasPostReviewLineage', () => {
  it('is false for a post with neither a review batch nor a review item', () => {
    expect(hasPostReviewLineage({})).toBe(false);
  });

  it('is true once a review batch id is present', () => {
    expect(hasPostReviewLineage({ reviewTurboRunId: 'batch-1' })).toBe(true);
  });

  it('is true once a review item id is present', () => {
    expect(hasPostReviewLineage({ reviewItemId: 'item-1' })).toBe(true);
  });
});

describe('isPostAwaitingReview', () => {
  it('is false for an ordinary draft with no review lineage', () => {
    expect(isPostAwaitingReview({ reviewDecision: ReviewDecision.UNSET })).toBe(
      false,
    );
  });

  it('is false for a rejected post even with review lineage', () => {
    expect(
      isPostAwaitingReview({
        reviewTurboRunId: 'batch-1',
        reviewDecision: ReviewDecision.REJECTED,
      }),
    ).toBe(false);
  });

  it('is false for an approved post even with review lineage', () => {
    expect(
      isPostAwaitingReview({
        reviewTurboRunId: 'batch-1',
        reviewDecision: ReviewDecision.APPROVED,
      }),
    ).toBe(false);
  });

  it('is true only for a post with review lineage and an unset decision', () => {
    expect(
      isPostAwaitingReview({
        reviewDecision: ReviewDecision.UNSET,
        reviewItemId: 'item-1',
      }),
    ).toBe(true);
  });
});

describe('needsPostApprover', () => {
  it.each([
    ['never sent to review', {}, false],
    ['waiting', { reviewItemId: 'item-1' }, true],
    ['refused', { reviewDecision: ReviewDecision.REJECTED }, true],
    [
      'sent back for changes',
      { reviewDecision: ReviewDecision.REQUEST_CHANGES },
      true,
    ],
    ['approved', { reviewDecision: ReviewDecision.APPROVED }, false],
  ])('reads a post that is %s', (_what, fields, expected) => {
    const post =
      'reviewDecision' in fields
        ? { ...fields, reviewItemId: 'item-1' }
        : fields;
    expect(needsPostApprover(post)).toBe(expected);
  });
});

describe('canApprovePosts', () => {
  it.each([
    ['owner', true],
    ['admin', true],
    ['creator', true],
    ['user', false],
    [null, false],
    [undefined, false],
  ])('answers %s with %s', (role, expected) => {
    expect(canApprovePosts(role)).toBe(expected);
  });
});

describe('isPostHeld', () => {
  const broken = [{ detail: 'Reviewed first.', rule: 'video_always_reviewed' }];

  it.each([
    [
      'paused by a rule',
      { policyViolations: broken, targetExecutionState: 'paused' },
      true,
    ],
    [
      'paused although it was approved once',
      {
        policyViolations: broken,
        publishApprovalId: 'approval-1',
        targetExecutionState: 'paused',
      },
      true,
    ],
    [
      'stopped before its first approval',
      { policyViolations: broken, targetExecutionState: 'draft' },
      true,
    ],
    [
      'approved and scheduled since',
      {
        policyViolations: broken,
        publishApprovalId: 'approval-1',
        targetExecutionState: 'scheduled',
      },
      false,
    ],
    [
      'approved once and back to draft',
      {
        policyViolations: broken,
        publishApprovalId: 'approval-1',
        targetExecutionState: 'draft',
      },
      true,
    ],
    [
      'paused by hand with only a tone note',
      {
        policyViolations: [{ detail: 'Too stiff.', rule: 'guardrail' }],
        targetExecutionState: 'paused',
      },
      false,
    ],
    [
      'paused by hand',
      { policyViolations: [], targetExecutionState: 'paused' },
      false,
    ],
    ['without recorded rules', {}, false],
  ])('reads a post %s', (_what, post, expected) => {
    expect(isPostHeld(post)).toBe(expected);
  });
});
