import {
  IngredientCategory,
  ModelCategory,
  PricingType,
} from '@genfeedai/contracts';
import { MODEL_KEYS } from '@genfeedai/contracts/constants';
import type { IIngredient, IModel } from '@genfeedai/contracts/interfaces';
import {
  getVideoExtendAvailability,
  getVideoExtendDurationOptions,
  getVideoExtendModelOptions,
  getVideoExtendQuote,
} from '@hooks/ui/ingredient/use-ingredient-actions/video-extend-admission.util';
import { describe, expect, it } from 'vitest';

const model = {
  key: MODEL_KEYS.REPLICATE_GOOGLE_VEO_3_1,
  label: 'Veo',
  cost: 10,
  durations: [5, 8],
};

describe('video extension quote admission', () => {
  it('uses the same source-first quoted options for availability and preparation', () => {
    const source = {
      id: 'source',
      category: IngredientCategory.VIDEO,
      model: model.key,
    } as IIngredient;
    const configured = {
      ...model,
      category: ModelCategory.VIDEO,
      maxReferences: 1,
    } as IModel;
    expect(getVideoExtendAvailability(source, [configured])).toEqual({
      isAvailable: true,
    });
    expect(getVideoExtendModelOptions(source, [configured])[0]?.key).toBe(
      model.key,
    );
    expect(
      getVideoExtendAvailability(source, [{ ...configured, cost: Number.NaN }]),
    ).toEqual({ isAvailable: false, reason: 'priceUnavailable' });
    expect(getVideoExtendAvailability(source, [])).toEqual({
      isAvailable: false,
      reason: 'modelUnavailable',
    });
  });

  it.each([undefined, [], [Number.NaN], [-1], [31], [4.5]])(
    'rejects invalid duration metadata (%j)',
    (durations) => {
      const current = { ...model, durations };
      expect(getVideoExtendDurationOptions(current)).toEqual([]);
      expect(getVideoExtendQuote(current, 8)).toBeNull();
    },
  );
  it('deduplicates published durations without inventing options', () => {
    expect(
      getVideoExtendDurationOptions({ ...model, durations: [5, 8, 5] }),
    ).toEqual([5, 8]);
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    'rejects invalid base and minimum prices (%s)',
    (cost) => {
      expect(getVideoExtendQuote({ ...model, cost }, 8)).toBeNull();
      expect(getVideoExtendQuote({ ...model, minCost: cost }, 8)).toBeNull();
    },
  );
  it('blocks unsupported price units and missing duration rates', () => {
    expect(
      getVideoExtendQuote(
        { ...model, pricingType: PricingType.PER_MEGAPIXEL },
        8,
      ),
    ).toBeNull();
    expect(
      getVideoExtendQuote({ ...model, pricingType: PricingType.PER_SECOND }, 8),
    ).toBeNull();
  });
  it('uses the known per-second rate, minimum and fabricated stitch charge', () => {
    expect(
      getVideoExtendQuote(
        {
          ...model,
          pricingType: PricingType.PER_SECOND,
          costPerUnit: 2,
          minCost: 20,
        },
        8,
      ),
    ).toBe(21);
  });
  it('preserves an explicit zero base price and mandatory fabricated stitch charge', () => {
    expect(
      getVideoExtendQuote(
        { ...model, cost: 0, pricingType: PricingType.FLAT },
        8,
      ),
    ).toBe(1);
  });
  it('rejects durations outside the published choices', () => {
    expect(getVideoExtendQuote(model, 12)).toBeNull();
  });

  it('surfaces Muse Video 2 native extend ahead of fabricated Kling 4.0 when extending a Kling clip', () => {
    const klingSource = {
      id: 'kling-clip',
      category: IngredientCategory.VIDEO,
      model: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    } as IIngredient;
    const klingModel = {
      category: ModelCategory.VIDEO,
      cost: 200,
      costPerUnit: 40,
      durations: [5, 10],
      key: MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
      label: 'Kling 4.0',
      maxReferences: 10,
      minCost: 120,
      pricingType: PricingType.PER_SECOND,
    } as IModel;
    const museModel = {
      category: ModelCategory.VIDEO,
      cost: 134,
      costPerUnit: 27,
      durations: [4, 5, 8, 10],
      key: MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      label: 'Muse Video 2',
      maxReferences: 20,
      minCost: 107,
      pricingType: PricingType.PER_SECOND,
    } as IModel;

    const options = getVideoExtendModelOptions(klingSource, [
      klingModel,
      museModel,
    ]);
    expect(options.map((option) => option.key)).toEqual([
      MODEL_KEYS.FAL_META_MUSE_VIDEO_2,
      MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4,
    ]);
  });
});
