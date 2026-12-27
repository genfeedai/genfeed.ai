import { SetMetadata } from '@nestjs/common';

/** Why a route answers the same for a member of any brand, or of none. */
export type BrandLimitExemption =
  /** The signed-in person's own account, settings and purchases. */
  | 'own-account'
  /** The person's own agent threads; their tools hold themselves to the limit. */
  | 'own-conversation'
  /** The member list and the connected services of the organization. */
  | 'organization-directory'
  /** What the app needs to open, before anyone has a brand. */
  | 'app-shell'
  /** Creating the first or next brand. */
  | 'brand-setup'
  /** Entries without a brand that everybody shares. */
  | 'shared-catalog'
  /** The organization's plan and invoices, behind a billing role. */
  | 'billing'
  /** Reads no record of the organization. */
  | 'no-record'
  /** Kept as it is until #13931 decides it. */
  | 'activity-feed';

export const WITHOUT_BRAND_LIMIT_KEY = 'withoutBrandLimit';

/**
 * Takes a route or controller out of the brand limit every other signed-in
 * route follows. It must check the person or their role itself, and return
 * nothing that belongs to a brand. `assigned-brands.exemptions.spec.ts` keeps
 * the full list. See `AssignedBrandsGuard`.
 */
export const WithoutBrandLimit = (reason: BrandLimitExemption) =>
  SetMetadata(WITHOUT_BRAND_LIMIT_KEY, reason);
