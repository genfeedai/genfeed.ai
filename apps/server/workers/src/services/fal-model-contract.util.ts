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
  type FalEstimatePricingSnapshot,
  type FalPriceEstimator,
  observeFalEstimatePricing,
} from '@workers/services/fal-estimate-pricing.util';
import {
  type FalSeedancePricingSnapshot,
  observeFalSeedancePricing,
} from '@workers/services/fal-seedance-pricing.util';
import {
  FAL_PRICING_API_URL,
  type FalTieredPricingSnapshot,
  mapFalTieredPricing,
} from '@workers/services/fal-tiered-pricing.util';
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
  pricing:
    | NormalizedFalPrice[]
    | FalEstimatePricingSnapshot
    | FalSeedancePricingSnapshot
    | FalTieredPricingSnapshot;
  pricingType: string | null;
  schemaFamily: string | null;
  unitPrice: string | null;
  unitPriceMicros: bigint | null;
  unsupportedReason: string | null;
  version: string;
}

function falContractVersion(
  endpoint: string,
  contract: Pick<
    FalCandidateContract,
    'inputSchema' | 'openapi' | 'outputSchema' | 'pricing' | 'schemaFamily'
  >,
): string {
  return hashProviderContract({
    endpoint,
    inputSchema: contract.inputSchema,
    openapi: contract.openapi,
    outputSchema: contract.outputSchema,
    // The observation date is not part of the contract: an unchanged refresh
    // keeps its version.
    pricing: Array.isArray(contract.pricing)
      ? contract.pricing
      : { ...contract.pricing, verifiedAt: undefined },
    schemaFamily: contract.schemaFamily,
  });
}

export function prepareFalModelContract(
  model: IFalModel,
  rawPrices: Array<Record<string, unknown>>,
  now = new Date(),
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

  const tokenPricing = observeFalSeedancePricing(
    model.endpoint_id,
    normalizedPrices,
  );
  const isTiered =
    !tokenPricing &&
    (normalizedPrices.length > 1 ||
      Object.keys(normalizedPrices[0]?.conditionalDimensions ?? {}).length > 0);
  const tieredMapping = isTiered
    ? mapFalTieredPricing(
        normalizedPrices,
        falContractInputProperties(schemas.input, openapi),
        falContractPricingSelectors({ inputSchema: schemas.input, openapi }),
      )
    : null;
  const tieredPricing: FalTieredPricingSnapshot | null =
    tieredMapping?.status === 'ok'
      ? {
          currency: 'USD',
          rates: tieredMapping.rates,
          rawPrices: normalizedPrices,
          source: 'fal-pricing-api',
          sourceUrl: FAL_PRICING_API_URL,
          verifiedAt: now.toISOString(),
        }
      : null;
  const price =
    !isTiered && normalizedPrices.length === 1 ? normalizedPrices[0] : null;
  const pricingMapping = price ? mapFalPricing(price) : null;
  if (tieredMapping?.status === 'failed') {
    unsupportedReason ??= tieredMapping.reason;
  } else if (!price && !tieredPricing) {
    unsupportedReason ??= 'missing_pricing';
  } else if (!tokenPricing && pricingMapping && !pricingMapping.supported) {
    unsupportedReason ??= pricingMapping.reason;
  }

  const snapshot = tokenPricing ?? tieredPricing;
  const supported = Boolean(
    schemaFamily && (snapshot || pricingMapping?.supported),
  );
  return {
    billingUnit: price?.unit ?? tieredPricing?.rawPrices[0]?.unit ?? null,
    conditionalDimensions: price?.conditionalDimensions ?? {},
    currency: price?.currency ?? tieredPricing?.currency ?? null,
    inputSchema: schemas.input,
    mappingStatus: supported ? 'supported' : 'quarantined',
    openapi,
    openapiVersion:
      typeof openapi.openapi === 'string' ? openapi.openapi : null,
    outputSchema: schemas.output,
    pricing: snapshot ?? normalizedPrices,
    pricingType: snapshot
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
    version: falContractVersion(model.endpoint_id, {
      inputSchema: schemas.input,
      openapi,
      outputSchema: schemas.output,
      pricing: snapshot ?? normalizedPrices,
      schemaFamily,
    }),
  };
}

/**
 * Whether the candidate keeps fal's tiered prices only as raw evidence because
 * they could not be keyed on the input schema. Those prices must not be read
 * as rates: the reason they were rejected is the refresh's answer.
 */
export function hasRejectedFalTiers(
  candidate: Pick<FalCandidateContract, 'pricing'>,
): boolean {
  return (
    Array.isArray(candidate.pricing) &&
    (candidate.pricing.length > 1 ||
      candidate.pricing.some(
        (price) => Object.keys(price.conditionalDimensions).length > 0,
      ))
  );
}

/** The contract's input fields with their OpenAPI references inlined. */
function falContractInputProperties(
  inputSchema: Record<string, unknown>,
  openapi: Record<string, unknown>,
): Record<string, unknown> {
  const schema = inlineOpenapiInputSchema(inputSchema, openapi);
  return isRecord(schema.properties) ? schema.properties : {};
}

/**
 * The pricing selectors (resolution, audio...) a request would have to price
 * once this contract is approved, read from what approval stores on the model
 * row: the inlined input schema and the capability flags it implies.
 */
function falContractPricingSelectors(
  candidate: Pick<FalCandidateContract, 'inputSchema' | 'openapi'>,
): string[] {
  const schema = inlineOpenapiInputSchema(
    candidate.inputSchema,
    candidate.openapi,
  );
  return deriveRequiredSelectorKeys(
    falContractInputProperties(candidate.inputSchema, candidate.openapi),
    providerModelCapabilities(schema, candidate.openapi),
  );
}

/**
 * Hold a never-reviewed draft whose one flat fal price leaves a pricing
 * selector unpriced. Approved as it stands, the model would switch on with no
 * request it could price, and fal's single price is often only the cheapest
 * tier. It waits for a reviewed rate-sheet entry instead. Token and tiered
 * snapshots state their own dimensions and are left alone.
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

/**
 * Price a quarantined candidate from fal's estimates. When fal has none, or
 * answers with something our quotes cannot reproduce, the candidate stays
 * quarantined with the reason.
 */
export async function priceFromFalEstimates(
  endpoint: string,
  candidate: FalCandidateContract,
  estimate: FalPriceEstimator,
  now: Date,
): Promise<FalCandidateContract> {
  if (candidate.mappingStatus !== 'quarantined' || !candidate.schemaFamily)
    return candidate;
  const schema = inlineOpenapiInputSchema(
    candidate.inputSchema,
    candidate.openapi,
  );
  const observation = await observeFalEstimatePricing(
    {
      endpoint,
      properties: isRecord(schema.properties) ? schema.properties : {},
      required: Array.isArray(schema.required)
        ? schema.required.filter(
            (key): key is string => typeof key === 'string',
          )
        : [],
      selectorKeys: falContractPricingSelectors(candidate),
    },
    estimate,
    now,
  );
  if (observation.status === 'failed')
    return observation.isUnsupported
      ? candidate
      : { ...candidate, unsupportedReason: observation.reason };
  return {
    ...candidate,
    billingUnit: null,
    conditionalDimensions: {},
    currency: observation.pricing.currency,
    mappingStatus: 'supported',
    pricing: observation.pricing,
    pricingType: 'conditional',
    unitPrice: null,
    unitPriceMicros: null,
    unsupportedReason: null,
    version: falContractVersion(endpoint, {
      ...candidate,
      pricing: observation.pricing,
    }),
  };
}
