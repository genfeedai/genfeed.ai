import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import type {
  SkillImageCharge,
  SkillTextCharge,
} from '@api/services/skill-executor/interfaces/skill-charge.interfaces';
import type { SkillRunContext } from '@api/services/skill-executor/interfaces/skill-executor.interfaces';
import { usesMeteredCredits } from '@genfeedai/config';
import { ActivitySource } from '@genfeedai/contracts';
import { GENERATE_CONTENT_TEXT_CREDITS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const SKILL_WORKLOAD_TYPE = 'skill-execution';

/**
 * Charges the organization for what a skill generates. Work that runs on the
 * organization's own provider key is already paid for, so it is free here.
 */
@Traced()
@Injectable()
export class SkillChargeService {
  constructor(
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly modelCreditQuoteService: ModelCreditQuoteService,
    private readonly workChargeService: WorkChargeService,
  ) {}

  /** One flat price per written result, however many passes it takes. */
  async chargeText<T>(
    context: SkillRunContext,
    { description, models, source }: SkillTextCharge,
    work: () => Promise<T>,
    isBillable?: (result: T) => boolean,
  ): Promise<T> {
    const ownKeys = await Promise.all(
      models.map((model) =>
        this.llmDispatcherService.usesOwnKey(model, context.organizationId),
      ),
    );
    if (ownKeys.length > 0 && ownKeys.every(Boolean)) return work();

    return this.workChargeService.run(
      {
        ...this.payer(context),
        credits: GENERATE_CONTENT_TEXT_CREDITS,
        description,
        source,
      },
      work,
      isBillable,
    );
  }

  /** The model's price. A model without one is refused before it runs. */
  async chargeImage<T>(
    context: SkillRunContext,
    image: SkillImageCharge,
    work: () => Promise<T>,
    isBillable?: (result: T) => boolean,
  ): Promise<T> {
    if (image.usesOwnKey || !usesMeteredCredits()) return work();

    const { credits } = await this.modelCreditQuoteService.quoteDispatchedModel(
      image.provider,
      image.model,
      {
        height: image.height,
        organizationId: context.organizationId,
        outputs: 1,
        providerInput: image.input,
        requests: 1,
        width: image.width,
      },
    );
    return this.workChargeService.run(
      {
        ...this.payer(context),
        credits,
        description: `Image generation: ${image.model}`,
        source: ActivitySource.IMAGE_GENERATION,
      },
      work,
      isBillable,
    );
  }

  private payer({
    brandId,
    organizationId,
    userId,
    workloadId,
  }: SkillRunContext) {
    return {
      brandId,
      organizationId,
      userId,
      workloadId,
      workloadType: SKILL_WORKLOAD_TYPE,
    };
  }
}
