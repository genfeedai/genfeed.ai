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
import { runWithTenantContext } from '@libs/prisma/tenant-context';
import { traced } from '@libs/tracing/traced';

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

/** What a row is about: the group of rows that one of them stands for. */
interface Subject {
  entityId: string;
  kind: 'charge' | 'generation' | 'post';
  organizationId: string;
}

function subjectOf({
  action,
  entityId,
  entityModel,
  organizationId,
}: FoldableActivity): Subject | null {
  if (!organizationId || !entityId || !action) return null;
  const kind =
    entityModel === CHARGE_MODEL
      ? 'charge'
      : POST_EVENT_KEYS.includes(action)
        ? 'post'
        : MEDIA_GENERATION_KEYS.includes(action)
          ? 'generation'
          : null;
  return kind && { entityId, kind, organizationId };
}

const subjectKey = (subject: Subject | null) =>
  subject && `${subject.entityId}:${subject.organizationId}:${subject.kind}`;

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
  assetId: string,
): Promise<void> {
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

/**
 * Locks what the rows are about and returns the folding to run once they are
 * written. Every lock is taken in one order, so two callers never wait for each
 * other. Call it before writing rows that others can already see: a caller that
 * waits for a lock while holding a row can block the one that has the lock.
 *
 * A user's own row can belong to another organization than the one they are in,
 * so each subject is read and marked under its own organization.
 */
export const lockActivityFolding = traced(
  'lockActivityFolding',
  async (
    client: FoldingClient,
    rows: readonly FoldableActivity[],
  ): Promise<() => Promise<void>> => {
    const subjects = new Map(
      rows.flatMap((row) => {
        const subject = subjectOf(row);
        return subject ? [[subjectKey(subject), subject] as const] : [];
      }),
    );
    const locks = new Set<string>();
    const folds: (() => Promise<void>)[] = [];
    for (const { entityId, kind, organizationId } of subjects.values()) {
      const addFold = (fold: () => Promise<void>) =>
        folds.push(() => runWithTenantContext({ organizationId }, fold));
      if (kind === 'charge') {
        const assetId = await runWithTenantContext({ organizationId }, () =>
          findPaidAsset(client, organizationId, entityId),
        );
        if (!assetId) continue;
        locks.add(assetId);
        addFold(() => foldCharge(client, organizationId, entityId, assetId));
      } else {
        const fold = kind === 'post' ? foldPost : foldGeneration;
        locks.add(entityId);
        addFold(() => fold(client, organizationId, entityId));
      }
    }
    for (const id of [...locks].sort()) await lockSubject(client, id);
    return async () => {
      for (const fold of folds) await fold();
    };
  },
);

/** Brings the marks around the given rows up to date, after they were written. */
export const foldActivities = traced(
  'foldActivities',
  async (
    client: FoldingClient,
    rows: readonly FoldableActivity[],
  ): Promise<void> => {
    const fold = await lockActivityFolding(client, rows);
    await fold();
  },
);

/**
 * Brings the marks up to date after one row was changed. A row that is now
 * about something else leaves its old group: it no longer stands for those
 * rows, and none of them stands for it.
 */
export const refoldActivity = traced(
  'refoldActivity',
  async (
    client: FoldingClient,
    before: FoldableActivity,
    after: FoldableActivity & Pick<Activity, 'id'>,
  ): Promise<void> => {
    const { id, organizationId } = after;
    const moved =
      subjectKey(subjectOf(before)) !== subjectKey(subjectOf(after));
    const fold = await lockActivityFolding(
      client,
      moved ? [before, after] : [after],
    );
    if (moved && organizationId)
      await markRows(client, organizationId, null, {
        OR: [{ id }, { foldedIntoId: id }],
      });
    await fold();
  },
);
