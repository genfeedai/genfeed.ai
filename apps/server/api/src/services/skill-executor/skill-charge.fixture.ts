import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { SkillChargeService } from '@api/services/skill-executor/skill-charge.service';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';

/**
 * The real skill charge over an in-memory balance and the reviewed rates. The
 * catalog holds no model, so a model without a reviewed rate has no price.
 */
export function createSkillChargeLedger({
  balance = 100,
  ownKeyModels = [],
}: {
  balance?: number;
  /** Text models that run on the organization's own key. */
  ownKeyModels?: string[];
} = {}) {
  const ledger = createStepChargeLedger({ balance });
  const dispatcher = {
    usesOwnKey: async (model: string) => ownKeyModels.includes(model),
  } as unknown as LlmDispatcherService;
  const models = {
    findBillablePricingProfile: async () => null,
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
