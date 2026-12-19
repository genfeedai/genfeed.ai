import type { ActivityDocument } from '@api/collections/activities/schemas/activity.schema';
import { normalizeActivityDocument } from '@api/collections/activities/utils/activity-document.util';
import { compareNewestFirst } from '@api/collections/activities/utils/activity-post-groups.util';
import {
  loadChargeOutputs,
  toChargeActivity,
} from '@api/collections/activities/utils/charge-output.util';
import { hydrateGenerationActivity } from '@api/collections/activities/utils/generation-activity.util';
import {
  GENERATION_INGREDIENT_SELECT,
  type GenerationIngredient,
} from '@api/collections/activities/utils/generation-ingredient.select';
import { parseActivityValue } from '@api/helpers/utils/activity-value/activity-value.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import {
  CreditTransactionCategory,
  isCompletedMediaGenerationKey,
  isMediaGenerationKey,
} from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a generation's charges can settle, around the creation of its asset.
 * It bounds the ledger read; a charge outside it keeps its own row.
 */
const SETTLES_AFTER_MS = 7 * DAY_MS;
const SETTLES_BEFORE_MS = DAY_MS;

export const CHARGE_MODEL = 'CreditTransaction';

const LEDGER_CHARGE_SELECT = {
  amount: true,
  brandId: true,
  createdAt: true,
  id: true,
  metadata: true,
} satisfies Prisma.CreditTransactionSelect;

type LedgerCharge = Prisma.CreditTransactionGetPayload<{
  select: typeof LEDGER_CHARGE_SELECT;
}>;

interface GenerationCharge {
  amount: number;
  id: string;
}

function settlesWith(ingredient: GenerationIngredient, chargedAt: Date) {
  const offset = chargedAt.getTime() - ingredient.createdAt.getTime();
  return offset >= -SETTLES_BEFORE_MS && offset <= SETTLES_AFTER_MS;
}

/** A generated asset and every given charge that paid for it alone. */
interface PaidGeneration {
  charges: GenerationCharge[];
  ingredient: GenerationIngredient;
}

/**
 * What each charge paid for, decided by the same rules that put the media on a
 * charge row. A charge for several assets, or for none, is left out.
 */
async function groupByGeneration(
  prisma: PrismaService,
  organizationId: string,
  ledgerCharges: LedgerCharge[],
): Promise<PaidGeneration[]> {
  const outputs = await loadChargeOutputs(
    prisma,
    ledgerCharges.map((charge) => toChargeActivity(charge, organizationId)),
  );
  const paid = new Map<string, PaidGeneration>();
  for (const { amount, createdAt, id } of ledgerCharges) {
    const ingredient = outputs.get(id)?.ingredient;
    if (!ingredient || !settlesWith(ingredient, createdAt)) continue;
    const generation = paid.get(ingredient.id) ?? { charges: [], ingredient };
    generation.charges.push({ amount, id });
    paid.set(ingredient.id, generation);
  }
  return [...paid.values()];
}

/** Every charge that paid for each ingredient, and for nothing else. */
async function loadGenerationCharges(
  prisma: PrismaService,
  organizationId: string,
  ingredients: ReadonlyMap<string, GenerationIngredient>,
): Promise<PaidGeneration[]> {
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
    select: LEDGER_CHARGE_SELECT,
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

  // The query only finds candidates: one may have paid for another asset.
  const paid = await groupByGeneration(prisma, organizationId, candidates);
  return paid.filter(({ ingredient }) => ingredients.has(ingredient.id));
}

export interface GenerationFold {
  chargeActivityIds: string[];
  credits: number;
  generationActivityId: string;
  isGenerationRead: boolean;
  unreadChargeActivityIds: string[];
}

/** One fold per generation that has both its own row and a charge in the list. */
async function loadGenerationFolds(
  prisma: PrismaService,
  organizationId: string,
  generations: PaidGeneration[],
  listWhere: Record<string, unknown>,
): Promise<GenerationFold[]> {
  if (!generations.length) return [];
  const entityIds = generations.flatMap(({ charges, ingredient }) => [
    ingredient.id,
    ...charges.map(({ id }) => id),
  ]);
  // sql-risk-audit: ignore unbounded-read -- Only the rows of the given generations (one page, or one scan batch) and of their charges, by entity id. A take could drop a charge's row and show it twice.
  const listed = await prisma.activity.findMany({
    where: scopedWhere(organizationId, {
      // The list's own filter: a row it leaves out can neither stand for a
      // generation nor be folded into one.
      AND: [listWhere],
      entityId: { in: entityIds },
    }),
  });
  const rows = listed
    .map((row) => normalizeActivityDocument(row as ActivityDocument))
    .sort(compareNewestFirst);

  const rowsByEntity = new Map<string, ActivityDocument[]>();
  for (const row of rows) {
    if (!row.entityId) continue;
    const entityRows = rowsByEntity.get(row.entityId) ?? [];
    entityRows.push(row);
    rowsByEntity.set(row.entityId, entityRows);
  }

  return generations.flatMap(({ charges, ingredient }) => {
    // Settlement stamps the newest row of the asset, so that one stands for it.
    const generation = rowsByEntity
      .get(ingredient.id)
      ?.find((row) => isMediaGenerationKey(row.key ?? ''));
    if (!generation) return [];
    const { key } = hydrateGenerationActivity(generation, ingredient);
    // Only a completed generation shows what it cost.
    if (!isCompletedMediaGenerationKey(key ?? '')) return [];
    const chargeRows = charges.flatMap(({ id }) =>
      (rowsByEntity.get(id) ?? []).filter(
        (row) => row.entityModel === CHARGE_MODEL,
      ),
    );
    return {
      chargeActivityIds: chargeRows.map(({ id }) => id),
      credits: charges.reduce((total, { amount }) => total + amount, 0),
      generationActivityId: generation.id,
      isGenerationRead: Boolean(generation.isRead),
      unreadChargeActivityIds: chargeRows.flatMap(({ id, isRead }) =>
        isRead ? [] : [id],
      ),
    };
  });
}

/**
 * The folds the given ledger charges belong to: the same answer as
 * `foldGenerationCharges`, reached from the charges instead of from a page.
 * `credits` covers only the charges given.
 */
export const loadChargeFolds = traced(
  'loadChargeFolds',
  async (
    prisma: PrismaService,
    organizationId: string,
    chargeIds: string[],
    listWhere: Record<string, unknown>,
  ): Promise<GenerationFold[]> => {
    const ids = [...new Set(chargeIds)];
    const ledgerCharges = await prisma.creditTransaction.findMany({
      select: LEDGER_CHARGE_SELECT,
      take: ids.length,
      where: scopedWhere(organizationId, {
        amount: { gt: 0 },
        category: CreditTransactionCategory.DEDUCT,
        id: { in: ids },
      }),
    });
    return await loadGenerationFolds(
      prisma,
      organizationId,
      await groupByGeneration(prisma, organizationId, ledgerCharges),
      listWhere,
    );
  },
);

/**
 * The unread charge rows hidden behind the given generation rows. Reading a
 * generation reads its charges too: nobody can open those on their own.
 */
export const loadUnreadFoldedChargeIds = traced(
  'loadUnreadFoldedChargeIds',
  async (
    prisma: PrismaService,
    organizationId: string,
    activityIds: string[],
  ): Promise<string[]> => {
    const rows = await prisma.activity.findMany({
      take: activityIds.length,
      where: scopedWhere(organizationId, { id: { in: activityIds } }),
    });
    const assetIds = rows
      .map((row) => normalizeActivityDocument(row as ActivityDocument))
      .flatMap(({ entityId, key }) =>
        entityId && isMediaGenerationKey(key ?? '') ? [entityId] : [],
      );
    if (!assetIds.length) return [];
    const ingredients = await prisma.ingredient.findMany({
      select: GENERATION_INGREDIENT_SELECT,
      take: assetIds.length,
      where: scopedWhere(organizationId, { id: { in: assetIds } }),
    });
    if (!ingredients.length) return [];
    const folds = await loadGenerationFolds(
      prisma,
      organizationId,
      await loadGenerationCharges(
        prisma,
        organizationId,
        new Map(ingredients.map((ingredient) => [ingredient.id, ingredient])),
      ),
      {},
    );
    const requested = new Set(activityIds);
    return folds.flatMap((fold) =>
      requested.has(fold.generationActivityId)
        ? fold.unreadChargeActivityIds
        : [],
    );
  },
);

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
        [...byOrganization].map(async ([organizationId, ingredients]) =>
          loadGenerationFolds(
            prisma,
            organizationId,
            await loadGenerationCharges(prisma, organizationId, ingredients),
            listWhere,
          ),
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
          isRead:
            Boolean(activity.isRead) && !fold.unreadChargeActivityIds.length,
          value: JSON.stringify({
            ...parseActivityValue(activity.value ?? undefined),
            credits: fold.credits,
          }),
        },
      ];
    });
  },
);
