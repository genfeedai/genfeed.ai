import type { IContentPreview } from '@genfeedai/contracts/interfaces';
import type { ConciergePrivateLinkStatusKey } from '@/features/admin/props/concierge.props';

/**
 * What a visitor gets from a link now. A claimed or archived workspace closes
 * every link, whatever its own dates say.
 */
export function getPrivateLinkStatusKey(
  preview: IContentPreview,
  isAccountClosed: boolean,
  now: number = Date.now(),
): ConciergePrivateLinkStatusKey {
  if (preview.claimedAt) return 'statusClaimed';
  if (preview.revokedAt) return 'statusRevoked';
  if (isAccountClosed) return 'statusClosed';
  return new Date(preview.expiresAt).getTime() <= now
    ? 'statusExpired'
    : 'statusActive';
}
