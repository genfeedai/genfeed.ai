import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { TEXT_MAX_OVERDRAFT_CREDITS } from '@api/helpers/utils/credits/finalize-deferred-credits.util';
import {
  assertOrganizationCreditsAvailable,
  resolveTextModelMinimumCredits,
} from '@api/helpers/utils/credits/organization-credits-gate.util';
import { CreditDeductionQueueService } from '@api/queues/credit-deduction/credit-deduction-queue.service';
import { TextTaskModelService } from '@api/services/text-task-model/text-task-model.service';
import { ActivitySource } from '@genfeedai/contracts';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

interface TextCreditIdentity {
  brandId: string;
  organizationId: string;
  userId: string;
}

/**
 * Charges the onboarding text drafts the way the posts route does: a wallet
 * check before the model is called and the model's minimum per paid provider
 * call after it. Images are charged by the generation gateway; the first-run
 * posts and each "Write another" are the only text work onboarding runs.
 */
@Traced()
@Injectable()
export class OnboardingTextCreditsService {
  constructor(
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly creditDeductionQueueService: CreditDeductionQueueService,
    private readonly modelsService: ModelsService,
    private readonly textTaskModel: TextTaskModelService,
  ) {}

  /** Refuses the draft before the model is called when the wallet is short. */
  async assertAvailable(
    identity: TextCreditIdentity,
    platform: string,
  ): Promise<void> {
    const model = await this.textTaskModel.resolve('copywriting', {
      brandId: identity.brandId,
      organizationId: identity.organizationId,
      platform,
      userId: identity.userId,
    });
    await assertOrganizationCreditsAvailable(
      this.creditsUtilsService,
      identity.organizationId,
      await resolveTextModelMinimumCredits(this.modelsService, model),
    );
  }

  /**
   * Queues the charge for `paidCalls` provider calls of `model` and returns
   * the credits queued. The request key names the charge, so a retried
   * settlement never charges twice.
   */
  async charge(input: {
    identity: TextCreditIdentity;
    model: string | undefined;
    paidCalls: number;
    requestKey: string;
  }): Promise<number> {
    if (input.paidCalls < 1) return 0;
    const amount =
      (await resolveTextModelMinimumCredits(this.modelsService, input.model)) *
      input.paidCalls;
    if (amount <= 0) return 0;
    await this.creditDeductionQueueService.queueDeduction({
      amount,
      brandId: input.identity.brandId,
      description: 'Onboarding post draft',
      idempotencyKey: `onboarding-draft:${input.requestKey}`,
      maxOverdraftCredits: TEXT_MAX_OVERDRAFT_CREDITS,
      organizationId: input.identity.organizationId,
      source: ActivitySource.POST_GENERATION,
      type: 'deduct-credits',
      userId: input.identity.userId,
    });
    return amount;
  }
}
