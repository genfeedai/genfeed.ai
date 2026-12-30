import type { CreditPaymentReversalService } from '@api/collections/credits/services/credit-payment-reversal.service';
import type { ReferralsService } from '@api/collections/referrals/services/referrals.service';
import { StripePaymentWebhookHandler } from '@api/endpoints/webhooks/stripe/handlers/stripe-payment-webhook.handler';
import type { StripeWebhookSupportService } from '@api/endpoints/webhooks/stripe/handlers/stripe-webhook-support.service';
import type {
  StripeCharge,
  StripeDispute,
} from '@api/services/integrations/stripe/services/stripe.service';
import type { StripePaymentRevenueReferenceService } from '@api/services/integrations/stripe/services/stripe-payment-revenue-reference.service';
import { BillingRevenueSource } from '@genfeedai/contracts';
import { createMockLogger } from '@libs/logger/logger.mock';
import { beforeEach, describe, expect, it } from 'vitest';

describe('StripePaymentWebhookHandler', () => {
  // Stripe knows checkout cs_1 for payment intent pi_1.
  let paymentReferences: Map<
    string,
    { grossAmountMinor: number; revenueObjectId: string }
  >;
  // The charge that settled pi_1 as Stripe holds it now, and its disputes.
  let settledCharge: StripeCharge | null;
  let chargeDisputes: StripeDispute[];
  let isStripeDown: boolean;
  let reversals: unknown[];
  let adjustments: Array<Record<string, unknown>>;
  let creditMoves: Array<Record<string, unknown>>;
  let warnings: string[];
  let handler: StripePaymentWebhookHandler;

  beforeEach(() => {
    paymentReferences = new Map([
      ['pi_1', { grossAmountMinor: 10_000, revenueObjectId: 'cs_1' }],
    ]);
    settledCharge = null;
    chargeDisputes = [];
    isStripeDown = false;
    reversals = [];
    adjustments = [];
    creditMoves = [];
    warnings = [];

    handler = new StripePaymentWebhookHandler(
      {
        applyPaymentReversal: async (input: unknown) => {
          reversals.push(input);
        },
      } as unknown as ReferralsService,
      createMockLogger({
        warn: (message: string) => {
          warnings.push(message);
        },
      }),
      {
        findCharge: async (payment: { paymentIntentId?: string }) => {
          if (isStripeDown) {
            throw new Error('stripe unavailable');
          }
          return payment.paymentIntentId === 'pi_1' ? settledCharge : null;
        },
        listDisputes: async (chargeId: string) =>
          chargeDisputes.filter(
            (item) =>
              (item as unknown as { charge: string }).charge === chargeId,
          ),
        resolve: async (paymentIntentId: string) => {
          if (isStripeDown) {
            throw new Error('stripe unavailable');
          }
          return paymentReferences.get(paymentIntentId) ?? null;
        },
      } as unknown as StripePaymentRevenueReferenceService,
      {
        recordRevenueAdjustment: async (input: Record<string, unknown>) => {
          adjustments.push(input);
        },
      } as unknown as StripeWebhookSupportService,
      {
        restore: async (input: Record<string, unknown>) => {
          creditMoves.push({ move: 'restore', ...input });
        },
        withdraw: async (input: Record<string, unknown>) => {
          creditMoves.push({ move: 'withdraw', ...input });
        },
      } as unknown as CreditPaymentReversalService,
    );
  });

  const refund = {
    amount_refunded: 2_500,
    currency: 'eur',
    id: 'ch_1',
    payment_intent: 'pi_1',
  } as StripeCharge;

  it('subtracts a refund from revenue and reverses the referral by the cumulative amount', async () => {
    await handler.handleChargeRefunded(refund);

    expect(adjustments).toEqual([
      {
        adjustedGrossMinor: 2_500,
        adjustmentId: 'refund:ch_1',
        occurredAt: expect.any(Date),
        originalGrossMinor: 10_000,
        originalStripeObjectId: 'cs_1',
        source: BillingRevenueSource.REFUND,
      },
    ]);
    expect(reversals).toEqual([
      {
        currency: 'eur',
        disputed: false,
        refundedAmountCents: 2_500,
        stripePaymentIntentId: 'pi_1',
      },
    ]);
  });

  it.each([
    ['an expanded payment intent', { id: 'pi_1' }],
    ['a payment intent id', 'pi_1'],
  ])('fully reverses a dispute on %s', async (_label, paymentIntent) => {
    await handler.handleDisputeCreated({
      amount: 10_000,
      id: 'dp_1',
      payment_intent: paymentIntent,
      status: 'needs_response',
    } as unknown as StripeDispute);

    expect(adjustments).toEqual([
      expect.objectContaining({
        adjustedGrossMinor: 10_000,
        adjustmentId: 'dispute:dp_1',
        source: BillingRevenueSource.DISPUTE,
      }),
    ]);
    expect(reversals).toEqual([
      {
        disputed: true,
        refundedAmountCents: 10_000,
        stripePaymentIntentId: 'pi_1',
      },
    ]);
  });

  const dispute = (status: string) =>
    ({
      amount: 10_000,
      id: 'dp_1',
      payment_intent: 'pi_1',
      status,
    }) as unknown as StripeDispute;
  const disputeWithdrawal = {
    adjustedGrossMinor: 10_000,
    adjustmentId: 'dispute:dp_1',
    checkoutSessionId: 'cs_1',
    move: 'withdraw',
    originalGrossMinor: 10_000,
  };

  it('takes back credits for the refunded part of the payment', async () => {
    await handler.handleChargeRefunded(refund);

    expect(creditMoves).toEqual([
      {
        adjustedGrossMinor: 2_500,
        adjustmentId: 'refund:ch_1',
        checkoutSessionId: 'cs_1',
        move: 'withdraw',
        originalGrossMinor: 10_000,
      },
    ]);
  });

  it('takes back credits when a dispute opens, under the same id it closes with', async () => {
    await handler.handleDisputeCreated(dispute('needs_response'));
    await handler.handleDisputeClosed(dispute('lost'));

    expect(creditMoves).toEqual([disputeWithdrawal, disputeWithdrawal]);
    // Closing moves credits only: revenue and referrals were booked at opening.
    expect(adjustments).toHaveLength(1);
    expect(reversals).toHaveLength(1);
  });

  it('returns credits when the dispute is won', async () => {
    await handler.handleDisputeClosed(dispute('won'));

    expect(creditMoves).toEqual([
      {
        adjustmentId: 'dispute:dp_1',
        checkoutSessionId: 'cs_1',
        move: 'restore',
      },
    ]);
  });

  it('leaves credits alone for an inquiry, opened or closed', async () => {
    await handler.handleDisputeCreated(dispute('warning_needs_response'));
    await handler.handleDisputeClosed(dispute('warning_closed'));

    expect(creditMoves).toEqual([]);
  });

  it('leaves credits alone when a closed dispute has no known payment', async () => {
    paymentReferences.clear();

    await handler.handleDisputeClosed(dispute('lost'));

    expect(creditMoves).toEqual([]);
  });

  it('leaves revenue alone when Stripe knows no checkout or invoice for the payment', async () => {
    paymentReferences.clear();

    await handler.handleChargeRefunded(refund);

    expect(adjustments).toEqual([]);
    expect(reversals).toHaveLength(1);
    expect(warnings).toEqual([
      'Stripe payment is not in the revenue ledger; nothing to subtract',
    ]);
  });

  it('ignores a dispute without a payment intent', async () => {
    await handler.handleDisputeCreated({
      amount: 10_000,
      id: 'dp_1',
    } as unknown as StripeDispute);

    expect(adjustments).toEqual([]);
    expect(reversals).toEqual([]);
    expect(warnings).toEqual([
      'Stripe dispute missing payment intent; no payment matched',
    ]);
  });

  it('lets a Stripe lookup failure propagate so the event is redelivered', async () => {
    isStripeDown = true;

    await expect(handler.handleChargeRefunded(refund)).rejects.toThrow(
      'stripe unavailable',
    );
    expect(reversals).toEqual([]);
  });

  describe('reversals that happened before the payment was recorded', () => {
    const charge = (fields: Partial<StripeCharge>) =>
      ({
        amount_refunded: 0,
        disputed: false,
        id: 'ch_1',
        payment_intent: 'pi_1',
        ...fields,
      }) as StripeCharge;
    const disputeOnCharge = (status: string) =>
      ({ ...dispute(status), charge: 'ch_1' }) as unknown as StripeDispute;

    it('applies a refund and a lost dispute the payment already had', async () => {
      settledCharge = charge({ amount_refunded: 2_500, disputed: true });
      chargeDisputes = [disputeOnCharge('lost')];

      await handler.applyEarlierReversals({ paymentIntentId: 'pi_1' });

      expect(adjustments).toEqual([
        expect.objectContaining({
          adjustedGrossMinor: 2_500,
          adjustmentId: 'refund:ch_1',
          originalStripeObjectId: 'cs_1',
          source: BillingRevenueSource.REFUND,
        }),
        expect.objectContaining({
          adjustedGrossMinor: 10_000,
          adjustmentId: 'dispute:dp_1',
          originalStripeObjectId: 'cs_1',
          source: BillingRevenueSource.DISPUTE,
        }),
      ]);
      expect(creditMoves).toEqual([
        {
          adjustedGrossMinor: 2_500,
          adjustmentId: 'refund:ch_1',
          checkoutSessionId: 'cs_1',
          move: 'withdraw',
          originalGrossMinor: 10_000,
        },
        // Opening and closing take under one id, so the second takes nothing.
        disputeWithdrawal,
        disputeWithdrawal,
      ]);
      expect(reversals).toEqual([
        {
          disputed: false,
          refundedAmountCents: 2_500,
          stripePaymentIntentId: 'pi_1',
        },
        {
          disputed: true,
          refundedAmountCents: 10_000,
          stripePaymentIntentId: 'pi_1',
        },
      ]);
    });

    it('returns the credits of a dispute already won', async () => {
      settledCharge = charge({ disputed: true });
      chargeDisputes = [disputeOnCharge('won')];

      await handler.applyEarlierReversals({ paymentIntentId: 'pi_1' });

      expect(creditMoves).toEqual([
        disputeWithdrawal,
        {
          adjustmentId: 'dispute:dp_1',
          checkoutSessionId: 'cs_1',
          move: 'restore',
        },
      ]);
    });

    it('leaves credits alone for an inquiry still open', async () => {
      settledCharge = charge({ disputed: true });
      chargeDisputes = [disputeOnCharge('warning_needs_response')];

      await handler.applyEarlierReversals({ paymentIntentId: 'pi_1' });

      expect(creditMoves).toEqual([]);
      expect(adjustments).toEqual([
        expect.objectContaining({ adjustmentId: 'dispute:dp_1' }),
      ]);
    });

    it.each([
      ['a charge with no refund or dispute', charge({})],
      ['a payment with no charge', null],
    ])('changes nothing for %s', async (_label, current) => {
      settledCharge = current;

      await handler.applyEarlierReversals({ paymentIntentId: 'pi_1' });

      expect(adjustments).toEqual([]);
      expect(creditMoves).toEqual([]);
      expect(reversals).toEqual([]);
    });

    it('lets a Stripe lookup failure propagate so the payment event is redelivered', async () => {
      isStripeDown = true;

      await expect(
        handler.applyEarlierReversals({ paymentIntentId: 'pi_1' }),
      ).rejects.toThrow('stripe unavailable');
    });
  });
});
