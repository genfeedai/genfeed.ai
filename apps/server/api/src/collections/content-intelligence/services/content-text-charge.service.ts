import type { ContentTextCharge } from '@api/collections/content-intelligence/interfaces/content-text-charge.interface';
import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/**
 * Charges the organization for text the content generator writes. Text written
 * on the organization's own provider key is already paid for, so it is free.
 */
@Traced()
@Injectable()
export class ContentTextChargeService {
  constructor(
    private readonly llmDispatcherService: LlmDispatcherService,
    private readonly textTaskModel: TextTaskModelService,
    private readonly workChargeService: WorkChargeService,
  ) {}

  /**
   * Holds `credits` and hands the work the model the price is for. `price`
   * says what the finished result costs, never more than what was held.
   */
  async run<T>(
    { model: explicit, platform, ...charge }: ContentTextCharge,
    work: (model: string) => Promise<T>,
    price: (result: T) => number,
  ): Promise<T> {
    const { brandId, organizationId } = charge;
    const model = await this.textTaskModel.resolve('copywriting', {
      brandId: brandId ?? undefined,
      explicit,
      organizationId,
      platform,
    });
    if (await this.llmDispatcherService.usesOwnKey(model, organizationId)) {
      return work(model);
    }

    return this.workChargeService.runPriced(charge, () => work(model), price);
  }
}
