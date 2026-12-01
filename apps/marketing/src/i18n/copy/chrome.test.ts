import { describe, expect, it } from 'vitest';
import { getChromeCopy } from './chrome';

const TRANSLATED = ['fr', 'de', 'es'] as const;

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') {
    return [value];
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings);
  }
  return [];
}

describe('getChromeCopy', () => {
  it.each(TRANSLATED)('%s has no empty string', (locale) => {
    expect(
      collectStrings(getChromeCopy(locale)).filter(
        (text) => text.trim() === '',
      ),
    ).toEqual([]);
  });

  it.each(TRANSLATED)(
    '%s describes every top bar link in its own words',
    (locale) => {
      const english = getChromeCopy('en').topbar.items;
      const translated = getChromeCopy(locale).topbar.items;

      const untranslatedDescriptions = Object.entries(translated).filter(
        ([key, item]) =>
          item.description === english[key as keyof typeof english].description,
      );

      expect(untranslatedDescriptions).toEqual([]);
    },
  );

  it('keeps English as it was on the site before translations', () => {
    const copy = getChromeCopy('en').topbar;

    expect(copy.logIn).toBe('Log in');
    expect(copy.items.creators.description).toBe(
      'Ship more without the edit backlog',
    );
    expect(copy.nav.freeTools).toBe('Free tools');
  });
});
