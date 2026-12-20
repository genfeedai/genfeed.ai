import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { normalizeActivityDocument } from '@api/collections/activities/utils/activity-document.util';
import {
  CHARGE_MODEL,
  FOLDED_WHERE,
} from '@api/collections/activities/utils/folded-rows.util';
import { parseActivityValue } from '@api/helpers/utils/activity-value/activity-value.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { isMediaGenerationKey } from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

interface FoldedCharges {
  activityIds: string[];
  credits: number;
  isRead: boolean;
}

/**
 * The charge rows folded into each of the given rows, and what they add up to.
 * The sum covers every charge; the ids and the read state only those a member
 * limited to `memberBrandIds` may read.
 */
async function loadFoldedCharges(
  prisma: PrismaService,
  organizationId: string,
  activityIds: string[],
  memberBrandIds?: readonly string[],
): Promise<Map<string, FoldedCharges>> {
  const folded = new Map<string, FoldedCharges>();
  // sql-risk-audit: ignore unbounded-read -- Only the charge rows folded into the generations of one activity page. A take could drop a charge and understate what a generation cost.
  const rows = await prisma.activity.findMany({
    where: scopedWhere(organizationId, {
      AND: [FOLDED_WHERE],
      entityModel: CHARGE_MODEL,
      foldedIntoId: { in: activityIds },
    }),
  });
  if (!rows.length) return folded;
  const charges = await prisma.creditTransaction.findMany({
    select: { amount: true, id: true },
    take: rows.length,
    where: scopedWhere(organizationId, {
      id: { in: rows.flatMap(({ entityId }) => entityId ?? []) },
    }),
  });
  const amounts = new Map(charges.map(({ amount, id }) => [id, amount]));
  for (const row of rows) {
    const { brandId, entityId, foldedIntoId, id, isRead } =
      normalizeActivityDocument(row as ActivityDocument);
    if (!entityId || !foldedIntoId) continue;
    const entry = folded.get(foldedIntoId) ?? {
      activityIds: [],
      credits: 0,
      isRead: true,
    };
    entry.credits += amounts.get(entityId) ?? 0;
    if (!memberBrandIds || (brandId && memberBrandIds.includes(brandId))) {
      entry.activityIds.push(id);
      entry.isRead &&= Boolean(isRead);
    }
    folded.set(foldedIntoId, entry);
  }
  return folded;
}

/**
 * Shows on each generation's row what it cost. Its credit charges have
 * activity rows of their own, which the list leaves out because they are marked
 * as folded into this one (`standaloneRows`).
 *
 * Every read is by id and scoped to the activity's own organization.
 */
export const foldGenerationCharges = traced(
  'foldGenerationCharges',
  async (
    prisma: PrismaService,
    activities: ActivityDocument[],
    memberBrandIds?: readonly string[],
  ): Promise<ActivityDocument[]> => {
    const idsByOrganization = new Map<string, string[]>();
    for (const { id, key, organizationId } of activities) {
      if (!organizationId || !isMediaGenerationKey(key ?? '')) continue;
      const ids = idsByOrganization.get(organizationId) ?? [];
      ids.push(id);
      idsByOrganization.set(organizationId, ids);
    }
    const folded = new Map(
      (
        await Promise.all(
          [...idsByOrganization].map(([organizationId, ids]) =>
            loadFoldedCharges(prisma, organizationId, ids, memberBrandIds),
          ),
        )
      ).flatMap((entries) => [...entries]),
    );

    return activities.map((activity) => {
      const charges = folded.get(activity.id);
      if (!charges) return activity;
      return {
        ...activity,
        foldedActivityIds: charges.activityIds,
        isRead: Boolean(activity.isRead) && charges.isRead,
        value: JSON.stringify({
          ...parseActivityValue(activity.value ?? undefined),
          credits: charges.credits,
        }),
      };
    });
  },
);
