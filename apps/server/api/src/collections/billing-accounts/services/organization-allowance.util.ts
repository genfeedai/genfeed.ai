import { resolveOrganizationPaidGrant } from '@api/common/subscriptions/paid-subscription-access.util';
import { PlanLimitExceededException } from '@api/exceptions/business-logic.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import {
  BillingAccountMemberRole,
  BillingAccountOrganizationStatus,
  SubscriptionTier,
} from '@genfeedai/contracts';
import {
  getOrganizationLimitForTier,
  getUpgradeTierForLimit,
} from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

type Client = PrismaService | Prisma.TransactionClient;

const OWNED_ACCOUNT_READ_LIMIT = 100;
const PAID_ORGANIZATION_READ_LIMIT = 100;

const organizationLimitOf = (tier: SubscriptionTier): number =>
  getOrganizationLimitForTier(tier) ?? Number.POSITIVE_INFINITY;

/** The tiers that allow more organizations than the free one. */
const RAISING_TIERS = Object.values(SubscriptionTier).filter(
  (tier) =>
    organizationLimitOf(tier) > organizationLimitOf(SubscriptionTier.FREE),
);

/** The live organizations linked to any of these billing accounts. */
const linkedTo = (billingAccountIds: string[]) => ({
  billingAccountLinks: {
    some: {
      billingAccountId: { in: billingAccountIds },
      isDeleted: false,
      status: BillingAccountOrganizationStatus.LINKED,
    },
  },
  isDeleted: false,
});

/**
 * The most generous tier these billing accounts pay for right now, as far as
 * organizations go. It comes from the settings and subscriptions of their
 * organizations: `BillingAccount.planTier` keeps the tier of the day the
 * account was opened and must not decide anything.
 */
async function readLiveTier(
  client: Client,
  billingAccountIds: string[],
): Promise<SubscriptionTier> {
  const organizations = await client.organization.findMany({
    select: {
      settings: { select: { subscriptionTier: true } },
      subscriptions: {
        select: {
          cancelAtPeriodEnd: true,
          currentPeriodEnd: true,
          plan: true,
          status: true,
        },
        where: { isDeleted: false },
      },
    },
    take: PAID_ORGANIZATION_READ_LIMIT,
    where: {
      ...linkedTo(billingAccountIds),
      settings: { subscriptionTier: { in: RAISING_TIERS } },
    },
  });
  const now = new Date();
  let best = SubscriptionTier.FREE;
  for (const { settings, subscriptions } of organizations) {
    const tier = RAISING_TIERS.find(
      (candidate) => candidate === settings?.subscriptionTier,
    );
    if (
      tier &&
      organizationLimitOf(tier) > organizationLimitOf(best) &&
      resolveOrganizationPaidGrant(subscriptions, tier, now)
    )
      best = tier;
  }
  return best;
}

async function assertRoom(
  client: Client,
  billingAccountIds: string[],
  counted: Prisma.OrganizationWhereInput,
): Promise<void> {
  // A self-hosted installation has no plans and no limit.
  if (!isCloudDeployment()) return;

  const tier = await readLiveTier(client, billingAccountIds);
  const limit = getOrganizationLimitForTier(tier);
  if (limit === null) return;

  const currentCount = await client.organization.count({ where: counted });
  if (currentCount < limit) return;

  throw new PlanLimitExceededException({
    currentCount,
    limit,
    resource: 'organizations',
    upgradeTier: getUpgradeTierForLimit('organizations', tier),
  });
}

/** Refuses when the plan of this billing account allows no more organizations. */
export function assertAccountHasRoom(
  client: Client,
  billingAccountId: string,
): Promise<void> {
  return assertRoom(client, [billingAccountId], linkedTo([billingAccountId]));
}

/**
 * Refuses when this person may not own another organization, for one that gets
 * a billing account of its own: there is no single account whose organizations
 * could be counted, so all the live ones they own are.
 */
export function assertOwnerHasRoom(
  client: Client,
  userId: string,
  ownedAccountIds: string[],
): Promise<void> {
  return assertRoom(client, ownedAccountIds, { isDeleted: false, userId });
}

/** The live billing accounts this person owns. */
export const findOwnedAccountIds = traced(
  'findOwnedAccountIds',
  async (client: Client, userId: string): Promise<string[]> => {
    const accounts = await client.billingAccountMember.findMany({
      select: { billingAccountId: true },
      take: OWNED_ACCOUNT_READ_LIMIT,
      where: {
        billingAccount: { isDeleted: false },
        isDeleted: false,
        role: BillingAccountMemberRole.OWNER,
        userId,
      },
    });
    return accounts.map(({ billingAccountId }) => billingAccountId);
  },
);
