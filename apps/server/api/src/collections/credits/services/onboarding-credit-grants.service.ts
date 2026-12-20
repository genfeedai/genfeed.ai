import {
  CLAIM_BONUS_REFERENCE_TYPE,
  RETURN_REFERENCE_TYPE,
  WITHDRAWAL_REFERENCE_TYPE,
} from '@api/collections/credits/services/credit-payment-reversal.service';
import { retryOnCreditConflict } from '@api/collections/credits/services/credit-transaction-conflict';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import {
  type SignupGrantEligibility,
  SignupGrantEligibilityService,
} from '@api/collections/credits/services/signup-grant-eligibility.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import {
  type PrismaTransactionClient,
  type TransactionOperation,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import {
  captureOnboardingCompletedBestEffort as captureOnboardingCompletedEvent,
  ServerFunnelCaptureService,
} from '@api/services/analytics/server-funnel-capture.service';
import { isSelfHostedDeployment, usesMeteredCredits } from '@genfeedai/config';
import type { OnboardingAnswerFieldId } from '@genfeedai/contracts/interfaces';
import {
  type IOnboardingJourneyMissionState,
  ONBOARDING_ANSWER_REWARD_CREDITS,
  type OnboardingJourneyMissionId,
} from '@genfeedai/contracts/types';
import { ONBOARDING_STARTER_PACK } from '@genfeedai/pricing';
import { toPrismaJson } from '@genfeedai/prisma';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const REWARD_EXPIRY_MS = 365 * 24 * 60 * 60 * 1000;
const ANSWER_CAMPAIGN = 'onboarding-answer';
const CLAIM_BONUS_CREDITS = ONBOARDING_STARTER_PACK.bonus ?? 0;
const JOURNEY_CAMPAIGN = 'onboarding-journey';

const ALREADY_ELIGIBLE: SignupGrantEligibility = {
  cardKey: null,
  emailKey: null,
  ipKey: null,
  isEligible: true,
};

@Traced()
@Injectable()
export class OnboardingCreditGrantsService {
  constructor(
    private readonly transactionUtil: TransactionUtil,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly creditsUtilsService: CreditsUtilsService,
    @Optional()
    private readonly funnelCaptureService?: ServerFunnelCaptureService,
    @Optional()
    private readonly signupGrantEligibility?: SignupGrantEligibilityService,
  ) {}

  /**
   * Fire-and-forget PostHog capture for the `onboarding_completed` funnel
   * event (genfeedai/genfeed.ai#4969), added here — an existing dependency of
   * `AgentOnboardingToolHandler`, already at its constructor-dependency limit
   * — rather than as a new dependency of that handler. Delegates to the
   * shared `captureOnboardingCompletedBestEffort` in
   * `server-funnel-capture.service.ts`, the single emission point every
   * onboarding-completion surface (agent-first here, the classic wizard via
   * `UsersController#completeOnboardingFunnel`) shares (genfeedai/genfeed.ai#5311).
   * Callers gate on their own atomic false->true claim so this fires exactly
   * once per user, never on a repeat or losing side of a race. Never throws:
   * `ServerFunnelCaptureService.capture` already catches and reports its own
   * failures.
   */
  captureOnboardingCompletedBestEffort(
    userId: string,
    organizationId?: string,
  ): void {
    captureOnboardingCompletedEvent(
      this.funnelCaptureService,
      userId,
      organizationId,
    );
  }

  async completeMissions(
    organizationId: string,
    completedIds: readonly OnboardingJourneyMissionId[],
    actorUserId?: string,
  ): Promise<IOnboardingJourneyMissionState[]> {
    const metered = usesMeteredCredits() && !isSelfHostedDeployment();
    // Paid trial: a completed mission is paid by a later call once the
    // organization has paid; an unpaid organization never holds credits.
    const isRewardHeld =
      metered && (await this.creditsUtilsService.isNeverPaid(organizationId));
    const outcome = await this.runSerializable(
      'onboarding.missions',
      async (tx) => {
        const settings = await tx.organizationSetting.findFirst({
          where: { organizationId },
          select: {
            id: true,
            onboardingJourneyCompletedAt: true,
            onboardingJourneyMissions: true,
          },
        });
        if (!settings) return { missions: [], additions: [] };
        const missions = this.organizationSettingsService.normalizeJourneyState(
          settings.onboardingJourneyMissions as unknown as IOnboardingJourneyMissionState[],
        );
        const additions = [];
        // The journey rewards are free credits like the signup gift, so the
        // first one is paid only to an account that passes the same check. A
        // mission completed before that stays completed and is paid by a later
        // call once the account qualifies (a verified mailbox, for instance).
        let eligibility: SignupGrantEligibility | null | undefined =
          missions.some((mission) => mission.rewardClaimed)
            ? ALREADY_ELIGIBLE
            : undefined;
        for (const mission of missions) {
          if (completedIds.includes(mission.id)) {
            mission.isCompleted = true;
            mission.completedAt ??= new Date();
          }
          if (!metered) {
            mission.rewardClaimed = false;
            mission.rewardCredits = 0;
            continue;
          }
          if (!mission.isCompleted || mission.rewardClaimed || isRewardHeld)
            continue;
          eligibility ??= await this.evaluateJourneyEligibility(
            tx,
            organizationId,
          );
          if (!eligibility?.isEligible) continue;
          const grantKeys = eligibility;
          eligibility = ALREADY_ELIGIBLE;
          const result =
            await this.creditsUtilsService.addPromotionalCreditsInTransaction(
              {
                creditsToAdd: mission.rewardCredits,
                description: `Onboarding journey reward: ${mission.id}`,
                expiresAt: new Date(Date.now() + REWARD_EXPIRY_MS),
                organizationId,
                source: JOURNEY_CAMPAIGN,
                options: {
                  actorUserId,
                  idempotencyKey: `onboarding:mission:${organizationId}:${mission.id}`,
                  referenceId: mission.id,
                  referenceType: JOURNEY_CAMPAIGN,
                  metadata: {
                    kind: 'promotional',
                    campaign: JOURNEY_CAMPAIGN,
                    missionId: mission.id,
                    // Only the first reward carries the mailbox and IP keys, so
                    // the per-address cap counts accounts, not missions.
                    ...(grantKeys.emailKey
                      ? { emailKey: grantKeys.emailKey }
                      : {}),
                    ...(grantKeys.ipKey ? { ipKey: grantKeys.ipKey } : {}),
                  },
                },
              },
              tx,
            );
          mission.rewardClaimed = true;
          additions.push({ credits: mission.rewardCredits, result });
        }
        await tx.organizationSetting.update({
          where: { id: settings.id, organizationId },
          data: {
            ...(metered && missions.some((mission) => mission.rewardClaimed)
              ? { hasEverHadCredits: true }
              : {}),
            onboardingJourneyMissions: toPrismaJson(missions),
            onboardingJourneyCompletedAt: missions.every((m) => m.isCompleted)
              ? (settings.onboardingJourneyCompletedAt ?? new Date())
              : null,
          },
        });
        return { missions, additions };
      },
    );
    if (
      metered &&
      outcome.additions.length === 0 &&
      outcome.missions.some((mission) => mission.rewardClaimed)
    ) {
      await this.creditsUtilsService.publishCreditAddition(organizationId, 0, {
        currentBalance: 0,
        newBalance: 0,
        wasApplied: false,
      });
    }
    for (const addition of outcome.additions)
      await this.creditsUtilsService.publishCreditAddition(
        organizationId,
        addition.credits,
        addition.result,
      );
    return outcome.missions;
  }

  /**
   * +5 credits for each answered onboarding card, once per brand per field.
   * The ledger idempotency key is the guard, so re-saving an answer, a retry
   * or a concurrent save never pays twice. Skips never reach this method.
   * Returns the field ids that were paid in this call.
   */
  async grantOnboardingAnswerCredits(
    organizationId: string,
    brandId: string,
    fieldIds: readonly OnboardingAnswerFieldId[],
    actorUserId?: string,
  ): Promise<OnboardingAnswerFieldId[]> {
    if (
      fieldIds.length === 0 ||
      !usesMeteredCredits() ||
      isSelfHostedDeployment()
    )
      return [];
    // Paid trial: no account holds credits before its first payment. The
    // answers stay saved, and the next answer after the payment pays every
    // answered field still unpaid (the ledger key makes the rest a no-op).
    if (await this.creditsUtilsService.isNeverPaid(organizationId)) return [];
    const additions = await this.runSerializable(
      'onboarding.answers',
      async (tx) => {
        const paid: Array<{
          fieldId: OnboardingAnswerFieldId;
          result: Awaited<
            ReturnType<
              CreditsUtilsService['addPromotionalCreditsInTransaction']
            >
          >;
        }> = [];
        for (const fieldId of new Set(fieldIds)) {
          const result =
            await this.creditsUtilsService.addPromotionalCreditsInTransaction(
              {
                creditsToAdd: ONBOARDING_ANSWER_REWARD_CREDITS,
                description: `Onboarding answer reward: ${fieldId}`,
                expiresAt: new Date(Date.now() + REWARD_EXPIRY_MS),
                organizationId,
                source: ANSWER_CAMPAIGN,
                options: {
                  actorUserId,
                  idempotencyKey: `onboarding:answer:${brandId}:${fieldId}`,
                  referenceId: brandId,
                  referenceType: ANSWER_CAMPAIGN,
                  metadata: {
                    kind: 'promotional',
                    campaign: ANSWER_CAMPAIGN,
                    fieldId,
                  },
                },
              },
              tx,
            );
          if (result.wasApplied) paid.push({ fieldId, result });
        }
        return paid;
      },
    );
    for (const addition of additions)
      await this.creditsUtilsService.publishCreditAddition(
        organizationId,
        ONBOARDING_ANSWER_REWARD_CREDITS,
        addition.result,
      );
    return additions.map((addition) => addition.fieldId);
  }

  /**
   * The starter pack's bonus for a person who proved their email by claiming
   * the workspace their agent opened (#6760), once per person. It belongs to
   * the payment that opened the workspace, and is withheld while a payment is
   * refunded or disputed. Returns whether the workspace has it,
   * so a repeated claim answers the same.
   */
  async grantAgentSignupClaimBonus(
    organizationId: string,
    userId: string,
    checkoutSessionId: string,
  ): Promise<boolean> {
    if (!usesMeteredCredits() || isSelfHostedDeployment()) return false;
    const idempotencyKey = `${CLAIM_BONUS_REFERENCE_TYPE}:${userId}`;
    const outcome = await this.runSerializable(
      'onboarding.claim',
      async (tx) => {
        const granted = await tx.creditTransaction.findFirst({
          select: { id: true },
          where: { idempotencyKey, isDeleted: false, organizationId },
        });
        if (granted) return { isGranted: true };
        if (await this.hasOpenPaymentReversal(tx, organizationId)) {
          return { isGranted: false };
        }
        const eligibility = this.signupGrantEligibility
          ? await this.signupGrantEligibility.evaluate(tx, {
              source: CLAIM_BONUS_REFERENCE_TYPE,
              userId,
            })
          : ALREADY_ELIGIBLE;
        if (!eligibility.isEligible) return { isGranted: false };
        const result =
          await this.creditsUtilsService.addPromotionalCreditsInTransaction(
            {
              creditsToAdd: CLAIM_BONUS_CREDITS,
              description: 'Bonus for connecting your email',
              expiresAt: new Date(Date.now() + REWARD_EXPIRY_MS),
              organizationId,
              source: CLAIM_BONUS_REFERENCE_TYPE,
              options: {
                actorUserId: userId,
                idempotencyKey,
                referenceId: checkoutSessionId,
                referenceType: CLAIM_BONUS_REFERENCE_TYPE,
                metadata: {
                  kind: 'promotional',
                  campaign: CLAIM_BONUS_REFERENCE_TYPE,
                  ...(eligibility.emailKey
                    ? { emailKey: eligibility.emailKey }
                    : {}),
                  ...(eligibility.ipKey ? { ipKey: eligibility.ipKey } : {}),
                },
              },
            },
            tx,
          );
        return { isGranted: result.wasApplied, result };
      },
    );
    if (outcome.isGranted && outcome.result) {
      await this.creditsUtilsService.publishCreditAddition(
        organizationId,
        CLAIM_BONUS_CREDITS,
        outcome.result,
      );
    }
    return outcome.isGranted;
  }

  /** Whether a refund or dispute took credits back and has not returned them. */
  private async hasOpenPaymentReversal(
    tx: PrismaTransactionClient,
    organizationId: string,
  ): Promise<boolean> {
    const moves = await tx.creditTransaction.findMany({
      select: { referenceId: true, referenceType: true },
      take: 50,
      where: {
        isDeleted: false,
        organizationId,
        referenceType: {
          in: [WITHDRAWAL_REFERENCE_TYPE, RETURN_REFERENCE_TYPE],
        },
      },
    });
    const returned = new Set(
      moves
        .filter((move) => move.referenceType === RETURN_REFERENCE_TYPE)
        .map((move) => move.referenceId),
    );
    return moves.some(
      (move) =>
        move.referenceType === WITHDRAWAL_REFERENCE_TYPE &&
        !returned.has(move.referenceId),
    );
  }

  /**
   * Whether the organization's owner may collect free credits. Null when the
   * organization has no owner to judge.
   */
  private async evaluateJourneyEligibility(
    tx: PrismaTransactionClient,
    organizationId: string,
  ): Promise<SignupGrantEligibility | null> {
    if (!this.signupGrantEligibility) return ALREADY_ELIGIBLE;
    const owner = await tx.organization.findFirst({
      where: { id: organizationId, isDeleted: false },
      select: { userId: true },
    });
    if (!owner?.userId) return null;
    return await this.signupGrantEligibility.evaluate(tx, {
      source: JOURNEY_CAMPAIGN,
      userId: owner.userId,
    });
  }

  private async runSerializable<T>(
    operation: TransactionOperation,
    work: (tx: PrismaTransactionClient) => Promise<T>,
  ): Promise<T> {
    return retryOnCreditConflict(() =>
      this.transactionUtil.runInTransaction(work, {
        isolationLevel: 'Serializable',
        operation,
      }),
    );
  }
}
