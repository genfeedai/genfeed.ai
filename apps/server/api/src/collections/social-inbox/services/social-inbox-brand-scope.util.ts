import type { AccountIdentity } from '@api/collections/credentials/utils/same-account.util';
import { SocialMessageDirection } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';

/** The brand's own rows, or ones stored before rows named a brand. */
export function ownBrandOrNone(
  brandId: string | null | undefined,
): { OR: [{ brandId: string }, { brandId: null }] } | { brandId: null } {
  return brandId ? { OR: [{ brandId }, { brandId: null }] } : { brandId: null };
}

/** Puts the brand's own row before one without a brand. */
export const OWN_BRAND_FIRST = {
  brandId: { nulls: 'last', sort: 'asc' },
} as const;

/** The connected account a comment reached, and its brand. */
export type ReceivingAccount = {
  brandId?: string | null;
  externalId?: AccountIdentity['externalId'];
};

/**
 * The stored rows that settle whether a comment is new to this account. An
 * organization receives a comment once, whichever of its brands got it first.
 * A sent reply counts only for the brand or account that wrote it: to another
 * brand it is a comment to receive.
 */
export function receivedOrOwnReply(
  account: ReceivingAccount,
): Prisma.SocialMessageWhereInput {
  const direction = SocialMessageDirection.OUTBOUND;
  return {
    OR: [
      { direction: SocialMessageDirection.INBOUND },
      { direction, ...ownBrandOrNone(account.brandId) },
      ...(account.externalId
        ? [{ credential: { externalId: account.externalId }, direction }]
        : []),
    ],
  };
}
