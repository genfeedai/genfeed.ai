import {
  type ChargeReader,
  resolveChargeOutputs,
  toChargeActivity,
} from '@api/collections/activities/utils/charge-output.util';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import type { Prisma } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a generation's charges can settle, around the creation of its asset.
 * It bounds the ledger read; a charge outside it keeps its own row.
 */
const SETTLES_AFTER_MS = 7 * DAY_MS;
const SETTLES_BEFORE_MS = DAY_MS;

const LEDGER_CHARGE_SELECT = {
  brandId: true,
  createdAt: true,
  id: true,
  metadata: true,
} satisfies Prisma.CreditTransactionSelect;

type LedgerCharge = Prisma.CreditTransactionGetPayload<{
  select: typeof LEDGER_CHARGE_SELECT;
}>;

/** Folding only needs to know which asset it is, never its media. */
const PAID_ASSET_SELECT = {
  brandId: true,
  createdAt: true,
  id: true,
  organizationId: true,
  sourceActionId: true,
} satisfies Prisma.IngredientSelect;

function settlesWith(ingredient: { createdAt: Date }, chargedAt: Date) {
  const offset = chargedAt.getTime() - ingredient.createdAt.getTime();
  return offset >= -SETTLES_BEFORE_MS && offset <= SETTLES_AFTER_MS;
}

/** A generated asset and every given charge that paid for it alone. */
interface PaidGeneration {
  chargeIds: string[];
  ingredientId: string;
}

/**
 * What each charge paid for, decided by the same rules that put the media on a
 * charge row. A charge for several assets, or for none, is left out.
 */
async function groupByGeneration(
  prisma: ChargeReader,
  organizationId: string,
  ledgerCharges: LedgerCharge[],
): Promise<PaidGeneration[]> {
  const outputs = await resolveChargeOutputs(
    prisma,
    ledgerCharges.map((charge) => toChargeActivity(charge, organizationId)),
    (where) =>
      // sql-risk-audit: ignore unbounded-read -- Only the assets the given charges name, or those of their generation action. A take could drop one and fold a charge for several into the first.
      // tenant-scope-ignore: resolveChargeOutputs builds `where` with the charges' own organization ids
      prisma.ingredient.findMany({ select: PAID_ASSET_SELECT, where }),
  );
  const paid = new Map<string, PaidGeneration>();
  for (const { createdAt, id } of ledgerCharges) {
    const ingredient = outputs.get(id)?.ingredient;
    if (!ingredient || !settlesWith(ingredient, createdAt)) continue;
    const generation = paid.get(ingredient.id) ?? {
      chargeIds: [],
      ingredientId: ingredient.id,
    };
    generation.chargeIds.push(id);
    paid.set(ingredient.id, generation);
  }
  return [...paid.values()];
}

/**
 * The ledger charges that name an asset: `paidIds` paid for it and for nothing
 * else, `unresolvedIds` cannot be put down to one asset. A charge that paid for
 * another asset is in neither. Null when the asset is gone.
 */
export const loadAssetCharges = traced(
  'loadAssetCharges',
  async (
    prisma: ChargeReader,
    organizationId: string,
    ingredientId: string,
  ): Promise<{ paidIds: string[]; unresolvedIds: string[] } | null> => {
    const ingredient = await prisma.ingredient.findFirst({
      select: { createdAt: true, sourceActionId: true },
      where: scopedWhere(organizationId, { id: ingredientId }),
    });
    if (!ingredient) return null;
    const createdAt = ingredient.createdAt.getTime();
    const workloadIds = [
      ingredientId,
      ...(ingredient.sourceActionId ? [ingredient.sourceActionId] : []),
    ];
    // sql-risk-audit: ignore unbounded-read -- Only the charges naming one generation, inside the days it settles in. A take could drop a charge and leave it a row of its own.
    const candidates = await prisma.creditTransaction.findMany({
      select: LEDGER_CHARGE_SELECT,
      where: scopedWhere(organizationId, {
        amount: { gt: 0 },
        category: CreditTransactionCategory.DEDUCT,
        createdAt: {
          gte: new Date(createdAt - SETTLES_BEFORE_MS),
          lte: new Date(createdAt + SETTLES_AFTER_MS),
        },
        OR: [
          { referenceId: ingredientId },
          { reservation: { workloadId: { in: workloadIds } } },
          // The asset id is stored as it was sent, spaces included.
          { metadata: { path: ['assetId'], string_contains: ingredientId } },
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
        ],
      }),
    });

    // The query only finds candidates: one may have paid for another asset.
    const paid = await groupByGeneration(prisma, organizationId, candidates);
    const resolved = new Set(paid.flatMap(({ chargeIds }) => chargeIds));
    return {
      paidIds:
        paid.find((generation) => generation.ingredientId === ingredientId)
          ?.chargeIds ?? [],
      unresolvedIds: candidates.flatMap(({ id }) =>
        resolved.has(id) ? [] : [id],
      ),
    };
  },
);

/** The one asset a credit charge paid for, or null for several, none or text. */
export const findPaidAsset = traced(
  'findPaidAsset',
  async (
    prisma: ChargeReader,
    organizationId: string,
    chargeId: string,
  ): Promise<string | null> => {
    const charge = await prisma.creditTransaction.findFirst({
      select: LEDGER_CHARGE_SELECT,
      where: scopedWhere(organizationId, {
        amount: { gt: 0 },
        category: CreditTransactionCategory.DEDUCT,
        id: chargeId,
      }),
    });
    if (!charge) return null;
    const [paid] = await groupByGeneration(prisma, organizationId, [charge]);
    return paid?.ingredientId ?? null;
  },
);
