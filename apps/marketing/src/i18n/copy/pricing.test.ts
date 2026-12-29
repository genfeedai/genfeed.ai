import { getPlanByTier } from '@genfeedai/pricing';
import { describe, expect, it } from 'vitest';
import { getPricingCopy } from './pricing';

const TRANSLATED = ['fr', 'de', 'es'] as const;

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(collectStrings);
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

describe('getPricingCopy', () => {
  it.each(['en', ...TRANSLATED] as const)(
    '%s identifies the two video price tiers',
    (locale) => {
      expect(getPricingCopy(locale).outputs.note(50)).toMatch(
        /MiniMax H3.*768P.*2K/,
      );
    },
  );

  it.each(TRANSLATED)('%s has no empty string', (locale) => {
    expect(
      collectStrings(getPricingCopy(locale)).filter(
        (text) => text.trim() === '',
      ),
    ).toEqual([]);
  });

  it.each(TRANSLATED)(
    '%s words every plan feature, one for one with the package',
    (locale) => {
      const copy = getPricingCopy(locale);

      expect(copy.planFeatures?.payg).toHaveLength(
        getPlanByTier('payg').features.length,
      );
      expect(copy.planFeatures?.pro).toHaveLength(
        getPlanByTier('pro').features.length,
      );
      expect(copy.planFeatures?.scale).toHaveLength(
        getPlanByTier('scale').features.length,
      );
    },
  );

  it.each(TRANSLATED)('%s keeps the same questions as English', (locale) => {
    expect(getPricingCopy(locale).faq.items).toHaveLength(
      getPricingCopy('en').faq.items.length,
    );
  });

  it.each(TRANSLATED)('%s states the Pro price and launch price', (locale) => {
    const copy = getPricingCopy(locale);

    expect(copy.meta.description).toContain('$49');
    expect(copy.plans.launchTerm).toContain('$39');
    expect(copy.plans.launchTerm).toContain('$49');
  });

  it.each(TRANSLATED)('%s fits a search snippet', (locale) => {
    const { description } = getPricingCopy(locale).meta;

    expect(description.length).toBeGreaterThanOrEqual(100);
    expect(description.length).toBeLessThanOrEqual(158);
  });

  it.each(TRANSLATED)('%s words nothing the way English does', (locale) => {
    const english = new Set(
      collectStrings(getPricingCopy('en').compare.labels),
    );
    const translated = collectStrings(getPricingCopy(locale).compare.labels);

    expect(translated.filter((label) => english.has(label))).toEqual([]);
  });

  it('keeps English as the page has always read', () => {
    const copy = getPricingCopy('en');

    expect(copy.plans.launchTerm).toBe('12 months at $39, then $49');
    expect(copy.meta.title).toBe('Pricing: Creator, Pro, Team, Scale and PAYG');
    expect(copy.planFeatures).toBeNull();
  });
});
