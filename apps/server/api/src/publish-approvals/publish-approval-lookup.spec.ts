import { findApprovalPostOrThrow } from '@api/publish-approvals/publish-approval-lookup';
import { TargetExecutionState } from '@genfeedai/contracts';
import { takesPostApprover } from '@genfeedai/helpers/content/post-review.helper';
import type { Prisma } from '@genfeedai/prisma';
import { describe, expect, it } from 'vitest';

/** Answers like the database: only the fields that were asked for. */
function postTable(row: Record<string, unknown>) {
  return {
    findFirst: async ({ select }: { select: Record<string, unknown> }) =>
      Object.fromEntries(
        Object.keys(select).map((field) => [field, row[field]]),
      ),
  } as unknown as Prisma.TransactionClient['post'];
}

describe('findApprovalPostOrThrow', () => {
  const draft = {
    id: 'post-1',
    ingredientLinks: [],
    policyViolations: [],
    targetExecutionState: TargetExecutionState.DRAFT,
  };

  it.each([
    ['came from a review item', { reviewItemId: 'item-1' }, true],
    ['came from a review run', { reviewTurboRunId: 'run-1' }, true],
    [
      'was approved',
      { reviewDecision: 'APPROVED', reviewItemId: 'item-1' },
      false,
    ],
    [
      'a publishing rule held',
      { policyViolations: [{ detail: 'Reviewed.', rule: 'always_reviewed' }] },
      true,
    ],
    ['nobody was asked to review', {}, false],
  ])(
    'reads what decides on an approver for a post that %s',
    async (_what, fields, needsApprover) => {
      const post = await findApprovalPostOrThrow(
        postTable({ ...draft, ...fields }),
        'org-1',
        'post-1',
      );

      expect(takesPostApprover(post)).toBe(needsApprover);
    },
  );
});
