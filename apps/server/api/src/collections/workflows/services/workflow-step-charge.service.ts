import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { WorkChargeService } from '@api/collections/credits/services/work-charge.service';
import {
  type FixedPriceStepId,
  fixedStepCredits,
} from '@api/collections/workflows/utils/workflow-fixed-price-step.util';
import type {
  WorkflowStepChargeScope,
  WorkflowStepOutputFunding,
  WorkflowStepRunScope,
} from '@api/collections/workflows/workflow-step-charge.interface';
import { ActivitySource, ByokProvider } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const STEP_CHARGES = {
  iterativeSeoRefine: {
    description: 'Workflow SEO refine',
    source: ActivitySource.ARTICLE_ENHANCEMENT,
  },
  talkingHeadScript: {
    description: 'Workflow talking-head script',
    source: ActivitySource.SCRIPT,
  },
  textToSpeech: {
    description: 'Workflow text to speech',
    source: ActivitySource.VOICE_GENERATION,
  },
} as const satisfies Record<
  Exclude<FixedPriceStepId, 'reframe'>,
  { description: string; source: ActivitySource }
>;

/** Charges the workflow steps that have a fixed catalog price. */
@Traced()
@Injectable()
export class WorkflowStepChargeService {
  constructor(
    private readonly generationBilling: GenerationBillingService,
    private readonly workCharge: WorkChargeService,
    private readonly loggerService: LoggerService,
  ) {}

  /** Charges a finished step once; a failed or repeated one costs nothing. */
  async run<T>(
    actionId: keyof typeof STEP_CHARGES,
    scope: WorkflowStepRunScope,
    work: () => Promise<T>,
  ): Promise<T> {
    return this.workCharge.run(
      {
        ...STEP_CHARGES[actionId],
        brandId: scope.brandId,
        credits: fixedStepCredits(actionId),
        organizationId: scope.organizationId,
        userId: scope.userId,
        workloadId: `${scope.executionId}:${scope.nodeId}`,
        workloadType: `workflow-step:${actionId}`,
      },
      work,
    );
  }

  /** Holds a reframe's price; the provider callback settles the output. */
  async fundReframe(
    scope: WorkflowStepChargeScope & { isVideo: boolean },
  ): Promise<WorkflowStepOutputFunding> {
    const credits = fixedStepCredits('reframe');
    const { brandId, isVideo, organizationId, userId } = scope;
    const request = await this.generationBilling.holdForService({
      brandId,
      credits,
      description: `Workflow ${isVideo ? 'video' : 'image'} reframe`,
      organizationId,
      source: isVideo
        ? ActivitySource.VIDEO_REFRAME
        : ActivitySource.IMAGE_REFRAME,
      userId,
    });
    return {
      bind: (ingredientId) =>
        this.generationBilling.bindOutput(request, {
          credits,
          ingredientId,
          submissionIntentProvider: ByokProvider.REPLICATE,
        }),
      reject: (ingredientId) =>
        this.releaseOutput(ingredientId, organizationId),
      releasePool: () => this.generationBilling.releasePool(request),
    };
  }

  private async releaseOutput(
    ingredientId: string,
    organizationId: string,
  ): Promise<void> {
    try {
      await this.generationBilling.releaseOutput(ingredientId, organizationId);
    } catch (error: unknown) {
      this.loggerService.error(
        'WorkflowStepChargeService output hold release failed',
        error,
        { ingredientId, organizationId },
      );
    }
  }
}
