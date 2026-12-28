import type {
  PublishApprovalContractCodec,
  PublishApprovalRow,
} from '@api/publish-approvals/publish-approval-contract.codec';
import { PublishApprovalStatus } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ConflictException } from '@nestjs/common';

type ApprovalEnding = { actorId?: string; at: Date; reason: string };

/**
 * Compare-and-set an invalidation on the status that was just read. The read
 * and the write are separate statements, so an execution claim can land
 * between them; matching on id alone would then overwrite EXECUTING while the
 * provider call is already in flight.
 */
const invalidateObservedApproval = traced(
  'invalidateObservedApproval',
  async (
    tx: Pick<Prisma.TransactionClient, 'publishApproval'>,
    codec: PublishApprovalContractCodec,
    observed: PublishApprovalRow,
    ending: ApprovalEnding,
  ): Promise<void> => {
    const from = codec.parseStatus(observed.status);
    try {
      await tx.publishApproval.update({
        data: {
          invalidatedAt: ending.at,
          invalidationReason: ending.reason,
          status: PublishApprovalStatus.INVALIDATED,
          statusTransitions: codec.toJson([
            ...codec.readTransitions(observed.statusTransitions),
            codec.transition(
              from,
              PublishApprovalStatus.INVALIDATED,
              ending.actorId,
              ending.reason,
            ),
          ]),
        },
        where: {
          id: observed.id,
          organizationId: observed.organizationId,
          status: from,
        },
      });
    } catch (error: unknown) {
      // P2025: the status guard matched no row, so the approval moved on.
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2025'
      ) {
        throw new ConflictException(
          'Cannot invalidate a publish approval that changed while it was being invalidated.',
        );
      }
      throw error;
    }
  },
);

/** Ends every active approval of a post, unless a run is publishing one. */
export const invalidateActiveApprovals = traced(
  'invalidateActiveApprovals',
  async (
    tx: Pick<Prisma.TransactionClient, 'publishApproval'>,
    codec: PublishApprovalContractCodec,
    active: readonly PublishApprovalRow[],
    ending: ApprovalEnding & { inFlightMessage: string },
  ): Promise<void> => {
    const isPublishing = active.some(
      ({ status }) =>
        codec.parseStatus(status) === PublishApprovalStatus.EXECUTING,
    );
    if (isPublishing) throw new ConflictException(ending.inFlightMessage);
    for (const approval of active) {
      await invalidateObservedApproval(tx, codec, approval, ending);
    }
  },
);
