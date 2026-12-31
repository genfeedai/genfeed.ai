import type { IPost } from '@genfeedai/contracts/interfaces';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';

/** A post that never chose follows the organization's setting. */
export function useIsLinkTracked(post: IPost): boolean {
  const { settings } = useOrganization();
  return post.isLinkTrackingEnabled ?? settings?.isLinkTrackingEnabled ?? true;
}
