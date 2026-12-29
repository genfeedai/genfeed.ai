import { ContentTextChargeService } from '@api/collections/content-intelligence/services/content-text-charge.service';
import { testTextTaskModel } from '@api/services/text-task-model/text-task-model.fixture';
import { createStepChargeLedger } from '@api/shared/testing/step-charge-ledger.fixture';

type TextModelKeys = ConstructorParameters<typeof ContentTextChargeService>[0];

/** The real content text charge over an in-memory balance. */
export function createContentTextLedger({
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
  } as unknown as TextModelKeys;

  return {
    ...ledger,
    contentTextCharge: new ContentTextChargeService(
      dispatcher,
      testTextTaskModel(),
      ledger.workCharge,
    ),
  };
}
