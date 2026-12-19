import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  GENERATION_INGREDIENT_SELECT,
  type GenerationIngredient,
} from '@api/collections/activities/utils/generation-ingredient.select';
import { readGeneratedAssetId } from '@api/collections/credits/services/credit-activity.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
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

export interface ChargeOutput {
  state: ChargeOutputState;
  ingredient?: GenerationIngredient;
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

function resolveOutput(
  activity: ActivityDocument,
  assetIds: readonly string[],
  outputs: readonly GenerationIngredient[],
): ChargeOutput {
  if (assetIds.length > 1) return { state: ChargeOutputState.MULTIPLE };
  // A charge filed under a brand never shows another brand's asset.
  const visible = outputs.filter(
    ({ brandId }) =>
      !activity.brandId || !brandId || brandId === activity.brandId,
  );
  const live = visible.filter(({ isDeleted }) => !isDeleted);
  if (live.length > 1) return { state: ChargeOutputState.MULTIPLE };
  if (live[0])
    return { ingredient: live[0], state: ChargeOutputState.AVAILABLE };
  return {
    state: visible.length
      ? ChargeOutputState.DELETED
      : ChargeOutputState.UNAVAILABLE,
  };
}

/**
 * The media each credit charge on the page paid for, keyed by activity id.
 *
 * A charge row points at its ledger transaction. The asset comes from what the
 * transaction recorded or, for charges written before they recorded it, from
 * the hold they settled: its artifacts, or the action id the hold shares with
 * the asset. Charges that are not for media (text, agent chat) get no entry.
 */
export const loadChargeOutputs = traced(
  'loadChargeOutputs',
  async (
    prisma: PrismaService,
    activities: ActivityDocument[],
  ): Promise<Map<string, ChargeOutput>> => {
    const rows = activities.filter(
      (
        activity,
      ): activity is ActivityDocument & {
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
    const ingredients =
      wantedAssetIds.length || wantedActionIds.length
        ? await prisma.ingredient.findMany({
            select: { ...GENERATION_INGREDIENT_SELECT, sourceActionId: true },
            where: {
              OR: [
                { id: { in: wantedAssetIds } },
                { sourceActionId: { in: wantedActionIds } },
              ],
              // Deleted assets are read too, so the row can say so.
              organizationId: { in: organizationIds },
            },
          })
        : [];

    const chargeById = new Map(charges.map((charge) => [charge.id, charge]));
    const outputs = new Map<string, ChargeOutput>();
    for (const activity of rows) {
      const charge = chargeById.get(activity.entityId);
      // Never show a charge or an asset that belongs to another organization.
      if (!charge || charge.organizationId !== activity.organizationId)
        continue;
      const ids = assetIds.get(charge.id) ?? [];
      const actionId = actionIds.get(charge.id);
      const found = ingredients.filter(
        (ingredient) =>
          ingredient.organizationId === activity.organizationId &&
          (ids.includes(ingredient.id) ||
            (actionId !== undefined && ingredient.sourceActionId === actionId)),
      );
      if (!ids.length && !found.length && !isMediaCharge(charge)) continue;
      outputs.set(activity.id, resolveOutput(activity, ids, found));
    }
    return outputs;
  },
);
