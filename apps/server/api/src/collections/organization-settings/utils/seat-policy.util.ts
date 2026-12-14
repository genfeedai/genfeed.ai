import { SubscriptionTier } from '@genfeedai/contracts';
import { FREE_SEAT_LIMIT, getSeatLimitForTier } from '@genfeedai/pricing';

/**
 * Seat policy resolution.
 *
 * Seats are never a meter — credits are the only meter. FREE, Creator and
 * Pro are solo workspaces (1 seat, no member invites); the first teammate is
 * the upgrade moment. Team includes a fixed number of seats, and Scale and
 * Enterprise include unlimited seats with no billing gate at all.
 *
 * See packages/pricing/src/plans-pricing.ts for the customer-facing promise.
 */

/**
 * Free seats for tiers that do NOT include unlimited seats (FREE — the
 * solo workspace). Mirrors the Prisma `OrganizationSetting.seatsLimit`
 * default applied at org-creation call sites.
 */
export const DEFAULT_FREE_SEATS = FREE_SEAT_LIMIT;

/**
 * Sentinel returned by {@link resolveEffectiveSeatsLimit} for tiers that include
 * unlimited team seats. `null` means "no seat cap and no billing gate".
 */
export const SEATS_UNLIMITED = null;

/**
 * Fair-use abuse ceiling for unlimited-seat tiers.
 *
 * This is NOT a billing gate and NOT a product limit surfaced to customers — it
 * is a defensive backstop against a runaway or compromised account creating an
 * unbounded number of member rows. It sits far above any realistic team so it
 * never reads as a "seat limit".
 */
export const UNLIMITED_SEATS_FAIR_USE_CEILING = 1000;

/**
 * Subscription tiers whose plans include unlimited team seats.
 * - SCALE → $499/mo
 * - ENTERPRISE → custom
 */
const UNLIMITED_SEAT_TIERS: ReadonlySet<string> = new Set([
  SubscriptionTier.SCALE,
  SubscriptionTier.ENTERPRISE,
]);

/**
 * Whether the given subscription tier includes unlimited team seats.
 */
export function isUnlimitedSeatTier(tier: string | null | undefined): boolean {
  return tier != null && UNLIMITED_SEAT_TIERS.has(tier);
}

/**
 * Resolve the effective seat policy for an organization from its subscription
 * tier and stored fair-use seat count.
 *
 * @param tier - the organization's subscription tier (may be undefined/null for
 *   free or legacy orgs).
 * @param storedSeatsLimit - the org's stored free-seat count (fair-use free
 *   allotment before member adds become credit-metered).
 * @returns `null` ({@link SEATS_UNLIMITED}) when seats are unlimited
 *   (Scale/Enterprise); otherwise the larger of the tier's included seats
 *   and the stored seat count.
 */
export function resolveEffectiveSeatsLimit(
  tier: string | null | undefined,
  storedSeatsLimit: number | null | undefined,
): number | null {
  if (isUnlimitedSeatTier(tier)) {
    return SEATS_UNLIMITED;
  }

  // A tier that includes seats (Team) grants them even when the stored count
  // still holds the solo default; a larger stored grant is kept.
  const tierSeats = getSeatLimitForTier(tier) ?? DEFAULT_FREE_SEATS;
  return Math.max(storedSeatsLimit ?? DEFAULT_FREE_SEATS, tierSeats);
}
