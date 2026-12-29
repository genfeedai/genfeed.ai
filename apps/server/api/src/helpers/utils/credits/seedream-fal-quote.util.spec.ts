import { ModelCreditQuoteService } from '@api/collections/models/services/model-credit-quote.service';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import { findReviewedRateSheetEntry } from '@genfeedai/pricing';
import { asPrismaService } from '@libs/prisma/prisma.mock';
import { describe, expect, it, vi } from 'vitest';

const ENDPOINT = 'bytedance/seedream/v5.5/text-to-image';

/** The endpoint a managed or pipeline call names, priced before dispatch. */
function dispatched(input: ModelCreditQuoteInput) {
  return new ModelCreditQuoteService({
    prisma: asPrismaService({
      model: { findFirst: vi.fn().mockResolvedValue(null) },
    }),
  } as never).quoteDispatchedModel('fal', ENDPOINT, input);
}

/** The catalog model a customer picks in the app, on the same approved rates. */
async function picked(input: ModelCreditQuoteInput) {
  const { pricingProfile } = await dispatched({});
  const key = MODEL_KEYS.FAL_SEEDREAM_5_5;
  // A quote keeps only the rate it used, so put every step back.
  const reviewedPricing = {
    ...pricingProfile.reviewedPricing,
    rates: findReviewedRateSheetEntry('fal', ENDPOINT)?.rates,
  };
  return new ModelCreditQuoteService({
    findBillablePricingProfile: async () => ({
      ...pricingProfile,
      key,
      reviewedPricing,
    }),
  } as never).quoteSnapshotByKey(key, input);
}

const sent = (width: number, height: number): ModelCreditQuoteInput => ({
  providerInput: { image_size: { height, width }, prompt: 'A red kite' },
});

describe('Seedream 5.5 size prices on fal', () => {
  it.each([
    [1024, 1024, 0.03, 5],
    [2601123, 1, 0.03, 5],
    [2601124, 1, 0.0525, 8],
    [2048, 2048, 0.0525, 8],
    [4624220, 1, 0.0525, 8],
    [4624221, 1, 0.1185, 18],
    [3840, 2160, 0.1185, 18],
  ])(
    'charges %i × %i the price of its step',
    async (width, height, cost, credits) => {
      const price = { credits, providerCostUsd: cost };

      await expect(dispatched(sent(width, height))).resolves.toMatchObject(
        price,
      );
      await expect(picked({ height, width })).resolves.toMatchObject(price);
    },
  );

  it('refuses a picture above the last step and says why', async () => {
    const reason = /up to 8\.29 megapixels .*8294401 × 1 is too large/;

    await expect(dispatched(sent(8294401, 1))).rejects.toThrow(reason);
    await expect(picked({ height: 1, width: 8294401 })).rejects.toThrow(reason);
  });

  it('charges every picture of a request', async () => {
    await expect(
      dispatched({ ...sent(3840, 2160), outputs: 2 }),
    ).resolves.toMatchObject({ credits: 36, providerCostUsd: 0.237 });
  });

  it('prices the size fal gets, not another size or resolution the caller names', async () => {
    await expect(
      dispatched({
        ...sent(3840, 2160),
        height: 1024,
        selectors: { resolution: '1.5K' },
        width: 1024,
      }),
    ).resolves.toMatchObject({ credits: 18 });
    await expect(
      dispatched({
        providerInput: {
          image_size: { height: '2160', width: '3840' },
          resolution: '1.5K',
        },
      }),
    ).resolves.toMatchObject({ credits: 18 });
  });

  it.each([
    [undefined, 8],
    ['auto_1K', 5],
    ['auto_1.5K', 5],
    ['auto_2K', 8],
  ])('prices the named size %s', async (image_size, credits) => {
    await expect(
      dispatched({ providerInput: { image_size } }),
    ).resolves.toMatchObject({ credits });
  });

  it.each([
    ['square_hd', /no price for image_size square_hd/],
    ['constructor', /no price for image_size constructor/],
    [{ width: 1024 }, /whole width and height/],
    [{ height: 0, width: 1024 }, /whole width and height/],
    [[2048, 2048], /whole width and height/],
  ])(
    'refuses the size %j, which has no stated price',
    async (image_size, reason) => {
      await expect(
        dispatched({ providerInput: { image_size } }),
      ).rejects.toThrow(reason);
    },
  );
});
