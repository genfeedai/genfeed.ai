import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { buildFlux2KleinInput } from '@api/services/prompt-builder/builders/replicate/flux-2-klein.builder';
import type { DefaultGenerationAffordabilityInput } from '@api/services/router/interfaces/router.interfaces';
import { RouterService } from '@api/services/router/router.service';
import { hasOrganizationBilling } from '@genfeedai/config';
import { ModelCategory } from '@genfeedai/contracts';
import {
  MODEL_KEYS,
  NANO_BANANA_DEFAULT_RESOLUTION,
} from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * "Can this organization afford a generation?" The yardstick is one standard
 * image on the organization's default image model: the same registry
 * resolution image generation uses (`RouterService.resolveModelKey`, which
 * honours the organization default and falls back to the registry default),
 * priced through the same tariff path admission charges with
 * (`ModelCreditQuoteService`). The rule follows pricing and the catalog
 * instead of a constant.
 *
 * Generation admission is all-or-nothing, so a balance can sit above zero and
 * still pay for nothing useful; this is the signal the app uses to show the
 * upgrade state once the trial credits are spent.
 */
@Traced()
@Injectable()
export class DefaultGenerationAffordabilityService {
  private readonly context = {
    service: DefaultGenerationAffordabilityService.name,
  };

  constructor(
    private readonly routerService: RouterService,
    private readonly modelCreditQuote: ModelCreditQuoteService,
    private readonly logger: LoggerService,
  ) {}

  /** Credits for one default image, or `null` when they cannot be resolved. */
  async getDefaultImageCredits(
    organizationId: string,
    organizationDefaultImageModel?: string | null,
  ): Promise<number | null> {
    let modelKey: string | undefined;
    try {
      const resolution = await this.routerService.resolveModelKey({
        candidates: [organizationDefaultImageModel],
        category: ModelCategory.IMAGE,
        organizationId,
      });
      modelKey = resolution.key;

      // A model priced per resolution tier has no price without one; a default
      // image runs at the tier the provider uses when none is sent.
      const resolutionTier = NANO_BANANA_DEFAULT_RESOLUTION[modelKey];
      const credits = await this.modelCreditQuote.quoteByKey(modelKey, {
        organizationId,
        outputs: 1,
        ...(modelKey === MODEL_KEYS.REPLICATE_BLACK_FOREST_LABS_FLUX_2_KLEIN_4B
          ? { providerInput: buildFlux2KleinInput('') }
          : resolutionTier
            ? { providerInput: { resolution: resolutionTier } }
            : {}),
      });
      return Number.isFinite(credits) && credits > 0 ? credits : null;
    } catch (error: unknown) {
      this.logger.warn('Default image price is unavailable', {
        ...this.context,
        error: error instanceof Error ? error.message : String(error),
        modelKey,
        organizationId,
      });
      return null;
    }
  }

  /**
   * Whether `balance` pays for one default image. Deployments without
   * organization billing always can. An unresolvable price falls back to "any
   * credits left", so a pricing outage never flags a funded organization.
   */
  async canAffordDefaultGeneration({
    organizationId,
    balance,
    organizationDefaultImageModel,
  }: DefaultGenerationAffordabilityInput): Promise<boolean> {
    if (!hasOrganizationBilling()) {
      return true;
    }
    if (balance <= 0) {
      return false;
    }

    const price = await this.getDefaultImageCredits(
      organizationId,
      organizationDefaultImageModel,
    );
    return price === null || balance >= price;
  }
}
