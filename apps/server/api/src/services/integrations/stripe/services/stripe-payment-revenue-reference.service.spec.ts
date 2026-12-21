import type { StripeService } from '@api/services/integrations/stripe/services/stripe.service';
import { StripePaymentRevenueReferenceService } from '@api/services/integrations/stripe/services/stripe-payment-revenue-reference.service';
import { createMockLogger } from '@libs/logger/logger.mock';
import { describe, expect, it, vi } from 'vitest';

function build(overrides: {
  disputes?: unknown[];
  invoicePayments?: unknown[];
  paymentIntent?: unknown;
}) {
  const stripe = {
    disputes: {
      list: vi.fn().mockResolvedValue({ data: overrides.disputes ?? [] }),
    },
    invoicePayments: {
      list: vi
        .fn()
        .mockResolvedValue({ data: overrides.invoicePayments ?? [] }),
    },
    paymentIntents: {
      retrieve: vi.fn().mockResolvedValue(overrides.paymentIntent),
    },
  };
  const service = new StripePaymentRevenueReferenceService(
    { stripe } as unknown as StripeService,
    createMockLogger(),
  );
  return { service, stripe };
}

const settledIntent = {
  latest_charge: { balance_transaction: { currency: 'usd', fee: 131 } },
};

describe('StripePaymentRevenueReferenceService.resolveProcessingFee', () => {
  it('reads the fee from the charge balance transaction of a payment intent', async () => {
    const { service } = build({ paymentIntent: settledIntent });

    await expect(
      service.resolveProcessingFee({ paymentIntentId: 'pi_1' }),
    ).resolves.toEqual({ currency: 'usd', feeMinor: 131 });
  });

  it('finds the payment intent of a subscription invoice first', async () => {
    const { service, stripe } = build({
      invoicePayments: [{ payment: { payment_intent: 'pi_9' } }],
      paymentIntent: settledIntent,
    });

    await expect(
      service.resolveProcessingFee({ invoiceId: 'in_1' }),
    ).resolves.toEqual({ currency: 'usd', feeMinor: 131 });
    expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_9', {
      expand: ['latest_charge.balance_transaction'],
    });
  });

  it('returns null while the charge has no balance transaction', async () => {
    const { service } = build({
      paymentIntent: { latest_charge: { balance_transaction: null } },
    });

    await expect(
      service.resolveProcessingFee({ paymentIntentId: 'pi_2' }),
    ).resolves.toBeNull();
  });

  it('returns null for an invoice that was settled without a payment intent', async () => {
    const { service } = build({ invoicePayments: [] });

    await expect(
      service.resolveProcessingFee({ invoiceId: 'in_2' }),
    ).resolves.toBeNull();
  });
});

describe('StripePaymentRevenueReferenceService.findCharge', () => {
  const charge = { amount_refunded: 0, disputed: true, id: 'ch_1' };

  it('returns the latest charge of a payment intent', async () => {
    const { service, stripe } = build({
      paymentIntent: { latest_charge: charge },
    });

    await expect(
      service.findCharge({ paymentIntentId: 'pi_1' }),
    ).resolves.toEqual(charge);
    expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_1', {
      expand: ['latest_charge'],
    });
  });

  it('finds the charge of an invoice through its payment intent', async () => {
    const { service, stripe } = build({
      invoicePayments: [{ payment: { payment_intent: 'pi_9' } }],
      paymentIntent: { latest_charge: charge },
    });

    await expect(service.findCharge({ invoiceId: 'in_1' })).resolves.toEqual(
      charge,
    );
    expect(stripe.paymentIntents.retrieve).toHaveBeenCalledWith('pi_9', {
      expand: ['latest_charge'],
    });
  });

  it('returns null for a payment with no charge yet', async () => {
    const { service } = build({ paymentIntent: { latest_charge: null } });

    await expect(
      service.findCharge({ paymentIntentId: 'pi_2' }),
    ).resolves.toBeNull();
  });

  it('returns null for an invoice settled without a payment intent', async () => {
    const { service } = build({ invoicePayments: [] });

    await expect(service.findCharge({ invoiceId: 'in_2' })).resolves.toBeNull();
  });

  it('rethrows when Stripe cannot be reached', async () => {
    const { service, stripe } = build({});
    stripe.paymentIntents.retrieve.mockRejectedValue(new Error('down'));

    await expect(
      service.findCharge({ paymentIntentId: 'pi_3' }),
    ).rejects.toThrow('down');
  });
});

describe('StripePaymentRevenueReferenceService.listDisputes', () => {
  it('lists the disputes opened on a charge', async () => {
    const dispute = { charge: 'ch_1', id: 'dp_1', status: 'lost' };
    const { service, stripe } = build({ disputes: [dispute] });

    await expect(service.listDisputes('ch_1')).resolves.toEqual([dispute]);
    expect(stripe.disputes.list).toHaveBeenCalledWith({
      charge: 'ch_1',
      limit: 100,
    });
  });
});
