import {
  resolveEffectiveSeatsLimit,
  UNLIMITED_SEATS_FAIR_USE_CEILING,
} from '@api/collections/organization-settings/utils/seat-policy.util';
import { PlanLimitExceededException } from '@api/exceptions/business-logic.exception';
import { isCloudDeployment } from '@genfeedai/config';
import { getUpgradeTierForLimit } from '@genfeedai/pricing';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';
import { ForbiddenException } from '@nestjs/common';

export function assertSeatAvailable(
  tier: string | null | undefined,
  grant: number | null | undefined,
  occupied: number,
) {
  const limit = resolveEffectiveSeatsLimit(tier, grant);
  if (limit === null) {
    if (occupied >= UNLIMITED_SEATS_FAIR_USE_CEILING) {
      throw new ForbiddenException(
        'This organization has reached its member fair-use limit. Contact support to raise it.',
      );
    }
    return;
  }
  if (occupied >= limit) {
    throw new PlanLimitExceededException({
      currentCount: occupied,
      limit,
      resource: 'seats',
      upgradeTier: getUpgradeTierForLimit('seats', tier),
    });
  }
}

// Check the final membership set inside the writing transaction so a warm-up
// handoff can release its operator seat before the customer claims it.
export const verifySeatAdmission = traced(
  'verifySeatAdmission',
  async (
    tx: Prisma.TransactionClient,
    organizationId: string,
    memberId: string,
  ) => {
    if (!isCloudDeployment()) return;
    // Serialize even when settings have not been provisioned. The subsequent
    // count gets a fresh READ COMMITTED snapshot after the previous writer commits.
    const key = `member-seats:${organizationId}`;
    // sql-risk-audit: ignore raw-sql-review -- Transaction lock on one parameterized organization key, with no table scan.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
    // sql-risk-audit: ignore raw-sql-review -- Lock at most one row by unique organizationId until admission commits.
    const [settings] = await tx.$queryRaw<
      { seatsLimit: number; subscriptionTier: string | null }[]
    >`
    SELECT "seatsLimit", "subscriptionTier" FROM "organization_settings"
    WHERE "organizationId" = ${organizationId} FOR UPDATE`;
    const occupied = await tx.member.count({
      where: {
        organizationId,
        id: { not: memberId },
        isActive: true,
        isDeleted: false,
      },
    });
    assertSeatAvailable(
      settings?.subscriptionTier,
      settings?.seatsLimit,
      occupied,
    );
  },
);
