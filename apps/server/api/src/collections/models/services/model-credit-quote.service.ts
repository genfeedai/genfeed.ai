import { ModelsService } from '@api/collections/models/services/models.service';
import { findApprovedEndpointPricingProfile } from '@api/collections/models/utils/model-billable-pricing-profile.util';
import type { SeedanceNativeOutputQuoteEvidence } from '@api/collections/videos/services/seedance-native-output-quote.util';
import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import {
  type KleinGrants,
  measureKleinReferences,
} from '@api/helpers/utils/credits/klein-reference.util';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { normalizeModelProviderQuoteRequest } from '@api/helpers/utils/credits/model-provider-quote-request.util';
import { createPricingUnavailableException } from '@api/helpers/utils/credits/pricing-unavailable.util';
import { FilesClientService } from '@api/services/files-microservice/client/files-client.service';
import {
  isRetiredGenerationModel,
  MODEL_KEYS,
} from '@genfeedai/contracts/constants';
import type {
  ModelBillablePricingProfile,
  ModelBillableQuoteSnapshot,
} from '@genfeedai/contracts/interfaces';
import {
  findReviewedRateSheetEntry,
  getRuntimeMarginMultiplier,
  hashReviewedRateSheetEntry,
  quoteModelBillablePricing,
  type ReviewedRateSheetEntry,
} from '@genfeedai/pricing';
import { ConfigService } from '@libs/config/config.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** The rate an installation starts with, before its registry approved one. */
function sheetPricingProfile(
  entry: ReviewedRateSheetEntry,
): ModelBillablePricingProfile {
  const rateVersion = hashReviewedRateSheetEntry(entry);
  return {
    cost: 0,
    costPerUnit: null,
    hasPendingRate: false,
    isActive: true,
    isDeleted: false,
    isFree: false,
    key: entry.endpoint,
    minCost: null,
    pricingType: null,
    provider: entry.provider,
    providerCostUsd: null,
    rateVersion,
    requiredSelectorKeys: [],
    requiresReviewedRates: true,
    reviewedPricing: {
      currency: 'USD',
      invariantSelectors: entry.invariantSelectors,
      rates: entry.rates,
      reviewStatus: 'approved',
      sourceUrl: entry.sourceUrl,
      variantRules: entry.variantRules,
      verifiedAt: entry.verifiedAt,
      version: rateVersion,
    },
  };
}

/** Authoritative admission quote from the exact raw model/provider tariff. */
@Traced()
@Injectable()
export class ModelCreditQuoteService {
  constructor(
    private readonly modelsService: ModelsService,
    private readonly files?: FilesClientService,
    private readonly config?: ConfigService,
  ) {}

  private async prepareKlein(
    input: ModelCreditQuoteInput,
    grants?: KleinGrants,
  ) {
    const evidence = await measureKleinReferences(
      this.modelsService.prisma,
      this.files,
      this.config,
      input.organizationId,
      input.providerInput?.images,
      grants,
    );
    return { ...input, ...evidence };
  }

  async quoteByKey(
    modelKey: string,
    input: ModelCreditQuoteInput = {},
  ): Promise<number> {
    return (await this.quoteSnapshotByKey(modelKey, input)).credits;
  }

  async quoteSnapshotByKey(
    modelKey: string,
    {
      kleinGrants,
      ...input
    }: ModelCreditQuoteInput & { kleinGrants?: KleinGrants } = {},
    nativeOutput?: SeedanceNativeOutputQuoteEvidence,
  ): Promise<ModelBillableQuoteSnapshot> {
    if (modelKey === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B)
      input = await this.prepareKlein(input, kleinGrants);
    const resolved = await this.modelsService.findBillablePricingProfile(
      modelKey,
      input.organizationId,
      input,
    );
    if (!resolved)
      throw createPricingUnavailableException(
        modelKey,
        'Exact model tariff is unavailable',
      );
    const {
      routedDispatch: routed,
      routedProviderCostUsd,
      preparedProviderInput,
      ...profile
    } = resolved;
    if (profile.provider === 'crun')
      throw createPricingUnavailableException(
        modelKey,
        'Crun requires an effective-input account quote',
      );
    const hasInputPlusOutputTariff = profile.reviewedPricing?.rates.some(
      (rate) =>
        rate.durationFormula === 'output-plus-max-input-output' ||
        rate.unit === 'input-second',
    );
    if (
      (input.providerInput?.base_video ||
        (Array.isArray(input.providerInput?.video_urls) &&
          input.providerInput.video_urls.length > 0 &&
          profile.reviewedPricing?.sourceUrl.includes('meta/muse-video-2/'))) &&
      !hasInputPlusOutputTariff
    )
      throw createPricingUnavailableException(
        modelKey,
        'Source-video edits require the reviewed input-plus-output tariff. Refresh and approve the provider contract before editing.',
      );
    const quoteInput = routed
      ? {
          ...input,
          provider: routed.provider,
          providerInput: preparedProviderInput,
        }
      : input;
    const quote = quoteModelBillablePricing(
      profile,
      normalizeModelProviderQuoteRequest(
        profile,
        modelKey,
        quoteInput,
        nativeOutput,
      ),
      getRuntimeMarginMultiplier(),
      new Date().toISOString(),
      quoteInput.providerInput
        ? { kind: 'dispatch', input: quoteInput.providerInput }
        : undefined,
    );
    if (quote.status === 'unresolved')
      throw createPricingUnavailableException(modelKey, quote.reason);
    return {
      ...quote.snapshot,
      providerCostUsd: routedProviderCostUsd ?? quote.snapshot.providerCostUsd,
      ...(routed ? { routedDispatch: routed } : {}),
    };
  }

  /**
   * Price of a model the platform itself picked and calls by endpoint. Such a
   * model can be switched off in the catalog, so customers cannot select it,
   * and still run here: its approved rate is the price either way. The rate
   * sheet prices it only while the registry has no approved rate for it.
   */
  async quoteDispatchedModel(
    provider: string,
    endpoint: string,
    input: ModelCreditQuoteInput = {},
  ): Promise<ModelBillableQuoteSnapshot> {
    if (isRetiredGenerationModel(endpoint))
      throw new RetiredModelException(endpoint);
    const entry = findReviewedRateSheetEntry(provider, endpoint);
    if (!entry) {
      const snapshot = await this.quoteSnapshotByKey(endpoint, input);
      // The catalog prices the cheapest offer, but the caller always calls the
      // provider it named, so another offer's price would be the wrong one.
      if (
        snapshot.provider !== provider ||
        (snapshot.routedDispatch?.endpoint ?? endpoint) !== endpoint
      )
        throw createPricingUnavailableException(
          endpoint,
          `No price is set for this model on ${provider}`,
        );
      return snapshot;
    }

    if (
      provider === 'replicate' &&
      endpoint === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B
    )
      input = await this.prepareKlein(input);
    const approved = await findApprovedEndpointPricingProfile(
      this.modelsService.prisma,
      provider,
      endpoint,
    );
    const profile: ModelBillablePricingProfile = approved
      ? { ...approved, isActive: true, key: endpoint }
      : sheetPricingProfile(entry);
    const quote = quoteModelBillablePricing(
      profile,
      normalizeModelProviderQuoteRequest(profile, endpoint, input),
      getRuntimeMarginMultiplier(),
      new Date().toISOString(),
      input.providerInput
        ? { kind: 'dispatch', input: input.providerInput }
        : undefined,
    );
    if (quote.status === 'unresolved')
      throw createPricingUnavailableException(endpoint, quote.reason);
    return quote.snapshot;
  }
}
