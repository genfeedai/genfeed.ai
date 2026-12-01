import { FAQ_CATEGORIES } from '@data/faq.data';
import { getPlanByTier } from '@genfeedai/pricing';
import { describe, expect, it } from 'vitest';
import { getFaqCategories, getFaqPageCopy } from './faq';

const TRANSLATED = ['fr', 'de', 'es'] as const;

const UNFILLED_VALUE_PATTERN = /undefined|NaN|\[object|\$\{/;

describe('getFaqCategories', () => {
  it.each(TRANSLATED)(
    '%s has the same questions as English, in order',
    (locale) => {
      const english = getFaqCategories('en');
      const translated = getFaqCategories(locale);

      expect(translated.map((category) => category.slug)).toEqual(
        english.map((category) => category.slug),
      );
      expect(translated.map((category) => category.questions.length)).toEqual(
        FAQ_CATEGORIES.map((category) => category.questions.length),
      );
    },
  );

  it('keeps the English anchors the page has always had', () => {
    expect(getFaqCategories('en').map((category) => category.slug)).toEqual([
      'general',
      'pricing',
      'content-creation',
      'features-&-access',
      'technical',
    ]);
  });

  it.each(TRANSLATED)('%s answers carry no unfilled value', (locale) => {
    const text = getFaqCategories(locale)
      .flatMap((category) => category.questions)
      .map((entry) => `${entry.question} ${entry.answer}`)
      .join('\n');

    expect(text).not.toMatch(UNFILLED_VALUE_PATTERN);
  });

  it.each(TRANSLATED)(
    '%s quotes the plan prices from the pricing package',
    (locale) => {
      const pricing = getFaqCategories(locale).find(
        (category) => category.slug === 'pricing',
      );
      const tiers = pricing?.questions[1]?.answer ?? '';

      expect(tiers).toContain(`$${getPlanByTier('pro').price}`);
      expect(tiers).toContain(`$${getPlanByTier('scale').price}`);
    },
  );

  it.each(TRANSLATED)('%s answers differ from the English ones', (locale) => {
    const english = getFaqCategories('en').flatMap((category) =>
      category.questions.map((entry) => entry.answer),
    );
    const translated = getFaqCategories(locale).flatMap((category) =>
      category.questions.map((entry) => entry.answer),
    );

    expect(translated.filter((answer) => english.includes(answer))).toEqual([]);
  });
});

describe('getFaqPageCopy', () => {
  it.each(TRANSLATED)(
    '%s fits the search result title and description',
    (locale) => {
      const copy = getFaqPageCopy(locale);

      expect(`${copy.metaTitle} | Genfeed.ai`.length).toBeLessThanOrEqual(60);
      expect(copy.metaDescription.length).toBeGreaterThanOrEqual(110);
      expect(copy.metaDescription.length).toBeLessThanOrEqual(158);
    },
  );

  it.each(TRANSLATED)('%s links the same four pages', (locale) => {
    const hrefs = getFaqPageCopy(locale).related.map((link) => link.href);

    expect(hrefs).toEqual([
      '/pricing',
      '/features',
      '/developers',
      '/changelog',
    ]);
  });
});
