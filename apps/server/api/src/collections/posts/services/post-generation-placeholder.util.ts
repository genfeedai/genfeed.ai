import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { TargetExecutionState } from '@genfeedai/contracts';
import { GENERATION_PLACEHOLDER_TEXT } from '@genfeedai/contracts/constants';
import type { BrandedGenerationReceiptV1 } from '@genfeedai/contracts/interfaces/content/branded-generation.interface';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

/** How a generation run may end its own placeholder. */
export type GenerationPlaceholderOutcome =
  | TargetExecutionState.DRAFT
  | TargetExecutionState.FAILED;

/** A generation run ending its own placeholder. */
export type GenerationPlaceholderScope = {
  organizationId: string;
  outcome: GenerationPlaceholderOutcome;
};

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

export const assertGenerationPlaceholder = traced(
  'assertGenerationPlaceholder',
  async (
    tx: Pick<Prisma.TransactionClient, 'post'>,
    id: string,
    { organizationId, outcome }: GenerationPlaceholderScope,
  ): Promise<void> => {
    const placeholder = await tx.post.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        ...generationPlaceholderWhere(outcome),
        id,
      }),
    });
    if (!placeholder) throw new NotFoundException('Generation placeholder', id);
  },
);

/** Why a run could not write a placeholder, as stored on the post. */
export function generationFailureFields(
  failure: { code: string; message: string },
  receipt: BrandedGenerationReceiptV1 | null,
) {
  return {
    targetError: {
      code: failure.code,
      failedAt: new Date().toISOString(),
      isRetryable: true,
      message: failure.message,
    },
    ...(receipt
      ? { brandedReceiptId: receipt.id, brandedReceiptState: receipt.state }
      : {}),
  };
}
