import type { OwedSettlement } from '@api/collections/credits/interfaces/owed-settlement.interface';
import { ActivitySource } from '@genfeedai/contracts';
import { isRecord } from '@genfeedai/utils/data/extract.util';

/** Where an open hold keeps the charge its finished work still owes. */
export const OWED_SETTLEMENT_METADATA_KEY = 'owedSettlement';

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
