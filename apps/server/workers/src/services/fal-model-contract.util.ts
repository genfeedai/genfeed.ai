import { deriveRequiredSelectorKeys } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import {
  classifyFalSchemaFamily,
  extractFalEndpointSchemas,
  type FalEndpointSchemas,
} from '@api/services/integrations/fal/services/fal-contract';
import { inlineOpenapiInputSchema } from '@api/services/integrations/provider-schema/openapi-property.util';
import { providerModelCapabilities } from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import type { ModelProviderContractMappingStatus } from '@genfeedai/contracts/interfaces';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import {
  mapFalPricing,
  type NormalizedFalPrice,
  normalizeFalPrice,
} from '@workers/crons/fal-model-watcher/fal-pricing';
import type { IFalModel } from '@workers/interfaces/model-discovery.interface';
import {
  type FalSeedancePricingSnapshot,
  observeFalSeedancePricing,
} from '@workers/services/fal-seedance-pricing.util';
import { hashProviderContract } from '@workers/services/provider-contract.util';

export interface FalCandidateContract {
  billingUnit: string | null;
  conditionalDimensions: Record<string, unknown>;
  currency: string | null;
  inputSchema: Record<string, unknown>;
  mappingStatus: ModelProviderContractMappingStatus;
  openapi: Record<string, unknown>;
  openapiVersion: string | null;
  outputSchema: Record<string, unknown>;
  pricing: NormalizedFalPrice[] | FalSeedancePricingSnapshot;
  pricingType: string | null;
  schemaFamily: string | null;
  unitPrice: string | null;
  unitPriceMicros: bigint | null;
  unsupportedReason: string | null;
  version: string;
}

export function prepareFalModelContract(
  model: IFalModel,
  rawPrices: Array<Record<string, unknown>>,
): FalCandidateContract {
  const openapi = isRecord(model.openapi) ? model.openapi : {};
  const normalizedPrices = rawPrices.map(normalizeFalPrice);
  let schemas: FalEndpointSchemas = { input: {}, output: {} };
  let schemaFamily: string | null = null;
  let unsupportedReason: string | null = null;

  try {
    if (isRecord(openapi.error)) {
      throw new Error('OpenAPI expansion failed');
    }
    schemas = extractFalEndpointSchemas(openapi);
    schemaFamily = classifyFalSchemaFamily(
      model.metadata?.category,
      schemas.input,
      schemas.output,
    );
    if (!schemaFamily) unsupportedReason = 'unsupported_schema_family';
  } catch {
    unsupportedReason = 'invalid_or_missing_openapi';
  }

  const price = normalizedPrices.length === 1 ? normalizedPrices[0] : null;
  const tokenPricing = observeFalSeedancePricing(
    model.endpoint_id,
    normalizedPrices,
  );
  const pricingMapping = price ? mapFalPricing(price) : null;
  if (!price) {
    unsupportedReason ??=
      normalizedPrices.length > 1 ? 'ambiguous_pricing' : 'missing_pricing';
  } else if (!tokenPricing && pricingMapping && !pricingMapping.supported) {
    unsupportedReason ??= pricingMapping.reason;
  }

  const supported = Boolean(
    schemaFamily && (tokenPricing || pricingMapping?.supported),
  );
  const candidateWithoutVersion = {
    endpoint: model.endpoint_id,
    inputSchema: schemas.input,
    openapi,
    outputSchema: schemas.output,
    pricing: tokenPricing
      ? { ...tokenPricing, verifiedAt: undefined }
      : normalizedPrices,
    schemaFamily,
  };

  return {
    billingUnit: price?.unit ?? null,
    conditionalDimensions: price?.conditionalDimensions ?? {},
    currency: price?.currency ?? null,
    inputSchema: schemas.input,
    mappingStatus: supported ? 'supported' : 'quarantined',
    openapi,
    openapiVersion:
      typeof openapi.openapi === 'string' ? openapi.openapi : null,
    outputSchema: schemas.output,
    pricing: tokenPricing ?? normalizedPrices,
    pricingType: tokenPricing
      ? 'conditional'
      : pricingMapping?.supported === true
        ? pricingMapping.pricingType
        : null,
    schemaFamily,
    unitPrice: price?.unitPrice ?? null,
    unitPriceMicros:
      pricingMapping?.supported === true
        ? pricingMapping.unitPriceMicros
        : null,
    unsupportedReason,
    version: hashProviderContract(candidateWithoutVersion),
  };
}

/**
 * The pricing selectors (resolution, audio...) a request would have to price
 * once this contract is approved, read from what approval stores on the model
 * row: the inlined input schema and the capability flags it implies.
 */
export function falContractPricingSelectors(
  candidate: Pick<FalCandidateContract, 'inputSchema' | 'openapi'>,
): string[] {
  const schema = inlineOpenapiInputSchema(
    candidate.inputSchema,
    candidate.openapi,
  );
  return deriveRequiredSelectorKeys(
    isRecord(schema.properties) ? schema.properties : {},
    providerModelCapabilities(schema, candidate.openapi),
  );
}

/**
 * Hold a never-reviewed draft whose one flat fal price leaves a pricing
 * selector unpriced. Approved as it stands, the model would switch on with no
 * request it could price, and fal's single price is often only the cheapest
 * tier. It waits for a reviewed rate-sheet entry instead. Token pricing states
 * its own dimensions and is left alone.
 */
export function holdUnreviewedFlatPrice(
  candidate: FalCandidateContract,
): FalCandidateContract {
  if (
    candidate.mappingStatus !== 'supported' ||
    !Array.isArray(candidate.pricing) ||
    falContractPricingSelectors(candidate).length === 0
  )
    return candidate;
  return {
    ...candidate,
    mappingStatus: 'quarantined',
    unsupportedReason: 'flat_price_with_pricing_selectors',
  };
}
