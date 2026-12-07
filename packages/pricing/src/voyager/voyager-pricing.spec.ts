import { describe, expect, it } from 'vitest';
import { VOYAGER_CATALOG } from '../reviewed-rates/voyager-catalog.data';
import {
  findVoyagerModel,
  quoteVoyagerUnitPrice,
  VOYAGER_CREDIT_USD,
  voyagerCreditsToUsd,
} from './voyager-pricing';

describe('Voyager catalog snapshot', () => {
  it('lists every model once, with a name and an operation', () => {
    const ids = VOYAGER_CATALOG.models.map((model) => model.id);
    expect(ids.length).toBeGreaterThan(150);
    expect(new Set(ids).size).toBe(ids.length);
    for (const model of VOYAGER_CATALOG.models) {
      expect(model.name).not.toBe('');
      expect(model.operations.length).toBeGreaterThan(0);
    }
  });

  it('never carries a negative or non-finite price', () => {
    for (const model of VOYAGER_CATALOG.models) {
      for (const point of model.price?.points ?? []) {
        expect(point.credits).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(point.credits)).toBe(true);
      }
    }
  });
});

describe('voyagerCreditsToUsd', () => {
  it('prices a credit at the plan rate, pay as you go by default', () => {
    expect(voyagerCreditsToUsd(100)).toBeCloseTo(1.2, 10);
    expect(voyagerCreditsToUsd(100, 'creator')).toBeCloseTo(1, 10);
  });

  it('makes a higher plan cheaper per credit', () => {
    const rates = ['payg', 'starter', 'creator', 'ultra', 'gigamax'] as const;
    for (let index = 1; index < rates.length; index++) {
      expect(VOYAGER_CREDIT_USD[rates[index] ?? 'payg']).toBeLessThan(
        VOYAGER_CREDIT_USD[rates[index - 1] ?? 'payg'],
      );
    }
  });
});

describe('quoteVoyagerUnitPrice', () => {
  it('returns null for a model Voyager does not list', () => {
    expect(quoteVoyagerUnitPrice('no-such-model')).toBeNull();
    expect(findVoyagerModel('no-such-model')).toBeUndefined();
  });

  it('uses the price point that matches the selector', () => {
    const quote = quoteVoyagerUnitPrice('nano-banana-2.1', {
      resolution: '2k',
    });
    expect(quote).toMatchObject({
      credits: 5.07,
      isExactMatch: true,
      unit: 'image',
    });
    expect(quote?.usd).toBeCloseTo(5.07 * 0.012, 10);
  });

  it('falls back to the typical charge when no point matches', () => {
    const quote = quoteVoyagerUnitPrice('nano-banana-2.1', {
      resolution: '8k',
    });
    expect(quote).toMatchObject({ credits: 3.36, isExactMatch: false });
  });

  it('prefers the most specific matching point', () => {
    const quote = quoteVoyagerUnitPrice('seedance-2.0', {
      duration_seconds: 'auto',
      resolution: '720p',
    });
    expect(quote).toMatchObject({ credits: 80, isExactMatch: true });
    expect(
      quoteVoyagerUnitPrice('seedance-2.0', { resolution: '720p' }),
    ).toMatchObject({
      credits: 15.4,
    });
  });
});
