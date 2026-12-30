import { CreditPaymentReversalService } from '@api/collections/credits/services/credit-payment-reversal.service';
import { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import type {
  StripeCharge,
  StripeDispute,
} from '@api/services/integrations/stripe/services/stripe.service';
import { StripePaymentRevenueReferenceService } from '@api/services/integrations/stripe/services/stripe-payment-revenue-reference.service';
import { BillingRevenueSource } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

function resourceId(value: unknown): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (
    value &&
    typeof value === 'object' &&
    'id' in value &&
    typeof (value as { id?: unknown }).id === 'string'
  ) {
    return (value as { id: string }).id;
  }
  return null;
}

function disputeAdjustmentId(dispute: StripeDispute): string {
  return `dispute:${dispute.id}`;
}

/** A bank asking about a payment; no money has been withdrawn yet. */
function isInquiry(dispute: StripeDispute): boolean {
  return dispute.status.startsWith('warning_');
}

@Traced()
@Injectable()
export class StripePaymentWebhookHandler {
  constructor(
    private readonly referralsService: ReferralsService,
    private readonly logger: LoggerService,
    private readonly paymentReferences: StripePaymentRevenueReferenceService,
    private readonly supportService: StripeWebhookSupportService,
    private readonly creditReversals: CreditPaymentReversalService,
  ) {}

  async handleChargeRefunded(charge: StripeCharge): Promise<void> {
    const paymentIntentId = resourceId(charge.payment_intent);
    if (!paymentIntentId) {
      return;
    }
    await this.reversePayment({
      adjustedGrossMinor: charge.amount_refunded,
      adjustmentId: `refund:${charge.id}`,
      paymentIntentId,
      source: BillingRevenueSource.REFUND,
      takesCredits: true,
    });
    await this.referralsService.applyPaymentReversal({
      currency: charge.currency,
      disputed: false,
      refundedAmountCents: charge.amount_refunded,
      stripePaymentIntentId: paymentIntentId,
    });
  }

  async handleDisputeCreated(dispute: StripeDispute): Promise<void> {
    const paymentIntentId = this.disputedPaymentIntentId(dispute);
    if (!paymentIntentId) {
      return;
    }
    await this.reversePayment({
      adjustedGrossMinor: dispute.amount,
      adjustmentId: disputeAdjustmentId(dispute),
      paymentIntentId,
      source: BillingRevenueSource.DISPUTE,
      takesCredits: !isInquiry(dispute),
    });
    await this.referralsService.applyPaymentReversal({
      currency: dispute.currency,
      disputed: true,
      refundedAmountCents: dispute.amount,
      stripePaymentIntentId: paymentIntentId,
    });
  }

  /**
   * A lost dispute takes whatever its opening did not, such as the credits of
   * an inquiry that escalated. A won dispute returns the credits.
   */
  async handleDisputeClosed(dispute: StripeDispute): Promise<void> {
    if (dispute.status !== 'lost' && dispute.status !== 'won') {
      return;
    }
    const paymentIntentId = this.disputedPaymentIntentId(dispute);
    const reference = paymentIntentId
      ? await this.paymentReferences.resolve(paymentIntentId)
      : null;
    if (!reference) {
      return;
    }
    const adjustment = {
      adjustmentId: disputeAdjustmentId(dispute),
      checkoutSessionId: reference.revenueObjectId,
    };
    if (dispute.status === 'won') {
      await this.creditReversals.restore(adjustment);
      return;
    }
    await this.creditReversals.withdraw({
      ...adjustment,
      adjustedGrossMinor: dispute.amount,
      originalGrossMinor: reference.grossAmountMinor,
    });
  }

  /**
   * Applies the refunds and disputes a payment already had when it was
   * recorded. Stripe may deliver those events first, and they find nothing to
   * reverse until the payment is in the ledgers; each reversal is keyed by its
   * adjustment, so one already applied is not applied again.
   */
  async applyEarlierReversals(
    payment: { invoiceId: string } | { paymentIntentId: string },
  ): Promise<void> {
    const charge = await this.paymentReferences.findCharge(payment);
    if (!charge) {
      return;
    }
    if (charge.amount_refunded > 0) {
      await this.handleChargeRefunded(charge);
    }
    if (!charge.disputed) {
      return;
    }
    for (const dispute of await this.paymentReferences.listDisputes(
      charge.id,
    )) {
      await this.handleDisputeCreated(dispute);
      await this.handleDisputeClosed(dispute);
    }
  }

  private disputedPaymentIntentId(dispute: StripeDispute): string | null {
    const paymentIntentId = resourceId(dispute.payment_intent);
    if (!paymentIntentId) {
      this.logger.warn(
        'Stripe dispute missing payment intent; no payment matched',
        { disputeId: dispute.id },
      );
    }
    return paymentIntentId;
  }

  /**
   * Books the refund or dispute against the revenue the payment was recorded
   * under and takes back the unspent credits it bought. Looking the payment up
   * can fail on a Stripe outage; that error propagates so Stripe redelivers the
   * event, which is safe because both ledgers are keyed by the adjustment and
   * its cumulative amount.
   */
  private async reversePayment(input: {
    adjustedGrossMinor: number;
    adjustmentId: string;
    paymentIntentId: string;
    source: BillingRevenueSource.REFUND | BillingRevenueSource.DISPUTE;
    takesCredits: boolean;
  }): Promise<void> {
    if (!(input.adjustedGrossMinor > 0)) {
      return;
    }
    const reference = await this.paymentReferences.resolve(
      input.paymentIntentId,
    );
    if (!reference) {
      this.logger.warn(
        'Stripe payment is not in the revenue ledger; nothing to subtract',
        { adjustmentId: input.adjustmentId },
      );
      return;
    }
    await this.supportService.recordRevenueAdjustment({
      adjustedGrossMinor: input.adjustedGrossMinor,
      adjustmentId: input.adjustmentId,
      occurredAt: new Date(),
      originalGrossMinor: reference.grossAmountMinor,
      originalStripeObjectId: reference.revenueObjectId,
      source: input.source,
    });
    if (input.takesCredits) {
      await this.creditReversals.withdraw({
        adjustedGrossMinor: input.adjustedGrossMinor,
        adjustmentId: input.adjustmentId,
        checkoutSessionId: reference.revenueObjectId,
        originalGrossMinor: reference.grossAmountMinor,
      });
    }
  }
}
