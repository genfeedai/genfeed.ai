/**
 * Reads anonymous account cohorts from scripts/reports/collaboration-usage.sql.
 * Counts active editors and reserved invitations separately. Settings
 * are a usage estimate only, never evidence of a current Stripe subscription.
 */
import { SubscriptionTier } from '@genfeedai/contracts';
import {
  assessCollaborationUsage,
  collaborationPlan,
  evaluateCollaborationChange,
  protectedCollaborationLimits,
} from '../../packages/pricing/src/collaboration-plan';

const tiers = Object.values(SubscriptionTier);
const summary = new Map<string, number>();
const nearLimits = new Map<string, number>();
const invitationPressure = new Map<string, number>();
const observedAt = new Date();
let total = 0;
for await (const line of console) {
  if (!line.trim()) continue;
  const { tier, brands, editors, reservedEditors, organizations, accounts } =
    JSON.parse(line);
  if (!Number.isSafeInteger(accounts) || accounts < 1)
    throw new RangeError('accounts');
  for (const count of [editors, reservedEditors]) {
    if (!Number.isSafeInteger(count) || count < 0)
      throw new RangeError('editors');
  }
  total += accounts;
  let key = 'Unresolved tier or workspace links';
  if (tiers.includes(tier)) {
    const usage = {
      brands,
      editors,
      organizations,
      reviewers: 0,
    };
    // Pending invitations are a forecast, never a permanent grant.
    const { nearLimit, blocked } = evaluateCollaborationChange(
      { tier, protectedLimits: protectedCollaborationLimits(tier, usage) },
      usage,
      { ...usage, editors: editors + reservedEditors },
      observedAt,
    );
    if (blocked.includes('editors')) {
      invitationPressure.set(
        tier,
        (invitationPressure.get(tier) ?? 0) + accounts,
      );
    }
    for (const resource of nearLimit) {
      const bucket = `${tier} ${resource}`;
      nearLimits.set(bucket, (nearLimits.get(bucket) ?? 0) + accounts);
    }
    const { exceeded, upgradeTier } = assessCollaborationUsage(
      tier,
      usage,
      true,
    );
    key = upgradeTier
      ? `${tier} over ${exceeded.join(', ')} → ${upgradeTier}`
      : `${tier} within limits`;
    if (
      tier === SubscriptionTier.SCALE &&
      assessCollaborationUsage(tier, usage).upgradeTier
    ) {
      key = 'scale within limits (grandfathered editors)';
    }
  }
  summary.set(key, (summary.get(key) ?? 0) + accounts);
}
if (!total) throw new Error('No account cohorts received');
console.log(
  JSON.stringify(
    {
      total,
      observedAt,
      accountsExceedingSeatsIfInvitesAccepted: Object.fromEntries(
        [...invitationPressure].sort(),
      ),
      at80To100PercentWithInvites: Object.fromEntries([...nearLimits].sort()),
      cohorts: Object.fromEntries([...summary].sort()),
      newPlans: Object.fromEntries(
        tiers.map((tier) => [tier, collaborationPlan(tier)]),
      ),
    },
    null,
    2,
  ),
);
