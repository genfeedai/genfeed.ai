import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import {
  compareNewestFirst,
  normalizeActivityDocument,
} from '@api/collections/activities/utils/activity-document.util';
import { loadChargeOutputs } from '@api/collections/activities/utils/charge-output.util';
import { hydrateGenerationActivity } from '@api/collections/activities/utils/generation-activity.util';
import type { GenerationIngredient } from '@api/collections/activities/utils/generation-ingredient.select';
import { parseActivityValue } from '@api/helpers/utils/activity-value/activity-value.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CreditTransactionCategory,
  isCompletedMediaGenerationKey,
  isMediaGenerationKey,
} from '@genfeedai/contracts';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a generation's charges can settle, around the creation of its asset.
 * It bounds the ledger read; a charge outside it keeps its own row.
 */
const SETTLES_AFTER_MS = 7 * DAY_MS;
const SETTLES_BEFORE_MS = DAY_MS;

const CHARGE_MODEL = 'CreditTransaction';

interface GenerationCharge {
  amount: number;
  id: string;
}

function settlesWith(ingredient: GenerationIngredient, chargedAt: Date) {
  const offset = chargedAt.getTime() - ingredient.createdAt.getTime();
  return offset >= -SETTLES_BEFORE_MS && offset <= SETTLES_AFTER_MS;
}

/** Every charge that paid for each ingredient, and for nothing else. */
async function loadGenerationCharges(
  prisma: PrismaService,
  organizationId: string,
  ingredients: ReadonlyMap<string, GenerationIngredient>,
): Promise<Map<string, GenerationCharge[]>> {
  const ids = [...ingredients.keys()];
  const createdTimes = [...ingredients.values()].map((ingredient) =>
    ingredient.createdAt.getTime(),
  );
  const actions = await prisma.ingredient.findMany({
    select: { sourceActionId: true },
    take: ids.length,
    where: scopedWhere(organizationId, { id: { in: ids } }),
  });
  const workloadIds = [
    ...ids,
    ...actions.flatMap(({ sourceActionId }) => sourceActionId ?? []),
  ];
  // sql-risk-audit: ignore unbounded-read -- Only the charges naming the generations of one activity page, inside the days those settle in. A take could drop a charge and understate what a generation cost.
  const candidates = await prisma.creditTransaction.findMany({
    select: {
      amount: true,
      brandId: true,
      createdAt: true,
      id: true,
      metadata: true,
    },
    where: scopedWhere(organizationId, {
      amount: { gt: 0 },
      category: CreditTransactionCategory.DEDUCT,
      createdAt: {
        gte: new Date(Math.min(...createdTimes) - SETTLES_BEFORE_MS),
        lte: new Date(Math.max(...createdTimes) + SETTLES_AFTER_MS),
      },
      OR: [
        { referenceId: { in: ids } },
        { reservation: { workloadId: { in: workloadIds } } },
        ...ids.flatMap((ingredientId) => [
          { metadata: { equals: ingredientId, path: ['assetId'] } },
          {
            metadata: {
              array_contains: [{ ingredientId }],
              path: ['completedArtifacts'],
            },
          },
          {
            reservation: {
              metadata: {
                array_contains: [{ ingredientId }],
                path: ['completedArtifacts'],
              },
            },
          },
          {
            reservation: {
              metadata: {
                array_contains: [{ artifacts: [{ ingredientId }] }],
                path: ['workflowFunding', 'operations'],
              },
            },
          },
        ]),
      ],
    }),
  });

  // The query only finds candidates. What a charge paid for is decided by the
  // same rules that put the media on a charge row.
  const outputs = await loadChargeOutputs(
    prisma,
    candidates.map(({ brandId, id, metadata }) => {
      const recordedBrandId = isRecord(metadata) ? metadata.brandId : null;
      return {
        brandId:
          brandId ??
          (typeof recordedBrandId === 'string' ? recordedBrandId : null),
        entityId: id,
        entityModel: CHARGE_MODEL,
        id,
        organizationId,
      };
    }),
  );
  const charges = new Map<string, GenerationCharge[]>();
  for (const { amount, createdAt, id } of candidates) {
    const ingredient = ingredients.get(outputs.get(id)?.ingredient?.id ?? '');
    if (!ingredient || !settlesWith(ingredient, createdAt)) continue;
    charges.set(ingredient.id, [
      ...(charges.get(ingredient.id) ?? []),
      { amount, id },
    ]);
  }
  return charges;
}

interface GenerationFold {
  chargeActivityIds: string[];
  credits: number;
  generationActivityId: string;
  isEveryChargeRead: boolean;
}

/** One fold per generation that has both its own row and a charge in the list. */
async function loadGenerationFolds(
  prisma: PrismaService,
  organizationId: string,
  ingredients: ReadonlyMap<string, GenerationIngredient>,
  listWhere: Record<string, unknown>,
): Promise<GenerationFold[]> {
  const charges = await loadGenerationCharges(
    prisma,
    organizationId,
    ingredients,
  );
  if (!charges.size) return [];
  const chargeIds = [...charges.values()].flat().map(({ id }) => id);
  // sql-risk-audit: ignore unbounded-read -- Only the rows of the generations on one activity page and of their charges, by entity id. A take could drop a charge's row and show it twice.
  const listed = await prisma.activity.findMany({
    where: scopedWhere(organizationId, {
      // The list's own filter: a row it leaves out can neither stand for a
      // generation nor be folded into one.
      AND: [listWhere],
      entityId: { in: [...charges.keys(), ...chargeIds] },
    }),
  });
  const rows = listed
    .map((row) => normalizeActivityDocument(row as ActivityDocument))
    .sort(compareNewestFirst);

  return [...charges].flatMap(([ingredientId, paid]) => {
    const ingredient = ingredients.get(ingredientId);
    // Settlement stamps the newest row of the asset, so that one stands for it.
    const generation = rows.find(
      (row) =>
        row.entityId === ingredientId && isMediaGenerationKey(row.key ?? ''),
    );
    if (!ingredient || !generation) return [];
    const { key } = hydrateGenerationActivity(generation, ingredient);
    // Only a completed generation shows what it cost.
    if (!isCompletedMediaGenerationKey(key ?? '')) return [];
    const paidIds = new Set(paid.map(({ id }) => id));
    const chargeRows = rows.filter(
      (row) =>
        row.entityModel === CHARGE_MODEL &&
        row.entityId !== null &&
        paidIds.has(row.entityId),
    );
    return {
      chargeActivityIds: chargeRows.map(({ id }) => id),
      credits: paid.reduce((total, { amount }) => total + amount, 0),
      generationActivityId: generation.id,
      isEveryChargeRead: chargeRows.every(({ isRead }) => isRead),
    };
  });
}

/**
 * One feed row per generation. A paid generation writes its own activity and
 * one for each credit charge; the generation's row takes the credits and the
 * charge rows are dropped, whichever page they are on. The ledger and the
 * stored activities stay as they are.
 *
 * A charge keeps its row when no completed generation in the list stands for
 * it: text, agent chat, several files at once, a deleted or failed output.
 *
 * Every read is by id and scoped to the activity's own organization.
 */
export const foldGenerationCharges = traced(
  'foldGenerationCharges',
  async (
    prisma: PrismaService,
    activities: ActivityDocument[],
    listWhere: Record<string, unknown> = {},
  ): Promise<ActivityDocument[]> => {
    const chargeOutputs = await loadChargeOutputs(prisma, activities);
    const byOrganization = new Map<string, Map<string, GenerationIngredient>>();
    for (const activity of activities) {
      const ingredient = isMediaGenerationKey(activity.key ?? '')
        ? (activity.ingredient as GenerationIngredient | undefined)
        : chargeOutputs.get(activity.id)?.ingredient;
      if (!ingredient || !activity.organizationId) continue;
      const ingredients =
        byOrganization.get(activity.organizationId) ?? new Map();
      ingredients.set(ingredient.id, ingredient);
      byOrganization.set(activity.organizationId, ingredients);
    }
    if (!byOrganization.size) return activities;

    const folds = (
      await Promise.all(
        [...byOrganization].map(([organizationId, ingredients]) =>
          loadGenerationFolds(prisma, organizationId, ingredients, listWhere),
        ),
      )
    ).flat();
    const foldByGeneration = new Map(
      folds.map((fold) => [fold.generationActivityId, fold]),
    );
    const foldedIds = new Set(folds.flatMap((fold) => fold.chargeActivityIds));

    return activities.flatMap((activity) => {
      if (foldedIds.has(activity.id)) return [];
      const fold = foldByGeneration.get(activity.id);
      if (!fold) return [activity];
      return [
        {
          ...activity,
          foldedActivityIds: fold.chargeActivityIds,
          isRead: Boolean(activity.isRead) && fold.isEveryChargeRead,
          value: JSON.stringify({
            ...parseActivityValue(activity.value ?? undefined),
            credits: fold.credits,
          }),
        },
      ];
    });
  },
);
