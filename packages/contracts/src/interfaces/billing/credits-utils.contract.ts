import type { ActivitySource } from '../..';
import type {
  IBindCreditReservationOutputInput,
  ICreditReservation,
  IReleaseCreditReservationInput,
  IReserveCreditsInput,
  ISettleCreditReservationInput,
} from './billing-account.interface';
import type {
  ICreditUsage,
  ICreditWalletSnapshot,
  UsagePeriod,
} from './credits.interface';

/**
 * Contract for the credits utility service.
 *
 * This contract describes every method OSS code calls on the credits utility
 * layer. A repo-wide grep of `creditsUtilsService\.` across `apps/server/api/
 * src/` identifies 9 methods used by 40+ call sites spanning controllers,
 * services, guards, queue processors, and the agent orchestrator. All 9 are
 * included here so `implements ICreditsUtilsService` on the concrete class
 * gives real compiler enforcement instead of silently allowing drift.
 *
 * The concrete implementation lives at
 * `apps/server/api/src/collections/credits/services/credits.utils.service.ts`.
 *
 * When `usesMeteredCredits() === false` (community self-host / desktop — not
 * Cloud SaaS), OSS ships a no-op that treats the deployment as having unlimited
 * credits (BYOK free). Cloud SaaS uses the real ledger even without
 * `GENFEED_LICENSE_KEY`. The no-op's signatures must match this contract exactly.
 */

/**
 * Individual credit ledger entry returned by
 * {@link ICreditsUtilsService.getOrganizationCreditsWithExpiration}.
 */
export interface IOrganizationCreditEntry {
  balance: number;
  expiresAt?: Date;
  source?: string;
  createdAt?: Date;
}

/**
 * Structured snapshot of an organization's credit pool.
 * Returned by {@link ICreditsUtilsService.getOrganizationCreditsWithExpiration}.
 */
export interface IOrganizationCreditsWithExpiration {
  total: number;
  credits: IOrganizationCreditEntry[];
}

/**
 * Billing-cycle derived metrics.
 * Returned by {@link ICreditsUtilsService.getCycleRemainingMetrics}.
 */
export interface ICycleRemainingMetrics {
  cycleTotal: number;
  /** Credits spent in the current cycle, net of refunds; any wallet source. */
  cycleUsed: number;
  remainingPercent: number;
}

/** The subscription period whose included usage is being read. */
export interface IPlanUsagePeriod {
  /** What the plan includes, used when no reset has been written yet. */
  planCredits: number;
  period: UsagePeriod;
  /** Null when the plan is ending, so nothing will reset. */
  resetsAt: Date | null;
}

/**
 * Options for `deductCreditsFromOrganization`. Extracted to a named interface
 * so consumers can reuse it and so the contract stays aligned with the
 * "never define inline interfaces" coding guideline.
 */
export interface IDeductCreditsOptions {
  /** Brand the spend is attributed to; omit for org-level (brandless) spend. */
  brandId?: string | null;
  idempotencyKey?: string;
  maxOverdraftCredits?: number;
  metadata?: Record<string, unknown>;
  referenceId?: string;
  referenceType?: string;
}

export interface IAddCreditsOptions {
  actorUserId?: string;
  /**
   * When set, the grant may only land on this billing account. A wallet that
   * resolves to any other account aborts the ledger write inside its
   * transaction, so an account relink after the caller's identity check can
   * never redirect the credits.
   */
  billingAccountId?: string;
  /** Brand a refund is attributed to, so it nets against that brand's usage. */
  brandId?: string | null;
  idempotencyKey?: string;
  metadata?: Record<string, unknown>;
  referenceId?: string;
  referenceType?: string;
}

export interface IResetCreditsOptions extends IAddCreditsOptions {
  /**
   * When set, the reset only replaces this RESET ledger row. If a payment or
   * plan change wrote a newer one first, the write aborts inside its
   * transaction instead of overwriting the newer allocation.
   */
  replacesResetId?: string;
}

export interface ICreditsUtilsService {
  /**
   * Returns true if the organization has at least `requiredCredits` available.
   * OSS no-op returns `true` unconditionally.
   */
  checkOrganizationCreditsAvailable(
    organizationId: string,
    requiredCredits: number,
  ): Promise<boolean>;

  /**
   * Returns the organization's current credit balance.
   * OSS no-op returns `Number.POSITIVE_INFINITY` or a configurable quota.
   */
  getOrganizationCreditsBalance(organizationId: string): Promise<number>;

  /**
   * Debit credits from an organization, recording an activity.
   *
   * `source` is typed as {@link ActivitySource} (from `@genfeedai/contracts`) to
   * match the concrete implementation, which forwards the value into activity
   * writes validated against the enum. Typing it as a free `string` would
   * compile at the interface boundary but fail at runtime when the activity
   * layer validates. Every implementation MUST preserve this constraint;
   * the OSS no-op simply ignores the value.
   *
   * OSS no-op is a no-op (resolves successfully).
   */
  deductCreditsFromOrganization(
    organizationId: string,
    userId: string,
    creditsToDeduct: number,
    description: string,
    source?: ActivitySource,
    options?: IDeductCreditsOptions,
  ): Promise<void>;

  /**
   * Credit an organization with an expiring ledger entry.
   * OSS no-op is a no-op.
   */
  addOrganizationCreditsWithExpiration(
    organizationId: string,
    creditsToAdd: number,
    source: string,
    description: string,
    expiresAt: Date,
    options?: IAddCreditsOptions,
  ): Promise<void>;

  /**
   * Refund credits previously debited.
   * OSS no-op is a no-op.
   */
  refundOrganizationCredits(
    organizationId: string,
    creditsToRefund: number,
    source: string,
    description: string,
    expiresAt: Date,
    options?: IAddCreditsOptions,
  ): Promise<void>;

  /**
   * Replace the plan's included credits with `newCreditAmount`: unspent plan
   * credits drop, while earned credits and the unspent, unexpired credits that
   * did not come from the plan (top-ups, promotions, referral rewards) stay on
   * top. Used by the first subscription payment, renewals and plan changes.
   *
   * `options.referenceId`/`referenceType` let callers persist a dedup
   * reference on the reset transaction row itself, so a redelivered billing
   * event cannot reset twice (see #1398).
   *
   * OSS no-op is a no-op.
   */
  resetOrganizationCredits(
    organizationId: string,
    newCreditAmount: number,
    source: string,
    description: string,
    options?: IResetCreditsOptions,
  ): Promise<void>;

  /**
   * Structured snapshot of current credits and ledger-level expiration data.
   * Called from signup-gift / credits-breakdown flows and the agent tool
   * executor (`apps/server/api/src/services/agent-orchestrator/tools/
   * agent-tool-executor.service.ts`).
   *
   * OSS no-op returns an "unlimited" snapshot:
   * `{ total: Number.POSITIVE_INFINITY, credits: [] }`.
   */
  getOrganizationCreditsWithExpiration(
    organizationId: string,
  ): Promise<IOrganizationCreditsWithExpiration>;

  /**
   * Billing-cycle metrics used by dashboards to show remaining credit vs.
   * cycle total: the ledger over the subscription period, or since the last
   * reset when there is no period (`cycleWindow` null).
   * OSS no-op returns `{ cycleTotal: 0, remainingPercent: 100 }`.
   */
  getCycleRemainingMetrics(
    organizationId: string,
    cycleWindow: { cycleStartAt: Date; cycleEndAt: Date } | null,
    currentBalance: number,
  ): Promise<ICycleRemainingMetrics>;

  /**
   * The wallet as customers see it: the share of the plan's included usage
   * that is spent, and the balance that is spent after it.
   * `planPeriod` is null without an active subscription.
   * OSS no-op returns no included usage and unlimited extra usage.
   */
  getCreditUsage(
    organizationId: string,
    planPeriod: IPlanUsagePeriod | null,
  ): Promise<ICreditUsage>;

  getWalletSnapshot(organizationId: string): Promise<ICreditWalletSnapshot>;

  reserveCredits(input: IReserveCreditsInput): Promise<ICreditReservation>;

  settleReservation(
    input: ISettleCreditReservationInput,
  ): Promise<ICreditWalletSnapshot>;

  releaseReservation(
    input: IReleaseCreditReservationInput,
  ): Promise<ICreditWalletSnapshot>;

  /** Moves credits from a request-level hold into the hold for one output. */
  bindReservationOutput(
    input: IBindCreditReservationOutputInput,
  ): Promise<ICreditReservation>;

  findReservationForWorkload(input: {
    organizationId: string;
    workloadId: string;
    workloadType: string;
  }): Promise<ICreditReservation | null>;
}
