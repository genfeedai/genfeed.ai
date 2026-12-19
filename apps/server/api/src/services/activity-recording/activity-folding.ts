import {
  CHARGE_MODEL,
  MEDIA_GENERATION_KEYS,
  POST_EVENT_KEYS,
} from '@api/collections/activities/utils/folded-rows.util';
import {
  findPaidAsset,
  loadAssetCharges,
} from '@api/collections/activities/utils/paid-generation.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { Activity, Prisma } from '@genfeedai/prisma';

/**
 * Keeps `Activity.foldedIntoId`: which row of the feed stands for this one.
 * A generation's row stands for its credit charges, a post's newest event for
 * the older ones. Run it in the transaction that writes the rows, so a list
 * filter can skip the folded ones and its totals match what it shows.
 *
 * Marks are one level deep and recomputed from what is stored, so running it
 * again changes nothing. It never touches the credit ledger.
 */

export type FoldingClient = Pick<
  Prisma.TransactionClient,
  '$executeRaw' | 'activity' | 'creditTransaction' | 'ingredient'
>;

export type FoldableActivity = Pick<
  Activity,
  'action' | 'entityId' | 'entityModel' | 'organizationId'
>;

/** Rows of one subject recorded at the same time cannot see each other. */
async function lockSubject(client: FoldingClient, id: string): Promise<void> {
  await client.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`activity-folding:${id}`}))`;
}

/** The row that stands for a subject: its newest one with any of the keys. */
async function findStandIn(
  client: FoldingClient,
  organizationId: string,
  entityId: string,
  keys: readonly string[],
): Promise<string | null> {
  const row = await client.activity.findFirst({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
    where: scopedWhere(organizationId, {
      action: { in: [...keys] },
      entityId,
    }),
  });
  return row?.id ?? null;
}

/** Marks the matching rows, leaving the ones already marked so untouched. */
async function markRows(
  client: FoldingClient,
  organizationId: string,
  foldedIntoId: string | null,
  where: Prisma.ActivityWhereInput,
): Promise<void> {
  await client.activity.updateMany({
    data: { foldedIntoId },
    where: scopedWhere(organizationId, {
      AND: [
        where,
        foldedIntoId
          ? {
              OR: [
                { foldedIntoId: null },
                { foldedIntoId: { not: foldedIntoId } },
              ],
            }
          : { foldedIntoId: { not: null } },
      ],
    }),
  });
}

async function foldPost(
  client: FoldingClient,
  organizationId: string,
  postId: string,
): Promise<void> {
  await lockSubject(client, postId);
  const standIn = await findStandIn(
    client,
    organizationId,
    postId,
    POST_EVENT_KEYS,
  );
  if (!standIn) return;
  await markRows(client, organizationId, null, { id: standIn });
  await markRows(client, organizationId, standIn, {
    action: { in: [...POST_EVENT_KEYS] },
    entityId: postId,
    id: { not: standIn },
  });
}

async function foldCharge(
  client: FoldingClient,
  organizationId: string,
  chargeId: string,
): Promise<void> {
  const assetId = await findPaidAsset(client, organizationId, chargeId);
  if (!assetId) return;
  await lockSubject(client, assetId);
  const standIn = await findStandIn(
    client,
    organizationId,
    assetId,
    MEDIA_GENERATION_KEYS,
  );
  if (!standIn) return;
  await markRows(client, organizationId, standIn, {
    entityId: chargeId,
    entityModel: CHARGE_MODEL,
  });
}

async function foldGeneration(
  client: FoldingClient,
  organizationId: string,
  assetId: string,
): Promise<void> {
  await lockSubject(client, assetId);
  const charges = await loadAssetCharges(client, organizationId, assetId);
  if (!charges) return;
  const standIn = await findStandIn(
    client,
    organizationId,
    assetId,
    MEDIA_GENERATION_KEYS,
  );
  if (!standIn) return;
  if (charges.paidIds.length)
    await markRows(client, organizationId, standIn, {
      entityId: { in: charges.paidIds },
      entityModel: CHARGE_MODEL,
    });
  // A hold can name more outputs after its charge was folded into the first.
  if (charges.unresolvedIds.length)
    await markRows(client, organizationId, null, {
      entityId: { in: charges.unresolvedIds },
      entityModel: CHARGE_MODEL,
    });
}

/** Brings the marks around the given rows up to date, after they were written. */
export async function foldActivities(
  client: FoldingClient,
  rows: readonly FoldableActivity[],
): Promise<void> {
  const tasks = new Map<string, () => Promise<void>>();
  for (const { action, entityId, entityModel, organizationId } of rows) {
    if (!organizationId || !entityId || !action) continue;
    const fold =
      entityModel === CHARGE_MODEL
        ? foldCharge
        : POST_EVENT_KEYS.includes(action)
          ? foldPost
          : MEDIA_GENERATION_KEYS.includes(action)
            ? foldGeneration
            : undefined;
    if (fold)
      tasks.set(`${entityId}:${organizationId}`, () =>
        fold(client, organizationId, entityId),
      );
  }
  // One order for every caller, so two of them never wait for each other.
  for (const key of [...tasks.keys()].sort()) await tasks.get(key)?.();
}
