import { ModelsService } from '@api/collections/models/services/models.service';
import type { SeedanceNativeOutputQuoteEvidence } from '@api/collections/videos/services/seedance-native-output-quote.util';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { normalizeModelProviderQuoteRequest } from '@api/helpers/utils/credits/model-provider-quote-request.util';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';
import {
  getRuntimeMarginMultiplier,
  quoteModelBillablePricing,
} from '@genfeedai/pricing';
import { Traced } from '@libs/tracing/traced';
import { Injectable, ServiceUnavailableException } from '@nestjs/common';

/** Authoritative admission quote from the exact raw model/provider tariff. */
@Traced()
@Injectable()
export class ModelCreditQuoteService {
  constructor(private readonly modelsService: ModelsService) {}

  async quoteByKey(
    modelKey: string,
    input: ModelCreditQuoteInput = {},
  ): Promise<number> {
    return (await this.quoteSnapshotByKey(modelKey, input)).credits;
  }

  async quoteSnapshotByKey(
    modelKey: string,
    input: ModelCreditQuoteInput = {},
    nativeOutput?: SeedanceNativeOutputQuoteEvidence,
  ): Promise<ModelBillableQuoteSnapshot> {
    const resolved = await this.modelsService.findBillablePricingProfile(
      modelKey,
      input.organizationId,
      input,
    );
    if (!resolved)
      throw this.unavailable(modelKey, 'Exact model tariff is unavailable');
    const {
      routedDispatch: routed,
      preparedProviderInput,
      ...profile
    } = resolved;
    if (profile.provider === 'crun')
      throw this.unavailable(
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
      throw this.unavailable(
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
      throw this.unavailable(modelKey, quote.reason);
    return { ...quote.snapshot, ...(routed ? { routedDispatch: routed } : {}) };
  }

  private unavailable(
    modelKey: string,
    reason: string,
  ): ServiceUnavailableException {
    // `message` becomes the exception message; without it Nest falls back to
    // "Service Unavailable Exception" and every agent/MCP caller loses why.
    return new ServiceUnavailableException({
      code: 'PRICING_UNAVAILABLE',
      detail: reason,
      message: `Pricing is unavailable for ${modelKey}: ${reason}`,
      modelKey,
      title: 'Pricing is unavailable for this generation',
    });
  }
}
