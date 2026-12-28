import { describe, expect, it } from 'vitest';
import { isSimilarCharacter } from './similar-character.util';

describe('isSimilarCharacter', () => {
  it.each([
    [{ label: 'Anna' }, { label: 'anna' }],
    [{ label: 'Anna' }, { label: 'Anna 2' }],
    [{ label: 'Anna' }, { label: 'Anna (office)' }],
    [{ label: 'Zoé' }, { label: 'Zoe' }],
    [
      { handle: 'anna', label: 'Anna' },
      { handle: 'anna-2', label: 'Presenter' },
    ],
    [{ handle: 'marcus' }, { handle: 'marcusstudio' }],
  ])('sees %o and %o as one person', (a, b) => {
    expect(isSimilarCharacter(a, b)).toBe(true);
    expect(isSimilarCharacter(b, a)).toBe(true);
  });

  it.each([
    [{ label: 'Anna Smith' }, { label: 'Anna Jones' }],
    [
      { handle: 'anna', label: 'Anna Smith' },
      { handle: 'anna-j', label: 'Anna Jones' },
    ],
    [{ label: 'Anna' }, { label: 'Annabelle' }],
    [{ label: 'Bo' }, { label: 'Bo Chen' }],
    [{ label: '2' }, { label: '3' }],
    [{ handle: null, label: '' }, { label: 'Anna' }],
  ])('keeps %o and %o apart', (a, b) => {
    expect(isSimilarCharacter(a, b)).toBe(false);
    expect(isSimilarCharacter(b, a)).toBe(false);
  });
});
