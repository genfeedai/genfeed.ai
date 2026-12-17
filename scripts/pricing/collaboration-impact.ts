/**
 * Reads anonymous account cohorts from scripts/reports/collaboration-usage.sql.
 * Counts current editors, not invitations or future guest reviewers. Settings
 * are a usage estimate only, never evidence of a current Stripe subscription.
 */
import { SubscriptionTier } from '@genfeedai/contracts';
import {
  assessCollaborationUsage,
  collaborationPlan,
} from '../../packages/pricing/src/collaboration-plan';

const tiers = Object.values(SubscriptionTier);
const summary = new Map<string, number>();
let total = 0;
for await (const line of console) {
  if (!line.trim()) continue;
  const { tier, brands, editors, organizations, accounts } = JSON.parse(line);
  if (!Number.isSafeInteger(accounts) || accounts < 1)
    throw new RangeError('accounts');
  total += accounts;
  let key = 'Unresolved tier or workspace links';
  if (tiers.includes(tier)) {
    const usage = { brands, editors, organizations, reviewers: 0 };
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
      cohorts: Object.fromEntries([...summary].sort()),
      newPlans: Object.fromEntries(
        tiers.map((tier) => [tier, collaborationPlan(tier)]),
      ),
    },
    null,
    2,
  ),
);
