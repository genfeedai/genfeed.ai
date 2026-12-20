import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  GENERATION_INGREDIENT_SELECT,
  type GenerationIngredient,
} from '@api/collections/activities/utils/generation-ingredient.select';
import { readGeneratedAssetId } from '@api/collections/credits/utils/generated-asset-id.util';
import {
  ActivitySource,
  ChargeOutputState,
  CreditTransactionCategory,
} from '@genfeedai/contracts';
import {
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
  WORKFLOW_GENERATION_WORKLOAD_TYPE,
} from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/** The reads a charge is resolved with; a transaction client has them too. */
export type ChargeReader = Pick<
  Prisma.TransactionClient,
  'creditTransaction' | 'ingredient'
>;

export interface ChargeOutput<T = GenerationIngredient> {
  state: ChargeOutputState;
  ingredient?: T;
}

/** What a row needs for its charge to be resolved. */
type ChargeActivity = Pick<
  ActivityDocument,
  'brandId' | 'entityId' | 'entityModel' | 'id' | 'organizationId'
>;

/** A charge read from the ledger, as the activity row that would show it. */
export function toChargeActivity(
  {
    brandId,
    id,
    metadata,
  }: Pick<Charge, 'id' | 'metadata'> & { brandId: string | null },
  organizationId: string,
): ChargeActivity {
  const recordedBrandId = isRecord(metadata) ? metadata.brandId : null;
  return {
    brandId:
      brandId ?? (typeof recordedBrandId === 'string' ? recordedBrandId : null),
    entityId: id,
    entityModel: 'CreditTransaction',
    id,
    organizationId,
  };
}

const CHARGE_SELECT = {
  id: true,
  metadata: true,
  organizationId: true,
  referenceId: true,
  referenceType: true,
  reservation: {
    select: {
      metadata: true,
      workloadId: true,
      workloadType: true,
    },
  },
  source: true,
} satisfies Prisma.CreditTransactionSelect;

type Charge = Prisma.CreditTransactionGetPayload<{
  select: typeof CHARGE_SELECT;
}>;

const MEDIA_SOURCES: ReadonlySet<string> = new Set([
  ActivitySource.AVATAR_GENERATION,
  ActivitySource.IMAGE_GENERATION,
  ActivitySource.IMAGE_REFRAME,
  ActivitySource.IMAGE_UPSCALE,
  ActivitySource.MUSIC_GENERATION,
  ActivitySource.VIDEO_GENERATION,
  ActivitySource.VIDEO_REFRAME,
  ActivitySource.VIDEO_UPSCALE,
  ActivitySource.VOICE_GENERATION,
]);

const MEDIA_WORKLOADS: ReadonlySet<string> = new Set([
  MEDIA_GENERATION_GROUP_WORKLOAD_TYPE,
  MEDIA_GENERATION_WORKLOAD_TYPE,
  WORKFLOW_GENERATION_WORKLOAD_TYPE,
]);

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function ingredientIds(artifacts: unknown): string[] {
  return records(artifacts).flatMap(({ ingredientId }) =>
    typeof ingredientId === 'string' && ingredientId ? [ingredientId] : [],
  );
}

/** Outputs of the workflow operations this charge billed (not BYOK ones). */
function workflowOutputIds(
  chargeMetadata: Record<string, unknown>,
  holdMetadata: Record<string, unknown>,
): string[] {
  const billed = new Set(
    records(chargeMetadata.workflowOperations)
      .filter(({ credits }) => Number(credits) > 0)
      .map(({ operationId }) => operationId),
  );
  const funding = isRecord(holdMetadata.workflowFunding)
    ? holdMetadata.workflowFunding
    : {};
  return records(funding.operations)
    .filter(({ operationId }) => billed.has(operationId))
    .flatMap(({ artifacts }) => ingredientIds(artifacts));
}

/** Enough of a deleted asset to say so; its media is never read. */
const DELETED_ASSET_SELECT = {
  brandId: true,
  id: true,
  organizationId: true,
  sourceActionId: true,
} satisfies Prisma.IngredientSelect;

/** The asset ids a charge, or the hold it settled, recorded. */
function recordedAssetIds(charge: Charge): string[] {
  const named = readGeneratedAssetId(charge);
  if (named) return [named];
  const metadata = isRecord(charge.metadata) ? charge.metadata : {};
  const hold = charge.reservation;
  if (hold?.workloadType === MEDIA_GENERATION_WORKLOAD_TYPE && hold.workloadId)
    return [hold.workloadId];
  const holdMetadata = isRecord(hold?.metadata) ? hold.metadata : {};
  return [
    ...new Set([
      ...ingredientIds(metadata.completedArtifacts),
      ...ingredientIds(holdMetadata.completedArtifacts),
      ...workflowOutputIds(metadata, holdMetadata),
    ]),
  ];
}

function isMediaCharge(charge: Charge): boolean {
  return (
    MEDIA_SOURCES.has(charge.source ?? '') ||
    MEDIA_WORKLOADS.has(charge.reservation?.workloadType ?? '')
  );
}

function resolveOutput<T extends { brandId: string | null }>(
  activity: ChargeActivity,
  assetIds: readonly string[],
  live: readonly T[],
  deleted: readonly { brandId: string | null }[],
): ChargeOutput<T> {
  if (assetIds.length > 1) return { state: ChargeOutputState.MULTIPLE };
  // A charge filed under a brand never shows another brand's asset.
  const isInBrand = ({ brandId }: { brandId: string | null }) =>
    !activity.brandId || !brandId || brandId === activity.brandId;
  const outputs = live.filter(isInBrand);
  if (outputs.length > 1) return { state: ChargeOutputState.MULTIPLE };
  if (outputs[0])
    return { ingredient: outputs[0], state: ChargeOutputState.AVAILABLE };
  return {
    state: deleted.some(isInBrand)
      ? ChargeOutputState.DELETED
      : ChargeOutputState.UNAVAILABLE,
  };
}

interface AssetKeys {
  brandId: string | null;
  id: string;
  organizationId: string | null;
  sourceActionId: string | null;
}

interface AssetIndex<T> {
  byAction: Map<string, T[]>;
  byId: Map<string, T>;
}

function indexAssets<T extends AssetKeys>(assets: readonly T[]): AssetIndex<T> {
  const byAction = new Map<string, T[]>();
  for (const asset of assets) {
    if (!asset.sourceActionId) continue;
    const siblings = byAction.get(asset.sourceActionId) ?? [];
    siblings.push(asset);
    byAction.set(asset.sourceActionId, siblings);
  }
  return { byAction, byId: new Map(assets.map((asset) => [asset.id, asset])) };
}

/**
 * The asset each credit charge paid for, keyed by activity id.
 *
 * A charge row points at its ledger transaction. The asset comes from what the
 * transaction recorded or, for charges written before they recorded it, from
 * the hold they settled: its artifacts, or the action id the hold shares with
 * the asset. Charges that are not for media (text, agent chat) get no entry.
 * The caller reads the assets, so it picks the columns it needs.
 */
export const resolveChargeOutputs = traced(
  'resolveChargeOutputs',
  async <T extends AssetKeys>(
    prisma: ChargeReader,
    activities: ChargeActivity[],
    loadAssets: (where: Prisma.IngredientWhereInput) => Promise<T[]>,
  ): Promise<Map<string, ChargeOutput<T>>> => {
    const rows = activities.filter(
      (
        activity,
      ): activity is ChargeActivity & {
        entityId: string;
        organizationId: string;
      } =>
        activity.entityModel === 'CreditTransaction' &&
        Boolean(activity.entityId && activity.organizationId),
    );
    if (!rows.length) return new Map();
    const organizationIds = [...new Set(rows.map((a) => a.organizationId))];
    const charges = await prisma.creditTransaction.findMany({
      select: CHARGE_SELECT,
      where: {
        category: {
          in: [
            CreditTransactionCategory.BYOK_USAGE,
            CreditTransactionCategory.DEDUCT,
          ],
        },
        id: { in: [...new Set(rows.map((a) => a.entityId))] },
        isDeleted: false,
        organizationId: { in: organizationIds },
      },
    });

    const assetIds = new Map(charges.map((c) => [c.id, recordedAssetIds(c)]));
    const actionIds = new Map(
      charges.flatMap(({ id, reservation }) =>
        reservation?.workloadId && !assetIds.get(id)?.length
          ? [[id, reservation.workloadId] as const]
          : [],
      ),
    );
    const wantedAssetIds = [...new Set([...assetIds.values()].flat())];
    const wantedActionIds = [...new Set(actionIds.values())];
    const matchesCharge = [
      { id: { in: wantedAssetIds } },
      { sourceActionId: { in: wantedActionIds } },
    ];
    const [live, deleted] =
      wantedAssetIds.length || wantedActionIds.length
        ? await Promise.all([
            loadAssets({
              isDeleted: false,
              OR: matchesCharge,
              organizationId: { in: organizationIds },
            }),
            // sql-risk-audit: ignore unbounded-read -- Same ids as the live read, for the assets since deleted.
            prisma.ingredient.findMany({
              select: DELETED_ASSET_SELECT,
              where: {
                isDeleted: true,
                OR: matchesCharge,
                organizationId: { in: organizationIds },
              },
            }),
          ])
        : [[], []];

    const liveBy = indexAssets(live);
    const deletedBy = indexAssets(deleted);
    const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
    const outputs = new Map<string, ChargeOutput<T>>();
    for (const activity of rows) {
      const charge = chargeById.get(activity.entityId);
      // Never show a charge or an asset that belongs to another organization.
      if (!charge || charge.organizationId !== activity.organizationId)
        continue;
      const ids = assetIds.get(charge.id) ?? [];
      const actionId = actionIds.get(charge.id);
      const outputsIn = <T extends AssetKeys>(index: AssetIndex<T>): T[] =>
        [
          ...new Set([
            ...ids.flatMap((assetId) => index.byId.get(assetId) ?? []),
            ...(actionId === undefined
              ? []
              : (index.byAction.get(actionId) ?? [])),
          ]),
        ].filter(
          ({ organizationId }) => organizationId === activity.organizationId,
        );
      const found = outputsIn(liveBy);
      const gone = outputsIn(deletedBy);
      if (
        !ids.length &&
        !found.length &&
        !gone.length &&
        !isMediaCharge(charge)
      )
        continue;
      outputs.set(activity.id, resolveOutput(activity, ids, found, gone));
    }
    return outputs;
  },
);

/** The media each credit charge on the page paid for, keyed by activity id. */
export const loadChargeOutputs = traced(
  'loadChargeOutputs',
  (
    prisma: ChargeReader,
    activities: ChargeActivity[],
  ): Promise<Map<string, ChargeOutput>> =>
    resolveChargeOutputs(prisma, activities, (where) =>
      // sql-risk-audit: ignore unbounded-read -- Only the outputs of the charges on one activity page: named asset ids, or the assets of one generation action per charge. A take could drop an output and misreport its charge.
      // tenant-scope-ignore: resolveChargeOutputs builds `where` with the charges' own organization ids
      prisma.ingredient.findMany({
        select: { ...GENERATION_INGREDIENT_SELECT, sourceActionId: true },
        where,
      }),
    ),
);
