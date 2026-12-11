import { AGENT_CLIENT_FAMILIES } from '@data/agent-clients.data';
import { AGENT_PROMPTS } from '@data/agent-prompts.data';
import { FAQ_ITEMS_HOME } from '@data/faq.data';
import { metadata } from '@helpers/media/metadata/metadata.helper';
import { describe, expect, it } from 'vitest';
import { getHomeCopy, getHomeFaqItems } from './home';

const TRANSLATED = ['fr', 'de', 'es'] as const;
const LOCALES = ['en', ...TRANSLATED] as const;

const UNFILLED_VALUE_PATTERN = /undefined|NaN|\[object|\$\{/;

describe('getHomeCopy', () => {
  it('keeps the English words the page has always had', () => {
    const copy = getHomeCopy('en');

    expect(copy.meta.description).toBe(metadata.description);
    expect(
      copy.asks.prompts.map(({ ask, hrefLabel, result }) => ({
        ask,
        hrefLabel,
        result,
      })),
    ).toEqual(
      AGENT_PROMPTS.map(({ ask, hrefLabel, result }) => ({
        ask,
        hrefLabel,
        result,
      })),
    );
    expect(copy.priceLine.text('$5', '$10')).toBe(
      'Pay $5, get $10 worth of credits.',
    );
  });

  it.each(LOCALES)('%s describes every agent family', (locale) => {
    const { agentFamilies } = getHomeCopy(locale);

    expect(Object.keys(agentFamilies).sort()).toEqual(
      AGENT_CLIENT_FAMILIES.map((family) => family.name).sort(),
    );
  });

  it.each(TRANSLATED)('%s is written in its own language', (locale) => {
    const english = getHomeCopy('en');
    const translated = getHomeCopy(locale);

    expect(translated.hero.title).not.toBe(english.hero.title);
    expect(translated.hero.body).not.toBe(english.hero.body);
    expect(translated.hero.title.startsWith(translated.hero.titleLead)).toBe(
      true,
    );
    expect(translated.meta.title).not.toBe(english.meta.title);
    expect(translated.meta.description).not.toBe(english.meta.description);
    expect(translated.how.steps.map((step) => step.title)).not.toEqual(
      english.how.steps.map((step) => step.title),
    );
  });

  it.each(TRANSLATED)(
    '%s keeps the name and the tagline in the title',
    (locale) => {
      expect(getHomeCopy(locale).meta.title).toMatch(/^Genfeed\.ai \| /);
    },
  );

  it.each(TRANSLATED)('%s writes the numbers it is given', (locale) => {
    const copy = getHomeCopy(locale);

    expect(copy.priceLine.text('$39', '$10')).toContain('$39');
    expect(copy.priceLine.text('$39', '$10')).toContain('$10');
    expect(copy.providers.body(120, 14)).toContain('120');
    expect(copy.providers.body(120, 14)).toContain('14');
    expect(copy.market.everyAccountBody('1 X')).toContain('1 X');
    expect(copy.market.planBody('5 P', '25 S')).toContain('5 P');
    expect(copy.market.planBody('5 P', '25 S')).toContain('25 S');
  });

  it.each(LOCALES)('%s carries no unfilled value', (locale) => {
    const copy = getHomeCopy(locale);
    const text = JSON.stringify({
      ...copy,
      priceLine: copy.priceLine.text('$1', '$2'),
      providers: copy.providers.body(1, 2),
    });

    expect(text).not.toMatch(UNFILLED_VALUE_PATTERN);
  });
});

describe('getHomeFaqItems', () => {
  it('is the English preview as it is', () => {
    expect(getHomeFaqItems('en')).toBe(FAQ_ITEMS_HOME);
  });

  it.each(TRANSLATED)(
    '%s has the same number of questions as English',
    (locale) => {
      expect(getHomeFaqItems(locale)).toHaveLength(FAQ_ITEMS_HOME.length);
    },
  );

  it.each(TRANSLATED)('%s leaves out who Genfeed is for', (locale) => {
    const questions = getHomeFaqItems(locale).map((item) => item.question);

    expect(questions).not.toContain(
      {
        de: 'Für wen ist Genfeed gedacht?',
        es: '¿Para quién es Genfeed?',
        fr: 'À qui s’adresse Genfeed ?',
      }[locale],
    );
  });
});
