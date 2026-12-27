import type { ModelsService } from '@api/collections/models/services/models.service';
import { baseModelKey } from '@api/collections/models/utils/model-key.util';
import { DEFAULT_TEXT_MODEL } from '@api/constants/default-text-model.constant';
import {
  calculateSettledTextCredits,
  type ReportedTextUsage,
} from '@api/helpers/utils/text-pricing/text-pricing.util';
import { traced } from '@libs/tracing/traced';

type ModelReader = Pick<ModelsService, 'findOne'>;

/** The priced row of the default text model; a missing row never runs free. */
export const findDefaultTextModel = traced(
  'findDefaultTextModel',
  async (modelsService: ModelReader) => {
    const model = await modelsService.findOne({
      key: baseModelKey(DEFAULT_TEXT_MODEL),
    });

    if (!model) {
      throw new Error(
        `Model pricing is not configured for ${DEFAULT_TEXT_MODEL}`,
      );
    }

    return model;
  },
);

/** The bill for one finished call to the default text model. */
export const calculateDefaultTextCharge = traced(
  'calculateDefaultTextCharge',
  async (
    modelsService: ModelReader,
    input: Record<string, unknown>,
    output: string,
    usage: ReportedTextUsage | undefined,
  ): Promise<number> =>
    calculateSettledTextCredits(
      await findDefaultTextModel(modelsService),
      input,
      output,
      usage,
    ),
);
