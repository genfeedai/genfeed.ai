import { afterEach, describe, expect, it } from 'vitest';
import {
  LANGUAGE_PREFERENCE_KEY,
  pickBrowserLanguage,
  readStoredLanguage,
  storeLanguage,
  suggestedVersion,
} from './language-preference';
import { languageVersions } from './locale-pages';

const PRICING = languageVersions('/pricing');
const PAGE_WITH_FRENCH_ONLY = languageVersions('/x', {
  '/x': { locales: ['fr'], title: 'X' },
});

afterEach(() => {
  window.localStorage.clear();
});

describe('pickBrowserLanguage', () => {
  it.each([
    [['fr-FR', 'en'], 'fr'],
    [['de'], 'de'],
    [['es-MX'], 'es'],
    [['en-US', 'fr'], 'en'],
    [['ja', 'de-AT'], 'de'],
    [['ja', 'ko'], null],
    [[], null],
  ] as const)('reads %j as %s', (languages, expected) => {
    expect(pickBrowserLanguage(languages)).toBe(expected);
  });
});

describe('suggestedVersion', () => {
  it('suggests the page in the language the browser ranks first', () => {
    expect(suggestedVersion(['fr-CA', 'en'], PRICING)).toEqual({
      href: '/fr/pricing',
      label: 'Français',
      locale: 'fr',
    });
  });

  it('suggests nothing to a visitor who reads English first', () => {
    expect(suggestedVersion(['en-GB', 'de'], PRICING)).toBeNull();
  });

  it('suggests nothing when the page does not exist in that language', () => {
    expect(suggestedVersion(['de'], PAGE_WITH_FRENCH_ONLY)).toBeNull();
  });

  it('suggests nothing for a language the site does not have', () => {
    expect(suggestedVersion(['ja'], PRICING)).toBeNull();
  });
});

describe('the stored language', () => {
  it('is null until a visitor chooses', () => {
    expect(readStoredLanguage()).toBeNull();
  });

  it('remembers a choice', () => {
    storeLanguage('de');

    expect(readStoredLanguage()).toBe('de');
  });

  it('ignores a value this site does not have', () => {
    window.localStorage.setItem(LANGUAGE_PREFERENCE_KEY, 'tlh');

    expect(readStoredLanguage()).toBeNull();
  });
});
