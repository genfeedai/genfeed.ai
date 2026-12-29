import type {
  ExpiredHold,
  OwedHoldLedger,
  OwedSettlement,
  RecordOwedSettlementInput,
} from '@api/collections/credits/interfaces/owed-settlement.interface';
import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import type { PrismaTransactionClient } from '@api/helpers/utils/transaction/transaction.util';
import { scopedWhere } from '@api/index';
import { ActivitySource, CreditReservationStatus } from '@genfeedai/contracts';
import { toPrismaJson } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/** Where an open hold keeps the charge its finished work still owes. */
const OWED_SETTLEMENT_METADATA_KEY = 'owedSettlement';

const isActivitySource = (value: unknown): value is ActivitySource =>
  Object.values(ActivitySource).some((source) => source === value);

/**
 * The owed charge on a hold, when there is a valid one: more than nothing and
 * no more than the hold took.
 */
export function readOwedSettlement(
  metadata: unknown,
  heldCredits: number,
): OwedSettlement | null {
  if (!isRecord(metadata)) return null;
  const owed = metadata[OWED_SETTLEMENT_METADATA_KEY];
  if (!isRecord(owed)) return null;
  const {
    actualCredits,
    actorUserId,
    brandId,
    description,
    settlementIdempotencyKey,
    source,
  } = owed;
  if (
    typeof actualCredits !== 'number' ||
    !(actualCredits > 0) ||
    actualCredits > heldCredits ||
    typeof actorUserId !== 'string' ||
    typeof description !== 'string' ||
    typeof settlementIdempotencyKey !== 'string' ||
    !settlementIdempotencyKey ||
    !isActivitySource(source) ||
    (brandId !== undefined && typeof brandId !== 'string')
  )
    return null;
  return {
    actualCredits,
    actorUserId,
    ...(brandId ? { brandId } : {}),
    description,
    settlementIdempotencyKey,
    source,
  };
}

/**
 * Keeps the charge of finished work whose settle failed on its open hold and
 * makes the hold due now, so the expiry sweep charges it instead of giving
 * the credits back. False when the hold is no longer open.
 */
export const keepOwedSettlement = traced(
  'keepOwedSettlement',
  async (
    tx: PrismaTransactionClient,
    input: RecordOwedSettlementInput,
    now: Date,
  ): Promise<boolean> => {
    const hold = await tx.creditReservation.findFirst({
      where: scopedWhere(input.organizationId, { id: input.reservationId }),
    });
    if (
      hold?.status !== CreditReservationStatus.RESERVED ||
      !readOwedSettlement(
        { [OWED_SETTLEMENT_METADATA_KEY]: input.owed },
        hold.amount,
      )
    )
      return false;
    const claimed = await tx.creditReservation.updateMany({
      data: {
        expiresAt: now,
        metadata: toPrismaJson({
          ...(isRecord(hold.metadata) ? hold.metadata : {}),
          [OWED_SETTLEMENT_METADATA_KEY]: input.owed,
        }),
      },
      where: scopedWhere(input.organizationId, {
        id: hold.id,
        status: CreditReservationStatus.RESERVED,
      }),
    });
    return claimed.count === 1;
  },
);

/**
 * Charges finished work whose own settle failed. Its settlement key is the
 * one the work would have used, so work that was charged since (a retry of
 * the same work) is not charged again: the hold is given back instead.
 */
export const settleOwedHold = traced(
  'settleOwedHold',
  async (ledger: OwedHoldLedger, hold: ExpiredHold): Promise<void> => {
    const owed = readOwedSettlement(hold.metadata, hold.amount);
    if (!owed) return;
    try {
      await ledger.settle({
        actorUserId: owed.actorUserId,
        actualAmount: owed.actualCredits,
        brandId: owed.brandId,
        description: owed.description,
        organizationId: hold.organizationId,
        reservationId: hold.id,
        settlementIdempotencyKey: owed.settlementIdempotencyKey,
        source: owed.source,
      });
    } catch (error: unknown) {
      if (!isPrismaUniqueConstraintError(error)) throw error;
      await ledger.release({
        organizationId: hold.organizationId,
        reason: 'expiry',
        reservationId: hold.id,
      });
    }
  },
);
