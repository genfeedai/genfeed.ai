import { describe, expect, it } from 'vitest';
import {
  isBrandDescription,
  isValidOnboardingLink,
  toOnboardingLink,
  toXHandle,
} from './first-drafts.util';

describe('isValidOnboardingLink', () => {
  it.each([
    'acme.co',
    'https://www.acme.com/about',
    'http://acme.io?ref=x',
    '@acme',
    'shop.natural-pet.supply',
    'bücher.de',
  ])('accepts %s', (link) => {
    expect(isValidOnboardingLink(link)).toBe(true);
  });

  it.each([
    '',
    'na',
    'https://na/',
    'rassen,tech',
    'my site.com',
    'localhost',
    'acme.',
    'acme.c',
    'https://',
  ])('rejects %j', (link) => {
    expect(isValidOnboardingLink(link)).toBe(false);
  });
});

describe('toOnboardingLink', () => {
  it('turns a bare handle into an X profile link', () => {
    expect(toOnboardingLink(' @acme ')).toBe('https://x.com/acme');
  });
});

describe('toXHandle', () => {
  it.each([
    'acme',
    ' @acme ',
    'x.com/acme',
    'https://twitter.com/acme/status/1',
  ])('reads the handle from %j', (input) => {
    expect(toXHandle(input)).toBe('@acme');
  });

  it.each([
    '',
    'my brand',
    'acme.com',
    'https://instagram.com/acme',
    'abcdefghijklmnopq',
  ])('rejects %j', (input) => {
    expect(toXHandle(input)).toBeNull();
  });
});

describe('isBrandDescription', () => {
  it.each([
    'I sell handmade soy candles',
    'handmade candles',
    '  a calendar app for dentists ',
    'candles, see acme.co',
  ])('takes %j as a description', (text) => {
    expect(isBrandDescription(text)).toBe(true);
  });

  it.each(['', 'na', 'acme.co', '@acme', 'my site.com', 'rassen,tech'])(
    'does not take %j as a description',
    (text) => {
      expect(isBrandDescription(text)).toBe(false);
    },
  );
});
