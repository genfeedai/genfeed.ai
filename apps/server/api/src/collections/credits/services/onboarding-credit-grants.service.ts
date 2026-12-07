import { isCreditTransactionConflict } from '@api/collections/credits/services/credit-transaction-conflict';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { FreeTrialService } from '@api/collections/credits/services/free-trial.service';
import { isFreeTrialEnforced } from '@api/collections/credits/services/free-trial-state.util';
import {
  type GrantEligibilityOptions,
  type SignupGrantEligibility,
  SignupGrantEligibilityService,
} from '@api/collections/credits/services/signup-grant-eligibility.service';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import {
  type PrismaTransactionClient,
  TransactionUtil,
} from '@api/helpers/utils/transaction/transaction.util';
import {
  captureOnboardingCompletedBestEffort as captureOnboardingCompletedEvent,
  ServerFunnelCaptureService,
} from '@api/services/analytics/server-funnel-capture.service';
import { isSelfHostedDeployment, usesMeteredCredits } from '@genfeedai/config';
import { CreditTransactionCategory } from '@genfeedai/contracts';
import type { OnboardingAnswerFieldId } from '@genfeedai/contracts/interfaces';
import type {
  TrialClaimOutcome,
  TrialClaimStatus,
} from '@genfeedai/contracts/interfaces/billing';
import {
  type IOnboardingJourneyMissionState,
  ONBOARDING_ANSWER_REWARD_CREDITS,
  ONBOARDING_SIGNUP_GIFT_CREDITS,
  ONBOARDING_TRIAL_CREDITS,
  type OnboardingJourneyMissionId,
} from '@genfeedai/contracts/types';
import { toPrismaJson } from '@genfeedai/prisma';
import { LoggerService } from '@libs/logger/logger.service';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable, Optional } from '@nestjs/common';

const REWARD_EXPIRY_MS = 365 * 24 * 60 * 60 * 1000;
const WELCOME_CAMPAIGN = 'onboarding-signup-gift';
const TRIAL_CAMPAIGN = 'onboarding-trial';
const ANSWER_CAMPAIGN = 'onboarding-answer';
const JOURNEY_CAMPAIGN = 'onboarding-journey';

const ALREADY_ELIGIBLE: SignupGrantEligibility = {
  cardKey: null,
  emailKey: null,
  ipKey: null,
  isEligible: true,
};

const trialIdempotencyKey = (userId: string): string =>
  `onboarding:trial:${userId}`;

@Traced()
@Injectable()
export class OnboardingCreditGrantsService {
  constructor(
    private readonly transactionUtil: TransactionUtil,
    private readonly organizationSettingsService: OrganizationSettingsService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly freeTrialService: FreeTrialService,
    private readonly loggerService: LoggerService,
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

  async grantSignupGift(
    organizationId: string,
    userId: string,
    options: GrantEligibilityOptions = {},
  ): Promise<void> {
    if (!usesMeteredCredits()) return;
    const result = await this.runSerializable(async (tx) => {
      const organization = await tx.organization.findFirst({
        where: {
          id: organizationId,
          isDeleted: false,
          userId,
          isProactiveOnboarding: false,
          warmupAccounts: { none: { isDeleted: false } },
        },
        select: { billingAccountId: true },
      });
      if (!organization) return null;
      const idempotencyKey = `onboarding:welcome:${userId}`;
      // tenant-scope-ignore: the welcome entitlement is user-scoped across owned organizations; historical ledger evidence survives spent/expired credit buckets.
      const existing = await crossOrgUnsafe(
        async () =>
          // tenant-scope-ignore: the welcome entitlement is user-scoped across owned organizations; historical ledger evidence survives spent/expired credit buckets.
          await tx.creditTransaction.findFirst({
            where: {
              category: CreditTransactionCategory.ADD,
              isDeleted: false,
              source: WELCOME_CAMPAIGN,
              OR: [
                { idempotencyKey },
                { actorUserId: userId },
                { organization: { userId } },
              ],
            },
          }),
      );
      if (existing)
        return existing.organizationId === organizationId
          ? {
              currentBalance: existing.balanceAfter ?? 0,
              newBalance: existing.balanceAfter ?? 0,
              wasApplied: false,
            }
          : null;
      const eligibility = await this.signupGrantEligibility?.evaluate(tx, {
        ipAddress: options.ipAddress,
        source: WELCOME_CAMPAIGN,
        userId,
      });
      if (eligibility && !eligibility.isEligible) return null;
      return this.creditsUtilsService.addPromotionalCreditsInTransaction(
        {
          creditsToAdd: ONBOARDING_SIGNUP_GIFT_CREDITS,
          description: 'Signup gift credits',
          expiresAt: new Date(Date.now() + REWARD_EXPIRY_MS),
          organizationId,
          source: WELCOME_CAMPAIGN,
          options: {
            actorUserId: userId,
            billingAccountId: organization.billingAccountId ?? undefined,
            idempotencyKey,
            referenceId: userId,
            referenceType: WELCOME_CAMPAIGN,
            metadata: {
              kind: 'promotional',
              campaign: WELCOME_CAMPAIGN,
              ...(eligibility?.isEligible && eligibility.emailKey
                ? { emailKey: eligibility.emailKey }
                : {}),
              ...(eligibility?.isEligible && eligibility.ipKey
                ? { ipKey: eligibility.ipKey }
                : {}),
            },
          },
        },
        tx,
      );
    });
    if (result)
      await this.creditsUtilsService.publishCreditAddition(
        organizationId,
        ONBOARDING_SIGNUP_GIFT_CREDITS,
        result,
      );
  }

  /**
   * Whether the user can still unlock the trial credits with a card: the trial
   * applies to the organization, the user owns it, and no grant exists yet.
   */
  async getTrialClaimStatus(
    organizationId: string,
    userId: string,
  ): Promise<TrialClaimStatus> {
    if (!isFreeTrialEnforced()) return 'unavailable';
    const trial = await this.freeTrialService.getState(organizationId);
    if (trial.isTrialExpired || !trial.trialEndsAt) return 'unavailable';
    return await this.runSerializable(async (tx): Promise<TrialClaimStatus> => {
      const organization = await tx.organization.findFirst({
        where: {
          id: organizationId,
          isDeleted: false,
          userId,
          isProactiveOnboarding: false,
          warmupAccounts: { none: { isDeleted: false } },
        },
        select: { id: true },
      });
      if (!organization) return 'unavailable';
      return (await this.findTrialGrant(tx, userId)) ? 'claimed' : 'claimable';
    });
  }

  /**
   * The 75 free-trial credits, granted once per user against a verified card
   * (`options.cardKey`, the hash of its Stripe fingerprint). They stack on the
   * signup gift and on the per-answer rewards. Same entitlement rules as the
   * signup gift: the organization's owner only, never for a proactive or
   * warm-up workspace, and the ledger (keyed by user across every organization
   * they own) is the only idempotency guard, so a repeated or concurrent claim
   * never pays twice. A card another account already used is refused, so one
   * card unlocks one trial. Nothing is granted once the trial is already over:
   * those credits could not be spent and would only be swept. Returns why the
   * credits were or were not paid.
   */
  async claimTrialCredits(
    organizationId: string,
    userId: string,
    options: GrantEligibilityOptions = {},
  ): Promise<TrialClaimOutcome> {
    if (!isFreeTrialEnforced()) return 'not-eligible';
    if ((await this.freeTrialService.getState(organizationId)).isTrialExpired)
      return 'not-eligible';
    let outcome: TrialClaimOutcome = 'not-eligible';
    const result = await this.runSerializable(async (tx) => {
      outcome = 'not-eligible';
      const organization = await tx.organization.findFirst({
        where: {
          id: organizationId,
          isDeleted: false,
          userId,
          isProactiveOnboarding: false,
          warmupAccounts: { none: { isDeleted: false } },
        },
        select: { billingAccountId: true },
      });
      if (!organization) return null;
      const idempotencyKey = trialIdempotencyKey(userId);
      const existing = await this.findTrialGrant(tx, userId);
      if (existing) {
        outcome = 'already-claimed';
        return null;
      }
      const eligibility = await this.signupGrantEligibility?.evaluate(tx, {
        cardKey: options.cardKey,
        ipAddress: options.ipAddress,
        isCardRequired: true,
        source: TRIAL_CAMPAIGN,
        userId,
      });
      if (eligibility && !eligibility.isEligible) {
        outcome =
          eligibility.reason === 'duplicate-card'
            ? 'card-already-used'
            : 'not-eligible';
        return null;
      }
      return this.creditsUtilsService.addPromotionalCreditsInTransaction(
        {
          creditsToAdd: ONBOARDING_TRIAL_CREDITS,
          description: 'Free trial credits',
          expiresAt: new Date(Date.now() + REWARD_EXPIRY_MS),
          organizationId,
          source: TRIAL_CAMPAIGN,
          options: {
            actorUserId: userId,
            billingAccountId: organization.billingAccountId ?? undefined,
            idempotencyKey,
            referenceId: userId,
            referenceType: TRIAL_CAMPAIGN,
            metadata: {
              kind: 'promotional',
              campaign: TRIAL_CAMPAIGN,
              ...(eligibility?.isEligible && eligibility.cardKey
                ? { cardKey: eligibility.cardKey }
                : {}),
              ...(eligibility?.isEligible && eligibility.emailKey
                ? { emailKey: eligibility.emailKey }
                : {}),
              ...(eligibility?.isEligible && eligibility.ipKey
                ? { ipKey: eligibility.ipKey }
                : {}),
            },
          },
        },
        tx,
      );
    });
    if (result?.wasApplied) {
      await this.creditsUtilsService.publishCreditAddition(
        organizationId,
        ONBOARDING_TRIAL_CREDITS,
        result,
      );
      outcome = 'granted';
    } else if (result) {
      // The ledger's idempotency key absorbed a concurrent claim.
      outcome = 'already-claimed';
    }
    this.loggerService.log('Trial credits claim', {
      organizationId,
      outcome,
      service: OnboardingCreditGrantsService.name,
    });
    return outcome;
  }

  async completeMissions(
    organizationId: string,
    completedIds: readonly OnboardingJourneyMissionId[],
    actorUserId?: string,
  ): Promise<IOnboardingJourneyMissionState[]> {
    const metered = usesMeteredCredits() && !isSelfHostedDeployment();
    const outcome = await this.runSerializable(async (tx) => {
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
        if (!mission.isCompleted || mission.rewardClaimed) continue;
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
    });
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
    const additions = await this.runSerializable(async (tx) => {
      const paid: Array<{
        fieldId: OnboardingAnswerFieldId;
        result: Awaited<
          ReturnType<CreditsUtilsService['addPromotionalCreditsInTransaction']>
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
    });
    for (const addition of additions)
      await this.creditsUtilsService.publishCreditAddition(
        organizationId,
        ONBOARDING_ANSWER_REWARD_CREDITS,
        addition.result,
      );
    return additions.map((addition) => addition.fieldId);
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

  private async findTrialGrant(tx: PrismaTransactionClient, userId: string) {
    // tenant-scope-ignore: the trial entitlement is user-scoped across owned organizations; historical ledger evidence survives spent or expired credits.
    return await crossOrgUnsafe(
      async () =>
        // tenant-scope-ignore: the trial entitlement is user-scoped across owned organizations; historical ledger evidence survives spent or expired credits.
        await tx.creditTransaction.findFirst({
          where: {
            category: CreditTransactionCategory.ADD,
            isDeleted: false,
            source: TRIAL_CAMPAIGN,
            OR: [
              { idempotencyKey: trialIdempotencyKey(userId) },
              { actorUserId: userId },
              { organization: { userId } },
            ],
          },
        }),
    );
  }

  private async runSerializable<T>(
    operation: (tx: PrismaTransactionClient) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        return await this.transactionUtil.runInTransaction(operation, {
          isolationLevel: 'Serializable',
        });
      } catch (error: unknown) {
        if (!isCreditTransactionConflict(error) || attempt === 2) throw error;
      }
    }
    throw new Error('Onboarding grant exhausted serialization retries');
  }
}
