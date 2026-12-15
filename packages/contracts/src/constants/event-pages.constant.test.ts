import { describe, expect, it } from 'vitest';
import {
  EVENT_PAGES,
  findEventPack,
  getEventCurrency,
  getEventPackMaxLooks,
  getEventPacks,
  isEventSlug,
  splitEventPhotos,
} from './event-pages.constant';

describe('EVENT_PAGES', () => {
  it('keeps every look key unique and prefixed with its event slug', () => {
    for (const config of Object.values(EVENT_PAGES)) {
      const keys = config.looks.map((look) => look.key);
      expect(new Set(keys).size).toBe(keys.length);
      for (const key of keys) {
        expect(key.startsWith(`${config.slug}-`)).toBe(true);
      }
    }
  });

  it('offers the six Christmas looks', () => {
    expect(EVENT_PAGES.christmas.looks.map((look) => look.key)).toEqual([
      'christmas-card',
      'christmas-fireside',
      'christmas-santa-hat-selfie',
      'christmas-snow-globe',
      'christmas-ugly-sweater',
      'christmas-winter-walk',
    ]);
  });

  it('gives every look a cover on the public CDN named after its key', () => {
    for (const look of EVENT_PAGES.christmas.looks) {
      expect(look.coverUrl).toBe(
        `https://cdn.genfeed.ai/assets/cards/presets/${look.key}-3.webp`,
      );
    }
  });

  it('sells packs of 1, 3 and 10 photos at 2.99, 4.99 and 7.99 in dollars and in euros', () => {
    const config = EVENT_PAGES.christmas;
    for (const currency of ['usd', 'eur'] as const) {
      expect(getEventPacks(config, currency)).toEqual([
        { cents: 299, photos: 1 },
        { cents: 499, photos: 3 },
        { cents: 799, photos: 10 },
      ]);
      expect(findEventPack(config, 3, currency)?.cents).toBe(499);
      expect(findEventPack(config, 5, currency)).toBeUndefined();
    }
  });

  it('sells in euros on the French, German and Spanish pages and in dollars elsewhere', () => {
    expect(['fr', 'de', 'es'].map(getEventCurrency)).toEqual([
      'eur',
      'eur',
      'eur',
    ]);
    expect(['en', 'it', ''].map(getEventCurrency)).toEqual([
      'usd',
      'usd',
      'usd',
    ]);
  });

  it('lets a pack cover as many looks as it has photos, up to every look', () => {
    const config = EVENT_PAGES.christmas;
    const max = (photos: number) => {
      const pack = findEventPack(config, photos, 'usd');
      return pack ? getEventPackMaxLooks(config, pack) : 0;
    };
    expect(max(1)).toBe(1);
    expect(max(3)).toBe(3);
    expect(max(10)).toBe(6);
  });

  it('splits a pack across the chosen looks, the first looks taking the extra photos', () => {
    expect(splitEventPhotos(['a', 'b', 'c'], 3).map((l) => l.count)).toEqual([
      1, 1, 1,
    ]);
    expect(
      splitEventPhotos(['a', 'b', 'c', 'd', 'e', 'f'], 10).map((l) => l.count),
    ).toEqual([2, 2, 2, 2, 1, 1]);
    expect(splitEventPhotos(['a'], 10)).toEqual([{ count: 10, lookKey: 'a' }]);
    expect(splitEventPhotos([], 3)).toEqual([]);
  });

  it('recognises only configured slugs', () => {
    expect(isEventSlug('christmas')).toBe(true);
    expect(isEventSlug('valentines-day')).toBe(true);
    expect(isEventSlug('toString')).toBe(false);
    expect(isEventSlug('easter')).toBe(true);
    expect(isEventSlug('halloween')).toBe(false);
  });
});
