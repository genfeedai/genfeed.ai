import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { GenerationBillingService } from '@api/collections/credits/services/generation-billing.service';
import { isPrismaUniqueConstraintError } from '@api/collections/shared/slug-allocation.util';
import {
  type FixedPriceStepId,
  fixedStepCredits,
} from '@api/collections/workflows/utils/workflow-fixed-price-step.util';
import type {
  WorkflowStepChargeScope,
  WorkflowStepOutputFunding,
  WorkflowStepRunScope,
} from '@api/collections/workflows/workflow-step-charge.interface';
import {
  releaseTextCredits,
  reserveTextCredits,
  settleTextCredits,
} from '@api/helpers/utils/credits/text-credit-hold.util';
import {
  ActivitySource,
  ByokProvider,
  CreditReservationStatus,
} from '@genfeedai/contracts';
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
    private readonly credits: CreditsUtilsService,
    private readonly generationBilling: GenerationBillingService,
    private readonly loggerService: LoggerService,
  ) {}

  /**
   * Holds the step's price, runs it, then charges the hold. A step that fails
   * gives the hold back, so a retry starts from a fresh one. A worker that
   * dies after the charge makes the same step run again: that run is free.
   */
  async run<T>(
    actionId: keyof typeof STEP_CHARGES,
    scope: WorkflowStepRunScope,
    work: () => Promise<T>,
  ): Promise<T> {
    const credits = fixedStepCredits(actionId);
    const charge = {
      ...STEP_CHARGES[actionId],
      brandId: scope.brandId,
      organizationId: scope.organizationId,
      userId: scope.userId,
    };
    const workload = {
      workloadId: `${scope.executionId}:${scope.nodeId}`,
      workloadType: `workflow-step:${actionId}`,
    };
    const previous = await this.credits.findReservationForWorkload({
      organizationId: scope.organizationId,
      ...workload,
    });
    if (previous?.status === CreditReservationStatus.SETTLED) return work();

    const hold = await reserveTextCredits(this.credits, {
      ...charge,
      ...workload,
      holdCredits: credits,
    });

    let result: T;
    try {
      result = await work();
    } catch (error: unknown) {
      await releaseTextCredits(this.credits, hold, scope.organizationId);
      throw error;
    }

    try {
      await settleTextCredits(this.credits, hold, {
        ...charge,
        actualCredits: credits,
        settlementIdempotencyKey: `${workload.workloadType}:${workload.workloadId}:settled`,
      });
    } catch (error: unknown) {
      if (isPrismaUniqueConstraintError(error)) {
        // Another worker finished this step first and paid for it.
        await releaseTextCredits(this.credits, hold, scope.organizationId);
        return result;
      }
      // The output exists. Failing the step here would make the engine retry
      // it and call the provider a second time.
      this.loggerService.error(
        'WorkflowStepChargeService could not settle a finished step',
        error,
        {
          actionId,
          organizationId: scope.organizationId,
          reservationId: hold.reservationId,
        },
      );
    }
    return result;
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
