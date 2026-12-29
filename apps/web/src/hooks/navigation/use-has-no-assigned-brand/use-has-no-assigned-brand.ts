'use client';

import { isCloudDeployment } from '@genfeedai/config/deployment';
import { useAccessState } from '@genfeedai/contexts/providers/access-state/access-state.provider';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import { isMemberWithoutBrand } from '@/lib/navigation/member-without-brand';

/**
 * Whether the viewer is a member no brand is assigned to: the API refuses them
 * content until an owner or admin assigns one. False while brands or the role
 * are still loading, see {@link useIsBrandAssignmentPending}.
 */
export function useHasNoAssignedBrand(): boolean {
  const { brands, isBrandScopeResolved } = useBrand();
  const { accessState } = useAccessState();

  return (
    isBrandScopeResolved &&
    isMemberWithoutBrand(accessState?.memberRole, brands.length)
  );
}

/**
 * Whether it is still open if the viewer lacks a brand by assignment or because
 * none exists yet. The brands and the role load apart, in either order. Do not
 * send anybody to brand setup before both are known.
 */
export function useIsBrandAssignmentPending(): boolean {
  const { brands, isBrandScopeResolved } = useBrand();
  const { accessState } = useAccessState();

  return (
    isCloudDeployment() &&
    brands.length === 0 &&
    (!isBrandScopeResolved || !accessState)
  );
}

/**
 * Whether the API answers the viewer's reads of brand data. Requests made
 * outside a page's content (badges, usage) wait for it, since the content's own
 * notice does not hold them back.
 */
export function useCanReadBrandData(): boolean {
  const hasNoAssignedBrand = useHasNoAssignedBrand();
  const isPending = useIsBrandAssignmentPending();

  return !hasNoAssignedBrand && !isPending;
}
