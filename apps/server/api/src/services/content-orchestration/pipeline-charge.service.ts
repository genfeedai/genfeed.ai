import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type {
  PipelineModelCharge,
  PipelineMusicCharge,
  PipelineStepPrice,
  StepExecutionContext,
} from '@api/services/content-orchestration/pipeline.interfaces';
import { usesMeteredCredits } from '@genfeedai/config';
import { ActivitySource } from '@genfeedai/contracts';
import type { ModelBillableQuoteSnapshot } from '@genfeedai/contracts/interfaces';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const PIPELINE_STEP_WORKLOAD_TYPE = 'content-pipeline-step';

/**
 * Charges the organization for what a pipeline step generates. A step on the
 * organization's own provider key is already paid for, so it is free here. A
 * model without a price is refused before it runs.
 */
@Traced()
@Injectable()
export class PipelineChargeService {
  constructor(
    private readonly modelCreditQuoteService: ModelCreditQuoteService,
    private readonly workChargeService: WorkChargeService,
  ) {}

  /** A model the pipeline itself picked and calls by endpoint. */
  async chargeModel<T>(
    context: StepExecutionContext,
    {
      description,
      model,
      provider,
      providerInput,
      size,
      source,
      usesOwnKey,
    }: PipelineModelCharge,
    work: () => Promise<T>,
  ): Promise<T> {
    if (usesOwnKey || !usesMeteredCredits()) return work();

    const { credits } = await this.modelCreditQuoteService.quoteDispatchedModel(
      provider,
      model,
      {
        ...(providerInput ? { providerInput } : {}),
        ...size,
        organizationId: context.organizationId,
        outputs: 1,
        requests: 1,
      },
    );
    return this.charge(
      context,
      { credits, description: `${description}: ${model}`, source },
      work,
    );
  }

  /** A catalog music model, at the price the music API charges for it. */
  async chargeMusic<T>(
    context: StepExecutionContext,
    { duration, model, provider, usesOwnKey }: PipelineMusicCharge,
    work: (quote?: ModelBillableQuoteSnapshot) => Promise<T>,
  ): Promise<T> {
    if (usesOwnKey || !usesMeteredCredits()) return work();

    const quote = await this.modelCreditQuoteService.quoteSnapshotByKey(model, {
      duration,
      organizationId: context.organizationId,
      outputs: 1,
      provider,
      requests: 1,
    });
    return this.charge(
      context,
      {
        credits: quote.credits,
        description: `Music generation: ${model}`,
        source: ActivitySource.MUSIC_GENERATION,
      },
      () => work(quote),
    );
  }

  private charge<T>(
    { brandId, organizationId, userId, workloadId }: StepExecutionContext,
    price: PipelineStepPrice,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.workChargeService.run(
      {
        ...price,
        brandId,
        organizationId,
        userId,
        workloadId,
        workloadType: PIPELINE_STEP_WORKLOAD_TYPE,
      },
      work,
    );
  }
}
