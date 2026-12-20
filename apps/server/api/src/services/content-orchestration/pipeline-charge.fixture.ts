import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { PipelineChargeService } from '@api/services/content-orchestration/pipeline-charge.service';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';

/**
 * The real pipeline charge over an in-memory balance and the reviewed rates.
 * The catalog holds only the models named here, so any other model without a
 * reviewed rate has no price.
 */
export function createPipelineChargeLedger({
  balance = 100,
  catalogCredits = {},
}: {
  balance?: number;
  /** Flat price per output of the catalog's models, by key. */
  catalogCredits?: Record<string, number>;
} = {}) {
  const ledger = createStepChargeLedger({ balance });
  const models = {
    findBillablePricingProfile: async (
      key: string,
      _organizationId: string,
      { provider }: ModelCreditQuoteInput,
    ) => {
      const cost = catalogCredits[key];
      if (cost === undefined) return null;
      return {
        cost,
        costPerUnit: null,
        hasPendingRate: false,
        isActive: true,
        isDeleted: false,
        isFree: false,
        key,
        minCost: null,
        pricingType: null,
        provider,
        providerCostUsd: null,
        requiredSelectorKeys: [],
        requiresReviewedRates: false,
      };
    },
  } as unknown as ModelsService;

  return {
    ...ledger,
    pipelineCharge: new PipelineChargeService(
      new ModelCreditQuoteService(models),
      ledger.workCharge,
    ),
  };
}
