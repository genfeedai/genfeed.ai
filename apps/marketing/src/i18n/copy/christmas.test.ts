import { EVENT_PAGES } from '@genfeedai/contracts/constants';
import { describe, expect, it } from 'vitest';
import { LOCALIZED_MARKETING_LOCALES } from '../locale-codes';
import { countLabel, fillCopy, getChristmasCopy } from './christmas';

function leaves(value: unknown, path = ''): Array<[string, string]> {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => leaves(item, `${path}[${index}]`));
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, entry]) =>
      leaves(entry, path ? `${path}.${key}` : key),
    );
  }
  return [];
}

const markers = (text: string) =>
  [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

describe('Christmas copy', () => {
  const english = leaves(getChristmasCopy('en'));

  it.each(LOCALIZED_MARKETING_LOCALES)(
    '%s has every string English has, with the same {markers}',
    (locale) => {
      const translated = new Map(leaves(getChristmasCopy(locale)));
      for (const [path, text] of english) {
        const other = translated.get(path);
        expect(other, `${locale} is missing ${path}`).toBeTruthy();
        expect(markers(other ?? ''), `${locale} ${path}`).toEqual(
          markers(text),
        );
      }
      expect(translated.size).toBe(english.length);
    },
  );

  it.each(['en', ...LOCALIZED_MARKETING_LOCALES] as const)(
    '%s names every look the event config ships',
    (locale) => {
      const items = getChristmasCopy(locale).looks.items;
      for (const look of EVENT_PAGES.christmas.looks) {
        expect(items[look.key]?.label, `${locale} ${look.key}`).toBeTruthy();
      }
    },
  );

  it('fills markers and leaves unknown ones as written', () => {
    expect(fillCopy('{n} for {price} {x}', { n: 3, price: '$9' })).toBe(
      '3 for $9 {x}',
    );
  });

  it('counts looks with each language rule', () => {
    const fr = getChristmasCopy('fr');
    expect(countLabel(fr, 'looks', 0, 'fr')).toBe('0 look');
    expect(countLabel(fr, 'looks', 2, 'fr')).toBe('2 looks');
    const en = getChristmasCopy('en');
    expect(countLabel(en, 'photos', 1, 'en')).toBe('1 photo');
    expect(countLabel(en, 'photos', 9, 'en')).toBe('9 photos');
  });
});
