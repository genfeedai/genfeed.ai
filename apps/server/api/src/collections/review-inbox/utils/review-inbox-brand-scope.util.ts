/**
 * The brands a read may cover. `undefined` means every brand. A brand-scoped
 * view narrows to that brand, and never past what a brand-restricted member
 * may see.
 */
export function resolveAllowedBrandIds(
  brandId: string | null,
  memberBrandIds: string[] | undefined,
): string[] | undefined {
  if (!brandId) return memberBrandIds;
  if (memberBrandIds && !memberBrandIds.includes(brandId)) return [];
  return [brandId];
}
