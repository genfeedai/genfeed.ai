import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { projectReviewedCrunModelInputControls } from '@api/collections/models/services/crun-model-contract.util';
import { PRICING_ATTENTION_SELECT } from '@api/collections/models/services/public-model-catalog.types';
import { projectModelBillablePricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { classifyModelRowPricingAttention } from '@api/collections/models/utils/model-pricing-attention.util';
import {
  deriveUnsetCapabilityColumns,
  pricedResolutionValues,
} from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import { resolveModelStrengths } from '@api/services/router/model-strengths.util';
import {
  deriveDurationsByResolution,
  getRuntimeMarginMultiplier,
  MODEL_PRICING_REFRESH_STALE_DAYS,
  withLiveModelCreditPricing,
} from '@genfeedai/pricing';
import type { Prisma, Model as PrismaModel } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';

export type ModelWithPricingContracts = PrismaModel &
  Partial<
    Pick<
      Prisma.ModelGetPayload<{
        include: {
          providerContracts: typeof PRICING_ATTENTION_SELECT.providerContracts;
          providerOffers: {
            select: { executionModel: { select: { key: true } } };
          };
        };
      }>,
      'providerContracts' | 'providerOffers'
    >
  >;

function hasReviewedModelPricing(
  document: ModelWithPricingContracts,
  now = new Date(),
): boolean {
  // Any approved rate sheet prices the model, whatever the registry row's own
  // `pricingType` says; a seeded row keeps its default and has no stored credits.
  if (
    document.isDeleted ||
    document.reviewStatus !== 'approved' ||
    document.providerSyncStatus !== 'fresh'
  )
    return false;
  const syncedAt = Date.parse(String(document.providerPricingSyncedAt));
  if (
    !Number.isFinite(syncedAt) ||
    syncedAt > now.getTime() ||
    now.getTime() - syncedAt > MODEL_PRICING_REFRESH_STALE_DAYS * 86_400_000
  )
    return false;
  // Availability describes reviewed terms, including an inactive row an
  // operator may promote. Lifecycle and activation remain separate gates.
  const candidate = { ...document, isActive: true };
  const contracts = document.providerContracts ?? [];
  const profile = projectModelBillablePricingProfile(candidate, contracts);
  return Boolean(
    profile.reviewedPricing?.rates.length &&
      profile.reviewedPricing.rates.every(
        (rate) => Number.isFinite(rate.unitPriceUsd) && rate.unitPriceUsd > 0,
      ) &&
      !classifyModelRowPricingAttention(
        candidate,
        contracts,
        getRuntimeMarginMultiplier(),
        now,
        profile,
      ).some((flag) => flag.level === 'red'),
  );
}

/**
 * The clip lengths each resolution can run, read from the reviewed provider
 * rates, so a model's pickers follow its provider contract instead of a list
 * someone keeps in step by hand.
 */
export function projectModelDurationsByResolution(
  document: ModelWithPricingContracts,
): Record<string, number[]> | undefined {
  const contracts = document.providerContracts ?? [];
  if (contracts.length === 0) return undefined;
  const profile = projectModelBillablePricingProfile(
    { ...document, isActive: true },
    contracts,
  );
  return deriveDurationsByResolution(profile.reviewedPricing?.rates);
}

export function getModelProviderConfig(
  document: unknown,
): Record<string, unknown> {
  if (!isRecord(document)) {
    return {};
  }

  if (isRecord(document.config)) {
    return document.config;
  }
  return isRecord(document.providerConfig) ? document.providerConfig : {};
}

export function projectRegistryModelDocument(
  document: ModelWithPricingContracts,
): ModelDocument {
  const { config: _config, ...model } = document;
  // Virtual cost / costPerUnit / minCost: when providerCostUsd is present,
  // project live credits via applyMargin (admin marginMultiplier). DB still
  // stores providerCostUsd + optional baked fallbacks; UI/API always see
  // margin-current values on read.
  const withProviderConfig = {
    ...model,
    // A discovered model's empty catalog columns read from its reviewed
    // provider schema, so its prompt-bar controls need no catalog entry.
    ...deriveUnsetCapabilityColumns(
      document,
      document.providerInputSchema,
      {},
      // Only a row with no resolutions of its own reads them from the schema.
      document.resolutions?.length
        ? undefined
        : pricedResolutionValues(
            projectModelBillablePricingProfile(
              { ...document, isActive: true },
              document.providerContracts ?? [],
            ).reviewedPricing?.rates,
          ),
    ),
    // What the model is strong at, derived from its provider metadata unless an
    // operator owns the list. The router scores prompts against it.
    recommendedFor: resolveModelStrengths(document),
    aliases:
      document.providerOffers
        ?.map((offer) => offer.executionModel.key)
        .filter((key) => key !== document.key) ?? [],
    providerConfig: getModelProviderConfig(document),
    inputControls: projectReviewedCrunModelInputControls(document),
    hasReviewedPricing: hasReviewedModelPricing(document),
    durationsByResolution: projectModelDurationsByResolution(document),
  };
  return withLiveModelCreditPricing(
    withProviderConfig,
  ) as unknown as ModelDocument;
}
