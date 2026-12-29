import { projectReviewedCrunModelInputControls } from '@api/collections/models/services/crun-model-contract.util';
import type {
  PublicModelCatalogDocument,
  PublicModelCatalogRow,
} from '@api/collections/models/services/public-model-catalog.types';
import { findPublicModelCreditRates } from '@api/collections/models/utils/public-credit-rates.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { PublicModelCreditRate } from '@genfeedai/contracts/interfaces';
import { withLiveModelCreditPricing } from '@genfeedai/pricing';
import { traced } from '@libs/tracing/traced';

function toPublicModelCatalogDocument(
  row: PublicModelCatalogRow,
  creditRates: PublicModelCreditRate[],
): PublicModelCatalogDocument {
  const priced = withLiveModelCreditPricing(row);

  return {
    aliases:
      row.providerOffers
        ?.map((offer) => offer.executionModel.key)
        .filter((key) => key !== row.key) ?? [],
    aspectRatios: priced.aspectRatios,
    capabilities: priced.capabilities,
    category: priced.category,
    cost: priced.cost,
    costTier: priced.costTier,
    creditRates,
    defaultAspectRatio: priced.defaultAspectRatio,
    defaultDuration: priced.defaultDuration,
    description: priced.description,
    durations: priced.durations,
    id: priced.id,
    inputControls: projectReviewedCrunModelInputControls(row),
    isDefault: priced.isDefault,
    isHighlighted: priced.isHighlighted,
    key: priced.key,
    label: priced.label,
    maxOutputs: priced.maxOutputs,
    provider: priced.provider,
    qualityTier: priced.qualityTier,
    recommendedFor: priced.recommendedFor,
    speedTier: priced.speedTier,
    supportsFeatures: priced.supportsFeatures,
  };
}

/** The catalog rows as the public API serves them, with customer credit prices. */
export const toPublicModelCatalogDocuments = traced(
  'toPublicModelCatalogDocuments',
  async (
    prisma: PrismaService,
    rows: readonly PublicModelCatalogRow[],
  ): Promise<PublicModelCatalogDocument[]> => {
    const creditRates = await findPublicModelCreditRates(
      prisma,
      rows.map((row) => row.id),
    );
    return rows.map((row) =>
      toPublicModelCatalogDocument(row, creditRates.get(row.id) ?? []),
    );
  },
);
