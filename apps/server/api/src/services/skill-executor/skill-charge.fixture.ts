import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { createApprovedRates } from '@api/shared/testing/approved-rates.fixture';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';

type TextModelKeys = ConstructorParameters<typeof SkillChargeService>[0];

/**
 * The real skill charge over an in-memory balance, the approved rates given
 * here and the rate sheet. A model in neither has no price.
 */
export function createSkillChargeLedger({
  approvedRates = {},
  balance = 100,
  ownKeyModels = [],
}: {
  approvedRates?: Parameters<typeof createApprovedRates>[0];
  balance?: number;
  /** Text models that run on the organization's own key. */
  ownKeyModels?: string[];
} = {}) {
  const ledger = createStepChargeLedger({ balance });
  const dispatcher = {
    usesOwnKey: async (model: string) => ownKeyModels.includes(model),
  } as unknown as TextModelKeys;
  const models = {
    findBillablePricingProfile: async () => null,
    prisma: createApprovedRates(approvedRates),
  } as unknown as ModelsService;

  return {
    ...ledger,
    skillCharge: new SkillChargeService(
      dispatcher,
      new ModelCreditQuoteService(models),
      ledger.workCharge,
    ),
  };
}
