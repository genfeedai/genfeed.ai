import type { CreditTransaction } from '@genfeedai/prisma';

const GENERATION_REFERENCE_TYPES: readonly string[] = [
  'agent-media:generation',
  'agent-media:voice-generation',
];

/** The asset a ledger row itself names, or null when it names none. */
export function readGeneratedAssetId(
  transaction: Pick<
    CreditTransaction,
    'metadata' | 'referenceId' | 'referenceType'
  >,
): string | null {
  const metadata =
    transaction.metadata !== null &&
    typeof transaction.metadata === 'object' &&
    !Array.isArray(transaction.metadata)
      ? transaction.metadata
      : {};
  if (typeof metadata.assetId === 'string' && metadata.assetId.trim()) {
    return metadata.assetId.trim();
  }
  return transaction.referenceId &&
    transaction.referenceType &&
    GENERATION_REFERENCE_TYPES.includes(transaction.referenceType)
    ? transaction.referenceId
    : null;
}
