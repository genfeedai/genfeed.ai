import { randomUUID } from 'node:crypto';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { readIsNeverPaid } from '@api/collections/credits/services/free-trial-state.util';
import { OrganizationSettingsService } from '@api/collections/organization-settings/services/organization-settings.service';
import { UsersService } from '@api/collections/users/services/users.service';
import { AccessBootstrapCacheService } from '@api/common/services/access-bootstrap-cache.service';
import { RequestContextCacheService } from '@api/common/services/request-context-cache.service';
import { SubscriptionCreditGrantService } from '@api/common/subscriptions/subscription-credit-grant.service';
import {
  processingFeeKey,
  proratedNetMinor,
  revenueAdjustmentKey,
} from '@api/endpoints/webhooks/stripe/handlers/revenue-adjustment.util';
import type {
  StripeMetadata,
  StripeRecurringInterval,
} from '@api/endpoints/webhooks/stripe/stripe-webhook.util';
import { getEmailLogMetadata } from '@api/endpoints/webhooks/stripe/stripe-webhook.util';
import { StripeWebhookBillingError } from '@api/endpoints/webhooks/stripe/stripe-webhook-billing.error';
import { scopedWhere } from '@api/index';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { CacheService } from '@api/services/cache/cache.service';
import type {
  StripeCheckoutSession,
  StripeSubscription,
} from '@api/services/integrations/stripe/services/stripe.service';
import { StripePaymentRevenueReferenceService } from '@api/services/integrations/stripe/services/stripe-payment-revenue-reference.service';
import { selectSoftwareSubscriptionItem } from '@api/services/integrations/stripe/services/stripe-software-item.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivityKey,
  type ActivitySource,
  BillingRevenueSource,
  CreditTransactionCategory,
  SubscriptionPlan,
  SubscriptionTier,
} from '@genfeedai/contracts';
import type { IBillingEventNotificationPayload } from '@genfeedai/contracts/interfaces';
import {
  type ISubscriptionsService,
  SUBSCRIPTIONS_SERVICE,
} from '@genfeedai/contracts/interfaces/billing';
import {
  creditPackTotalCredits,
  ONBOARDING_STARTER_OFFER,
  ONBOARDING_STARTER_PACK,
  PAYG_CREDIT_PACKS,
  PAYG_CREDITS_PER_USD,
} from '@genfeedai/pricing';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Inject, Injectable } from '@nestjs/common';

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const CHECKOUT_SESSION_NAMESPACE = 'stripe-checkout-session';
const CHECKOUT_SESSION_PROCESSED_TTL_SECONDS = 60 * 60 * 24 * 30;
const CHECKOUT_SESSION_LOCK_TTL_SECONDS = 60 * 5;

type CreditsActivity = {
  brandId?: string;
  key?: ActivityKey;
  organizationId: string;
  source: ActivitySource;
  userId?: string;
  value: string;
};

type OnboardingUser = {
  id: string;
  isOnboardingCompleted?: boolean;
};

export type BillingRevenueEventInput = {
  /** Minor currency units, net of tax. */
  amountMinor: number;
  currency: string;
  occurredAt: Date;
  organizationId: string;
  source: BillingRevenueSource;
  stripeObjectId: string;
  userId?: string | null;
  /** Human-readable plan/product name for the operator alert, e.g. `Scale`. */
  planLabel?: string;
};

export type BillingProcessingFeeInput = {
  occurredAt: Date;
  organizationId: string;
  /** Subscription payments resolve their fee through the invoice. */
  payment: { invoiceId: string } | { paymentIntentId: string };
  /** Ledger key of the payment the fee belongs to (checkout session or invoice id). */
  revenueObjectId: string;
  userId?: string | null;
};

export type BillingRevenueAdjustmentInput = {
  /** Cumulative gross amount refunded or disputed, tax included. */
  adjustedGrossMinor: number;
  /** `refund:<charge id>` or `dispute:<dispute id>`. */
  adjustmentId: string;
  occurredAt: Date;
  /** Gross amount the customer paid for the original payment. */
  originalGrossMinor: number;
  /** Ledger key of the payment being reversed (checkout session or invoice id). */
  originalStripeObjectId: string;
  source: BillingRevenueSource.REFUND | BillingRevenueSource.DISPUTE;
};

type PurchasedCreditsReference = {
  actorUserId?: string;
  referenceId: string;
  referenceType: string;
};

type SubscriptionCreditGrantLookup = {
  legacyInvoiceReference?: PurchasedCreditsReference;
  legacyPeriod?: {
    end: Date;
    source: string;
    start: Date;
  };
  reference: PurchasedCreditsReference;
};

/**
 * Shared side-effect helpers used by the per-concern Stripe webhook handlers.
 * Each helper is the single definition of a block that was previously
 * duplicated across the monolithic StripeWebhookService.
 */
@Traced()
@Injectable()
export class StripeWebhookSupportService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly configService: ConfigService,
    private readonly cacheService: CacheService,
    private readonly loggerService: LoggerService,
    private readonly prisma: PrismaService,

    private readonly activityRecorder: ActivityRecorderService,
    private readonly creditGrantService: SubscriptionCreditGrantService,
    private readonly creditsUtilsService: CreditsUtilsService,
    private readonly organizationSettingsService: OrganizationSettingsService,
    @Inject(SUBSCRIPTIONS_SERVICE)
    private readonly subscriptionsService: ISubscriptionsService,
    private readonly usersService: UsersService,
    private readonly requestContextCacheService: RequestContextCacheService,
    private readonly accessBootstrapCacheService: AccessBootstrapCacheService,
    private readonly paymentReferences: StripePaymentRevenueReferenceService,
  ) {}

  /**
   * Credits a PAYG checkout session may grant, from what the customer paid.
   *
   * The session metadata only states what the buyer asked for; the amount
   * Stripe collected bounds it. The session must be `paid`, and the paid amount
   * is the subtotal less any discount (tax excluded). A session that is not
   * paid, has no paid amount, is not in USD, or whose metadata claims more
   * credits than the amount buys (a pack's bonus excepted) is refused with the
   * non-retryable `invalid_payload`, so a replay cannot succeed and nothing is
   * granted. Metadata without credits grants exactly what was paid for.
   */
  resolvePaidCheckoutCredits(session: {
    amount_subtotal?: number | null;
    currency?: string | null;
    id: string;
    metadata?: StripeMetadata | null;
    payment_status?: string | null;
    total_details?: { amount_discount?: number | null } | null;
  }): number {
    const currency = session.currency?.toLowerCase() ?? 'usd';
    const subtotalMinor = session.amount_subtotal;
    const paidMinor =
      typeof subtotalMinor === 'number'
        ? subtotalMinor - (session.total_details?.amount_discount ?? 0)
        : null;

    if (
      session.payment_status !== 'paid' ||
      paidMinor === null ||
      !Number.isInteger(paidMinor) ||
      paidMinor <= 0 ||
      currency !== 'usd'
    ) {
      return this.rejectCheckoutCredits(session.id, 'no_usd_payment', {
        currency,
        paidMinor,
        paymentStatus: session.payment_status,
      });
    }

    const paidCredits = Math.floor((paidMinor * PAYG_CREDITS_PER_USD) / 100);
    if (paidCredits <= 0) {
      return this.rejectCheckoutCredits(session.id, 'payment_too_small', {
        paidMinor,
      });
    }

    const rawCredits = session.metadata?.credits;
    if (rawCredits === undefined || rawCredits === '') {
      return paidCredits;
    }

    const claimedCredits = Number(rawCredits);
    const isStarterOffer =
      session.metadata?.offer === ONBOARDING_STARTER_OFFER &&
      paidCredits === ONBOARDING_STARTER_PACK.credits;
    const pack = isStarterOffer
      ? ONBOARDING_STARTER_PACK
      : PAYG_CREDIT_PACKS.find((p) => p.credits === paidCredits);
    const maxCredits = pack ? creditPackTotalCredits(pack) : paidCredits;

    if (
      !Number.isInteger(claimedCredits) ||
      claimedCredits <= 0 ||
      claimedCredits > maxCredits
    ) {
      return this.rejectCheckoutCredits(session.id, 'credits_exceed_payment', {
        claimedCredits: rawCredits,
        maxCredits,
        paidMinor,
      });
    }

    return claimedCredits;
  }

  /**
   * Credits an organization's PAYG checkout grants. The $5 start carries a
   * bonus for a first payment only: checkout refuses it once the organization
   * paid, and if two starter sessions were opened before the first was paid,
   * the later one grants only what was paid for.
   */
  async resolveOrganizationCheckoutCredits(
    session: Parameters<
      StripeWebhookSupportService['resolvePaidCheckoutCredits']
    >[0],
    organizationId: string,
  ): Promise<number> {
    const credits = this.resolvePaidCheckoutCredits(session);
    if (session.metadata?.offer !== ONBOARDING_STARTER_OFFER) return credits;
    if (await readIsNeverPaid(this.prisma, organizationId)) return credits;
    const paidOnly = this.resolvePaidCheckoutCredits({
      ...session,
      metadata: { ...session.metadata, credits: '' },
    });
    this.loggerService.warn(
      `${this.constructorName} starter offer after a first payment: bonus withheld`,
      { credits: paidOnly, organizationId, sessionId: session.id },
    );
    return paidOnly;
  }

  private rejectCheckoutCredits(
    sessionId: string,
    reason: string,
    details: Record<string, unknown>,
  ): never {
    this.loggerService.error(
      `${this.constructorName} refusing checkout credit grant`,
      { ...details, reason, sessionId },
    );
    throw new StripeWebhookBillingError('invalid_payload');
  }

  /**
   * The Redis processed marker is a fast path only. Checkout side effects must
   * be idempotent in Postgres because a marker write can fail after the callback
   * succeeds and Stripe can then replay the webhook.
   *
   * The session claim only keeps concurrent deliveries from racing, and it has
   * three outcomes:
   * - claimed: run the callback, then release the claim.
   * - unavailable (cache Redis down or erroring): run the callback anyway. The
   *   credit grant is guarded by a unique index on the checkout session
   *   reference, so a replay grants nothing twice, while skipping it would
   *   leave a paid customer without credits and Stripe without a reason to
   *   retry.
   * - duplicate (another delivery holds the claim now): throw a retryable
   *   error. That delivery may still fail, so acknowledging this one would
   *   lose the event.
   *
   * Returns null only when the processed marker says the session was already
   * fulfilled.
   */
  async withCheckoutSessionProcessing<T>(
    sessionId: string,
    kind: string,
    fn: () => Promise<T>,
  ): Promise<T | null> {
    const processedKey = this.buildCheckoutSessionProcessedKey(kind, sessionId);
    const lockKey = this.buildCheckoutSessionLockKey(kind, sessionId);
    const token = randomUUID();
    const claim = await this.cacheService.acquireOwnedClaim(
      lockKey,
      token,
      CHECKOUT_SESSION_LOCK_TTL_SECONDS,
    );

    if (claim === 'duplicate') {
      this.loggerService.warn(
        `${this.constructorName} checkout session is being processed by another delivery`,
        { kind, sessionId },
      );
      throw new StripeWebhookBillingError('claim_in_flight');
    }

    if (claim === 'unavailable') {
      this.loggerService.warn(
        `${this.constructorName} cache unavailable, fulfilling checkout session without a claim`,
        { kind, sessionId },
      );
    }

    try {
      if (await this.cacheService.exists(processedKey)) {
        return null;
      }

      const result = await fn();
      try {
        const didMarkProcessed = await this.cacheService.set(
          processedKey,
          {
            kind,
            processedAt: new Date().toISOString(),
            sessionId,
          },
          {
            tags: [CHECKOUT_SESSION_NAMESPACE, kind, sessionId],
            ttl: CHECKOUT_SESSION_PROCESSED_TTL_SECONDS,
          },
        );

        if (!didMarkProcessed) {
          this.loggerService.warn(
            `${this.constructorName} failed to cache Stripe checkout processed marker`,
            { kind, sessionId },
          );
        }
      } catch (error: unknown) {
        this.loggerService.warn(
          `${this.constructorName} failed to cache Stripe checkout processed marker`,
          {
            error: this.toErrorMessage(error),
            kind,
            sessionId,
          },
        );
      }

      return result;
    } finally {
      if (claim === 'claimed') {
        await this.cacheService.releaseOwnedClaim(lockKey, token);
      }
    }
  }

  buildCheckoutSessionCreditReference(
    kind: string,
    sessionId: string,
    actorUserId?: string,
  ): PurchasedCreditsReference {
    return {
      referenceId: sessionId,
      referenceType: `${CHECKOUT_SESSION_NAMESPACE}:${kind}`,
      ...(actorUserId ? { actorUserId } : {}),
    };
  }

  private buildCheckoutSessionProcessedKey(
    kind: string,
    sessionId: string,
  ): string {
    return this.cacheService.generateKey(
      CHECKOUT_SESSION_NAMESPACE,
      kind,
      'processed',
      sessionId,
    );
  }

  private buildCheckoutSessionLockKey(kind: string, sessionId: string): string {
    return this.cacheService.generateKey(
      CHECKOUT_SESSION_NAMESPACE,
      kind,
      'lock',
      sessionId,
    );
  }

  private async hasPurchasedCreditGrant(
    organizationId: string,
    source: string,
    reference: PurchasedCreditsReference,
  ): Promise<boolean> {
    const existing = await this.prisma.creditTransaction.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        category: CreditTransactionCategory.ADD,
        referenceId: reference.referenceId,
        referenceType: reference.referenceType,
        source,
      }),
    });

    return existing !== null;
  }

  /**
   * Durable Postgres-level dedup for subscription credit grants. The exact
   * reference is the concurrency guard; optional legacy lookups prevent a
   * historical invoice grant from being repeated after the initial-grant key
   * introduced by #1608. Category is intentionally unrestricted because
   * monthly grants write ADD rows while yearly grants write RESET rows.
   */
  async hasSubscriptionCreditGrant(
    organizationId: string,
    lookup: SubscriptionCreditGrantLookup,
  ): Promise<boolean> {
    const references = [
      {
        referenceId: lookup.reference.referenceId,
        referenceType: lookup.reference.referenceType,
      },
      ...(lookup.legacyInvoiceReference
        ? [
            {
              referenceId: lookup.legacyInvoiceReference.referenceId,
              referenceType: lookup.legacyInvoiceReference.referenceType,
            },
          ]
        : []),
      ...(lookup.legacyPeriod
        ? [
            {
              createdAt: {
                gte: lookup.legacyPeriod.start,
                lt: lookup.legacyPeriod.end,
              },
              referenceType: 'stripe-invoice:subscription-grant',
              source: lookup.legacyPeriod.source,
            },
          ]
        : []),
    ];

    const existing = await this.prisma.creditTransaction.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, { OR: references }),
    });

    return existing !== null;
  }

  isUniqueConstraintError(error: unknown): boolean {
    return (
      error !== null &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }

  private toErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  /** Add purchased credits with the standard 1-year expiration. */
  /**
   * Record a customer payment in the revenue ledger that platform-admin unit
   * economics reads, then alert the operator (genfeedai/genfeed.ai#4969).
   * Idempotent per Stripe object (webhook replays hit the unique
   * `stripeObjectId` and are skipped) — every caller (checkout and invoice
   * handlers) reuses this one insert as the sole idempotency key, so the
   * operator alert below only fires on the row this call actually inserts,
   * never on a replay. Best-effort: the payment's credits are already
   * granted, so a ledger or notification failure is logged, never thrown.
   */
  async recordRevenueEvent(input: BillingRevenueEventInput): Promise<void> {
    const amountMinor = Math.round(input.amountMinor);
    if (
      !input.organizationId ||
      !input.stripeObjectId ||
      !Number.isFinite(amountMinor) ||
      amountMinor <= 0
    ) {
      return;
    }

    try {
      // The unique Stripe object id is the replay guard: a duplicate webhook
      // delivery is skipped by the constraint instead of read-then-written.
      // The operator alert commits in the same transaction as the ledger row,
      // so a replay can never double-alert and a new row is never silent.
      const currency = input.currency.trim().toLowerCase() || 'usd';
      // The name only decorates the card, so a failed lookup never holds it back.
      const organization = await this.prisma.organization
        .findFirst({
          select: { label: true },
          where: { id: input.organizationId, isDeleted: false },
        })
        .catch(() => null);
      const commit = await this.prisma.$transaction(async (transaction) => {
        const { count } = await transaction.billingRevenueEvent.createMany({
          data: [
            {
              amountMinor,
              currency,
              occurredAt: input.occurredAt,
              organizationId: input.organizationId,
              source: input.source,
              stripeObjectId: input.stripeObjectId,
              userId: input.userId ?? null,
            },
          ],
          skipDuplicates: true,
        });
        if (count === 0) return null;
        return this.activityRecorder.dispatchInTransaction(transaction, {
          deduplicationKey: `message.revenue/${input.stripeObjectId}`,
          messages: [
            {
              destination: null,
              message: {
                action: 'revenue_notification',
                payload: {
                  amountMinor,
                  currency,
                  organizationId: input.organizationId,
                  organizationLabel: organization?.label || undefined,
                  planLabel: input.planLabel,
                  source: input.source,
                  userId: input.userId,
                },
                type: 'discord',
              },
            },
          ],
          occurredAt: input.occurredAt,
          organizationId: input.organizationId,
          source: { id: input.stripeObjectId, type: 'stripe_revenue' },
          topic: 'operator.alerts',
        });
      });
      if (commit) {
        await this.activityRecorder.afterCommit(commit);
      }
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to record revenue event`,
        {
          error,
          organizationId: input.organizationId,
          source: input.source,
          stripeObjectId: input.stripeObjectId,
        },
      );
    }
  }

  /** The organization's name for an operator card; null when it cannot be read. */
  private async findOrganizationLabel(
    organizationId: string,
  ): Promise<string | null> {
    const organization = await this.prisma.organization
      .findFirst({
        select: { label: true },
        where: { id: organizationId, isDeleted: false },
      })
      .catch(() => null);
    return organization?.label || null;
  }

  /**
   * Announces a subscription or payment event in the operator Discord billing
   * channel. Best-effort: the billing change is already applied, so a failed
   * lookup or outbox write is logged, never thrown. The Stripe object id keys
   * the message, so a webhook replay never posts twice.
   */
  async notifyOperatorOfBillingEvent(
    input: Omit<IBillingEventNotificationPayload, 'organizationLabel'> & {
      /** Stripe id (plus attempt, where one object repeats) that keys the message. */
      stripeObjectId: string;
    },
  ): Promise<void> {
    const { stripeObjectId, ...event } = input;
    try {
      const organizationLabel = await this.findOrganizationLabel(
        event.organizationId,
      );
      await this.activityRecorder.dispatch({
        deduplicationKey: `message.billing/${event.kind}/${stripeObjectId}`,
        messages: [
          {
            destination: null,
            message: {
              action: 'billing_event',
              payload: {
                ...event,
                organizationLabel: organizationLabel ?? undefined,
              },
              type: 'discord',
            },
          },
        ],
        organizationId: event.organizationId,
        source: { id: stripeObjectId, type: 'stripe_billing_event' },
        topic: 'operator.alerts',
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to queue billing event alert`,
        { error, kind: event.kind, organizationId: event.organizationId },
      );
    }
  }

  /**
   * Takes the net-of-tax share of a refund or dispute back out of revenue as
   * a negative ledger row on the original payment's organization. Refund
   * events report the charge's cumulative total, so the row holds only what
   * earlier rows for the same adjustment have not already taken out. A payment
   * the ledger never recorded (before it started, or outside Checkout and
   * Billing) is skipped: there is no revenue to subtract it from.
   */
  async recordRevenueAdjustment(
    input: BillingRevenueAdjustmentInput,
  ): Promise<void> {
    try {
      // tenant-scope-ignore: the signed Stripe payment id establishes the organization scope
      const original = await this.prisma.billingRevenueEvent.findFirst({
        where: {
          isDeleted: false,
          stripeObjectId: input.originalStripeObjectId,
        },
      });
      if (!original || original.amountMinor <= 0) {
        this.loggerService.warn(
          `${this.constructorName} no revenue row to adjust`,
          {
            adjustmentId: input.adjustmentId,
            originalStripeObjectId: input.originalStripeObjectId,
          },
        );
        return;
      }

      const targetNetMinor = proratedNetMinor({
        adjustedGrossMinor: input.adjustedGrossMinor,
        originalGrossMinor: input.originalGrossMinor,
        originalNetMinor: original.amountMinor,
      });

      // Filled inside the transaction when this call wrote the row (not a replay).
      const booked: Array<{ currency: string; organizationId: string }> = [];
      await this.prisma.$transaction(async (transaction) => {
        // Two events for one charge can race; serialize them so each sees the
        // other's row before computing what is still owed.
        await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.adjustmentId}))`;
        const taken = await transaction.billingRevenueEvent.aggregate({
          _sum: { amountMinor: true },
          where: {
            isDeleted: false,
            organizationId: original.organizationId,
            stripeObjectId: { startsWith: `${input.adjustmentId}:` },
          },
        });
        const amountMinor = -targetNetMinor - (taken._sum.amountMinor ?? 0);
        if (amountMinor >= 0) return;

        const { count } = await transaction.billingRevenueEvent.createMany({
          data: [
            {
              amountMinor,
              currency: original.currency,
              occurredAt: input.occurredAt,
              organizationId: original.organizationId,
              source: input.source,
              stripeObjectId: revenueAdjustmentKey(
                input.adjustmentId,
                input.adjustedGrossMinor,
              ),
              userId: original.userId,
            },
          ],
          skipDuplicates: true,
        });
        if (count > 0) booked.push(original);
      });
      for (const adjustment of booked) {
        await this.notifyOperatorOfBillingEvent({
          amountMinor: input.adjustedGrossMinor,
          currency: adjustment.currency,
          kind:
            input.source === BillingRevenueSource.DISPUTE
              ? 'dispute'
              : 'refund',
          organizationId: adjustment.organizationId,
          stripeObjectId: revenueAdjustmentKey(
            input.adjustmentId,
            input.adjustedGrossMinor,
          ),
        });
      }
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to record revenue adjustment`,
        { adjustmentId: input.adjustmentId, error },
      );
    }
  }

  /**
   * Takes the Stripe processing fee of a recorded payment out of revenue as a
   * negative ledger row, so the cash margin is after fees. One row per
   * payment (replays hit the unique key). Best-effort like the revenue row it
   * follows: the payment is already processed, so a Stripe lookup failure is
   * logged, never thrown.
   */
  async recordProcessingFee(input: BillingProcessingFeeInput): Promise<void> {
    try {
      const fee = await this.paymentReferences.resolveProcessingFee(
        input.payment,
      );
      if (!fee || !(fee.feeMinor > 0)) {
        return;
      }
      await this.prisma.billingRevenueEvent.createMany({
        data: [
          {
            amountMinor: -Math.round(fee.feeMinor),
            currency: fee.currency.trim().toLowerCase() || 'usd',
            occurredAt: input.occurredAt,
            organizationId: input.organizationId,
            source: BillingRevenueSource.PROCESSING_FEE,
            stripeObjectId: processingFeeKey(input.revenueObjectId),
            userId: input.userId ?? null,
          },
        ],
        skipDuplicates: true,
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${this.constructorName} failed to record processing fee`,
        { error, revenueObjectId: input.revenueObjectId },
      );
    }
  }

  async addPurchasedCredits(
    organizationId: string,
    credits: number,
    source: string,
    description: string,
    reference?: PurchasedCreditsReference,
  ): Promise<boolean> {
    if (
      reference &&
      (await this.hasPurchasedCreditGrant(organizationId, source, reference))
    ) {
      this.loggerService.log(
        `${this.constructorName} skipping duplicate purchased credit grant`,
        { organizationId, source, ...reference },
      );
      return false;
    }

    try {
      const expiresAt = new Date(Date.now() + ONE_YEAR_MS);
      if (reference) {
        await this.creditsUtilsService.addOrganizationCreditsWithExpiration(
          organizationId,
          credits,
          source,
          description,
          expiresAt,
          {
            ...(reference.actorUserId
              ? { actorUserId: reference.actorUserId }
              : {}),
            metadata: {
              stripeCheckoutSessionId: reference.referenceId,
              stripeCheckoutSessionType: reference.referenceType,
            },
            referenceId: reference.referenceId,
            referenceType: reference.referenceType,
          },
        );
      } else {
        await this.creditsUtilsService.addOrganizationCreditsWithExpiration(
          organizationId,
          credits,
          source,
          description,
          expiresAt,
        );
      }
      return true;
    } catch (error: unknown) {
      if (reference && this.isUniqueConstraintError(error)) {
        this.loggerService.log(
          `${this.constructorName} skipping duplicate purchased credit grant`,
          { organizationId, source, ...reference },
        );
        return false;
      }

      throw error;
    }
  }

  /** Record the credits-added/reset activity entry. */
  async recordCreditsActivity(activity: CreditsActivity): Promise<void> {
    await this.activityRecorder.record({
      ...(activity.brandId ? { brandId: activity.brandId } : {}),
      key: activity.key ?? ActivityKey.CREDITS_ADD,
      organizationId: activity.organizationId,
      source: activity.source,
      ...(activity.userId ? { userId: activity.userId } : {}),
      value: activity.value,
    });
  }

  /** Idempotently mark a user's onboarding as completed. */
  async markOnboardingComplete(dbUser: OnboardingUser): Promise<void> {
    if (dbUser.isOnboardingCompleted) {
      return;
    }

    await this.usersService.patch(dbUser.id, {
      isOnboardingCompleted: true,
      onboardingCompletedAt: new Date(),
      onboardingStepsCompleted: ['brand', 'providers', 'summary'],
    });
  }

  /**
   * Mark onboarding as complete for a user from a checkout session.
   * First tries to find the user via subscription → user ID.
   * Falls back to finding the user by checkout session email.
   */
  async markOnboardingCompleteFromSession(
    session: StripeCheckoutSession,
    url: string,
  ): Promise<void> {
    // Try finding user via subscription
    const subscription = await this.subscriptionsService.findByStripeCustomerId(
      session.customer as string,
    );

    let dbUser = subscription
      ? await this.usersService.findOne({
          id: subscription.userId,
        })
      : null;

    // Fallback: find user by checkout session email
    if (!dbUser && session.customer_details?.email) {
      dbUser = await this.usersService.findOne({
        email: session.customer_details.email,
      });
    }

    if (!dbUser) {
      this.loggerService.warn(
        `${url} could not find user for onboarding completion`,
        {
          customerId: session.customer,
          ...getEmailLogMetadata(session.customer_details?.email),
          sessionId: session.id,
        },
      );
      return;
    }

    await this.markOnboardingComplete(dbUser);
    await this.invalidateUserCaches(String(dbUser.id));

    this.loggerService.log(`${url} onboarding marked complete`, {
      ...getEmailLogMetadata(
        (dbUser as OnboardingUser & { email?: string | null }).email,
      ),
      sessionId: session.id,
      userId: dbUser.id,
    });
  }

  /**
   * Mark the org as having received credits (used by frontend to hide the
   * setup card). Lookup failures are logged, never thrown — a missing flag
   * must not fail the webhook.
   */
  async setHasEverHadCredits(
    organizationId: string,
    url: string,
  ): Promise<void> {
    try {
      const orgSetting = await this.organizationSettingsService.findOneSelect(
        { organizationId: organizationId },
        { id: true },
      );
      if (orgSetting) {
        await this.organizationSettingsService.patch(orgSetting.id.toString(), {
          hasEverHadCredits: true,
        });
        await this.invalidateOrganizationCaches(organizationId);
      }
    } catch (error: unknown) {
      this.loggerService.warn(`${url} failed to set hasEverHadCredits flag`, {
        error: (error as Error)?.message,
        organizationId,
      });
    }
  }

  /** Invalidate both per-user caches so subscription changes apply immediately. */
  async invalidateUserCaches(userId: string): Promise<void> {
    await Promise.all([
      this.requestContextCacheService.invalidateForUser(userId),
      this.accessBootstrapCacheService.invalidateForUser(userId),
    ]);
  }

  async invalidateOrganizationCaches(organizationId: string): Promise<void> {
    await Promise.all([
      this.requestContextCacheService.invalidateForOrganization(organizationId),
      this.accessBootstrapCacheService.invalidateForOrganization(
        organizationId,
      ),
    ]);
  }

  /**
   * Resolve the SubscriptionPlan from a Stripe price ID.
   * Supports tier-based pricing: Scale, Enterprise.
   */
  softwareItem(subscription: StripeSubscription) {
    return selectSoftwareSubscriptionItem(subscription, [
      this.configService.get('STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY'),
      this.configService.get('STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY'),
      this.configService.get('STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY'),
    ]);
  }

  resolveSubscriptionPlan(
    stripePriceId: string,
    recurringInterval?: StripeRecurringInterval | null,
  ): SubscriptionPlan {
    const enterprisePriceId = this.configService.get(
      'STRIPE_PRICE_SUBSCRIPTION_ENTERPRISE_MONTHLY',
    );
    if (stripePriceId === enterprisePriceId) {
      return SubscriptionPlan.ENTERPRISE;
    }

    // Monthly subscription tier prices (Pro, Scale)
    const monthlyPriceIds = [
      this.configService.get('STRIPE_PRICE_SUBSCRIPTION_PRO_MONTHLY'),
      this.configService.get('STRIPE_PRICE_SUBSCRIPTION_SCALE_MONTHLY'),
    ].filter(Boolean);

    if (monthlyPriceIds.includes(stripePriceId)) {
      return SubscriptionPlan.MONTHLY;
    }

    if (recurringInterval === 'year') {
      return SubscriptionPlan.YEARLY;
    }

    this.loggerService.warn(
      `${this.constructorName} unknown price ID, defaulting to monthly`,
      { stripePriceId },
    );
    return SubscriptionPlan.MONTHLY;
  }

  /**
   * Price-to-tier mapping has one owner. It decides both the tier shown to a
   * customer and the credits granted to them, so a second copy here would let
   * a webhook attribute a subscription to a tier the grant path disagrees with.
   */
  resolveTierFromPriceId(stripePriceId: string): SubscriptionTier | null {
    return this.creditGrantService.resolveTierFromPriceId(stripePriceId);
  }

  async updateOrganizationTierAndModels(
    organizationId: string,
    tier: SubscriptionTier,
    url: string,
  ): Promise<void> {
    try {
      const orgSetting = await this.organizationSettingsService.findOneSelect(
        { organizationId: organizationId },
        { id: true },
      );

      if (!orgSetting) {
        this.loggerService.warn(
          `${url} org settings not found for tier update`,
          {
            organizationId,
            tier,
          },
        );
        return;
      }

      // The tier no longer rewrites the organization's models: they are
      // computed from the catalog and the organization's own overrides.
      await this.organizationSettingsService.patch(orgSetting.id.toString(), {
        subscriptionTier: tier,
      });
      await this.invalidateOrganizationCaches(organizationId);

      this.loggerService.log(`${url} organization tier updated`, {
        organizationId,
        tier,
      });
    } catch (error: unknown) {
      this.loggerService.error(
        `${url} failed to update org tier/models`,
        error,
      );
    }
  }
}
