import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  type GenerationBillingRequest,
  GenerationBillingService,
} from '@api/collections/credits/services/generation-billing.service';
import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { RequestWithSelectedModel } from '@api/helpers/guards/models/request-with-selected-model.interface';
import { assertApprovedGenerationQuote } from '@api/helpers/utils/credits/approved-generation-quote.util';
import {
  commitDeferredCredits,
  type DeferredCreditsRequest,
  isDeferredCreditsRequest,
} from '@api/helpers/utils/credits/generation-credit-cost.util';
import {
  type GenerationCreditReservationRequest,
  hasGenerationSourceActionId,
  reserveGenerationRequestCredits,
} from '@api/helpers/utils/credits/generation-credit-reservation.util';
import {
  createInsufficientCreditsException,
  rethrowReservationFailure,
} from '@api/helpers/utils/credits/insufficient-credits.util';
import { MODEL_OUTPUT_CAPABILITIES } from '@genfeedai/contracts/constants';
import { buildPricingAuditStamp } from '@genfeedai/pricing';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** The request-scoped credit state the guard leaves for music generation. */
type MusicCreditsRequest = DeferredCreditsRequest &
  GenerationCreditReservationRequest &
  GenerationBillingRequest;

/**
 * Owns the credits of one music request: the price and hold when the guard
 * could not know the model yet, and each output's share of that hold.
 */
@Traced()
@Injectable()
export class MusicGenerationCreditsService {
  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly generationBilling: GenerationBillingService,
    private readonly modelCreditQuote: ModelCreditQuoteService,
  ) {}

  /**
   * Prices and reserves a request that named no model, on the model it
   * resolved to. Quantities match the guard's, which prices named models.
   * Music always charges credits: no route passes the organization's own key
   * to a music provider, so there is no BYOK bypass here.
   */
  async ensureDeferredCredits(params: {
    duration: number | undefined;
    model: string;
    modelDocument: ModelDocument;
    organizationId: string;
    outputs: number;
    request: RequestWithSelectedModel;
  }): Promise<void> {
    const { model, modelDocument, organizationId, outputs } = params;
    const request = params.request as unknown as MusicCreditsRequest;
    if (!isDeferredCreditsRequest(request)) {
      return;
    }

    const modelQuote = await this.modelCreditQuote.quoteSnapshotByKey(model, {
      duration: params.duration,
      organizationId,
      outputs,
      provider: modelDocument.provider,
      requests: MODEL_OUTPUT_CAPABILITIES[model]?.isBatchSupported
        ? 1
        : outputs,
    });
    assertApprovedGenerationQuote(
      (request as DeferredCreditsRequest).creditsConfig
        ?.approvedGenerationQuote,
      modelQuote,
      false,
    );

    const amount = modelQuote.credits;
    const readBalance = () =>
      this.creditsUtilsService.getOrganizationCreditsBalance(organizationId);
    if (
      amount > 0 &&
      !hasGenerationSourceActionId(request) &&
      !(await this.creditsUtilsService.checkOrganizationCreditsAvailable(
        organizationId,
        amount,
      ))
    ) {
      throw createInsufficientCreditsException(amount, await readBalance());
    }

    commitDeferredCredits(
      request,
      amount,
      model,
      buildPricingAuditStamp(modelDocument),
    );
    (request as DeferredCreditsRequest).creditsConfig = {
      ...request.creditsConfig,
      modelQuote,
    };
    try {
      await reserveGenerationRequestCredits({
        amount,
        creditsUtilsService: this.creditsUtilsService,
        organizationId,
        request,
      });
    } catch (error: unknown) {
      await rethrowReservationFailure(error, amount, readBalance);
    }
  }

  /**
   * Binds one accepted output to its share of the request's credit hold. The
   * hold covers `outputs` shares; an output that never reaches the provider
   * is never bound, so its share goes back when the request ends.
   */
  async bindOutput(
    request: RequestWithSelectedModel,
    ingredientId: string,
    outputs: number,
  ): Promise<void> {
    const billedRequest = request as unknown as GenerationBillingRequest;
    const amount = billedRequest.creditsConfig?.amount;
    if (amount === undefined) {
      return;
    }
    await this.generationBilling.bindOutput(billedRequest, {
      credits: amount / outputs,
      ingredientId,
    });
  }

  async releaseOutput(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    await this.generationBilling.releaseOutput(ingredientId, organizationId);
  }
}
