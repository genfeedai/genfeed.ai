import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { CreditReservationStatus } from '@genfeedai/contracts';
import {
  GENERATION_POOL_WORKLOAD_TYPE,
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import { traced } from '@libs/tracing/traced';
import { HttpException, HttpStatus } from '@nestjs/common';

/** How far back refunded generation failures are counted. */
export const GENERATION_FAILURE_WINDOW_MS = 60 * 60 * 1000;

/**
 * Refunded failures an organization may have inside the window before new
 * generations pause. A provider outage fails a whole batch at once, so the cap
 * sits far above a normal day's failures and only stops sustained churn: runs
 * started and refunded over and over, which spend provider capacity for free.
 */
export const GENERATION_FAILURE_CAP = 200;

const GENERATION_PAUSED_CODE = 'generation_paused_after_failures';

/** Workloads that start a paid generation, so a pause applies to them. */
const GATED_WORKLOAD_TYPES: ReadonlySet<string> = new Set([
  GENERATION_POOL_WORKLOAD_TYPE,
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
]);

/**
 * Too many of the organization's generations failed and were refunded, so no
 * new one starts until older failures leave the window. Answers 429 because it
 * is a rate limit on the organization, not a problem with the request.
 */
export class GenerationPausedAfterFailuresException extends HttpException {
  constructor() {
    super(
      {
        code: GENERATION_PAUSED_CODE,
        detail:
          'Many recent generations failed and were refunded, so new generations are paused for this organization. Try again in a little while.',
        title: 'Generations paused',
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}

/**
 * Refuses a new generation hold while the organization's refunded failures in
 * the window are at the cap. A failed generation is a per-output hold that
 * ended `RELEASED` (failed or never finished) or `EXPIRED` with credits still
 * on it; a request-level pool emptied by splitting it into outputs carries no
 * credits and is not counted. Runs inside the reservation's transaction so the
 * count and the new hold are one decision.
 */
export const assertGenerationFailureCapNotReached = traced(
  'assertGenerationFailureCapNotReached',
  async (
    tx: PrismaTransactionClient,
    input: { organizationId: string; workloadType?: string | null },
    now: Date = new Date(),
  ): Promise<void> => {
    if (!input.workloadType || !GATED_WORKLOAD_TYPES.has(input.workloadType)) {
      return;
    }

    const failures = await tx.creditReservation.count({
      take: GENERATION_FAILURE_CAP,
      where: {
        amount: { gt: 0 },
        isDeleted: false,
        organizationId: input.organizationId,
        status: {
          in: [
            CreditReservationStatus.RELEASED,
            CreditReservationStatus.EXPIRED,
          ],
        },
        updatedAt: {
          gte: new Date(now.getTime() - GENERATION_FAILURE_WINDOW_MS),
        },
        workloadType: MEDIA_GENERATION_WORKLOAD_TYPE,
      },
    });

    if (failures >= GENERATION_FAILURE_CAP) {
      throw new GenerationPausedAfterFailuresException();
    }
  },
);
