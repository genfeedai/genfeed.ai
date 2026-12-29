import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { PipelineChargeService } from '@api/services/content-orchestration/pipeline-charge.service';
import { createApprovedRates } from '@api/shared/testing/approved-rates.fixture';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';

/**
 * The real pipeline charge over an in-memory balance, the approved rates and
 * catalog models given here, and the rate sheet. A model in none of them has no
 * price.
 */
export function createPipelineChargeLedger({
  approvedRates = {},
  balance = 100,
  catalogCredits = {},
}: {
  approvedRates?: Parameters<typeof createApprovedRates>[0];
  balance?: number;
  /** Flat price per output of the catalog's models, by key. */
  catalogCredits?: Record<string, number>;
} = {}) {
  const ledger = createStepChargeLedger({ balance });
  const models = {
    prisma: createApprovedRates(approvedRates),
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
