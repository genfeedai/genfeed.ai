import { TargetExecutionState } from '@genfeedai/contracts';
import { GENERATION_PLACEHOLDER_TEXT } from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';

/** How a generation run may end its own placeholder. */
export type GenerationPlaceholderOutcome =
  | TargetExecutionState.DRAFT
  | TargetExecutionState.FAILED;

/**
 * The row is still a run's own placeholder. A placeholder waits in PUBLISHING,
 * as a post that is really being sent does, so one with an approval or a
 * provider id is never matched. The exception is a row that still holds the
 * placeholder text: runs used to approve those, and the publisher refuses them.
 * A saved draft can still fail when the check after saving stops the run.
 */
export function generationPlaceholderWhere(
  outcome: GenerationPlaceholderOutcome,
) {
  return {
    externalId: null,
    OR: [
      { publishApprovalId: null },
      { description: GENERATION_PLACEHOLDER_TEXT },
    ],
    targetExecutionState:
      outcome === TargetExecutionState.FAILED
        ? { in: [TargetExecutionState.PUBLISHING, TargetExecutionState.DRAFT] }
        : TargetExecutionState.PUBLISHING,
  } satisfies Prisma.PostWhereInput;
}
